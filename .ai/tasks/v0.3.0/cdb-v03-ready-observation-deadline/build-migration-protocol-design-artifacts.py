"""Generate task-local protocol schemas/examples only; never executes grants or IPC."""
import copy
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent
def obj(p, **x): return dict(type="object", properties=p, required=list(p), additionalProperties=False, **x)
def ref(k): return {"$ref": "#/$defs/"+k}
def enum(s): return {"enum": s.split()}
def null(s): return {"anyOf": [s, {"type": "null"}]}
def fixed(**v): return {"properties": {k: {"const": x} for k,x in v.items()}}
def rule(a,b): return {"if": a, "then": b}
def integer(a,b): return dict(type="integer",minimum=a,maximum=b)
common = json.loads((ROOT/"snapshot-wire.schema.draft.json").read_text(encoding="utf-8"))["$defs"]
defs = {k:copy.deepcopy(common[k]) for k in ("id","hash","project_identity","revision","time","reason","binding")}
ID,TIME,REASON = ref("id"),ref("time"),ref("reason")
path = dict(type="string",minLength=1,maxLength=4096,pattern="^[^/\\\\]+(?:/[^/\\\\]+)*$(?![\\s\\S])")
defs["evidence"] = obj(dict(relative_path=path,byte_length=integer(0,262144),sha256=ref("hash")))
defs["target"] = obj(dict(root_id=ID,layout=enum("VERSIONED_V1 VERSIONED_V2 LEGACY_FIXED"),
                          relative_root=path,identity_evidence=ref("evidence")))
STAGES = enum("Discovery OldOwnerDrain ExitVerify Inventory Copy TargetVerify SourceVerify Remove JournalCommit Finalize")
FILE_STAGES = enum("Copy TargetVerify SourceVerify Remove")
# Keep the exact enum authoritative; JournalCommit has no file entry id.
SEQ = integer(1,1024)
def base(kind):
    return dict(schema_version={"type":"integer","const":1},kind={"const":kind},
                project_identity=ref("project_identity"),migration_id=ID,operation_id=ID)
def condition_entry():
    return [rule({"properties":{"stage_id":FILE_STAGES}}, {"properties":{"entry_id":ID}}),
        rule({"properties":{"stage_id":enum("Discovery OldOwnerDrain ExitVerify Inventory JournalCommit Finalize")}},fixed(entry_id=None))]
grant = base("codedb_migration_budget_grant")
grant.update(binding=ref("binding"),stage_id=STAGES,entry_id=null(ID),grant_sequence=SEQ,
             granted_budget_ms=integer(1,20000),parent_remaining_ms=integer(1,20000),issued_at=TIME)
defs["grant"] = obj(grant,allOf=condition_entry())
request = base("codedb_migration_drain_request")
request.update(binding=ref("binding"),target=ref("target"),request_kind={"const":"DrainThenStop"},budget_grant=ref("grant"))
defs["request"] = obj(request)
status = base("codedb_migration_drain_status")
drain_fail = enum("DRAIN_REJECTED DRAIN_TIMEOUT OWNER_CHANGED EVIDENCE_UNAVAILABLE INCOMPATIBLE_PROTOCOL")
status.update(target=ref("target"),grant_sequence=SEQ,state=enum("Accepted Draining ServiceStopped Failed Unknown"),
              accepted_at=null(TIME),reported_at=TIME,active_work_count=null(integer(0,16)),
              terminal_evidence=null(ref("evidence")),failure_code=null(drain_fail),reason=null(REASON))
defs["status"] = obj(status,allOf=[
    rule({"properties":{"state":enum("Accepted Draining ServiceStopped")}},
         {"properties":dict(accepted_at=TIME,failure_code={"type":"null"},reason={"type":"null"})}),
    rule({"properties":{"state":enum("Failed Unknown")}}, {"properties":dict(failure_code=drain_fail,reason=REASON)}),
    rule(fixed(state="ServiceStopped"), {"properties":dict(active_work_count={"const":0},terminal_evidence=ref("evidence"))})])
defs["process"] = obj(dict(pid=integer(1,2147483647),start_identity=dict(type="string",pattern="^[A-Za-z0-9._-]{1,128}$(?![\\s\\S])"),
                           disposition=enum("OriginalExited OriginalAlive Unverifiable")))
exit_check=base("codedb_migration_exit_check")
exit_fail=enum("OWNER_STILL_ACTIVE LOCK_STILL_HELD EVIDENCE_UNAVAILABLE BINDING_CONFLICT PROTECTED_REFERENCE")
exit_check.update(target=ref("target"),checked_at=TIME,terminal_evidence=null(ref("evidence")),
    process_evidence=null(ref("process")),lock_disposition=enum("Released StillHeld Unverifiable"),
    protected_references_clear={"type":"boolean"},outcome=enum("VerifiedStopped NotStopped Unknown"),
    failure_code=null(exit_fail),reason=null(REASON))
