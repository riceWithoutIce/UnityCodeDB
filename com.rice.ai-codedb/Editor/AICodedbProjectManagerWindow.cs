using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using UnityEditor;
using UnityEngine;

namespace Rice.AI.Codedb.Editor
{
    // Independent product observer. Opening this window cannot start a backend,
    // renew Editor eligibility, select another identity or recover a lost owner.
    internal sealed class AICodedbProjectManagerWindow : EditorWindow
    {
        AICodedbManagerObservation observation;

        [MenuItem("Window/CodeDB/Project Observer", false, 2100)]
        internal static void Open()
        { GetWindow<AICodedbProjectManagerWindow>(false, "CodeDB Project Observer").Show(); }
        void OnEnable()
        {
            if (observation != null) return;
            observation = new AICodedbManagerObservation(AICodedbEditorBackendOwner.FindCurrentProjectOwner(
                Path.GetDirectoryName(Application.dataPath)));
            EditorApplication.update += OnEditorUpdate;
        }
        void OnDisable()
        {
            EditorApplication.update -= OnEditorUpdate;
            var original = observation; observation = null;
            if (original != null) RetainClose(original);
        }
        static async void RetainClose(AICodedbManagerObservation original)
        { try { await original.Close().ConfigureAwait(false); } catch { /* Original owner retains all unsettled resources. */ } }
        void OnEditorUpdate()
        { if (observation != null && observation.Tick()) Repaint(); }
        void OnGUI()
        {
            var current = observation;
            if (current == null) return;
            EditorGUILayout.LabelField("Observation connection", current.State);
            if (current.State == "NotConnected")
                EditorGUILayout.HelpBox("No current CodeDB owner is attached to this Editor. Open this observer after the project session has started.", MessageType.Info);
            var code = current.FailureCode;
            if (!String.IsNullOrEmpty(code)) EditorGUILayout.LabelField("Observation error", code);
            var snapshot = current.Snapshot;
            if (snapshot != null)
            {
                EditorGUILayout.LabelField("Last observed backend", Field(snapshot, "backend", "state"));
                EditorGUILayout.LabelField("Last observed readiness", Field(snapshot, "observation", "state"));
                EditorGUILayout.LabelField("Editor eligibility", Field(snapshot, "editor", "service_eligibility"));
                EditorGUILayout.LabelField("Query capability", Field(snapshot, "capabilities", "query", "state"));
                EditorGUILayout.LabelField("Snapshot revision", Field(snapshot, "snapshot_revision"));
                EditorGUILayout.LabelField("Published at", Field(snapshot, "snapshot_published_at"));
            }
            EditorGUI.BeginDisabledGroup(!current.CanRefresh);
            if (GUILayout.Button("Read current snapshot")) { current.Refresh(); Repaint(); }
            EditorGUI.EndDisabledGroup();
        }
        static string Field(Dictionary<string, object> document, params string[] path)
        {
            object value = document;
            foreach (var name in path)
            {
                var map = value as Dictionary<string, object>;
                if (map == null || !map.TryGetValue(name, out value)) return "Unavailable";
            }
            return Convert.ToString(value, CultureInfo.InvariantCulture);
        }
    }
}
