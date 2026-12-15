// Rice-authored bounded driver. IO primitives are supplied by the sole runtime.
use crate::controlled_semantic_prepare_chunks::ChunkError;
use crate::controlled_stdio::{classify_preparation_frame, Clock, Engine, Error, Framer, Phase, Port, PrepareFrameKind, PrepareIngress, PrepareIngressState, WRITE_MAX};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum IoError {
    Pending,
    Failed,
}
/// The driver owns exactly one writer. Pending acknowledges zero bytes; Ok(n)
/// confirms exactly n completed bytes. An asynchronous implementation may keep
/// one in-flight submission on Pending: subsequent write calls with the same
/// remaining slice MUST poll that submission, never submit it a second time.
/// flush Ok means all acknowledged bytes actually completed.
pub(crate) trait Writer {
    fn write(&mut self, bytes: &[u8]) -> Result<usize, IoError>;
    fn flush(&mut self) -> Result<(), IoError>;
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum ReadProgress {
    Bytes(usize),
    Pending,
    Eof,
}
pub(crate) trait Reader {
    fn read(&mut self, scratch: &mut [u8]) -> Result<ReadProgress, IoError>;
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum OutputProgress {
    Idle,
    Pending,
    Progress,
    Completed,
}

pub(crate) struct Driver<P: Port, C: Clock, W: Writer> {
    engine: Engine<P, C>,
    framer: Framer,
    writer: W,
    written: usize,
    failure: Option<Error>,
    closed: bool,
    preparation_ingress: Option<PrepareIngress>,
}
impl<P: Port, C: Clock, W: Writer> Driver<P, C, W> {
    pub(crate) fn new(engine: Engine<P, C>, writer: W) -> Self {
        Self {
            engine,
            framer: Framer::new(),
            writer,
            written: 0,
            failure: None,
            closed: false,
            preparation_ingress: None,
        }
    }
    pub(crate) fn phase(&self) -> Phase {
        if self.failure.is_some() {
            Phase::Failed
        } else {
            self.engine.phase()
        }
    }
    pub(crate) fn failure(&self) -> Option<Error> {
        self.failure.or(self.engine.failure())
    }
    pub(crate) fn output_pending(&self) -> bool {
        self.engine.has_output()
    }
    /// Install a caller-completed preparation plan before input routing. The
    /// Engine remains the sole phase/owner arbiter; a rejected install does
    /// not consume the ingress plan.
    pub(crate) fn install_preparation_from_ingress(
        &mut self,
        ingress: &mut PrepareIngress,
    ) -> Result<(), Error> {
        self.active()?;
        self.engine.install_preparation_from_ingress(ingress)
    }
    /// Attach one semantic ingress after bootstrap notification and before
    /// tools/list. The Driver owns it until commit installs the plan or a
    /// first error terminates the lane.
    pub(crate) fn attach_preparation_ingress(&mut self, ingress: PrepareIngress) -> Result<(), Error> {
        self.active()?;
        match self.engine.phase() {
            Phase::AwaitTools => {}
            Phase::Created | Phase::Initializing | Phase::AwaitNotification => return Err(Error::Busy),
            _ => return Err(Error::Closed),
        }
        if self.output_pending() || self.preparation_ingress.is_some() { return Err(Error::Busy); }
        if ingress.state()!=PrepareIngressState::AwaitRequest { return Err(Error::Closed); }
        self.engine.arm_preparation_cutoff(ingress.cutoff())?;
        self.preparation_ingress=Some(ingress);Ok(())
    }
    /// Trusted runtime opt-in before the first byte. The same ingress slot
    /// remains inactive through initialize/notification; no read-boundary race
    /// can admit a prepare header before the notification is routed.
    pub(crate) fn configure_preparation_ingress(&mut self,ingress:PrepareIngress)->Result<(),Error> {
        self.active()?;
        if self.engine.phase()!=Phase::Created || self.output_pending() || self.preparation_ingress.is_some() {return Err(Error::Busy);}
        if ingress.state()!=PrepareIngressState::AwaitRequest {return Err(Error::Closed);}
        self.engine.arm_preparation_cutoff(ingress.cutoff())?;
        self.preparation_ingress=Some(ingress);Ok(())
    }
    fn active(&self) -> Result<(), Error> {
        if self.closed || self.failure().is_some() {
            Err(Error::Closed)
        } else {
            Ok(())
        }
    }
    fn terminate(&mut self, error: Error) -> Error {
        self.failure.get_or_insert(error);
        if !self.closed {
            // Engine failures already stop the port. Preserve that first fault
            // and do not turn Failed into Closed or request stop twice.
            if self.engine.failure().is_none() {
                self.engine.input_eof();
            }
            self.closed = true;
        }
        self.failure.unwrap()
    }
    fn preparation_error(error:ChunkError)->Error { match error {
        ChunkError::Schema=>Error::Schema,ChunkError::Capacity=>Error::Capacity,
        ChunkError::Binding=>Error::Binding,ChunkError::Busy=>Error::Busy,
        ChunkError::Closed=>Error::Closed,ChunkError::Protocol=>Error::Protocol,
    }}
    fn route_body(&mut self, body:&[u8])->Result<(),Error> {
        self.engine.check_preparation_cutoff()?;
        if matches!(classify_preparation_frame(body),PrepareFrameKind::Semantic) {
            if self.engine.phase()!=Phase::AwaitTools {return Err(Error::Protocol);}
            if self.preparation_ingress.is_none() {
                return self.engine.receive(body);
            }
            let ingress=self.preparation_ingress.as_mut().ok_or(Error::Closed)?;
            ingress.accept_frame(body).map_err(Self::preparation_error)?;
            if ingress.state()==PrepareIngressState::Ready {
                let mut ingress=self.preparation_ingress.take().ok_or(Error::Closed)?;
                if let Err(error)=self.engine.install_preparation_from_ingress(&mut ingress) {
                    self.preparation_ingress=Some(ingress);
                    return Err(error);
                }
            }
            return Ok(());
        }
        if self.preparation_ingress.is_some() && self.engine.phase()==Phase::AwaitTools {
            return Err(Error::Busy);
        }
        self.engine.receive(body)
    }
    /// A read chunk is never retained or queued. Each LF body goes directly to
    /// Engine, including retirement while a business response is outstanding.
    /// Any consumed Busy frame is a terminal refusal: callers MUST stop input,
    /// never retry that frame or resume the unprocessed suffix after Err.
    pub(crate) fn feed(&mut self, chunk: &[u8]) -> Result<(), Error> {
        self.active()?;
        for byte in chunk {
            let body = match self.framer.feed(std::slice::from_ref(byte)) {
                Ok(body) => body,
                Err(error) => return Err(self.terminate(error)),
            };
            if let Some(body) = body {
                if let Err(error) = self.route_body(&body) {
                    return Err(self.terminate(error));
                }
            }
        }
        Ok(())
    }
    pub(crate) fn poll(&mut self) -> Result<(), Error> {
        self.active()?;
        match self.engine.poll() {
            Ok(()) => Ok(()),
            Err(error) => Err(self.terminate(error)),
        }
    }
    /// At most one writer operation per call; pending never spins or resubmits
    /// accepted bytes. Engine remains the sole output and reply-lease owner.
    pub(crate) fn write_step(&mut self) -> Result<OutputProgress, Error> {
        self.active()?;
        let output = match self.engine.output() {
            Ok(output) => output,
            Err(error) => return Err(self.terminate(error)),
        };
        let Some(bytes) = output else {
            if self.written != 0 {
                return Err(self.terminate(Error::Protocol));
            }
            return Ok(OutputProgress::Idle);
        };
        if self.written < bytes.len() {
            let remaining = &bytes[self.written..];
            return match self.writer.write(remaining) {
                Ok(n) if n > 0 && n <= remaining.len() => {
                    self.written += n;
                    Ok(OutputProgress::Progress)
                }
                Err(IoError::Pending) => Ok(OutputProgress::Pending),
                _ => {
                    let error = self.engine.write_failed();
                    Err(self.terminate(error))
                }
            };
        }
        match self.writer.flush() {
            Err(IoError::Pending) => Ok(OutputProgress::Pending),
            Err(IoError::Failed) => {
                let error = self.engine.write_failed();
                Err(self.terminate(error))
            }
            Ok(()) => match self.engine.write_completed() {
                Ok(()) => {
                    self.written = 0;
                    Ok(OutputProgress::Completed)
                }
                Err(error) => Err(self.terminate(error)),
            },
        }
    }
    pub(crate) fn eof(&mut self) -> Result<(), Error> {
        self.active()?;
        if let Err(error) = self.framer.eof() {
            return Err(self.terminate(error));
        }
        self.engine.input_eof();
        self.closed = true;
        Ok(())
    }
    /// The caller supplies one bounded scratch buffer, not an input queue.
    /// Actual output acknowledgement precedes the next transport read: the
    /// peer may already have received bytes before our writer completion poll.
    pub(crate) fn read_step<R: Reader>(
        &mut self,
        reader: &mut R,
        scratch: &mut [u8],
    ) -> Result<ReadProgress, Error> {
        self.active()?;
        if scratch.is_empty() || scratch.len() > WRITE_MAX {
            return Err(self.terminate(Error::Capacity));
        }
        if self.output_pending() {
            return Ok(ReadProgress::Pending);
        }
        match reader.read(scratch) {
            Ok(ReadProgress::Bytes(n)) if n > 0 && n <= scratch.len() => {
                self.feed(&scratch[..n])?;
                Ok(ReadProgress::Bytes(n))
            }
            Ok(ReadProgress::Pending) | Err(IoError::Pending) => Ok(ReadProgress::Pending),
            Ok(ReadProgress::Eof) => {
                self.eof()?;
                Ok(ReadProgress::Eof)
            }
            _ => Err(self.terminate(Error::Port)),
        }
    }
    pub(crate) fn into_parts(self) -> (Engine<P, C>, W) {
        (self.engine, self.writer)
    }
}

#[cfg(test)]
#[path = "controlled_stdio_driver_tests.rs"]
mod tests;
