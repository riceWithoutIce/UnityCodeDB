using System;
using System.Collections.Generic;
using System.IO;

namespace Rice.AI.Codedb.Editor
{
    /// <summary>
    /// Owns one Editor startup handoff for one authority tenure.
    /// It accepts already-owned streams and identity data; it never discovers,
    /// launches, reconnects, or replaces a backend channel.
    /// </summary>
    internal sealed class AICodedbEditorStartupHandoff : IDisposable
    {
        private readonly object gate = new object();
        private AICodedbEditorStartup startup;
        private bool issued;
        private bool closed;

        internal bool Issued
        {
            get { lock (gate) return issued; }
        }

        internal bool Closed
        {
            get { lock (gate) return closed; }
        }

        /// <summary>
        /// Consumes exactly one already-created inherited channel. The caller
        /// remains responsible for supplying the same-tenure identity, secret,
        /// schema directory and original deadline.
        /// </summary>
        internal AICodedbEditorStartup Issue(
            Stream backendOutput,
            Stream backendInput,
            string secret,
            string projectIdentity,
            Dictionary<string, object> binding,
            string schemaDirectory,
            int originalTimeoutMs,
            string expectedPrincipal = null)
        {
            lock (gate)
            {
                if (closed)
                    throw new InvalidOperationException("EDITOR_STARTUP_HANDOFF_CLOSED");
                if (issued)
                    throw new InvalidOperationException("EDITOR_STARTUP_HANDOFF_REPEATED");
                issued = true;
            }

            AICodedbEditorStartup created = null;
            try
            {
                created = new AICodedbEditorStartup(
                    backendOutput,
                    backendInput,
                    secret,
                    projectIdentity,
                    binding,
                    schemaDirectory,
                    originalTimeoutMs, expectedPrincipal);

                lock (gate)
                {
                    if (closed)
                    {
                        throw new InvalidOperationException("EDITOR_STARTUP_HANDOFF_CLOSED");
                    }

                    startup = created;
                    return created;
                }
            }
            catch
            {
                // The handoff remains consumed. A failed construction must not
                // cause the caller to obtain a replacement channel or lease.
                if (created != null)
                {
                    try { created.Dispose(); } catch { }
                }
                else
                {
                    try { if (backendOutput != null) backendOutput.Dispose(); } catch { }
                    try
                    {
                        if (backendInput != null && !ReferenceEquals(backendOutput, backendInput)) backendInput.Dispose();
                    }
                    catch { }
                }
                throw;
            }
        }

        public void Dispose()
        {
            AICodedbEditorStartup owned;
            lock (gate)
            {
                if (closed)
                    return;
                closed = true;
                owned = startup;
                startup = null;
            }

            if (owned != null)
                owned.Dispose();
        }
    }
}
