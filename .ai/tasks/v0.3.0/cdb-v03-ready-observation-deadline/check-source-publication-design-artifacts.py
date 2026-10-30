"""Used-keyword schema and pure fixture checks. Not a runtime/standard validator."""
import datetime
import hashlib
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent
CONTENT, WIRE, PUB = "source-content.schema.draft.json", "source-wire.schema.draft.json", "publication-state.schema.draft.json"
schemas = {name: json.loads((ROOT / name).read_text(encoding="utf-8")) for name in (CONTENT, WIRE, PUB)}
examples = json.loads((ROOT / "source-publication.examples.json").read_text(encoding="utf-8"))
SUPPORTED = set("$schema $ref $defs $comment title type properties required additionalProperties const enum minimum maximum minLength maxLength pattern format oneOf anyOf allOf if then else items maxItems contentSchema contentMediaType".split())
counts = dict(exact_objects=0, resolved_local_references=0)


def inspect(node, schema):
    assert isinstance(node, dict)
    assert set(node) <= SUPPORTED, set(node) - SUPPORTED
    if "$ref" in node:
        assert node["$ref"].startswith("#/$defs/")
        assert node["$ref"][8:] in schema["$defs"]
        counts["resolved_local_references"] += 1
    if node.get("type") == "object":
        assert node["additionalProperties"] is False
        assert set(node["required"]) == set(node["properties"])
        counts["exact_objects"] += 1
    for name in ("properties", "$defs"):
        for child in node.get(name, {}).values():
            inspect(child, schema)
    for name in ("allOf", "oneOf", "anyOf"):
        for child in node.get(name, []):
            inspect(child, schema)
    for name in ("if", "then", "else", "items", "contentSchema"):
        if name in node:
            inspect(node[name], schema)


def equal(a, b):
    # JSON booleans are distinct from numbers; 1 and 1.0 are the same JSON numeric value.
    if isinstance(a, bool) or isinstance(b, bool):
        return type(a) is type(b) and a == b
    if isinstance(a, (int, float)) and isinstance(b, (int, float)):
        return a == b
    return type(a) is type(b) and a == b


def matches(s, value, schema):
    if "$ref" in s and not matches(schema["$defs"][s["$ref"][8:]], value, schema):
        return False
    if "const" in s and not equal(value, s["const"]):
        return False
    if "enum" in s and not any(equal(value, v) for v in s["enum"]):
        return False
    typ = s.get("type")
    if typ == "object" and not isinstance(value, dict): return False
    if typ == "array" and not isinstance(value, list): return False
    if typ == "string" and not isinstance(value, str): return False
    if typ == "boolean" and not isinstance(value, bool): return False
    if typ == "null" and value is not None: return False
    if typ == "integer" and (isinstance(value, bool) or not isinstance(value, (int, float)) or int(value) != value): return False
    if isinstance(value, dict):
        if any(k not in value for k in s.get("required", [])): return False
        if s.get("additionalProperties") is False and set(value) - set(s.get("properties", {})): return False
        if any(k in value and not matches(child, value[k], schema) for k, child in s.get("properties", {}).items()): return False
    if isinstance(value, list):
        if len(value) > s.get("maxItems", float("inf")): return False
        if "items" in s and any(not matches(s["items"], item, schema) for item in value): return False
    if isinstance(value, str):
        if not s.get("minLength", 0) <= len(value) <= s.get("maxLength", float("inf")): return False
        if "pattern" in s and not re.search(s["pattern"], value): return False
        if s.get("format") == "date-time":
            try: datetime.datetime.fromisoformat(value.replace("Z", "+00:00"))
            except ValueError: return False
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        if not s.get("minimum", float("-inf")) <= value <= s.get("maximum", float("inf")): return False
    if "allOf" in s and not all(matches(x, value, schema) for x in s["allOf"]): return False
    if "anyOf" in s and not any(matches(x, value, schema) for x in s["anyOf"]): return False
    if "oneOf" in s and sum(matches(x, value, schema) for x in s["oneOf"]) != 1: return False
    if "if" in s:
        branch = "then" if matches(s["if"], value, schema) else "else"
        if branch in s and not matches(s[branch], value, schema): return False
    # contentSchema is deliberately NOT treated as an assertion. Parse/hash below.
    return True


def byte_count(value):
    return len(json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode("utf-8"))


def timestamp(text):
    return datetime.datetime.fromisoformat(text.replace("Z", "+00:00"))


def strict_object(pairs):
    result, folded = {}, set()
    for key, value in pairs:
        assert key not in result and key.casefold() not in folded
        result[key] = value
        folded.add(key.casefold())
    return result


def fact_ref(fact):
    return {k: fact[k] for k in ("source_kind", "operation_id", "producer_epoch", "source_revision", "fact_sha256")}


