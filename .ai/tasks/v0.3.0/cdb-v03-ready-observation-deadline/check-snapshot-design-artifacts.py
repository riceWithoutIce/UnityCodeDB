"""Local constraint audit of design artifacts, not a standard/runtime validator."""
import datetime
import hashlib
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent
schema = json.loads((ROOT / "snapshot-wire.schema.draft.json").read_text(encoding="utf-8"))
examples = json.loads((ROOT / "snapshot-wire.examples.json").read_text(encoding="utf-8"))
counts = {"objects_with_exact_fields": 0, "resolved_local_references": 0}


def inspect(node):
    if isinstance(node, dict):
        if "$ref" in node:
            assert node["$ref"].startswith("#/$defs/")
            assert node["$ref"][8:] in schema["$defs"]
            counts["resolved_local_references"] += 1
        if node.get("type") == "object":
            assert node["additionalProperties"] is False
            assert set(node["required"]) == set(node["properties"])
            counts["objects_with_exact_fields"] += 1
        for value in node.values():
            inspect(value)
    elif isinstance(node, list):
        for value in node:
            inspect(value)


def matches(s, value):
    """Only the keywords used in this draft; no general standards compliance claim."""
    if "$ref" in s and not matches(schema["$defs"][s["$ref"][8:]], value):
        return False
    if "const" in s and (type(value) is not type(s["const"]) or value != s["const"]):
        return False
    if "enum" in s and not any(type(value) is type(v) and value == v for v in s["enum"]):
        return False
    typ = s.get("type")
    if typ == "object" and not isinstance(value, dict):
        return False
    if typ == "string" and not isinstance(value, str):
        return False
    if typ == "integer" and (isinstance(value, bool) or not isinstance(value, (int, float)) or int(value) != value):
        return False
    if typ == "null" and value is not None:
        return False
    if isinstance(value, dict):
        if any(k not in value for k in s.get("required", [])):
            return False
        if s.get("additionalProperties") is False and set(value) - set(s.get("properties", {})):
            return False
        if any(k in value and not matches(child, value[k]) for k, child in s.get("properties", {}).items()):
            return False
    if isinstance(value, str):
        if len(value) < s.get("minLength", 0) or len(value) > s.get("maxLength", float("inf")):
            return False
        if "pattern" in s and not re.search(s["pattern"], value):
            return False
        if s.get("format") == "date-time":
            try:
                datetime.datetime.fromisoformat(value.replace("Z", "+00:00"))
            except ValueError:
                return False
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        if value < s.get("minimum", float("-inf")) or value > s.get("maximum", float("inf")):
            return False
    if "allOf" in s and not all(matches(x, value) for x in s["allOf"]):
        return False
    if "anyOf" in s and not any(matches(x, value) for x in s["anyOf"]):
        return False
    if "oneOf" in s and sum(matches(x, value) for x in s["oneOf"]) != 1:
        return False
    if "if" in s:
        branch = "then" if matches(s["if"], value) else "else"
        if branch in s and not matches(s[branch], value):
            return False
    return True


inspect(schema)
results = []
for item in examples["cases"]:
    actual = matches(schema, item["message"])
    assert actual == item["schema_valid"], (item["name"], actual, item["schema_valid"])
    raw = json.dumps(item["message"], ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    assert len(raw) <= 65536
    results.append(dict(name=item["name"], expected=item["schema_valid"], actual=actual, bytes=len(raw)))

# Check regex end anchors in both the schema and the Node consumer, separately.
for name, value in [("id", "a" * 32), ("hash", "b" * 64), ("reason", "a reason")]:
    assert matches(schema["$defs"][name], value)
    assert not matches(schema["$defs"][name], value + "\n")

version_schema = schema["$defs"]["binding"]["properties"]["control_contract_version"]
assert matches(version_schema, 2147483647)
assert not matches(version_schema, 2147483648)
generation_schema = schema["$defs"]["binding"]["properties"]["generation_id"]
assert matches(generation_schema, "poc." + "1" * 60)
assert not matches(generation_schema, "poc." + "1" * 61)

report = dict(status="DESIGN_CONSTRAINT_AUDIT_PASS",
              scope="Local used-keyword constraint audit; not standards certification or runtime acceptance",
              **counts, cases=len(results), expected_accept=sum(x["expected"] for x in results),
              expected_reject=sum(not x["expected"] for x in results), results=results,
              unity_mcp_runtime="NOT_RUN", identity_refinements="FROZEN")
report["input_sha256"] = {name: hashlib.sha256((ROOT / name).read_bytes()).hexdigest()
                          for name in ["snapshot-wire.schema.draft.json", "snapshot-wire.examples.json"]}
(ROOT / "snapshot-wire.design-check.json").write_text(
    json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
print(json.dumps({k: v for k, v in report.items() if k != "results"}))
