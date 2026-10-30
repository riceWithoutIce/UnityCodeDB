"""Limited schema/document/model checks; never performs IPC, grants, clocks or side effects."""
import datetime
import hashlib
import json
import re
from pathlib import Path

ROOT=Path(__file__).resolve().parent
INPUTS=[ROOT/"migration-protocol.schema.draft.json",ROOT/"migration-protocol.examples.json"]
schema,examples=[json.loads(p.read_text(encoding="utf-8")) for p in INPUTS]
SUPPORTED=set("$schema title $comment $ref $defs type properties required additionalProperties const enum "
              "minimum maximum minLength maxLength pattern format anyOf oneOf allOf if then".split())
counts=dict(exact_objects=0,local_references=0)


def inspect(s):
    assert set(s)<=SUPPORTED,set(s)-SUPPORTED
    if "$ref" in s:
        assert s["$ref"].startswith("#/$defs/") and s["$ref"][8:] in schema["$defs"]
        counts["local_references"]+=1
    if s.get("type")=="object":
        assert set(s["required"])==set(s["properties"]) and s["additionalProperties"] is False
        counts["exact_objects"]+=1
    for key in ("properties","$defs"):
        for v in s.get(key,{}).values():inspect(v)
    for key in ("anyOf","oneOf","allOf"):
        for v in s.get(key,[]):inspect(v)
    for key in ("if","then"):
        if key in s:inspect(s[key])


def equal(a,b):
    if isinstance(a,bool) or isinstance(b,bool):return type(a) is type(b) and a==b
    return a==b


def matches(s,v):
    if "$ref" in s and not matches(schema["$defs"][s["$ref"][8:]],v):return False
    if "const" in s and not equal(v,s["const"]):return False
    if "enum" in s and not any(equal(v,x) for x in s["enum"]):return False
    t=s.get("type")
    if t=="object" and not isinstance(v,dict):return False
    if t=="string" and not isinstance(v,str):return False
    if t=="null" and v is not None:return False
    if t=="boolean" and not isinstance(v,bool):return False
    if t=="integer" and (isinstance(v,bool) or not isinstance(v,(int,float)) or int(v)!=v):return False
    if isinstance(v,dict):
        if any(k not in v for k in s.get("required",[])):return False
        if s.get("additionalProperties") is False and set(v)-set(s.get("properties",{})):return False
        if any(k in v and not matches(c,v[k]) for k,c in s.get("properties",{}).items()):return False
    if isinstance(v,str):
        if not s.get("minLength",0)<=len(v)<=s.get("maxLength",float("inf")):return False
        if "pattern" in s and not re.search(s["pattern"],v):return False
        if s.get("format")=="date-time":
            try:datetime.datetime.fromisoformat(v.replace("Z","+00:00"))
            except ValueError:return False
    if isinstance(v,(int,float)) and not isinstance(v,bool):
        if not s.get("minimum",float("-inf"))<=v<=s.get("maximum",float("inf")):return False
    if "anyOf" in s and not any(matches(c,v) for c in s["anyOf"]):return False
    if "oneOf" in s and sum(matches(c,v) for c in s["oneOf"])!=1:return False
    if "allOf" in s and not all(matches(c,v) for c in s["allOf"]):return False
    if "if" in s and matches(s["if"],v) and not matches(s["then"],v):return False
    return True


def string_checks(v):
    if isinstance(v,str):v.encode("utf-8",errors="strict")
    if isinstance(v,dict):
        for k,x in v.items():
            string_checks(x)
            if k=="reason" and x is not None:
                assert 1<=len(x)<=256 and len(x.encode("utf-8"))<=1024
                assert all(not(ord(c)<32 or 127<=ord(c)<=159) for c in x)


def grant_constraints(g):
    caps=dict(Discovery=5000,OldOwnerDrain=8000,ExitVerify=500,Inventory=5000,
              Copy=6000,TargetVerify=6000,SourceVerify=6000,Remove=6000,JournalCommit=200,Finalize=500)
    assert g["granted_budget_ms"]<=min(g["parent_remaining_ms"],caps[g["stage_id"]])


def semantic(d,context):
    string_checks(d)
    assert len(json.dumps(d,ensure_ascii=False,separators=(",",":")).encode("utf-8"))<=65536
    kind=d["kind"]
    if "target" in d:
        t=d["target"];r=t["relative_root"]
        if t["layout"]=="LEGACY_FIXED":assert r=="AIWork/.runtime/codedb/control/supervisor"
        else:
            v="1" if t["layout"]=="VERSIONED_V1" else "2"
            assert re.fullmatch(r"AIWork/\.runtime/codedb/control/contracts/[A-Za-z0-9._-]{1,64}/v"+v+r"/supervisor",r)
        for key in ("identity_evidence","terminal_evidence"):
            e=t[key] if key in t else d.get(key)
            if e is not None:
                p=e["relative_path"]
                assert p.startswith(r+"/") and "\\" not in p and ":" not in p
                assert all(x not in ("",".","..") for x in p.split("/"))
    if kind=="codedb_migration_budget_grant":grant_constraints(d)
    if kind=="codedb_migration_drain_request":
        g=d["budget_grant"];grant_constraints(g)
        for k in ("project_identity","migration_id","operation_id","binding"):assert d[k]==g[k]
        assert g["stage_id"]=="OldOwnerDrain" and g["entry_id"] is None
    if kind=="codedb_migration_stage_result":
        assert context is not None
        g=context["grant"];assert matches(schema,g);grant_constraints(g)
        for k in ("project_identity","migration_id","operation_id","stage_id","entry_id","grant_sequence"):assert d[k]==g[k]
        if d["disposition"]=="Completed":assert d["elapsed_ms"]<=g["granted_budget_ms"]


inspect(schema)
results=[]
for c in examples["documents"]:
    d=c["document"]; structural=matches(schema,d); accepted=False
    if structural:
        try:semantic(d,c["context"]);accepted=True
        except (AssertionError,ValueError,KeyError,UnicodeError):pass
    assert (structural,accepted)==(c["expected_structure"],c["expected_accept"]),(c["name"],structural,accepted)
    results.append(dict(name=c["name"],structure=structural,accepted=accepted))
models=[]
for c in examples["budget_models"]:
    remaining=max(0,c["parent"]-c["elapsed"])
    accepted=not c.get("remote",False) and 0<c["requested"]<=min(remaining,c["window"])
    assert accepted==c["expected"],c["name"]
    models.append(dict(name=c["name"],accepted=accepted))
report=dict(status="DESIGN_PROTOCOL_CHECK_PASS",scope="Limited schema keywords and synthetic documents/number models only",
    input_sha256={p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in INPUTS},counts=counts,
    documents=dict(total=len(results),accepted=sum(x["accepted"] for x in results)),
    budget_models=dict(total=len(models),accepted=sum(x["accepted"] for x in models)),results=results,budget_results=models,
    not_run=["full standard validator certification","production strict parser","actual channel/identity/evidence",
             "parent/remote clock timing","grant execution","process/lock/control","Windows I/O/crash recovery","performance","Unity/MCP"])
(ROOT/"migration-protocol.design-check.json").write_text(json.dumps(report,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
print(json.dumps({k:report[k] for k in ("status","counts","documents","budget_models")}))
