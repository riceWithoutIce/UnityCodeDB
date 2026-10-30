"""Generate only task-local schemas and synthetic documents. No runtime access."""
import copy
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent


def compact(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def obj(fields, **extra):
    return dict(type="object", properties=fields, required=list(fields),
                additionalProperties=False, **extra)


def ref(name): return {"$ref": "#/$defs/" + name}
def null(value): return {"anyOf": [value, {"type": "null"}]}
def enum(values): return {"enum": values.split()}
def fixed(**values): return {"properties": {k: {"const": v} for k, v in values.items()}}
def rule(condition, result): return {"if": condition, "then": result}
def arr(item, low, high): return {"type": "array", "items": item, "minItems": low, "maxItems": high}


wire = json.loads((ROOT / "snapshot-wire.schema.draft.json").read_text(encoding="utf-8"))
defs = {k: copy.deepcopy(wire["$defs"][k]) for k in
        ("id", "hash", "project_identity", "revision", "time", "reason", "binding")}
ID, HASH, TIME, REV = (ref(k) for k in ("id", "hash", "time", "revision"))
HEX = lambda length: {"type": "string", "pattern": "^[0-9a-f]{" + str(length) + "}$(?![\\s\\S])"}
path = {"type": "string", "minLength": 1, "maxLength": 4096,
        "pattern": "^[^/\\\\]+(?:/[^/\\\\]+)*$(?![\\s\\S])"}
size = {"type": "integer", "minimum": 0, "maximum": 4194304}
failure = enum("COPY_FAILED TARGET_UNCONFIRMED SOURCE_CHANGED REMOVE_UNCONFIRMED "
               "JOURNAL_COMMIT_UNCONFIRMED DEADLINE_EXCEEDED OWNER_INVALIDATED BUDGET_EXCEEDED RECOVERY_BLOCKED")
defs["file_identity"] = obj(dict(volume_serial=HEX(16), file_id=HEX(32)))
defs["attempt"] = obj(dict(operation_id=ID, binding=ref("binding"), admitted_at=TIME,
    deadline_at=TIME, state=enum("Running Failed Completed"), completed_at=null(TIME),
    failure_code=null(failure), reason=null(ref("reason"))), allOf=[
        rule(fixed(state="Running"), fixed(completed_at=None, failure_code=None, reason=None)),
        rule(fixed(state="Completed"), {"properties": dict(completed_at=TIME,
             failure_code={"type": "null"}, reason={"type": "null"})}),
        rule(fixed(state="Failed"), {"properties": dict(completed_at=TIME,
             failure_code=failure, reason=ref("reason"))})])
defs["root_entry"] = obj(dict(root_id=ID, layout=enum("VERSIONED_V1 VERSIONED_V2 LEGACY_FIXED"),
                              relative_path=path))
defs["file_entry"] = obj(dict(entry_id=ID, root_id=ID, relative_path=path,
    source_identity=ref("file_identity"), byte_length=size, sha256=HASH))
defs["inventory"] = obj(dict(schema_version={"type": "integer", "const": 1},
    kind={"const": "codedb_authority_migration_inventory"}, project_identity=ref("project_identity"),
    migration_id=ID, observed_at=TIME, roots=arr(ref("root_entry"), 1, 8),
    files=arr(ref("file_entry"), 1, 128)))
defs["archive_receipt"] = obj(dict(target_identity=ref("file_identity"), byte_length=size,
                                   sha256=HASH, verified_at=TIME))
defs["absence_receipt"] = obj(dict(observed_at=TIME, basis=enum("RemovalConfirmed AbsentOnRecovery")))
defs["progress"] = obj(dict(entry_id=ID, stage=enum("Planned CopyIntent Archived RemoveIntent Removed"),
    archive_receipt=null(ref("archive_receipt")), absence_receipt=null(ref("absence_receipt"))), allOf=[
        rule({"properties": {"stage": enum("Planned CopyIntent")}}, fixed(archive_receipt=None, absence_receipt=None)),
        rule({"properties": {"stage": enum("Archived RemoveIntent")}},
             {"properties": dict(archive_receipt=ref("archive_receipt"), absence_receipt={"type": "null"})}),
        rule(fixed(stage="Removed"), {"properties": dict(archive_receipt=ref("archive_receipt"),
                                                      absence_receipt=ref("absence_receipt"))})])
defs["journal"] = obj(dict(schema_version={"type": "integer", "const": 1},
    kind={"const": "codedb_authority_migration_journal"}, project_identity=ref("project_identity"),
    migration_id=ID, journal_revision=REV, updated_at=TIME, origin_attempt=ref("attempt"),
    current_attempt=ref("attempt"), inventory_json={"type": "string", "minLength": 1,
        "contentMediaType": "application/json", "contentSchema": ref("inventory")},
    inventory_sha256=HASH, migration_state=enum("Active Stopped Completed"),
    file_progress=arr(ref("progress"), 1, 128)), allOf=[
        rule(fixed(migration_state="Active"), {"properties": {"current_attempt": fixed(state="Running")}}),
        rule(fixed(migration_state="Stopped"), {"properties": {"current_attempt": fixed(state="Failed")}}),
        rule(fixed(migration_state="Completed"), {"properties": dict(
            current_attempt=fixed(state="Completed"), file_progress={"items": fixed(stage="Removed")})})])
schema = {"$schema": "https://json-schema.org/draft/2020-12/schema",
          "title": "Migration journal DESIGN DRAFT - not a production parser",
          "$comment": "contentSchema is annotation; raw byte/hash, transitions, identity and I/O gates are separate.",
          "$ref": "#/$defs/journal", "$defs": defs}

T = "2026-10-30T00:00:00Z"
binding = dict(control_contract_id="design-control", control_contract_version=2,
    control_contract_sha256="1"*64, runtime_contract_sha256="2"*64, instance_id="3"*32,
    generation_id="poc.52", activation_epoch="4"*32, lifecycle_id="synthetic-only",
    owner_epoch="5"*32)
attempt = dict(operation_id="6"*32, binding=binding, admitted_at=T,
    deadline_at="2026-10-30T00:00:20Z", state="Running", completed_at=None,
    failure_code=None, reason=None)
inventory = dict(schema_version=1, kind="codedb_authority_migration_inventory",
    project_identity="sha256:"+"a"*64, migration_id="7"*32, observed_at=T,
    roots=[dict(root_id="8"*32, layout="VERSIONED_V2",
        relative_path="AIWork/.runtime/codedb/control/contracts/design-control/v2/supervisor")],
    files=[dict(entry_id="9"*32, root_id="8"*32, relative_path="supervisor-state.json",
        source_identity=dict(volume_serial="a"*16, file_id="b"*32), byte_length=100, sha256="c"*64)])


def put_inventory(j, inv):
    j["inventory_json"] = compact(inv)
    j["inventory_sha256"] = hashlib.sha256(j["inventory_json"].encode("utf-8")).hexdigest()


base = dict(schema_version=1, kind="codedb_authority_migration_journal",
    project_identity=inventory["project_identity"], migration_id=inventory["migration_id"],
    journal_revision=1, updated_at=T, origin_attempt=copy.deepcopy(attempt),
    current_attempt=copy.deepcopy(attempt), migration_state="Active",
    file_progress=[dict(entry_id="9"*32, stage="Planned", archive_receipt=None, absence_receipt=None)])
put_inventory(base, inventory)
receipt = dict(target_identity=dict(volume_serial="a"*16, file_id="d"*32), byte_length=100,
               sha256="c"*64, verified_at=T)


def stage(j, value):
    p=j["file_progress"][0]; p["stage"]=value
    p["archive_receipt"] = copy.deepcopy(receipt) if value in ("Archived", "RemoveIntent", "Removed") else None
    p["absence_receipt"] = dict(observed_at=T, basis="RemovalConfirmed") if value=="Removed" else None


def fail(j):
    j["migration_state"]="Stopped"
    a=j["current_attempt"]; a.update(state="Failed", completed_at=T,
        failure_code="REMOVE_UNCONFIRMED", reason="Synthetic result remains unconfirmed")
    if j["origin_attempt"]["operation_id"]==a["operation_id"]: j["origin_attempt"]=copy.deepcopy(a)


fixtures=[]
def add(name,j,accepted=True,structural=True):
    fixtures.append(dict(name=name, document_json=compact(j), expected_structure=structural, expected_accept=accepted))
def mutate(name,change,structural=True):
    j=copy.deepcopy(base); change(j); add(name,j,False,structural)
def mutate_inventory(name,change):
    j=copy.deepcopy(base); inv=copy.deepcopy(inventory); change(inv); put_inventory(j,inv); add(name,j,False)


for s in ("Planned", "CopyIntent", "Archived", "RemoveIntent", "Removed"):
    j=copy.deepcopy(base); stage(j,s); add("valid-"+s,j)
stopped=copy.deepcopy(base); stage(stopped,"RemoveIntent"); fail(stopped); add("stopped-intent",stopped)
recovery=copy.deepcopy(stopped); recovery["current_attempt"]=copy.deepcopy(attempt)
recovery["current_attempt"]["operation_id"]="e"*32
recovery["migration_state"]="Active"; recovery["journal_revision"]=2
add("explicit-recovery-running",recovery)
done=copy.deepcopy(recovery); stage(done,"Removed"); done["file_progress"][0]["absence_receipt"]["basis"]="AbsentOnRecovery"
done["current_attempt"].update(state="Completed", completed_at=T)
done["migration_state"]="Completed"; add("recovery-completed-origin-failed",done)
j=copy.deepcopy(base); stage(j,"Removed"); j["migration_state"]="Completed"
j["current_attempt"].update(state="Completed", completed_at=T);j["origin_attempt"]=copy.deepcopy(j["current_attempt"])
add("initial-completed",j)
mutate("unknown-field",lambda j:j.update(legacy_ready=True),False)
mutate("bool-revision",lambda j:j.update(journal_revision=True),False)
mutate("missing-field",lambda j:j.pop("origin_attempt"),False)
mutate("missing-archive-receipt",lambda j:j["file_progress"][0].update(stage="Archived"),False)
mutate("unearned-absence",lambda j:j["file_progress"][0].update(absence_receipt=dict(observed_at=T,basis="RemovalConfirmed")),False)
mutate("complete-with-planned",lambda j:j.update(migration_state="Completed"),False)
mutate("zero-files",lambda j:j.update(file_progress=[]),False)
mutate("unknown-failure",lambda j:(fail(j),j["current_attempt"].update(failure_code="OLD_READY")),False)
mutate("invalid-file-id",lambda j:(stage(j,"Archived"),j["file_progress"][0]["archive_receipt"]["target_identity"].update(file_id="old")),False)
mutate("wrong-inventory-hash",lambda j:j.update(inventory_sha256="0"*64))
mutate("foreign-journal-project",lambda j:j.update(project_identity="sha256:"+"0"*64))
mutate("foreign-migration",lambda j:j.update(migration_id="0"*32))
mutate("unmatched-progress",lambda j:j["file_progress"][0].update(entry_id="0"*32))
mutate("receipt-hash-mismatch",lambda j:(stage(j,"Archived"),j["file_progress"][0]["archive_receipt"].update(sha256="0"*64)))
mutate("origin-running-on-recovery",lambda j:j["current_attempt"].update(operation_id="e"*32))
mutate("same-request-different-content",lambda j:j["current_attempt"].update(reason="Synthetic mismatch"),False)
mutate("window-extended",lambda j:(j["origin_attempt"].update(deadline_at="2026-10-30T00:00:21Z"),j["current_attempt"].update(deadline_at="2026-10-30T00:00:21Z")))
mutate_inventory("path-dotdot",lambda i:i["files"][0].update(relative_path="../foreign.json"))
mutate_inventory("ads-path",lambda i:i["files"][0].update(relative_path="state.json:stream"))
mutate_inventory("reserved-device-path",lambda i:i["files"][0].update(relative_path="CON.json"))
mutate_inventory("unknown-root",lambda i:i["files"][0].update(root_id="0"*32))
mutate_inventory("root-layout-mismatch",lambda i:i["roots"][0].update(layout="LEGACY_FIXED"))
mutate_inventory("format-size-exceeded",lambda i:i["files"][0].update(byte_length=262145))
mutate_inventory("physical-alias",lambda i:(i["files"].append(copy.deepcopy(i["files"][0])),i["files"][1].update(entry_id="f"*32,relative_path="supervisor-error.json")))
mutate_inventory("physical-alias-reordered-keys",lambda i:(i["files"].append(copy.deepcopy(i["files"][0])),i["files"][1].update(entry_id="f"*32,relative_path="supervisor-error.json",source_identity=dict(file_id="b"*32,volume_serial="a"*16))))
mutate_inventory("empty-inventory",lambda i:i.update(files=[]))
j=copy.deepcopy(base); j["inventory_json"]='{"schema_version":1,"schema_version":1}'
j["inventory_sha256"]=hashlib.sha256(j["inventory_json"].encode()).hexdigest();add("duplicate-inner-field",j,False)
for name,raw in [("bom", b"\xef\xbb\xbf"+compact(base).encode()),("invalid-utf8",b"\xff"),
    ("duplicate-outer",compact(base)[:-1].encode()+b',"journal_revision":1}'),
    ("case-conflict",compact(base)[:-1].encode()+b',"Journal_Revision":1}'),
    ("multiple-roots",compact(base).encode()+b' {}')]:
    fixtures.append(dict(name=name,raw_hex=raw.hex(),expected_structure=False,expected_accept=False))
j=copy.deepcopy(base);inv=copy.deepcopy(inventory)
inv["files"][0]["relative_path"]="x"*4000+".json"
inv["files"]=[dict(copy.deepcopy(inv["files"][0]), entry_id=f"{n:032x}",
    source_identity=dict(volume_serial="a"*16,file_id=f"{n:032x}"),relative_path="x"*4000+f"{n}.json") for n in range(1,129)]
j["file_progress"]=[dict(entry_id=f["entry_id"],stage="Planned",archive_receipt=None,absence_receipt=None) for f in inv["files"]]
put_inventory(j,inv);add("combined-journal-overflow",j,False)

transitions=[]
def pair(name,before,after,accepted):
    transitions.append(dict(name=name,before=before,after=after,expected_accept=accepted))
j=copy.deepcopy(base);stage(j,"CopyIntent");j["journal_revision"]=2;pair("intent-before-copy",base,j,True)
k=copy.deepcopy(j);stage(k,"Archived");k["journal_revision"]=3;pair("receipt-commit",j,k,True)
bad=copy.deepcopy(base);stage(bad,"Archived");bad["journal_revision"]=2;pair("skip-intent",base,bad,False)
bad=copy.deepcopy(k);stage(bad,"Planned");bad["journal_revision"]=4;pair("regress-stage",k,bad,False)
pair("admit-explicit-recovery",stopped,recovery,True)
bad=copy.deepcopy(recovery);bad["origin_attempt"]=copy.deepcopy(attempt);pair("rewrite-original-terminal",stopped,bad,False)
bad=copy.deepcopy(j);bad["journal_revision"]=1;pair("revision-replay",base,bad,False)
bad=copy.deepcopy(j);iv=copy.deepcopy(inventory);iv["files"][0]["sha256"]="f"*64;put_inventory(bad,iv)
pair("replan-inventory",base,bad,False)

# Capacity boundaries are synthetic document sizes, never generated runtime trees.
def inventory_case(name,inv,accepted):
    j=copy.deepcopy(base);put_inventory(j,inv)
    j["file_progress"]=[dict(entry_id=f["entry_id"],stage="Planned",archive_receipt=None,absence_receipt=None) for f in inv["files"]]
    add(name,j,accepted)

iv=copy.deepcopy(inventory)
iv["roots"]=[];iv["files"]=[]
for n in range(1,9):
    iv["roots"].append(dict(root_id=f"{n:032x}",layout="VERSIONED_V2",
        relative_path=f"AIWork/.runtime/codedb/control/contracts/design-{n}/v2/supervisor"))
    iv["files"].append(dict(entry_id=f"{n:032x}",root_id=f"{n:032x}",relative_path="supervisor-events.jsonl",
        source_identity=dict(volume_serial="a"*16,file_id=f"{n:032x}"),byte_length=4194304,sha256="c"*64))
inventory_case("eight-roots-32MiB",iv,True)
bad=copy.deepcopy(iv);bad["roots"].append(dict(root_id="f"*32,layout="LEGACY_FIXED",
    relative_path="AIWork/.runtime/codedb/control/supervisor"));inventory_case("nine-roots",bad,False)
bad=copy.deepcopy(iv);bad["files"].append(dict(entry_id="f"*32,root_id=iv["roots"][0]["root_id"],
    relative_path="supervisor-error.json",source_identity=dict(volume_serial="a"*16,file_id="f"*32),byte_length=1,sha256="c"*64))
inventory_case("aggregate-over-32MiB",bad,False)
bad=copy.deepcopy(iv);bad["files"][0]["byte_length"]=4194305;inventory_case("file-over-4MiB",bad,False)
iv=copy.deepcopy(inventory)
iv["files"]=[dict(entry_id=f"{n:032x}",root_id="8"*32,relative_path=f"record-{n}.json",
    source_identity=dict(volume_serial="a"*16,file_id=f"{n:032x}"),byte_length=0,sha256="c"*64) for n in range(1,129)]
inventory_case("128-short-record-shapes",iv,True)
iv["files"].append(dict(copy.deepcopy(iv["files"][-1]),entry_id=f"{129:032x}",relative_path="record-129.json",
    source_identity=dict(volume_serial="a"*16,file_id=f"{129:032x}")))
j=copy.deepcopy(base);put_inventory(j,iv)
add("129-inner-files",j,False)
raw=compact(base).encode()
for name,length,accepted in [("raw-262144-bytes",262144,True),("raw-262145-bytes",262145,False)]:
    fixtures.append(dict(name=name,document_json=(raw+b" "*(length-len(raw))).decode(),
                         expected_structure=True,expected_accept=accepted))
j=copy.deepcopy(stopped);j["current_attempt"]["reason"]="\U0001f642"*256
j["origin_attempt"]=copy.deepcopy(j["current_attempt"]);add("reason-256-scalars-1024-bytes",j)
j=copy.deepcopy(stopped);j["current_attempt"]["reason"]="bad\ud800"
j["origin_attempt"]=copy.deepcopy(j["current_attempt"])
fixtures.append(dict(name="escaped-unpaired-surrogate",document_json=json.dumps(j,ensure_ascii=True),
                     expected_structure=True,expected_accept=False))

for name,value in [("migration-journal.schema.draft.json",schema),
                   ("migration-journal.examples.json",dict(scope="SYNTHETIC_ONLY",documents=fixtures,transitions=transitions))]:
    (ROOT/name).write_text(json.dumps(value,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
print(compact(dict(documents=len(fixtures),transitions=len(transitions),scope="DESIGN_ONLY")))
