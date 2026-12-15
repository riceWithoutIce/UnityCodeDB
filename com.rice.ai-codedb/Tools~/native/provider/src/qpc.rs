// Rice-authored raw Windows QPC reader, MIT. No upstream code in this file.
#[cfg(not(all(target_os = "windows", target_arch = "x86_64")))]
compile_error!("The qualified raw-QPC reader requires Windows x64; no fallback");

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum ClockError {
    FrequencyUnavailable,
    CounterUnavailable,
    CounterRegressed,
}

impl std::fmt::Display for ClockError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            Self::FrequencyUnavailable => "QPC frequency unavailable or invalid",
            Self::CounterUnavailable => "QPC counter unavailable or invalid",
            Self::CounterRegressed => "QPC counter regressed in this reader",
        })
    }
}
impl std::error::Error for ClockError {}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Reading {
    pub ticks: i64,
    pub frequency: i64,
}

// This seam is private: consumers cannot inject a clock, frequency or stale now.
trait RawSource {
    fn frequency(&mut self) -> Result<i64, ()>;
    fn counter(&mut self) -> Result<i64, ()>;
}

struct Clock<S> {
    source: S,
    frequency: i64,
    previous: Option<i64>,
    fault: Option<ClockError>,
}

impl<S: RawSource> Clock<S> {
    fn open(mut source: S) -> Result<Self, ClockError> {
        let frequency = source.frequency().map_err(|_| ClockError::FrequencyUnavailable)?;
        if frequency <= 0 {
            return Err(ClockError::FrequencyUnavailable);
        }
        Ok(Self { source, frequency, previous: None, fault: None })
    }

    fn read(&mut self) -> Result<Reading, ClockError> {
        if let Some(error) = self.fault {
            return Err(error);
        }
        let ticks = match self.source.counter() {
            Ok(value) if value >= 0 => value,
            _ => {
                self.fault = Some(ClockError::CounterUnavailable);
                return Err(ClockError::CounterUnavailable);
            }
        };
        if self.previous.is_some_and(|previous| ticks < previous) {
            self.fault = Some(ClockError::CounterRegressed);
            return Err(ClockError::CounterRegressed);
        }
        self.previous = Some(ticks);
        Ok(Reading { ticks, frequency: self.frequency })
    }
}

struct WindowsSource;

// Windows x64 LARGE_INTEGER is an aligned signed 64-bit union; BOOL is i32.
// extern system supplies the platform ABI. Only these two Kernel32 entrypoints
// are needed; no new dependency or undeclared transitive binding is used.
#[link(name = "kernel32")]
unsafe extern "system" {
    fn QueryPerformanceFrequency(value: *mut i64) -> i32;
    fn QueryPerformanceCounter(value: *mut i64) -> i32;
}

impl RawSource for WindowsSource {
    fn frequency(&mut self) -> Result<i64, ()> {
        let mut value = 0_i64;
        // SAFETY: pointer is aligned, writable and valid for the synchronous API;
        // Windows writes a LARGE_INTEGER and does not retain the pointer.
        if unsafe { QueryPerformanceFrequency(&mut value) } == 0 { Err(()) } else { Ok(value) }
    }

    fn counter(&mut self) -> Result<i64, ()> {
        let mut value = 0_i64;
        // SAFETY: same valid, uniquely borrowed LARGE_INTEGER output contract.
        if unsafe { QueryPerformanceCounter(&mut value) } == 0 { Err(()) } else { Ok(value) }
    }
}

/// An independently initialized raw reader. It owns no process, timer or thread.
/// A native read fault permanently invalidates this reader. Its owner must close
/// affected success qualification; constructing a new reader grants no authority.
pub struct QpcClock {
    inner: Clock<WindowsSource>,
}

impl QpcClock {
    pub fn open() -> Result<Self, ClockError> {
        Ok(Self { inner: Clock::open(WindowsSource)? })
    }