defs["exit_check"] = obj(exit_check,allOf=[
    rule(fixed(outcome="VerifiedStopped"), {"properties":dict(terminal_evidence=ref("evidence"),
        process_evidence={"allOf":[ref("process"),fixed(disposition="OriginalExited")]},
        lock_disposition={"const":"Released"},protected_references_clear={"const":True},
        failure_code={"type":"null"},reason={"type":"null"})}),
    rule({"properties":{"outcome":enum("NotStopped Unknown")}}, {"properties":dict(failure_code=exit_fail,reason=REASON)})])
result=base("codedb_migration_stage_result")
result_fail=enum("STAGE_FAILED DEADLINE_EXCEEDED OWNER_INVALIDATED IO_UNCONFIRMED")
result.update(stage_id=STAGES,entry_id=null(ID),grant_sequence=SEQ,elapsed_ms=integer(0,2147483647),
    disposition=enum("Completed Failed TimedOut Unknown"),observed_at=TIME,
    failure_code=null(result_fail),reason=null(REASON))
defs["result"] = obj(result,allOf=condition_entry()+[
    rule(fixed(disposition="Completed"),fixed(failure_code=None,reason=None)),
    rule({"properties":{"disposition":enum("Failed TimedOut Unknown")}}, {"properties":dict(failure_code=result_fail,reason=REASON)})])
schema = {"$schema":"https://json-schema.org/draft/2020-12/schema",
    "title":"Migration protocol DESIGN ONLY - does not authorize IPC or side effects",
    "$comment":"R1 excludes remote side effects; evidence authenticity, message pairing, clocks and budget grants need independent gates.",
    "oneOf":[ref(k) for k in ("grant","request","status","exit_check","result")],"$defs":defs}

T="2026-10-30T00:00:00Z"
B=dict(control_contract_id="synthetic",control_contract_version=2,control_contract_sha256="1"*64,
       runtime_contract_sha256="2"*64,instance_id="3"*32,generation_id="poc.52",activation_epoch="4"*32,
       lifecycle_id="synthetic-only",owner_epoch="5"*32)
E=dict(relative_path="AIWork/.runtime/codedb/control/contracts/synthetic/v2/supervisor/supervisor-state.json",byte_length=100,sha256="a"*64)
TARGET=dict(root_id="6"*32,layout="VERSIONED_V2",relative_root="AIWork/.runtime/codedb/control/contracts/synthetic/v2/supervisor",identity_evidence=E)
def message(kind):
    return dict(schema_version=1,kind=kind,project_identity="sha256:"+"b"*64,migration_id="7"*32,operation_id="8"*32)
g=message("codedb_migration_budget_grant")
g.update(binding=B,stage_id="OldOwnerDrain",entry_id=None,grant_sequence=1,granted_budget_ms=8000,parent_remaining_ms=20000,issued_at=T)
q=message("codedb_migration_drain_request")
q.update(binding=B,target=TARGET,request_kind="DrainThenStop",budget_grant=copy.deepcopy(g))
s=message("codedb_migration_drain_status")
s.update(target=TARGET,grant_sequence=1,state="Accepted",accepted_at=T,reported_at=T,
         active_work_count=0,terminal_evidence=None,failure_code=None,reason=None)
x=message("codedb_migration_exit_check")
x.update(target=TARGET,checked_at=T,terminal_evidence=E,
    process_evidence=dict(pid=1234,start_identity="synthetic-start",disposition="OriginalExited"),
    lock_disposition="Released",protected_references_clear=True,outcome="VerifiedStopped",failure_code=None,reason=None)
r=message("codedb_migration_stage_result")
r.update(stage_id="OldOwnerDrain",entry_id=None,grant_sequence=1,elapsed_ms=7000,
         disposition="Completed",observed_at=T,failure_code=None,reason=None)
cases=[]
def add(name,document,accept=True,structure=True,context=None):
    cases.append(dict(name=name,document=document,expected_structure=structure,expected_accept=accept,context=context))
def mutate(name,source,fn,structure=True,context=None):
    v=copy.deepcopy(source);fn(v);add(name,v,False,structure,context)
add("valid-grant",g);add("valid-request",q);add("valid-accepted",s);add("external-exit-conclusion",x)
add("valid-completed-result",r,context=dict(grant=g))
st=copy.deepcopy(s);st.update(state="ServiceStopped",terminal_evidence=E);add("service-stopped-not-process-exit",st)
unk=copy.deepcopy(s);unk.update(state="Unknown",accepted_at=None,active_work_count=None,
    failure_code="EVIDENCE_UNAVAILABLE",reason="Synthetic evidence unavailable");add("unknown-service",unk)
unk=copy.deepcopy(x);unk.update(process_evidence=None,terminal_evidence=None,lock_disposition="Unverifiable",
    outcome="Unknown",failure_code="EVIDENCE_UNAVAILABLE",reason="Synthetic evidence unavailable");add("unknown-exit",unk)
