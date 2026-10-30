"""Generate task-local design schemas and synthetic examples; never reads runtime state."""
import copy
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent


def obj(properties, **extra):
    return dict(type="object", properties=properties, required=list(properties),
                additionalProperties=False, **extra)


def ref(name):
    return {"$ref": "#/$defs/" + name}


def nullable(value):
    return {"anyOf": [value, {"type": "null"}]}


def fixed(**values):
    return {"properties": {k: {"const": v} for k, v in values.items()}}


def rule(condition, consequence):
    return {"if": condition, "then": consequence}


def enumeration(values):
    return {"enum": values.split()}


def remap(node, names):
    if isinstance(node, dict):
        return {names.get(k, k): ("#/$defs/wire_" + v[8:] if k == "$ref" else remap(v, names))
                for k, v in node.items()}
    if isinstance(node, list):
        return [names.get(v, v) if isinstance(v, str) else remap(v, names) for v in node]
    return node


def compact(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


wire = json.loads((ROOT / "snapshot-wire.schema.draft.json").read_text(encoding="utf-8"))
defs = {"wire_" + k: remap(v, {}) for k, v in wire["$defs"].items()}
ID, TIME, REV, REASON = (ref("wire_" + k) for k in ("id", "time", "revision", "reason"))
NULL = {"type": "null"}
source_kinds = enumeration("coordinator observation operation")
source_scope = [rule(fixed(source_kind="operation"), {"properties": {"operation_id": ID}},),
                rule({"properties": {"source_kind": enumeration("coordinator observation")}},
                     fixed(operation_id=None))]
defs["fact_ref"] = obj({"source_kind": source_kinds, "operation_id": nullable(ID),
                        "producer_epoch": ID, "source_revision": REV,
                        "fact_sha256": ref("wire_hash")}, allOf=source_scope)
defs["coordinator_ref"] = {"allOf": [ref("fact_ref"), fixed(source_kind="coordinator", operation_id=None)]}
defs["operation_ref"] = {"allOf": [ref("fact_ref"), fixed(source_kind="operation")]}
defs["record_ref"] = obj({
    "relative_path": {"type": "string", "minLength": 1, "maxLength": 4096,
                      "pattern": "^[^/\\\\]+(?:/[^/\\\\]+)*$(?![\\s\\S])"},
    "revision": REV, "sha256": ref("wire_hash")})
coordinator_reasons = enumeration("NONE SERVICE_STARTING SERVICE_READY SERVICE_DRAINING SERVICE_STOPPED COMPONENT_FAILED INDEX_NOT_READY ADAPTER_DISABLED")
service_reasons = {
    "Available": "SERVICE_READY", "Starting": "SERVICE_STARTING INDEX_NOT_READY",
    "Unavailable": "SERVICE_DRAINING SERVICE_STOPPED COMPONENT_FAILED INDEX_NOT_READY",
    "Disabled": "ADAPTER_DISABLED"}
defs["service_fact"] = obj({"state": {"enum": list(service_reasons)}, "reason_code": coordinator_reasons},
    allOf=[rule(fixed(state=state), {"properties": {"reason_code": enumeration(reasons)}})
           for state, reasons in service_reasons.items()])
defs["enabled_service"] = {"allOf": [ref("service_fact"), {"properties": {
    "state": enumeration("Available Starting Unavailable")}}]}
adapter_states = "disabled starting pending building watching draining stopping stopped failed restarting"
defs["coordinator_fact"] = obj({
    "schema_version": {"type": "integer", "const": 1}, "kind": {"const": "coordinator_fact"},
    "provider_state": enumeration("starting ready draining stopping stopped failed restarting exited"),
    "adapter_enabled": {"type": "boolean"}, "adapter_state": enumeration(adapter_states),
    "provider_query": ref("enabled_service"), "adapter_query": ref("service_fact"),
    "reason_code": coordinator_reasons, "detail": REASON}, allOf=[
        rule(fixed(adapter_enabled=False), {"properties": {
            "adapter_state": {"const": "disabled"}, "adapter_query": fixed(state="Disabled", reason_code="ADAPTER_DISABLED")}}),
        rule(fixed(adapter_enabled=True), {"properties": {
            "adapter_state": enumeration(adapter_states.replace("disabled ", "")), "adapter_query": ref("enabled_service")}})])
checks = ["prerequisite", "installed", "configured", "mcp_available"]
defs["integration_evidence"] = obj({"evidence_id": ID, "observed_at": TIME,
    **{k: enumeration("Passed Failed NotChecked") for k in checks},
    "coordinator_fact_ref": ref("coordinator_ref")})
negative_reasons = ["PREREQUISITE_FAILED", "INSTALLATION_UNCONFIRMED", "CONFIGURATION_UNCONFIRMED", "MCP_UNCONFIRMED"]
completion_branches = [{"properties": {"reason_code": {"const": "EVIDENCE_CONFIRMED"},
    "evidence": fixed(**{k: "Passed" for k in checks})}}]
for i, reason in enumerate(negative_reasons):
    completion_branches.append({"properties": {"reason_code": {"const": reason},
        "evidence": fixed(**{k: "Passed" for k in checks[:i]}, **{checks[i]: "Failed"})}})
defs["observation_fact"] = obj({
    "schema_version": {"type": "integer", "const": 1}, "kind": {"const": "observation_fact"},
    "check_operation_id": ID, "phase": enumeration("Running Completed Failed"),
    "evidence": nullable(ref("integration_evidence")),
    "reason_code": enumeration("NONE CHECK_RUNNING EVIDENCE_CONFIRMED PREREQUISITE_FAILED INSTALLATION_UNCONFIRMED CONFIGURATION_UNCONFIRMED MCP_UNCONFIRMED RUNTIME_UNCONFIRMED CHECK_FAILED DEADLINE_EXCEEDED CANCELLED"),
    "detail": REASON}, allOf=[
        rule(fixed(phase="Running"), fixed(evidence=None, reason_code="CHECK_RUNNING")),
        rule(fixed(phase="Failed"), {"properties": {"evidence": NULL, "reason_code": enumeration("CHECK_FAILED DEADLINE_EXCEEDED CANCELLED RUNTIME_UNCONFIRMED")}}),
        rule(fixed(phase="Completed"), {"allOf": [{"properties": {"evidence": ref("integration_evidence")}}, {"oneOf": completion_branches}]})])
operation_reasons = enumeration("NONE PREFLIGHT_ALLOWED PREFLIGHT_BLOCKED JOURNAL_STAGE_CHANGED OPERATION_COMPLETED OPERATION_FAILED AUTHORITY_DRAINING DEADLINE_EXCEEDED CANCELLED")
defs["preflight"] = obj({"state": enumeration("Allowed Blocked"), "observed_at": TIME,
                        "valid_until": TIME, "reason_code": operation_reasons}, allOf=[
    rule(fixed(state=state), fixed(reason_code="PREFLIGHT_" + state.upper())) for state in ("Allowed", "Blocked")])
defs["operation_fact"] = obj({"schema_version": {"type": "integer", "const": 1},
    "kind": {"const": "operation_fact"}, "action": enumeration("install repair upgrade uninstall"),
    "phase": enumeration("Preflight Running Completed Failed"), "preflight": nullable(ref("preflight")),
    "journal_ref": ref("record_ref"), "reason_code": operation_reasons, "detail": REASON}, allOf=[
        rule(fixed(phase="Running"), {"properties": {"preflight": {"allOf": [ref("preflight"), fixed(state="Allowed")]}}})])
defs["source_content"] = {"oneOf": [ref(k + "_fact") for k in ("coordinator", "observation", "operation")]}
identity = {"project_identity": ref("wire_project_identity"), "binding": ref("wire_binding")}
defs["source_fact"] = obj({"schema_version": {"type": "integer", "const": 1},
    "kind": {"const": "codedb_source_fact"}, **identity, "source_kind": source_kinds,
    "operation_id": nullable(ID), "producer_epoch": ID, "source_revision": REV, "observed_at": TIME,
    "fact_json": {"type": "string", "minLength": 1, "maxLength": 65536,
        "contentMediaType": "application/json", "contentSchema": ref("source_content"),
        "$comment": "contentSchema is an annotation, not automatic JSON parsing or hash validation."},
    "fact_sha256": ref("wire_hash")}, allOf=source_scope)
registration = {"schema_version": {"type": "integer", "const": 1},
    "kind": {"const": "codedb_register_producer"}, "registration_request_id": ID, "admission_id": ID,
    **identity, "source_kind": source_kinds, "operation_id": nullable(ID), "expected_producer_epoch": nullable(ID)}
defs["registration_request"] = obj(registration, allOf=source_scope)
response = copy.deepcopy(registration)
response["kind"] = {"const": "codedb_producer_registered"}
del response["expected_producer_epoch"]
response["producer_epoch"] = ID
defs["registration_success"] = obj(response, allOf=source_scope)
defs["admission"] = obj({"admission_id": ID, "source_kind": source_kinds, "operation_id": nullable(ID),
    "expected_producer_epoch": nullable(ID), "execution_ref": ref("record_ref"),
    "state": enumeration("Admitted Consumed Retired")}, allOf=source_scope)
defs["registration"] = obj({"registration_request": ref("registration_request"),
    "producer_epoch": ID, "state": enumeration("Active Retired")})
backend_reason_states = {"START_ADMITTED": "Starting", "SOURCE_UNCONFIRMED": "Degraded",
    "AUTHORITY_DRAINING": "Draining", "AUTHORITY_STOPPED": "Stopped", "AUTHORITY_FAULTED": "Faulted"}
defs["internal_backend"] = obj({"revision": REV, "observed_at": TIME,
    "state": defs["wire_backend"]["properties"]["state"],
    "reason_code": {"enum": ["COORDINATOR_FACT_ACCEPTED", *backend_reason_states]},
    "coordinator_fact_ref": nullable(ref("coordinator_ref"))}, allOf=[
        rule(fixed(reason_code=k), fixed(state=v)) for k, v in backend_reason_states.items()] + [
        rule(fixed(reason_code="COORDINATOR_FACT_ACCEPTED"), {"properties": {"coordinator_fact_ref": ref("coordinator_ref")}})])
defs["internal_editor"] = obj({"revision": REV, "observed_at": TIME,
    "service_eligibility": enumeration("Online Offline Unknown"), "last_lease_observed_at": nullable(TIME),
    "reason_code": enumeration("EDITOR_ONLINE EDITOR_OFFLINE LEASE_UNVERIFIED")}, allOf=[
        rule(fixed(service_eligibility=k), fixed(reason_code=v)) for k, v in
        {"Online": "EDITOR_ONLINE", "Offline": "EDITOR_OFFLINE", "Unknown": "LEASE_UNVERIFIED"}.items()] + [
        rule(fixed(service_eligibility="Online"), {"properties": {"last_lease_observed_at": TIME}})])
# Copy just the frozen refresh shape; its local refs already target the wire_ definitions.
def rename_fields(node):
    names = {"failure": "failure_code", "source_revision": "revision"}
    if isinstance(node, dict):
        return {names.get(k, k): rename_fields(v) for k, v in node.items()}
    if isinstance(node, list):
        return [names.get(v, v) if isinstance(v, str) else rename_fields(v) for v in node]
    return node


defs["internal_refresh"] = rename_fields(copy.deepcopy(defs["wire_refresh"]))
defs["internal_refresh"]["properties"]["observed_at"] = TIME
defs["internal_refresh"]["required"].append("observed_at")
defs["internal_refresh"]["properties"]["failure_code"] = nullable(enumeration("CHECK_FAILED RUNTIME_UNCONFIRMED DEADLINE_EXCEEDED CANCELLED"))
defs["internal_facts"] = obj({"backend": ref("internal_backend"), "editor": ref("internal_editor"), "refresh": ref("internal_refresh")})
defs["operation_observation"] = obj({"operation_id": ID, "fact_ref": ref("operation_ref"), "journal_ref": ref("record_ref")})


def array(item, maximum):
    return {"type": "array", "items": ref(item), "maxItems": maximum}


defs["publication"] = obj({"schema_version": {"type": "integer", "const": 1},
    "kind": {"const": "codedb_publication_state"}, **identity, "commit_revision": REV, "committed_at": TIME,
    "admissions": array("admission", 256), "registrations": array("registration", 256),
    "accepted_sources": array("source_fact", 18), "accepted_observation": nullable(ref("source_fact")),
    "internal_facts": ref("internal_facts"), "operation_observations": array("operation_observation", 16),
    "published_snapshot": nullable(ref("wire_snapshot"))}, allOf=[
        rule({"properties": {"accepted_observation": ref("source_fact")}}, {"properties": {
            "accepted_observation": fixed(source_kind="observation", operation_id=None)}})])


def reachable_definitions(root_schema):
    found = {}

    def visit(node):
        if isinstance(node, dict):
            if "$ref" in node:
                name = node["$ref"][8:]
                if name not in found:
                    found[name] = defs[name]
                    visit(defs[name])
            for value in node.values():
                visit(value)
        elif isinstance(node, list):
            for value in node:
                visit(value)
    visit(root_schema)
    return found


schemas = {}
for filename, shape in [
    ("source-content.schema.draft.json", ref("source_content")),
    ("source-wire.schema.draft.json", {"oneOf": [ref("source_fact"), ref("registration_request"), ref("registration_success")]}),
    ("publication-state.schema.draft.json", ref("publication"))]:
    schemas[filename] = {"$schema": "https://json-schema.org/draft/2020-12/schema",
        "title": filename + " - DESIGN ONLY, not a runtime contract",
        "$comment": "Cross-record identity, bytes, inner JSON/hash, journals, time and authority gates need separate validation.",
        **shape, "$defs": reachable_definitions(shape)}

# Synthetic fixtures; never resolve their paths or connect to an authority.
snapshot_base = json.loads((ROOT / "snapshot-wire.examples.json").read_text(encoding="utf-8"))["cases"][0]["message"]
binding, project = copy.deepcopy(snapshot_base["binding"]), snapshot_base["project_identity"]
T0, T1, T2 = ("2026-10-29T10:00:%02d.000Z" % n for n in (0, 1, 2))
coord = dict(schema_version=1, kind="coordinator_fact", provider_state="ready", adapter_enabled=True,
    adapter_state="watching", provider_query=dict(state="Available", reason_code="SERVICE_READY"),
    adapter_query=dict(state="Available", reason_code="SERVICE_READY"), reason_code="SERVICE_READY", detail="Synthetic services available.")


def envelope(kind, content, producer, revision=1, operation=None):
    raw = compact(content)
    return dict(schema_version=1, kind="codedb_source_fact", project_identity=project,
        binding=copy.deepcopy(binding), source_kind=kind, operation_id=operation, producer_epoch=producer,
        source_revision=revision, observed_at=T0, fact_json=raw,
        fact_sha256=hashlib.sha256(raw.encode("utf-8")).hexdigest())


def fact_reference(fact):
    return {k: fact[k] for k in ("source_kind", "operation_id", "producer_epoch", "source_revision", "fact_sha256")}


c_fact = envelope("coordinator", coord, "4" * 32)
evidence = dict(evidence_id="a" * 32, observed_at=T0, **{k: "Passed" for k in checks}, coordinator_fact_ref=fact_reference(c_fact))
observation = dict(schema_version=1, kind="observation_fact", check_operation_id="b" * 32,
    phase="Completed", evidence=evidence, reason_code="EVIDENCE_CONFIRMED", detail="Synthetic checks passed.")
o_fact = envelope("observation", observation, "5" * 32)
operation_id = "c" * 32
journal = dict(relative_path="contracts/fixture/operations/" + operation_id + ".json", revision=1, sha256="d" * 64)
preflight = dict(state="Allowed", observed_at=T0, valid_until="2026-10-29T10:00:10.000Z", reason_code="PREFLIGHT_ALLOWED")
operation = dict(schema_version=1, kind="operation_fact", action="repair", phase="Running",
    preflight=preflight, journal_ref=journal, reason_code="JOURNAL_STAGE_CHANGED", detail="Synthetic operation phase.")
p_fact = envelope("operation", operation, "6" * 32, operation=operation_id)


def admitted(fact, number, retired=False):
    aid, rid = f"{number:032x}", f"{number + 1024:032x}"
    req = dict(schema_version=1, kind="codedb_register_producer", registration_request_id=rid,
        admission_id=aid, project_identity=project, binding=copy.deepcopy(binding), source_kind=fact["source_kind"],
        operation_id=fact["operation_id"], expected_producer_epoch=None)
    admission = dict(admission_id=aid, source_kind=fact["source_kind"], operation_id=fact["operation_id"],
        expected_producer_epoch=None, execution_ref=copy.deepcopy(journal), state="Retired" if retired else "Consumed")
    registration = dict(registration_request=req, producer_epoch=fact["producer_epoch"], state="Retired" if retired else "Active")
    return admission, registration


publication = dict(schema_version=1, kind="codedb_publication_state", project_identity=project,
    binding=copy.deepcopy(binding), commit_revision=1, committed_at=T1, admissions=[], registrations=[],
    accepted_sources=[], accepted_observation=None, internal_facts=dict(
        backend=dict(revision=1, observed_at=T0, state="Starting", reason_code="START_ADMITTED", coordinator_fact_ref=None),
        editor=dict(revision=1, observed_at=T0, service_eligibility="Online", last_lease_observed_at=T0, reason_code="EDITOR_ONLINE"),
        refresh=dict(revision=1, observed_at=T0, state="Idle", operation_id=None, started_at=None, deadline_at=None, completed_at=None, failure_code=None)),
    operation_observations=[], published_snapshot=copy.deepcopy(snapshot_base))
publication["published_snapshot"]["backend"]["observed_at"] = T0
publication["published_snapshot"]["editor"]["last_lease_observed_at"] = T0
ready = copy.deepcopy(publication)
for n, fact in enumerate((c_fact, o_fact), 1):
    admission, registration = admitted(fact, n)
    ready["admissions"].append(admission)
    ready["registrations"].append(registration)
ready["accepted_sources"] = [copy.deepcopy(c_fact), copy.deepcopy(o_fact)]
ready["accepted_observation"] = copy.deepcopy(o_fact)
ready["internal_facts"]["backend"].update(state="Running", reason_code="COORDINATOR_FACT_ACCEPTED", coordinator_fact_ref=fact_reference(c_fact))
ready["internal_facts"]["refresh"].update(revision=2, observed_at=T1,
    operation_id=observation["check_operation_id"], started_at=T0,
    deadline_at="2026-10-29T10:00:15.000Z", completed_at=T1)
snap = ready["published_snapshot"]
snap["snapshot_published_at"] = T1
snap["backend"].update(state="Running", reason="Synthetic running fact.")
snap["observation"].update(state="Ready", operation_id=observation["check_operation_id"], source_revision=1,
    result_revision=1, accepted_evidence_observed_at=T0, reason="Synthetic accepted evidence.")
snap["refresh"].update(source_revision=2, operation_id=observation["check_operation_id"],
    started_at=T0, deadline_at="2026-10-29T10:00:15.000Z", completed_at=T1)

cases = []


def case(name, target, document, schema_valid=True, constraints_valid=True):
    cases.append(dict(name=name, target=target, schema_valid=schema_valid,
                      document_constraints_valid=constraints_valid, document=copy.deepcopy(document)))


def bad(name, target, base, change, structural=True):
    value = copy.deepcopy(base)
    change(value)
    case(name, target, value, schema_valid=not structural, constraints_valid=False)


CONTENT, WIRE, PUB = "source-content.schema.draft.json", "source-wire.schema.draft.json", "publication-state.schema.draft.json"
case("coordinator_available", CONTENT, coord)
disabled = copy.deepcopy(coord)
disabled.update(adapter_enabled=False, adapter_state="disabled", adapter_query=dict(state="Disabled", reason_code="ADAPTER_DISABLED"))
case("adapter_disabled", CONTENT, disabled)
case("observation_completed_pass", CONTENT, observation)
negative = copy.deepcopy(observation)
negative["evidence"].update(configured="Failed", mcp_available="NotChecked")
negative["reason_code"] = "CONFIGURATION_UNCONFIRMED"
case("observation_completed_negative", CONTENT, negative)
running = copy.deepcopy(observation)
running.update(phase="Running", evidence=None, reason_code="CHECK_RUNNING")
case("observation_running", CONTENT, running)
failed = copy.deepcopy(running)
failed.update(phase="Failed", reason_code="DEADLINE_EXCEEDED")
case("observation_failed", CONTENT, failed)
case("operation_running_allowed", CONTENT, operation)
unknown = copy.deepcopy(operation)
unknown.update(phase="Preflight", preflight=None, reason_code="NONE")
case("operation_preflight_unchecked", CONTENT, unknown)
blocked = copy.deepcopy(unknown)
blocked["preflight"] = dict(preflight, state="Blocked", reason_code="PREFLIGHT_BLOCKED")
case("operation_preflight_blocked", CONTENT, blocked)
case("source_envelope", WIRE, c_fact)
req = admitted(c_fact, 1)[1]["registration_request"]
case("registration_request", WIRE, req)
reply = dict(req, kind="codedb_producer_registered", producer_epoch=c_fact["producer_epoch"])
del reply["expected_producer_epoch"]
case("registration_success", WIRE, reply)
case("publication_no_sources", PUB, publication)
case("publication_ready", PUB, ready)
no_snapshot = copy.deepcopy(publication); no_snapshot["published_snapshot"] = None
case("publication_no_snapshot_yet", PUB, no_snapshot)
refresh_failed = copy.deepcopy(ready)
next_failure = dict(failed, check_operation_id="7" * 32, reason_code="CHECK_FAILED")
refresh_failed["accepted_sources"][1] = envelope("observation", next_failure, "5" * 32, revision=2)
refresh_failed["accepted_sources"][1]["observed_at"] = T2
refresh_failed["internal_facts"]["refresh"].update(revision=3, observed_at=T2, state="Failed", operation_id=next_failure["check_operation_id"],
    started_at=None, deadline_at="2026-10-29T10:00:16.000Z", completed_at=T2, failure_code="CHECK_FAILED")
refresh_failed["published_snapshot"]["snapshot_published_at"] = T2
refresh_failed["published_snapshot"]["observation"].update(source_revision=2, operation_id=next_failure["check_operation_id"])
refresh_failed["published_snapshot"]["refresh"].update(state="Failed", operation_id=next_failure["check_operation_id"],
    started_at=None, deadline_at="2026-10-29T10:00:16.000Z", completed_at=T2, failure="Synthetic check failed.", source_revision=3)
case("refresh_failure_retains_ready", PUB, refresh_failed)
negative_pub = copy.deepcopy(ready)
next_negative = copy.deepcopy(negative)
next_negative["check_operation_id"] = "8" * 32
next_negative["evidence"].update(evidence_id="9" * 32, observed_at=T2)
negative_fact = envelope("observation", next_negative, "5" * 32, revision=2)
negative_fact["observed_at"] = T2
negative_pub["accepted_sources"][1] = negative_fact
negative_pub["accepted_observation"] = copy.deepcopy(negative_fact)
negative_pub["internal_facts"]["refresh"].update(revision=3, observed_at=T2,
    operation_id=next_negative["check_operation_id"], started_at=T1,
    deadline_at="2026-10-29T10:00:16.000Z", completed_at=T2)
negative_pub["published_snapshot"]["snapshot_published_at"] = T2
negative_pub["published_snapshot"]["refresh"].update(source_revision=3,
    operation_id=next_negative["check_operation_id"], started_at=T1,
    deadline_at="2026-10-29T10:00:16.000Z", completed_at=T2)
negative_pub["published_snapshot"]["observation"].update(state="Unconfirmed", source_revision=2, result_revision=2,
    operation_id=next_negative["check_operation_id"], accepted_evidence_observed_at=T2, reason="Synthetic configuration failure.")
case("negative_completion_replaces_ready", PUB, negative_pub)
advanced = copy.deepcopy(ready)
advanced["accepted_sources"][0] = envelope("coordinator", coord, "4" * 32, revision=2)
advanced["accepted_sources"][0]["observed_at"] = T2
advanced["internal_facts"]["backend"].update(revision=2, observed_at=T2, coordinator_fact_ref=fact_reference(advanced["accepted_sources"][0]))
advanced["published_snapshot"]["snapshot_published_at"] = T2
advanced["published_snapshot"]["backend"].update(source_revision=2, observed_at=T2)
case("unrelated_coordinator_revision_keeps_evidence", PUB, advanced)
terminal_pub = copy.deepcopy(ready)
terminal = copy.deepcopy(operation); terminal.update(phase="Completed", reason_code="OPERATION_COMPLETED")
terminal_fact = envelope("operation", terminal, "6" * 32, operation=operation_id)
admission, registration = admitted(terminal_fact, 3, retired=True)
terminal_pub["admissions"].append(admission); terminal_pub["registrations"].append(registration)
terminal_pub["accepted_sources"].append(terminal_fact)
terminal_pub["operation_observations"].append(dict(operation_id=operation_id, fact_ref=fact_reference(terminal_fact), journal_ref=journal))
case("retired_terminal_operation_retained", PUB, terminal_pub)
bad("unknown_content_field", CONTENT, coord, lambda x: x.update(legacy_ready=True))
bad("disabled_adapter_available", CONTENT, disabled, lambda x: x.update(adapter_query=dict(state="Available", reason_code="SERVICE_READY")))
bad("provider_disabled", CONTENT, coord, lambda x: x.update(provider_query=dict(state="Disabled", reason_code="ADAPTER_DISABLED")))
bad("running_with_evidence", CONTENT, observation, lambda x: x.update(phase="Running", reason_code="CHECK_RUNNING"))
bad("completed_wrong_reason", CONTENT, negative, lambda x: x.update(reason_code="EVIDENCE_CONFIRMED"))
bad("completed_all_not_checked", CONTENT, observation, lambda x: x["evidence"].update(**{k: "NotChecked" for k in checks}))
bad("running_without_preflight", CONTENT, operation, lambda x: x.update(preflight=None))
bad("preflight_reason_mismatch", CONTENT, blocked, lambda x: x["preflight"].update(reason_code="PREFLIGHT_ALLOWED"))
bad("record_ref_unknown_field", CONTENT, operation, lambda x: x["journal_ref"].update(pid=123))
bad("non_operation_id_present", WIRE, c_fact, lambda x: x.update(operation_id=operation_id))
bad("registration_unknown_field", WIRE, req, lambda x: x.update(legacy_owner="old"))
bad("publication_unknown_field", PUB, ready, lambda x: x.update(data={}))
bad("admission_count_over_limit", PUB, ready, lambda x: x.update(admissions=[x["admissions"][0]] * 257))
bad("reason_in_wrong_block", PUB, ready, lambda x: x["internal_facts"]["editor"].update(reason_code="COORDINATOR_FACT_ACCEPTED"))
bad("refresh_failed_no_code", PUB, refresh_failed, lambda x: x["internal_facts"]["refresh"].update(failure_code=None))
bad("empty_nested_binding", PUB, ready, lambda x: x["accepted_sources"][0].update(binding={}))
bad("hash_mismatch", WIRE, c_fact, lambda x: x.update(fact_sha256="f" * 64), structural=False)
bad("inner_json_not_object", WIRE, c_fact, lambda x: x.update(fact_json="[]", fact_sha256=hashlib.sha256(b"[]").hexdigest()), structural=False)
bad("source_kind_content_mismatch", WIRE, c_fact, lambda x: x.update(source_kind="observation"), structural=False)
bad("preflight_window_over_ten_seconds", CONTENT, operation, lambda x: x["preflight"].update(valid_until="2026-10-29T10:00:11.000Z"), structural=False)
bad("parent_binding_mismatch", PUB, ready, lambda x: x["accepted_sources"][0]["binding"].update(owner_epoch="f" * 32), structural=False)
bad("duplicate_admission_key", PUB, ready, lambda x: x["admissions"].append(x["admissions"][0]), structural=False)
bad("consumed_without_registration", PUB, ready, lambda x: x["registrations"].pop(), structural=False)
bad("retired_registration_consumed_admission", PUB, ready, lambda x: x["registrations"][0].update(state="Retired"), structural=False)
bad("source_wrong_producer_epoch", PUB, ready, lambda x: x["accepted_sources"][0].update(producer_epoch="f" * 32), structural=False)
bad("accepted_evidence_is_running", PUB, ready, lambda x: x.update(accepted_observation=envelope("observation", running, "5" * 32)), structural=False)
bad("derived_index_journal_mismatch", PUB, terminal_pub, lambda x: x["operation_observations"][0]["journal_ref"].update(revision=2), structural=False)
bad("backend_ref_hash_mismatch", PUB, ready, lambda x: x["internal_facts"]["backend"]["coordinator_fact_ref"].update(fact_sha256="f" * 64), structural=False)
bad("snapshot_backend_version_mismatch", PUB, ready, lambda x: x["published_snapshot"]["backend"].update(source_revision=99), structural=False)
bad("negative_evidence_with_ready", PUB, negative_pub, lambda x: x["published_snapshot"]["observation"].update(state="Ready"), structural=False)


if __name__ == "__main__":
    for filename, schema in schemas.items():
        (ROOT / filename).write_text(json.dumps(schema, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    (ROOT / "source-publication.examples.json").write_text(json.dumps(dict(
        status="DESIGN_ONLY_SYNTHETIC_EXAMPLES", external_identity_journal_clock_gates="NOT_RUN", cases=cases),
        ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(compact(dict(status="DESIGN_ARTIFACTS_GENERATED", schemas=list(schemas), cases=len(cases))))