def strings_and_records(value):
    if isinstance(value, str):
        value.encode("utf-8", errors="strict")
    elif isinstance(value, list):
        for item in value: strings_and_records(item)
    elif isinstance(value, dict):
        for key, item in value.items():
            strings_and_records(key)
            strings_and_records(item)
            if key in ("reason", "detail", "failure") and isinstance(item, str):
                assert len(item) <= 256 and len(item.encode("utf-8")) <= 1024
                assert all(not (ord(c) < 32 or 127 <= ord(c) <= 159) for c in item)
        if set(value) == {"relative_path", "revision", "sha256"}:
            path = value["relative_path"]
            assert len(path.encode("utf-16-le")) // 2 <= 4096
            assert not path.startswith(("/", "\\")) and "\\" not in path and ":" not in path
            assert all(part not in ("", ".", "..") for part in path.split("/"))


def content_constraints(content):
    strings_and_records(content)
    if content["kind"] == "operation_fact" and content["preflight"] is not None:
        p = content["preflight"]
        delta = (timestamp(p["valid_until"]) - timestamp(p["observed_at"])).total_seconds()
        assert 0 < delta <= 10


def source_constraints(fact):
    assert byte_count(fact) <= 65536
    text = fact["fact_json"]
    assert not text.startswith("\ufeff")
    content = json.loads(text, object_pairs_hook=strict_object,
                         parse_constant=lambda value: (_ for _ in ()).throw(ValueError(value)))
    assert matches(schemas[CONTENT], content, schemas[CONTENT])
    assert content["kind"] == fact["source_kind"] + "_fact"
    assert hashlib.sha256(text.encode("utf-8", errors="strict")).hexdigest() == fact["fact_sha256"]
    content_constraints(content)
    return content


def ordered_unique(records, key):
    keys = [key(x) for x in records]
    assert keys == sorted(keys) and len(set(keys)) == len(keys)


def publication_constraints(pub):
    assert byte_count(pub) <= 4194304
    admissions, registrations, sources = pub["admissions"], pub["registrations"], pub["accepted_sources"]
    ordered_unique(admissions, lambda x: x["admission_id"])
    ordered_unique(registrations, lambda x: x["registration_request"]["registration_request_id"])
    rank = dict(coordinator=0, observation=1, operation=2)
    slot = lambda f: (rank[f["source_kind"]], f["operation_id"] or "")
    ordered_unique(sources, slot)
    ordered_unique(pub["operation_observations"], lambda x: x["operation_id"])
    assert sum(f["source_kind"] == "operation" for f in sources) <= 16
    by_admission = {a["admission_id"]: a for a in admissions}
    reg_by_admission, by_stream = {}, {}
    for r in registrations:
        q = r["registration_request"]
        assert q["project_identity"] == pub["project_identity"] and q["binding"] == pub["binding"]
        a = by_admission[q["admission_id"]]
        assert q["admission_id"] not in reg_by_admission
        reg_by_admission[q["admission_id"]] = r
        assert all(q[k] == a[k] for k in ("source_kind", "operation_id", "expected_producer_epoch"))
        assert (a["state"], r["state"]) in (("Consumed", "Active"), ("Retired", "Retired"))
        stream = (q["source_kind"], q["operation_id"], r["producer_epoch"])
        assert stream not in by_stream
        by_stream[stream] = r
        assert byte_count(a) + byte_count(r) <= 8192
    for a in admissions:
        if a["state"] == "Consumed": assert a["admission_id"] in reg_by_admission
        if a["state"] == "Admitted": assert a["admission_id"] not in reg_by_admission
        assert byte_count(a) + (byte_count(reg_by_admission[a["admission_id"]]) if a["admission_id"] in reg_by_admission else 0) <= 8192
    active_slots = [(r["registration_request"]["source_kind"], r["registration_request"]["operation_id"])
                    for r in registrations if r["state"] == "Active"]
    assert len(active_slots) == len(set(active_slots))

    def same_parent(fact):
        assert fact["project_identity"] == pub["project_identity"] and fact["binding"] == pub["binding"]
        r = by_stream[(fact["source_kind"], fact["operation_id"], fact["producer_epoch"])]
        return r, source_constraints(fact)

    decoded = {}
    for fact in sources:
        r, content = same_parent(fact)
        assert r["state"] == "Active" or (fact["source_kind"] == "operation" and content["phase"] in ("Completed", "Failed"))
        decoded[slot(fact)] = content
    evidence_fact, evidence = pub["accepted_observation"], None
    if evidence_fact is not None:
        _, content = same_parent(evidence_fact)
        assert evidence_fact["source_kind"] == "observation" and content["phase"] == "Completed"
        evidence = content["evidence"]
        current = next((f for f in sources if f["source_kind"] == "observation"), None)
        if current is not None and current["producer_epoch"] == evidence_fact["producer_epoch"]:
            assert evidence_fact["source_revision"] <= current["source_revision"]
            if evidence_fact["source_revision"] == current["source_revision"]:
                assert current == evidence_fact
        # Historical Coordinator proof is intentionally NOT compared to the newest revision.
    backend, editor, refresh = (pub["internal_facts"][key] for key in ("backend", "editor", "refresh"))
    if refresh["started_at"] is not None and refresh["completed_at"] is not None:
        assert timestamp(refresh["started_at"]) <= timestamp(refresh["completed_at"])
    if refresh["state"] == "Failed" and refresh["failure_code"] == "DEADLINE_EXCEEDED":
        assert timestamp(refresh["completed_at"]) >= timestamp(refresh["deadline_at"])
    if backend["coordinator_fact_ref"] is not None:
        coordinator = next(f for f in sources if f["source_kind"] == "coordinator")
        assert backend["coordinator_fact_ref"] == fact_ref(coordinator)
    operation_facts = {f["operation_id"]: f for f in sources if f["source_kind"] == "operation"}
    assert {x["operation_id"] for x in pub["operation_observations"]} == set(operation_facts)
    for index in pub["operation_observations"]:
        fact = operation_facts[index["operation_id"]]
        assert index["fact_ref"] == fact_ref(fact)
        assert index["journal_ref"] == decoded[slot(fact)]["journal_ref"]
        assert byte_count(index) <= 16384
    assert byte_count(pub["internal_facts"]) <= 65536
    snapshot = pub["published_snapshot"]
    if snapshot is not None:
        assert byte_count(snapshot) <= 65536
        assert snapshot["project_identity"] == pub["project_identity"] and snapshot["binding"] == pub["binding"]
        b, e, r, o = (snapshot[key] for key in ("backend", "editor", "refresh", "observation"))
        assert b["source_revision"] == backend["revision"] and b["state"] == backend["state"] and b["observed_at"] == backend["observed_at"]
        assert e["source_revision"] == editor["revision"]
        assert e["service_eligibility"] == editor["service_eligibility"] and e["last_lease_observed_at"] == editor["last_lease_observed_at"]
        assert r["source_revision"] == refresh["revision"]
        assert all(r[key] == refresh[key] for key in ("state", "operation_id", "started_at", "deadline_at", "completed_at"))
        current = next((f for f in sources if f["source_kind"] == "observation"), None)
        assert o["source_revision"] == (current["source_revision"] if current else None)
        assert o["result_revision"] == (evidence_fact["source_revision"] if evidence_fact else None)
        assert o["accepted_evidence_observed_at"] == (evidence["observed_at"] if evidence else None)
        if o["state"] == "Ready":
            assert evidence is not None and all(evidence[k] == "Passed" for k in ("prerequisite", "installed", "configured", "mcp_available"))
            assert backend["state"] == "Running" and editor["service_eligibility"] == "Online"
            assert by_stream[("observation", None, evidence_fact["producer_epoch"])]["state"] == "Active"
    # Bound residual metadata including separators; entry budgets are checked separately.
    excluded = sum(byte_count(v) for key, v in pub.items() if key in ("admissions", "registrations", "accepted_sources", "accepted_observation", "internal_facts", "operation_observations", "published_snapshot"))
    assert byte_count(pub) - excluded <= 65536


