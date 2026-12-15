using System;
using UnityEditor;
using UnityEngine;

namespace Rice.AI.Codedb.Editor
{
    // The view contains no backend policy; all enabled states come from the
    // presenter snapshot and all commands remain explicit user actions.
    internal static class AICodedbProductBackendView
    {
        internal static string Draw(AICodedbProductBackendPresenter presenter)
        {
            EditorGUILayout.LabelField("Project backend", presenter.StateLabel);
            var snapshot = presenter.Snapshot;
            if (snapshot == null)
            {
                EditorGUILayout.HelpBox("CodeDB backend status is unavailable. Reopen the window after the Editor API is ready.", MessageType.Warning);
                return null;
            }
            if (!snapshot.IsConfigured || String.Equals(snapshot.State, "NotConfigured", StringComparison.Ordinal))
                EditorGUILayout.HelpBox("Configure CodeDB for this project before starting the backend.", MessageType.Info);
            if (snapshot.IsRevoked)
                EditorGUILayout.HelpBox("This Editor session is no longer available. The previous backend was not recovered.", MessageType.Warning);
            if (!String.IsNullOrEmpty(presenter.CompilationMessage))
                EditorGUILayout.HelpBox(presenter.CompilationMessage,
                    snapshot.CompilationState == "Blocked" || snapshot.CompilationState == "CompileFailed" ? MessageType.Warning : MessageType.Info);
            if (!String.IsNullOrEmpty(snapshot.CompilationFailureCode))
                EditorGUILayout.LabelField("Compilation transition", snapshot.CompilationFailureCode);
            if (!String.IsNullOrEmpty(presenter.CommandFailure))
                EditorGUILayout.HelpBox("Backend action failed: " + presenter.CommandFailure, MessageType.Error);
            if (!String.IsNullOrEmpty(snapshot.FailureCode))
                EditorGUILayout.LabelField("Backend error", snapshot.FailureCode);
            if (!String.IsNullOrEmpty(snapshot.CleanupFailureCode))
                EditorGUILayout.LabelField("Stop confirmation", snapshot.CleanupFailureCode);

            var clicked = DrawButton("Configure", !presenter.CanConfigure);
            if (clicked) return "configure";
            clicked = DrawButton("Start", !presenter.CanStart);
            if (clicked) return "start";
            clicked = DrawButton("Stop", !presenter.CanStop);
            if (clicked) return "stop";
            clicked = DrawButton("Restart", !presenter.CanRestart);
            if (clicked) return "restart";

            if (presenter.CanFind)
            {
                EditorGUILayout.Space();
                presenter.QueryText = EditorGUILayout.TextField("File name or path", presenter.QueryText ?? "");
                clicked = DrawButton("Find", !presenter.CanFind);
                if (clicked) return "find";
                if (presenter.QueryBusy) EditorGUILayout.LabelField("Search", "Searching...");
                if (!String.IsNullOrEmpty(presenter.QueryFailure))
                    EditorGUILayout.HelpBox("Search failed: " + presenter.QueryFailure, MessageType.Error);
                DrawResult(presenter);
            }
            if (presenter.CanTextSearch || presenter.TextSearchBusy || presenter.TextSearchResult != null || !String.IsNullOrEmpty(presenter.TextSearchFailure))
            {
                EditorGUILayout.Space();
                EditorGUILayout.LabelField("Content search", "Literal indexed text; select an exact reported path to bind Read.");
                presenter.TextSearchText = EditorGUILayout.TextField("Text", presenter.TextSearchText ?? "");
                clicked = DrawButton("Search content", !presenter.CanTextSearch);
                if (clicked) return "text-search";
                if (presenter.TextSearchBusy) EditorGUILayout.LabelField("Content search", "Searching...");
                if (!String.IsNullOrEmpty(presenter.TextSearchFailure))
                    EditorGUILayout.HelpBox("Content search failed: " + presenter.TextSearchFailure, MessageType.Error);
                DrawTextSearchResult(presenter);
            }
            if (presenter.CanRead || presenter.ReadBusy || presenter.ReadResult != null || !String.IsNullOrEmpty(presenter.ReadFailure))
            {
                EditorGUILayout.Space();
                EditorGUILayout.LabelField("File read", "Copy the exact project-relative path from Find.");
                presenter.ReadPath = EditorGUILayout.TextField("Path", presenter.ReadPath);
                presenter.ReadStartLine = EditorGUILayout.IntField("Start line", presenter.ReadStartLine);
                presenter.ReadEndLine = EditorGUILayout.IntField("End line", presenter.ReadEndLine);
                clicked = DrawButton("Read", !presenter.CanRead);
                if (clicked) return "read";
                if (presenter.ReadBusy) EditorGUILayout.LabelField("Read", "Reading...");
                if (!String.IsNullOrEmpty(presenter.ReadFailure))
                    EditorGUILayout.HelpBox("Read failed: " + presenter.ReadFailure, MessageType.Error);
                DrawReadResult(presenter);
            }
            return null;
        }

