using System;
using System.Threading.Tasks;
using UnityEditor;
using UnityEngine;

namespace Rice.AI.Codedb.Editor
{
    // Product entry UI. Runtime owns the only backend access implementation;
    // this window only observes it and dispatches explicit user commands.
    internal sealed class AICodedbProjectBackendControlWindow : EditorWindow
    {
        AICodedbProductBackendPresenter presenter;
        string accessFailure;

        [MenuItem("Window/CodeDB/Backend Control", false, 2101)]
        internal static void Open()
        { GetWindow<AICodedbProjectBackendControlWindow>(false, "CodeDB Backend Control").Show(); }

        void OnEnable()
        {
            try
            {
                presenter = new AICodedbProductBackendPresenter(AICodedbProductBackendAccess.Current);
                presenter.Refresh();
                accessFailure = null;
            }
            catch (Exception error)
            {
                presenter = null;
                accessFailure = Code(error);
            }
        }

        void OnDisable()
        {
            // Closing the window must not stop or retire the backend.
            if (presenter != null) presenter.Dispose();
            presenter = null;
        }

        void OnInspectorUpdate() { Repaint(); }

        void OnGUI()
        {
            if (presenter == null)
            {
                EditorGUILayout.LabelField("Project backend", "Unavailable");
                EditorGUILayout.HelpBox("CodeDB backend access is unavailable: " + (accessFailure ?? "BACKEND_UNAVAILABLE"), MessageType.Warning);
                return;
            }
            presenter.Refresh();
            var action = AICodedbProductBackendView.Draw(presenter);
            switch (action)
            {
                case "configure": Observe(presenter.ConfigureAsync()); break;
                case "start": Observe(presenter.StartAsync()); break;
                case "stop": Observe(presenter.StopAsync()); break;
                case "restart": Observe(presenter.RestartAsync()); break;
                case "find": Observe(presenter.FindAsync(presenter.QueryText)); break;
                case "read": Observe(presenter.ReadAsync()); break;
                case "text-search": Observe(presenter.TextSearchAsync(presenter.TextSearchText)); break;
            }
        }

        void Observe(Task operation)
        {
            if (operation == null) return;
            ObserveCore(operation);
        }

        async void ObserveCore(Task operation)
        {
            try { await operation; }
            catch (Exception error) { accessFailure = Code(error); }
            finally { EditorApplication.delayCall += Repaint; }
        }

        static string Code(Exception error)
        {
            var contract = error as SessionContractException;
            return contract == null ? "BACKEND_UNAVAILABLE" : contract.Code;
        }
    }
}