    /// Read fresh ticks with the frequency validated at construction. Values use
    /// the nonnegative/positive i64 subset; no float or scaled time is returned.
    pub fn read(&mut self) -> Result<Reading, ClockError> {
        self.inner.read()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::VecDeque;

    struct Fake {
        frequency: Result<i64, ()>,
        counters: VecDeque<Result<i64, ()>>,
        frequency_calls: usize,
        counter_calls: usize,
    }
    fn fake(frequency: Result<i64, ()>, counters: &[Result<i64, ()>]) -> Fake {
        Fake { frequency, counters: counters.iter().copied().collect(), frequency_calls: 0, counter_calls: 0 }
    }
    impl RawSource for Fake {
        fn frequency(&mut self) -> Result<i64, ()> {
            self.frequency_calls += 1;
            self.frequency
        }
        fn counter(&mut self) -> Result<i64, ()> {
            self.counter_calls += 1;
            self.counters.pop_front().expect("unexpected extra native read")
        }
    }

    #[test]
    fn frequency_bool_failure_rejects_construction() {
        assert!(matches!(Clock::open(fake(Err(()), &[])), Err(ClockError::FrequencyUnavailable)));
    }
    #[test]
    fn frequency_zero_and_negative_rejected() {
        for value in [0, -1, i64::MIN] {
            assert!(matches!(Clock::open(fake(Ok(value), &[])), Err(ClockError::FrequencyUnavailable)));
        }
    }
    #[test]
    fn frequency_one_and_max_are_exact() {
        for value in [1, i64::MAX] {
            let mut clock = Clock::open(fake(Ok(value), &[Ok(i64::MAX)])).unwrap();
            assert_eq!(clock.read(), Ok(Reading { ticks: i64::MAX, frequency: value }));
        }
    }
    #[test]
    fn fresh_counter_zero_equal_and_max() {
        let mut clock = Clock::open(fake(Ok(10_000_000), &[Ok(0), Ok(0), Ok(i64::MAX)])).unwrap();
        for ticks in [0, 0, i64::MAX] {
            assert_eq!(clock.read(), Ok(Reading { ticks, frequency: 10_000_000 }));
        }
        assert_eq!(clock.source.frequency_calls, 1);
        assert_eq!(clock.source.counter_calls, 3);
    }
    #[test]
    fn frequency_cached_even_if_source_changes() {
        let mut clock = Clock::open(fake(Ok(7), &[Ok(1)])).unwrap();
        clock.source.frequency = Err(());
        assert_eq!(clock.read().unwrap().frequency, 7);
        assert_eq!(clock.source.frequency_calls, 1);
    }
    #[test]
    fn initial_negative_counter_is_terminal() {
        for value in [-1, i64::MIN] {
            let mut clock = Clock::open(fake(Ok(1), &[Ok(value), Ok(10)])).unwrap();
            assert_eq!(clock.read(), Err(ClockError::CounterUnavailable));
            assert_eq!(clock.read(), Err(ClockError::CounterUnavailable));
            assert_eq!(clock.source.counter_calls, 1);
        }
    }
    #[test]
    fn bool_failure_never_returns_previous_and_never_retries() {
        let mut clock = Clock::open(fake(Ok(1), &[Ok(10), Err(()), Ok(11)])).unwrap();
        assert_eq!(clock.read().unwrap().ticks, 10);
        assert_eq!(clock.read(), Err(ClockError::CounterUnavailable));
        assert_eq!(clock.read(), Err(ClockError::CounterUnavailable));
        assert_eq!(clock.source.counter_calls, 2);
    }
    #[test]
    fn backwards_counter_is_terminal_without_replacing_last() {
        let mut clock = Clock::open(fake(Ok(1), &[Ok(10), Ok(9), Ok(11)])).unwrap();
        assert_eq!(clock.read().unwrap().ticks, 10);
        assert_eq!(clock.read(), Err(ClockError::CounterRegressed));
        assert_eq!(clock.read(), Err(ClockError::CounterRegressed));
        assert_eq!(clock.previous, Some(10));
        assert_eq!(clock.source.counter_calls, 2);
    }
    #[test]
    fn independent_readers_do_not_share_high_water_or_fault() {
        let mut a = Clock::open(fake(Ok(1), &[Ok(100), Ok(99)])).unwrap();
        let mut b = Clock::open(fake(Ok(1), &[Ok(0), Ok(1)])).unwrap();
        assert_eq!(a.read().unwrap().ticks, 100);
        assert_eq!(b.read().unwrap().ticks, 0);
        assert_eq!(a.read(), Err(ClockError::CounterRegressed));
        assert_eq!(b.read().unwrap().ticks, 1);
    }
}