        static bool DrawButton(string label, bool disabled)
        {
            EditorGUI.BeginDisabledGroup(disabled);
            var clicked = GUILayout.Button(label);
            EditorGUI.EndDisabledGroup();
            return clicked;
        }

        static void DrawResult(AICodedbProductBackendPresenter presenter)
        {
            var result = presenter.QueryResult;
            if (result == null || presenter.QueryBusy) return;
            var text = AICodedbProductBackendPresenter.FormatResultField(result, "text");
            var route = AICodedbProductBackendPresenter.FormatResultField(result, "route");
            var completeness = AICodedbProductBackendPresenter.FormatResultField(result, "completeness");
            var refs = AICodedbProductBackendPresenter.FormatResultField(result, "source_refs");
            EditorGUILayout.LabelField("Route", route);
            EditorGUILayout.LabelField("Result", String.IsNullOrEmpty(text) ? "No matching files." : text);
            EditorGUILayout.LabelField("Completeness", completeness);
            EditorGUILayout.LabelField("Source refs", refs);
            if (String.Equals(completeness, "Unknown", StringComparison.OrdinalIgnoreCase))
                EditorGUILayout.HelpBox("Search scope completeness is not confirmed.", MessageType.Info);

            var find = presenter.QueryFind;
            if (find == null || find.Hits.Count == 0)
            {
                if (!String.IsNullOrEmpty(text))
                    EditorGUILayout.LabelField("Selectable paths", "No strict [HIT] paths found.");
                return;
            }

            EditorGUILayout.LabelField("Selectable paths", find.Hits.Count.ToString());
            for (var index = 0; index < find.Hits.Count; index++)
            {
                var hit = find.Hits[index];
                if (GUILayout.Button(hit.Path))
                    presenter.SelectFindHit(index);
                if (GUILayout.Button("Copy path: " + hit.Path))
                    EditorGUIUtility.systemCopyBuffer = hit.Path;
                if (hit.StartLine.HasValue || !String.IsNullOrEmpty(hit.Lanes))
                {
                    var metadata = hit.Location;
                    if (!String.IsNullOrEmpty(hit.Lanes))
                        metadata += " [" + hit.Lanes + "]";
                    EditorGUILayout.LabelField("Hit detail", metadata);
                }
            }
        }

        static void DrawReadResult(AICodedbProductBackendPresenter presenter)
        {
            var result = presenter.ReadResult;
            if (result == null || presenter.ReadBusy) return;
            var path = presenter.ReadPath;
            var range = presenter.ReadStartLine + "-" + presenter.ReadEndLine;
            var text = AICodedbProductBackendPresenter.FormatResultField(result, "text");
            var completeness = AICodedbProductBackendPresenter.FormatResultField(result, "completeness");
            EditorGUILayout.LabelField("Read binding", path + " [" + range + "]");
            EditorGUILayout.BeginScrollView(Vector2.zero, GUILayout.Height(160));
            EditorGUILayout.SelectableLabel(text ?? "");
            EditorGUILayout.EndScrollView();
            EditorGUILayout.LabelField("Completeness", completeness);
            if (String.Equals(completeness, "Unknown", StringComparison.OrdinalIgnoreCase))
                EditorGUILayout.HelpBox("Read content may come from the index and is not confirmed as a current disk snapshot.", MessageType.Info);
        }

        static void DrawTextSearchResult(AICodedbProductBackendPresenter presenter)
        {
            var result = presenter.TextSearchResult;
            if (result == null || presenter.TextSearchBusy) return;
            EditorGUILayout.LabelField("Route", "query.text_search");
            EditorGUILayout.LabelField("Completeness", result.Completeness);
            EditorGUILayout.LabelField("Source refs", result.SourceRefs);
            EditorGUILayout.BeginScrollView(Vector2.zero, GUILayout.Height(160));
            EditorGUILayout.SelectableLabel(result.Text ?? "");
            EditorGUILayout.EndScrollView();
            if (result.Hits.Count == 0)
            {
                EditorGUILayout.LabelField("Selectable paths", "No unambiguous file headings found.");
                return;
            }
            EditorGUILayout.LabelField("Selectable paths", result.Hits.Count.ToString());
            for (var index = 0; index < result.Hits.Count && index < 50; index++)
            {
                var hit = result.Hits[index];
                if (GUILayout.Button(hit.Path)) presenter.SelectTextSearchHit(index);
                if (GUILayout.Button("Copy path: " + hit.Path)) EditorGUIUtility.systemCopyBuffer = hit.Path;
            }
            if (String.Equals(result.Completeness, "Unknown", StringComparison.OrdinalIgnoreCase))
                EditorGUILayout.HelpBox("Search scope completeness is not confirmed.", MessageType.Info);
        }
    }
}
