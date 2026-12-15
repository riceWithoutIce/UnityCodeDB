using System;
using System.Collections.Generic;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;

namespace Rice.AI.Codedb.Editor
{
    // Only the inherited startup owner consumes this offer. It is not a public
    // credential discovery endpoint, saved lease or readiness receipt.
    internal static class AICodedbEditorRoleDelivery
    {
        internal static Dictionary<string, object> Read(byte[] raw, string projectRoot, string projectIdentity,
            Dictionary<string, object> binding, AICodedbSessionClient.Policy policy, string schemas)
        {
            var offer = AICodedbSessionContract.ParseBytes(raw, 8188);
            if (!raw.SequenceEqual(Encoding.UTF8.GetBytes(AICodedbSessionClient.Canonical(offer)))) throw Error("INCOMPATIBLE_SCHEMA");
            var keys = new[] { "schema", "project_identity", "binding", "secret", "endpoint", "capability", "viewer_capability" };
            var hasMcp = offer.ContainsKey("mcp_capability");
            if (offer.Count != keys.Length + (hasMcp ? 1 : 0) || keys.Any(key => !offer.ContainsKey(key))
                || !Equals(offer["schema"], hasMcp ? "codedb-editor-channel/v4" : "codedb-editor-channel/v3")) throw Error("INCOMPATIBLE_SCHEMA");
            if (!Equals(offer["project_identity"], projectIdentity)
                || AICodedbSessionClient.Canonical(offer["binding"]) != AICodedbSessionClient.Canonical(binding)
                || !(offer["secret"] is string) || !Regex.IsMatch((string)offer["secret"], "\\A[0-9a-f]{64}\\z", RegexOptions.CultureInvariant))
                throw Error("BINDING_CONFLICT");
            var endpoint = AICodedbSessionConnection.Object(offer["endpoint"]);
            var editor = AICodedbSessionConnection.Object(offer["capability"]);
            var viewer = AICodedbSessionConnection.Object(offer["viewer_capability"]);
            AICodedbSessionConnection.ValidateDelivery(projectRoot, endpoint, editor, binding, "Editor", policy, schemas);
            AICodedbSessionConnection.ValidateDelivery(projectRoot, endpoint, viewer, binding, "Viewer", policy, schemas);
            if (Equals(editor["credential_id"], viewer["credential_id"]) || Equals(editor["secret"], viewer["secret"]))
                throw Error("HOST_SCHEMA_INVALID");
            if (hasMcp)
            {
                var mcp = AICodedbSessionConnection.Object(offer["mcp_capability"]);
                AICodedbSessionConnection.ValidateDelivery(projectRoot, endpoint, mcp, binding, "MCP", policy, schemas);
                if (new[] { editor, viewer }.Any(role =>
                    Equals(role["credential_id"], mcp["credential_id"]) || Equals(role["secret"], mcp["secret"])))
                    throw Error("HOST_SCHEMA_INVALID");
            }
            return offer;
        }
        static SessionContractException Error(string code)
        { return new SessionContractException(code, "Original private role delivery rejected."); }
    }
}