late=copy.deepcopy(r);late.update(elapsed_ms=9000,disposition="TimedOut",failure_code="DEADLINE_EXCEEDED",reason="Synthetic timeout")
add("honest-late-timeout",late,context=dict(grant=g))
cg=copy.deepcopy(g);cg.update(stage_id="Copy",entry_id="9"*32,granted_budget_ms=200,parent_remaining_ms=300)
add("file-grant",cg)
for seq in (1,1024):
    v=copy.deepcopy(g);v["grant_sequence"]=seq;add("grant-sequence-"+str(seq),v)
mutate("sequence-over-limit",g,lambda v:v.update(grant_sequence=1025),False)
mutate("bool-budget",g,lambda v:v.update(granted_budget_ms=True),False)
mutate("empty-budget",g,lambda v:v.update(granted_budget_ms=0),False)
mutate("unknown-field",g,lambda v:v.update(attempt_id="0"*32),False)
mutate("invented-file-stage",g,lambda v:v.update(stage_id="FlushCopy"),False)
mutate("wrong-entry-null",cg,lambda v:v.update(entry_id=None),False)
mutate("non-file-with-entry",g,lambda v:v.update(entry_id="9"*32),False)
mutate("grant-over-parent",g,lambda v:v.update(granted_budget_ms=20000,parent_remaining_ms=10))
mutate("drain-over-8s",g,lambda v:v.update(granted_budget_ms=8001))
mutate("journal-over-200ms",g,lambda v:v.update(stage_id="JournalCommit",granted_budget_ms=201))
mutate("parent-binding-mismatch",q,lambda v:v["budget_grant"]["binding"].update(owner_epoch="0"*32))
mutate("parent-operation-mismatch",q,lambda v:v["budget_grant"].update(operation_id="0"*32))
mutate("request-wrong-grant-stage",q,lambda v:v["budget_grant"].update(stage_id="Inventory"))
mutate("self-reported-process-exit",s,lambda v:v.update(state="Stopped"),False)
mutate("service-stopped-with-work",st,lambda v:v.update(active_work_count=1),False)
mutate("service-no-terminal",st,lambda v:v.update(terminal_evidence=None),False)
mutate("verified-but-live",x,lambda v:v["process_evidence"].update(disposition="OriginalAlive"),False)
mutate("verified-but-lock-held",x,lambda v:v.update(lock_disposition="StillHeld"),False)
mutate("verified-without-process",x,lambda v:v.update(process_evidence=None),False)
mutate("verified-protected",x,lambda v:v.update(protected_references_clear=False),False)
mutate("pid-zero",x,lambda v:v["process_evidence"].update(pid=0),False)
mutate("fake-layout-root",q,lambda v:v["target"].update(layout="LEGACY_FIXED"))
mutate("old-evidence-escape",q,lambda v:v["target"]["identity_evidence"].update(relative_path="../foreign.json"))
mutate("completed-too-late",r,lambda v:v.update(elapsed_ms=9000),context=dict(grant=g))
mutate("result-wrong-sequence",r,lambda v:v.update(grant_sequence=2),context=dict(grant=g))
mutate("result-wrong-operation",r,lambda v:v.update(operation_id="0"*32),context=dict(grant=g))
mutate("completed-failure-field",r,lambda v:v.update(failure_code="DEADLINE_EXCEEDED"),False,dict(grant=g))
mutate("negative-elapsed",r,lambda v:v.update(elapsed_ms=-1),False,dict(grant=g))
for stage,cap in dict(Discovery=5000,OldOwnerDrain=8000,ExitVerify=500,Inventory=5000,
                      Copy=6000,TargetVerify=6000,SourceVerify=6000,Remove=6000,JournalCommit=200,Finalize=500).items():
    v=copy.deepcopy(g);v.update(stage_id=stage,granted_budget_ms=cap,
        entry_id="9"*32 if stage in ("Copy","TargetVerify","SourceVerify","Remove") else None)
    add("stage-cap-"+stage,v)
    mutate("stage-cap-exceeded-"+stage,v,lambda d,c=cap:d.update(granted_budget_ms=c+1))
# Finite models verify logical budget decisions, not clocks or actual process execution.
models=[
    dict(name="consume-time",parent=1000,elapsed=200,window=600,requested=600,expected=True),
    dict(name="queue-exhausts-budget",parent=1000,elapsed=1000,window=600,requested=1,expected=False),
    dict(name="window-cap",parent=1000,elapsed=100,window=200,requested=201,expected=False),
    dict(name="utc-cannot-renew",parent=1000,elapsed=1100,window=600,requested=1,expected=False),
    dict(name="remote-grant-not-authorization",parent=100,elapsed=90,window=100,requested=10,remote=True,expected=False),
]
for name,data in [("migration-protocol.schema.draft.json",schema),
                  ("migration-protocol.examples.json",dict(scope="SYNTHETIC_ONLY",documents=cases,budget_models=models))]:
    (ROOT/name).write_text(json.dumps(data,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
print(json.dumps(dict(documents=len(cases),budget_models=len(models),scope="DESIGN_ONLY")))
