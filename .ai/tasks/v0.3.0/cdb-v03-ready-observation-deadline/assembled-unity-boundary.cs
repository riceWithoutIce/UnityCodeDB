// Test-host boundary only. Compile unchanged actual Editor consumers in one
// assembly; suppress native Unity initialization, never imitate their logic.
namespace UnityEngine
{
    public static class Application
    {
        public static bool isBatchMode => true;
        public static bool isPlaying => false;
        public static string dataPath => System.IO.Path.Combine(System.Environment.GetEnvironmentVariable("CODEDB_ASSEMBLED_PROJECT"), "Assets");
        public static RuntimePlatform platform => RuntimePlatform.WindowsEditor;
    }
}