def constraints(target, value):
    try:
        assert matches(schemas[target], value, schemas[target])
        strings_and_records(value)
        if target == CONTENT:
            content_constraints(value)
        elif target == WIRE:
            assert byte_count(value) <= 65536
            if value["kind"] == "codedb_source_fact": source_constraints(value)
        else:
            publication_constraints(value)
        return True
    except (AssertionError, KeyError, StopIteration, ValueError, TypeError, UnicodeError):
        return False


for schema in schemas.values():
    inspect(schema, schema)
results = []
for item in examples["cases"]:
    target, value = item["target"], item["document"]
    structural = matches(schemas[target], value, schemas[target])
    document = constraints(target, value)
    assert structural == item["schema_valid"], (item["name"], "schema", structural)
    assert document == item["document_constraints_valid"], (item["name"], "document", document)
    results.append(dict(name=item["name"], schema_valid=structural, document_constraints_valid=document,
                        encoded_bytes=byte_count(value)))

report = dict(status="DESIGN_CONSTRAINT_AUDIT_PASS", scope="Used-keyword audit and pure synthetic document constraints; not a standard validator or runtime gate",
    **counts, cases=len(results), schema_accept=sum(x["schema_valid"] for x in results),
    schema_reject=sum(not x["schema_valid"] for x in results),
    document_accept=sum(x["document_constraints_valid"] for x in results),
    document_reject=sum(not x["document_constraints_valid"] for x in results),
    runtime_identity_journal_clock_crash_performance_unity_mcp="NOT_RUN", results=results)
subtotal = 256 * 8192 + 18 * 65536 + 65536 + 16 * 16384 + 3 * 65536
assert subtotal == 3801088 and 4194304 - subtotal == 393216
report["static_capacity"] = dict(component_budget_bytes=subtotal, publication_limit_bytes=4194304,
                                  unallocated_bytes=393216, runtime_reservation_enforcement="NOT_RUN")
report["input_sha256"] = {name: hashlib.sha256((ROOT / name).read_bytes()).hexdigest()
    for name in (*schemas, "source-publication.examples.json", "snapshot-wire.schema.draft.json",
                 "build-source-publication-design-artifacts.py", "check-source-publication-design-artifacts.py")}
(ROOT / "source-publication.design-check.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
print(json.dumps({k: v for k, v in report.items() if k not in ("results", "input_sha256")}))
