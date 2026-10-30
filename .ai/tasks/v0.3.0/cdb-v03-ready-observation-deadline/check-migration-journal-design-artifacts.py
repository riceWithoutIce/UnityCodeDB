"""Limited-keyword design checker. No filesystem/authority/recovery implementation."""
import datetime
import hashlib
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SCHEMA = ROOT / "migration-journal.schema.draft.json"
EXAMPLES = ROOT / "migration-journal.examples.json"
schema = json.loads(SCHEMA.read_text(encoding="utf-8"))
examples = json.loads(EXAMPLES.read_text(encoding="utf-8"))
SUPPORTED = set("$schema $ref $defs title $comment type const enum properties required additionalProperties "
    "minimum maximum minLength maxLength pattern format minItems maxItems items anyOf allOf if then "
    "contentMediaType contentSchema".split())
counts = dict(exact_objects=0, local_references=0)


def inspect(s):
    assert set(s) <= SUPPORTED, set(s)-SUPPORTED
    if "$ref" in s:
        assert s["$ref"].startswith("#/$defs/") and s["$ref"][8:] in schema["$defs"]
        counts["local_references"] += 1
    if s.get("type")=="object":
        assert s["additionalProperties"] is False and set(s["required"])==set(s["properties"])
        counts["exact_objects"] += 1
    for key in ("properties", "$defs"):
        for child in s.get(key,{}).values(): inspect(child)
    for key in ("anyOf", "allOf"):
        for child in s.get(key,[]): inspect(child)
    for key in ("if", "then", "items", "contentSchema"):
        if key in s: inspect(s[key])


def equal(a,b):
    return (type(a) is type(b) and a==b) if isinstance(a,bool) or isinstance(b,bool) else a==b


def matches(s,v):
    if "$ref" in s and not matches(schema["$defs"][s["$ref"][8:]],v): return False
    if "const" in s and not equal(v,s["const"]): return False
    if "enum" in s and not any(equal(v,x) for x in s["enum"]): return False
    t=s.get("type")
    if t=="object" and not isinstance(v,dict): return False
    if t=="array" and not isinstance(v,list): return False
    if t=="string" and not isinstance(v,str): return False
    if t=="null" and v is not None: return False
    if t=="integer" and (isinstance(v,bool) or not isinstance(v,(int,float)) or int(v)!=v): return False
    if isinstance(v,dict):
        if any(k not in v for k in s.get("required",[])): return False
        if s.get("additionalProperties") is False and set(v)-set(s.get("properties",{})): return False
        if any(k in v and not matches(child,v[k]) for k,child in s.get("properties",{}).items()): return False
    if isinstance(v,list):
        if not s.get("minItems",0)<=len(v)<=s.get("maxItems",float("inf")): return False
        if "items" in s and not all(matches(s["items"],x) for x in v): return False
    if isinstance(v,str):
        if not s.get("minLength",0)<=len(v)<=s.get("maxLength",float("inf")): return False
        if "pattern" in s and not re.search(s["pattern"],v): return False
        if s.get("format")=="date-time":
            try: timestamp(v)
            except ValueError: return False
    if isinstance(v,(int,float)) and not isinstance(v,bool):
        if not s.get("minimum",float("-inf"))<=v<=s.get("maximum",float("inf")): return False
    if "anyOf" in s and not any(matches(c,v) for c in s["anyOf"]): return False
    if "allOf" in s and not all(matches(c,v) for c in s["allOf"]): return False
    if "if" in s and matches(s["if"],v) and not matches(s["then"],v): return False
    # contentSchema is annotation, decoded and checked independently below.
    return True


def timestamp(s): return datetime.datetime.fromisoformat(s.replace("Z","+00:00"))
def encode(v): return json.dumps(v,ensure_ascii=False,separators=(",",":")).encode("utf-8",errors="strict")


def object_pairs(pairs):
    out={}; folded=set()
    for k,v in pairs:
        if k.casefold() in folded: raise ValueError("duplicate/case-conflict field")
        out[k]=v; folded.add(k.casefold())
    return out


def parse(raw):
    if raw.startswith(b"\xef\xbb\xbf"): raise ValueError("BOM")
    v=json.loads(raw.decode("utf-8",errors="strict"),object_pairs_hook=object_pairs,
        parse_constant=lambda s: (_ for _ in ()).throw(ValueError(s)))
    if not isinstance(v,dict): raise ValueError("root object required")
    return v


def ordered(items,key):
    keys=[key(x) for x in items]
    assert keys==sorted(keys) and len(keys)==len(set(keys))


def path_check(path):
    assert len(path)<=4096 and "\\" not in path
    assert not any(ord(c)<32 or ord(c)==127 or c in ':<>"|?*' for c in path)
    for part in path.split("/"):
        assert part and part not in (".","..") and not part.endswith((" ","."))
        assert part.split(".")[0].upper() not in {"CON","PRN","AUX","NUL",*("COM"+str(n) for n in range(1,10)),*("LPT"+str(n) for n in range(1,10))}


def string_checks(v):
    if isinstance(v,str): v.encode("utf-8",errors="strict")
    if isinstance(v,list):
        for x in v: string_checks(x)
    if isinstance(v,dict):
        for k,x in v.items():
            string_checks(x)
            if k=="reason" and x is not None:
                assert 1<=len(x)<=256 and len(x.encode("utf-8"))<=1024
                assert all(not(ord(c)<32 or 127<=ord(c)<=159) for c in x)


