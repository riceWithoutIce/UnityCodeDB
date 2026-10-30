"""Generate design-only JSON artifacts in this task directory; no runtime inputs."""
import copy
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent
MAX = 9007199254740991


def obj(properties, **extra):
    return dict(type="object", properties=properties, required=list(properties),
                additionalProperties=False, **extra)


def ref(name):
    return {"$ref": "#/$defs/" + name}


def nullable(value):
    return {"anyOf": [value, {"type": "null"}]}


def fixed(**properties):
    return {"properties": {k: {"const": v} for k, v in properties.items()}}


def state_rule(state, properties):
    return {"if": fixed(state=state), "then": {"properties": properties}}


defs = {
    "revision": {"type": "integer", "minimum": 1, "maximum": MAX},
    "id": {"type": "string", "pattern": "^[0-9a-f]{32}$"},
    "hash": {"type": "string", "pattern": "^[0-9a-f]{64}$"},
    "project_identity": {"type": "string", "pattern": "^sha256:[0-9a-f]{64}$"},
    "time": {"type": "string", "maxLength": 64, "format": "date-time",
             "pattern": "^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\\.[0-9]+)?Z$"},
    "reason": {"type": "string", "minLength": 1, "maxLength": 256,
               "pattern": "^[^\\u0000-\\u001f\\u007f-\\u009f]+$"},
}
# Frozen identity refinements follow the intersection of existing execution/control gates.
defs["binding"] = obj({
    "control_contract_id": {"type": "string", "pattern": "^[A-Za-z0-9._-]{1,64}$"},
    "control_contract_version": {"type": "integer", "minimum": 1, "maximum": 2147483647},
    "control_contract_sha256": ref("hash"), "runtime_contract_sha256": ref("hash"),
    "instance_id": ref("id"),
    "generation_id": {"type": "string", "maxLength": 64, "pattern": "^poc\\.[1-9][0-9]*$"},
    "activation_epoch": ref("id"),
    "lifecycle_id": {"type": "string", "pattern": "^[A-Za-z0-9._-]{1,128}$"},
    "owner_epoch": ref("id"),
})
defs["control_root"] = obj({
    "project_root": {"type": "string", "minLength": 1, "maxLength": 4096},
    "authority_relative_path": {"const": "AIWork/.runtime/codedb/control/supervisor"},
})
defs["backend"] = obj({
    "state": {"enum": ["Starting", "Running", "Degraded", "Draining", "Stopped", "Faulted"]},
    "observed_at": ref("time"), "reason": ref("reason"), "source_revision": ref("revision"),
})
defs["editor"] = obj({
    "service_eligibility": {"enum": ["Online", "Offline", "Unknown"]},
    "last_lease_observed_at": nullable(ref("time")), "source_revision": ref("revision"),
})
defs["observation"] = obj({
    "state": {"enum": ["None", "Checking", "Ready", "Unconfirmed", "Stale"]},
    "operation_id": nullable(ref("id")),
    "accepted_evidence_observed_at": nullable(ref("time")),
    "result_revision": nullable(ref("revision")), "reason": ref("reason"),
    "source_revision": nullable(ref("revision")),
}, allOf=[
    {"if": fixed(accepted_evidence_observed_at=None),
     "then": fixed(result_revision=None),
     "else": {"properties": {"result_revision": ref("revision")}}},
    state_rule("Ready", {"accepted_evidence_observed_at": ref("time"),
                         "result_revision": ref("revision"), "source_revision": ref("revision")}),
])
null = {"type": "null"}
defs["refresh"] = obj({
    "state": {"enum": ["Idle", "Queued", "Running", "Failed"]},
    "operation_id": nullable(ref("id")), "started_at": nullable(ref("time")),
    "deadline_at": nullable(ref("time")), "completed_at": nullable(ref("time")),
    "failure": nullable(ref("reason")), "source_revision": ref("revision"),
}, allOf=[
    state_rule("Idle", {"failure": null}),
    {"if": {"allOf": [fixed(state="Idle"), fixed(operation_id=None)]},
     "then": fixed(started_at=None, deadline_at=None, completed_at=None, failure=None)},
    {"if": {"allOf": [fixed(state="Idle"), {"properties": {"operation_id": ref("id")}}]},
     "then": {"properties": {"started_at": ref("time"), "deadline_at": ref("time"),
                              "completed_at": ref("time")}}},
    state_rule("Queued", {"operation_id": ref("id"), "deadline_at": ref("time"),
                          "started_at": null, "completed_at": null, "failure": null}),
    state_rule("Running", {"operation_id": ref("id"), "deadline_at": ref("time"),
                           "started_at": ref("time"), "completed_at": null, "failure": null}),
    state_rule("Failed", {"operation_id": ref("id"), "deadline_at": ref("time"),
                          "completed_at": ref("time"), "failure": ref("reason")}),
])
defs["capability"] = obj({
    "state": {"enum": ["Available", "Starting", "Blocked", "Offline", "Stale"]},
    "reason": ref("reason"), "revision": nullable(ref("revision")),
}, allOf=[{"if": fixed(revision=None), "then": {"properties": {
    "state": {"enum": ["Blocked", "Offline", "Stale"]}}}}])
