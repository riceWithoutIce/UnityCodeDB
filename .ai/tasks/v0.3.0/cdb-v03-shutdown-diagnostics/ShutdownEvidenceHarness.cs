using System;
using System.IO;
using System.Threading;
using Rice.AI.Codedb.Editor;

internal static class ShutdownEvidenceHarness
{
    private static int Main()
    {
        var root = Path.Combine(Path.GetTempPath(), "cdb-shutdown-evidence-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        var gate = new ManualResetEventSlim(false);
        var writes = 0;
        string path = null;
        var evidence = new AICodedbShutdownEvidence(root, "project", "session", 7, "ticks", "0.3", "poc.46",
            (file, text) => { path = file; Interlocked.Increment(ref writes); gate.Wait(5000); Directory.CreateDirectory(Path.GetDirectoryName(file)); File.AppendAllText(file, text); });
        var started = DateTime.UtcNow;
        for (var i = 0; i < 5; i++) evidence.Enqueue("stage" + i, "begin", "safe");
        var admissionMilliseconds = (DateTime.UtcNow - started).TotalMilliseconds;
        if (admissionMilliseconds > 250) throw new Exception("Admission blocked on sink.");
        gate.Set();
        var deadline = DateTime.UtcNow.AddSeconds(5);
        while (evidence.Written < 5 && DateTime.UtcNow < deadline) Thread.Sleep(10);
        if (evidence.Written != 5 || writes == 0 || !File.Exists(path)) throw new Exception("Records were not drained.");
        for (var i = 0; i < 200; i++) evidence.Enqueue("cap", "begin", "bounded");
        Thread.Sleep(250);
        if (evidence.Written > AICodedbShutdownEvidence.MaximumRecords) throw new Exception("Record cap exceeded.");
        var failed = new AICodedbShutdownEvidence(root, "project", "failure", 7, "ticks", "0.3", "poc.46",
            (file, text) => throw new IOException("synthetic sink failure"));
        failed.Enqueue("failure", "begin");
        var failDeadline = DateTime.UtcNow.AddSeconds(5);
        while (!failed.Failed && DateTime.UtcNow < failDeadline) Thread.Sleep(10);
        if (!failed.Failed) throw new Exception("Sink failure was not contained.");
        Directory.Delete(root, true);
        Console.WriteLine("PASS admission_nonblocking cap_enforced sink_failure_contained");
        return 0;
    }
}