def semantic(j,raw_length=None):
    assert (raw_length if raw_length is not None else len(encode(j)))<=262144
    string_checks(j)
    raw=j["inventory_json"].encode("utf-8",errors="strict")
    assert hashlib.sha256(raw).hexdigest()==j["inventory_sha256"]
    inv=parse(raw); assert matches(schema["$defs"]["inventory"],inv)
    assert all(inv[k]==j[k] for k in ("project_identity","migration_id"))
    roots,files,progress=inv["roots"],inv["files"],j["file_progress"]
    ordered(roots,lambda x:x["root_id"]);ordered(files,lambda x:x["entry_id"])
    ordered(progress,lambda x:x["entry_id"])
    assert [f["entry_id"] for f in files]==[p["entry_id"] for p in progress]
    by_root={r["root_id"]:r for r in roots}
    root_paths=set()
    for r in roots:
        path_check(r["relative_path"])
        assert r["relative_path"].casefold() not in root_paths
        root_paths.add(r["relative_path"].casefold())
        if r["layout"]=="LEGACY_FIXED":
            assert r["relative_path"]=="AIWork/.runtime/codedb/control/supervisor"
        else:
            version="1" if r["layout"]=="VERSIONED_V1" else "2"
            assert re.fullmatch(r"AIWork/\.runtime/codedb/control/contracts/[A-Za-z0-9._-]{1,64}/v"+version+r"/supervisor",r["relative_path"])
    paths=set();identities=set();targets=set()
    for f,p in zip(files,progress):
        path_check(f["relative_path"]); root=by_root[f["root_id"]]
        logical=(root["relative_path"]+"/"+f["relative_path"]).casefold()
        assert logical not in paths; paths.add(logical)
        ident=tuple(f["source_identity"][k] for k in ("volume_serial","file_id"))
        assert ident not in identities;identities.add(ident)
        if f["relative_path"] in ("supervisor-state.json","supervisor.lock","supervisor-error.json"):
            assert f["byte_length"]<=262144
        a=p["archive_receipt"]
        if a is not None:
            assert all(a[k]==f[k] for k in ("byte_length","sha256"))
            target=tuple(a["target_identity"][k] for k in ("volume_serial","file_id"))
            assert target not in targets;targets.add(target)
    assert not identities.intersection(targets)
    assert sum(f["byte_length"] for f in files)<=33554432
    origin,current=j["origin_attempt"],j["current_attempt"]
    for a in (origin,current):
        seconds=(timestamp(a["deadline_at"])-timestamp(a["admitted_at"])).total_seconds()
        assert 0<seconds<=20
    if origin["operation_id"]==current["operation_id"]: assert origin==current
    else: assert origin["state"]=="Failed"
    return inv


def transition(before,after):
    for j in (before,after):
        assert matches(schema,j);semantic(j)
    assert before["migration_state"]!="Completed"
    for k in ("project_identity","migration_id","inventory_json","inventory_sha256"):
        assert before[k]==after[k]
    assert after["journal_revision"]==before["journal_revision"]+1
    if before["origin_attempt"]["state"]!="Running":
        assert before["origin_attempt"]==after["origin_attempt"]
    b,a=before["current_attempt"],after["current_attempt"]
    if b["operation_id"]==a["operation_id"]:
        assert b["state"]=="Running"
        for k in ("operation_id","binding","admitted_at","deadline_at"): assert b[k]==a[k]
    else:
        assert a["state"]=="Running" and a["operation_id"]!=before["origin_attempt"]["operation_id"]
        # Actual old writer/I/O termination and new admission cannot be proven from these documents.
    order=["Planned","CopyIntent","Archived","RemoveIntent","Removed"]
    for bp,ap in zip(before["file_progress"],after["file_progress"]):
        assert bp["entry_id"]==ap["entry_id"]
        bi,ai=order.index(bp["stage"]),order.index(ap["stage"])
        assert bi<=ai<=bi+1
        for k in ("archive_receipt","absence_receipt"):
            if bp[k] is not None: assert bp[k]==ap[k]


inspect(schema)
results=[]
for case in examples["documents"]:
    raw=bytes.fromhex(case["raw_hex"]) if "raw_hex" in case else case["document_json"].encode("utf-8")
    parsed=None
    try: parsed=parse(raw); structural=matches(schema,parsed)
    except (ValueError,UnicodeError): structural=False
    accepted=False
    if structural:
        try: semantic(parsed,len(raw));accepted=True
        except (AssertionError,ValueError,KeyError,UnicodeError): pass
    assert (structural,accepted)==(case["expected_structure"],case["expected_accept"]), (case["name"],structural,accepted)
    results.append(dict(name=case["name"],structure=structural,accepted=accepted))
tr=[]
for case in examples["transitions"]:
    accepted=True
    try: transition(case["before"],case["after"])
    except (AssertionError,ValueError,KeyError): accepted=False
    assert accepted==case["expected_accept"],case["name"]
    tr.append(dict(name=case["name"],accepted=accepted))
report=dict(status="DESIGN_DOCUMENT_CHECK_PASS",scope="Limited schema keywords and synthetic document conditions only",
    input_sha256={p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in (SCHEMA,EXAMPLES)},
    counts=counts,documents=dict(total=len(results),accepted=sum(x["accepted"] for x in results)),
    transitions=dict(total=len(tr),accepted=sum(x["accepted"] for x in tr)),results=results,transition_results=tr,
    not_run=["standard validator certification","production parser","actual identity/admission/lease",
             "filesystem locks/containment", "flush/rename/deletion", "crash recovery", "performance", "Unity/MCP"])
(ROOT/"migration-journal.design-check.json").write_text(json.dumps(report,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
print(json.dumps({k:report[k] for k in ("status","counts","documents","transitions")}))