defs["capabilities"] = obj({k: ref("capability") for k in
                            ["query", "refresh", "install", "repair", "upgrade", "uninstall"]})
defs["snapshot"] = obj({
    "schema_version": {"type": "integer", "const": 1}, "kind": {"const": "codedb_snapshot"},
    "project_identity": ref("project_identity"), "control_root": ref("control_root"),
    "binding": ref("binding"), "snapshot_revision": ref("revision"),
    "snapshot_published_at": ref("time"), "backend": ref("backend"), "editor": ref("editor"),
    "observation": ref("observation"), "refresh": ref("refresh"), "capabilities": ref("capabilities"),
})
codes = ["INCOMPATIBLE_SCHEMA", "SNAPSHOT_UNAVAILABLE", "STARTING", "EDITOR_OFFLINE",
         "BACKEND_UNAVAILABLE", "AUTHORITY_RETIRING", "BINDING_CONFLICT",
         "OWNER_EPOCH_INVALIDATED", "BUSY", "RESPONSE_TOO_LARGE"]
defs["error"] = obj({
    "schema_version": {"type": "integer", "const": 1}, "kind": {"const": "codedb_error"},
    "code": {"enum": codes}, "reason": ref("reason"),
    "project_identity": nullable(ref("project_identity")), "binding": nullable(ref("binding")),
    "current_snapshot_revision": nullable(ref("revision")), "operation_id": nullable(ref("id")),
    "retry_after_ms": nullable({"type": "integer", "minimum": 0, "maximum": 900000}),
})
schema = {"$schema": "https://json-schema.org/draft/2020-12/schema",
          "title": "CodeDB snapshot wire DESIGN DRAFT - not a runtime contract",
          "$comment": "Pending refinements and non-schema checks are listed in SNAPSHOT-CONTRACT-DRAFT.md.",
          "oneOf": [ref("snapshot"), ref("error")], "$defs": defs}


def absolute_pattern_end(node):
    # In ECMA regex, $ can match before a final line terminator. Require true end.
    if isinstance(node, dict):
        if isinstance(node.get("pattern"), str) and node["pattern"].endswith("$"):
            node["pattern"] += "(?![\\s\\S])"
        for value in node.values():
            absolute_pattern_end(value)
    elif isinstance(node, list):
        for value in node:
            absolute_pattern_end(value)


absolute_pattern_end(schema)

base = {
    "schema_version": 1, "kind": "codedb_snapshot", "project_identity": "sha256:" + "a" * 64,
    "control_root": {"project_root": "G:/DesignFixtures/Project",
                     "authority_relative_path": "AIWork/.runtime/codedb/control/supervisor"},
    "binding": {"control_contract_id": "v0.3-control", "control_contract_version": 2,
                "control_contract_sha256": "b" * 64, "runtime_contract_sha256": "c" * 64,
                "instance_id": "1" * 32, "generation_id": "poc.52", "activation_epoch": "2" * 32,
                "lifecycle_id": "fixture-lifecycle", "owner_epoch": "3" * 32},
    "snapshot_revision": 1, "snapshot_published_at": "2026-10-29T10:00:00.000Z",
    "backend": {"state": "Starting", "observed_at": "2026-10-29T09:59:59.000Z",
                "reason": "A real admitted backend startup is in progress.", "source_revision": 1},
    "editor": {"service_eligibility": "Online", "last_lease_observed_at": "2026-10-29T09:59:59.000Z",
               "source_revision": 1},
    "observation": {"state": "None", "operation_id": None, "accepted_evidence_observed_at": None,
                    "result_revision": None, "reason": "No observation fact has been accepted.",
                    "source_revision": None},
    "refresh": {"state": "Idle", "operation_id": None, "started_at": None, "deadline_at": None,
                "completed_at": None, "failure": None, "source_revision": 1},
    "capabilities": {k: {"state": "Blocked", "reason": "No applicable owner result.", "revision": None}
                     for k in ["query", "refresh", "install", "repair", "upgrade", "uninstall"]},
}
cases = []


def case(name, message, valid=True, why=""):
    cases.append(dict(name=name, schema_valid=valid, note=why, message=copy.deepcopy(message)))


case("no_sources_or_preflight", base, why="Synthetic identity; no filesystem or runtime claim.")
queued = copy.deepcopy(base)
queued["observation"].update(state="Checking", operation_id="4" * 32)
queued["refresh"].update(state="Queued", operation_id="4" * 32,
                         deadline_at="2026-10-29T10:00:15.000Z", source_revision=2)
case("queued_with_no_start", queued)
failed = copy.deepcopy(queued)
failed["observation"].update(state="Unconfirmed", reason="Check expired before execution.")
failed["refresh"].update(state="Failed", completed_at="2026-10-29T10:00:15.000Z",
                        failure="Check expired before execution.", source_revision=3)
failed["snapshot_published_at"] = "2026-10-29T10:00:15.000Z"
case("queued_failure_no_fake_start", failed)
ready_failed = copy.deepcopy(failed)
ready_failed["backend"].update(state="Running", reason="Accepted Coordinator running fact.", source_revision=3)
ready_failed["observation"].update(state="Ready", accepted_evidence_observed_at="2026-10-29T10:00:00.000Z",
                                   result_revision=7, source_revision=8,
                                   reason="Accepted evidence remains valid; refresh failed.")
ready_failed["capabilities"]["query"].update(state="Available", reason="Query service is available.", revision=5)
case("refresh_failed_with_valid_evidence", ready_failed)
success = copy.deepcopy(queued)
success["refresh"].update(state="Idle", started_at="2026-10-29T10:00:01.000Z",
                         completed_at="2026-10-29T10:00:02.000Z", source_revision=4)
success["snapshot_published_at"] = "2026-10-29T10:00:02.000Z"
case("idle_keeps_real_completion", success)
error = {"schema_version": 1, "kind": "codedb_error", "code": "SNAPSHOT_UNAVAILABLE",
         "reason": "No current authority snapshot is verified.", "project_identity": None,
         "binding": None, "current_snapshot_revision": None, "operation_id": None, "retry_after_ms": None}
case("unverified_error", error)
bad = copy.deepcopy(base); bad["legacy_ready"] = True
case("unknown_top_level", bad, False)
bad = copy.deepcopy(base); del bad["editor"]["source_revision"]
case("missing_nested_field", bad, False)
bad = copy.deepcopy(base); bad["binding"] = None
case("snapshot_binding_null", bad, False)
bad = copy.deepcopy(base); bad["capabilities"]["query"]["state"] = "Available"
case("available_without_owner_revision", bad, False)
bad = copy.deepcopy(base); bad["observation"]["result_revision"] = 7
case("unpaired_evidence", bad, False)
bad = copy.deepcopy(queued); bad["refresh"]["deadline_at"] = None
case("queued_without_deadline", bad, False)
bad = copy.deepcopy(failed); bad["refresh"]["failure"] = None
case("failed_without_failure", bad, False)
bad = copy.deepcopy(base); bad["backend"]["state"] = "Unconfirmed"
case("mixed_backend_observation_state", bad, False)
bad = copy.deepcopy(base); bad["backend"]["source_revision"] = "1"
case("string_revision", bad, False)
bad = copy.deepcopy(base); bad["snapshot_revision"] = MAX + 1
case("unsafe_revision", bad, False)
bad = copy.deepcopy(base); bad["backend"]["reason"] = "x" * 257
case("reason_over_limit", bad, False)
bad = copy.deepcopy(error); bad["code"] = "TIMEOUT"
case("unknown_error_code", bad, False)
bad = copy.deepcopy(base); bad["binding"]["generation_id"] = "other-generation"
case("generation_outside_existing_gate", bad, False,
     "Exercises frozen design identity refinement; runtime implementation is unchanged.")

for filename, document in [("snapshot-wire.schema.draft.json", schema),
                           ("snapshot-wire.examples.json", {
                               "status": "DESIGN_ONLY_SYNTHETIC_EXAMPLES", "cases": cases})]:
    (ROOT / filename).write_text(json.dumps(document, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
print(json.dumps({"design_artifacts_written": 2, "example_count": len(cases)}))
