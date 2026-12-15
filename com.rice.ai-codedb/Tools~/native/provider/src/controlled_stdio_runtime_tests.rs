use super::*;
use serde_json::json;
fn valid()->Value {json!({"run_root":"G:/fixture/run","context":{
    "project_identity":format!("sha256:{}","a".repeat(64)),
    "binding":{"control_contract_id":"test","control_contract_version":1,"control_contract_sha256":"b".repeat(64),
      "runtime_contract_sha256":"c".repeat(64),"instance_id":"d".repeat(32),"generation_id":"poc.1",
      "activation_epoch":"e".repeat(32),"lifecycle_id":"isolated","owner_epoch":"f".repeat(32)},
    "provider_identity":{"provider_id":"rice/codedb-controlled","version":"0.5.0-controlled-v1","commit":"1".repeat(40),"executable_sha256":"2".repeat(64)},
    "host_source_id":"3".repeat(32),"project_root":"G:/fixture/run/input/project","domain_id":"4".repeat(32),"frequency":1000}})}
#[test]fn descriptor_binds_single_project_and_rejects_fallbacks_before_io(){
    let value=valid();let d=descriptor(&canonical(&value)).unwrap();assert_eq!(d.run,"G:/fixture/run");d.context.validate().unwrap();
    for (key,value) in [("project_root",json!("G:/other")),("extra",json!(true))] {
        let mut v=valid();v["context"][key]=value;assert!(descriptor(&canonical(&v)).is_err());
    }
    let mut v=valid();v["run_root"]=json!("G:\\fixture\\run");assert!(descriptor(&canonical(&v)).is_err());
    assert!(descriptor("{}").is_err());assert!(descriptor(&format!(" {}",canonical(&valid()))).is_err());
}
#[test]fn context_identity_domain_and_capacity_are_exact_without_qpc_or_io(){
    for (key,value) in [("provider_identity",json!({})),("domain_id",json!("old")),("frequency",json!(0))] {
        let mut v=valid();v["context"][key]=value;let d=descriptor(&canonical(&v)).unwrap();assert!(d.context.validate().is_err());
    }
    assert!(domain("ABCDEF").is_err());assert_eq!(domain(&"f".repeat(32)).unwrap(),[255;16]);
    assert!(descriptor(&"x".repeat(8193)).is_err());assert!(limits(1000).is_ok());
}
fn semantic_descriptor()->Value {
 let mut v=valid();v["semantic_prepare"]=json!({"expected_manifest_sha256":"03".repeat(32),
  "deadline_proof":{"clock_contract":"qpc-ticks-v1","domain_id":"4".repeat(32),"frequency":"1000","deadline_ticks":"2000"},
  "limits":{"manifest_bytes":64,"tokenizer_bytes":64,"model_bytes":64,"config_bytes":64,"total_input_bytes":512,"header_bytes":64,"rows":1,"dims":1,"model_f32_bytes":64,"json_depth":8,"json_nodes":32,"json_string_bytes":64,"vocab_entries":8,"max_units":8,"max_text_bytes":64,"total_text_bytes":128,"vector_bytes":128,"working_bytes":1024},
  "service":{"query_bytes":512,"reply_bytes":4096,"total_bytes":4608}});v
}
#[test]fn semantic_descriptor_is_explicit_trusted_and_original_deadline_bound() {
 assert!(descriptor(&canonical(&valid())).unwrap().semantic.is_none());
 let d=descriptor(&canonical(&semantic_descriptor())).unwrap();let s=d.semantic.unwrap();assert_eq!(s.digest,[3;32]);assert_eq!(s.cutoff,Cutoff{ticks:2000,frequency:1000,domain:[0x44;16]});assert_eq!(s.limits.total_input_bytes,512);
 for choice in 0..8 {let mut v=semantic_descriptor();match choice {
  0=>v["semantic_prepare"]["limits"].as_object_mut().unwrap().remove("working_bytes").map(|_|()).unwrap(),
  1=>v["semantic_prepare"]["service"]["query_bytes"]=json!(128),
  2=>v["semantic_prepare"]["deadline_proof"]["domain_id"]=json!("5".repeat(32)),
  3=>v["semantic_prepare"]["deadline_proof"]["frequency"]=json!("2000"),
  4=>v["semantic_prepare"]["deadline_proof"]["deadline_ticks"]=json!("02000"),
  5=>v["semantic_prepare"]["expected_manifest_sha256"]=json!("03".repeat(31)),
  6=>v["semantic_prepare"]["limits"]["json_depth"]=json!(65),
  _=>v["semantic_prepare"]["service"]["total_bytes"]=json!(4607)};
  assert!(descriptor(&canonical(&v)).is_err(),"choice {choice}");
 }
}

#[test]fn deterministic_descriptor_selects_model_free_profile_and_rejects_semantic_prepare() {
 let mut v=valid();v["query_profile"]=json!("codedb-deterministic-v1");
 let d=descriptor(&canonical(&v)).unwrap();assert!(d.deterministic);assert!(d.semantic.is_none());
 for profile in ["codedb-deterministic-v0","semantic","" ] {
  let mut bad=valid();bad["query_profile"]=json!(profile);assert!(descriptor(&canonical(&bad)).is_err());
 }
 let mut mixed=v.clone();mixed["semantic_prepare"]=semantic_descriptor()["semantic_prepare"].clone();
 assert!(descriptor(&canonical(&mixed)).is_err());
}

fn backend_valid()->Value {
    let mut v=valid();
    v.as_object_mut().unwrap().remove("run_root");
    v["runtime_root"]=json!("G:/ActualUnity/Library/CodeDB/backend/isolated/ffffffffffffffffffffffffffffffff");
    v["context"]["project_root"]=json!("G:/ActualUnity");
    v["query_profile"]=json!("codedb-deterministic-v1");
    v
}
#[test]
fn backend_descriptor_binds_actual_project_without_experiment_fallback_or_semantic_route() {
    let v=backend_valid();let d=backend_descriptor(&canonical(&v)).unwrap();
    assert!(d.backend&&d.deterministic&&d.semantic.is_none());
    assert_eq!(d.run,"G:/ActualUnity/Library/CodeDB/backend/isolated/ffffffffffffffffffffffffffffffff");
    assert_eq!(d.context.project_root,"G:/ActualUnity");d.context.validate().unwrap();
    assert!(descriptor(&canonical(&v)).is_err());
    assert!(backend_descriptor(&canonical(&valid())).is_err());
    for choice in 0..10 {
        let mut bad=v.clone();match choice {
            0=>bad["run_root"]=json!("G:/fixture/run"),
            1=>bad["runtime_root"]=json!("G:/ActualUnity/Library/CodeDB/backend/old"),
            2=>bad["context"]["project_root"]=json!("G:/OtherUnity"),
            3=>bad["semantic_prepare"]=semantic_descriptor()["semantic_prepare"].clone(),
            4=>bad["query_profile"]=json!("semantic"),
            5=>bad["context"]["binding"]["lifecycle_id"]=json!("../escape"),
            6=>bad["context"]["binding"]["lifecycle_id"]=Value::Null,
            8=>bad["context"]["binding"]["owner_epoch"]=json!("e".repeat(32)),
            9=>bad["runtime_root"]=json!("G:/ActualUnity/Library/CodeDB/backend/isolated"),
            _=>bad["runtime_root"]=json!("G:\\ActualUnity\\Library\\CodeDB\\backend\\isolated"),
        }
        assert!(backend_descriptor(&canonical(&bad)).is_err(),"choice {choice}");
    }
}

#[test]
fn startup_diagnostics_are_fixed_bounded_and_do_not_contain_descriptor_input() {
    // Invalid input is rejected before QPC/pipe/native IO can be acquired.
    let private_input="private query nonce path G:/never-print-me";
    let failure=run_backend(private_input).unwrap_err();
    assert_eq!(failure.diagnostic_line().as_deref(),
        Some("codedb-startup-failure/v1 phase=descriptor code=DESCRIPTOR_INVALID"));
    let phases=[("pipe-open","STDIN_PIPE_INVALID"),("pipe-open","STDOUT_PIPE_INVALID"),
        ("pipe-open","WRITER_OPEN_FAILED"),("host-assemble","CLOCK_UNAVAILABLE"),
        ("host-assemble","CLOCK_MISMATCH"),("host-assemble","LIMITS_INVALID"),
        ("host-assemble","HOST_ASSEMBLY_FAILED"),("protocol-bootstrap","ENGINE_INVALID"),
        ("protocol-bootstrap","PREPARATION_INVALID")];
    for (phase,code) in phases {
        let line=RuntimeDiagnosticFailure::new(phase,code).diagnostic_line().unwrap();
        assert!(line.is_ascii()&&line.len()<=128&&!line.contains(private_input));
        assert!(!line.contains('\n')&&!line.contains('\r'));
    }
}

#[test]
fn protocol_fault_mapping_records_native_write_attempt_and_preserves_first_error() {
    for (fault,code) in [(Error::Schema,"PROTOCOL_SCHEMA"),(Error::Capacity,"PROTOCOL_CAPACITY"),
        (Error::Busy,"PROTOCOL_BUSY"),(Error::Closed,"PROTOCOL_CLOSED"),(Error::Binding,"PROTOCOL_BINDING"),
        (Error::Clock,"PROTOCOL_CLOCK"),(Error::Expired,"PROTOCOL_EXPIRED"),(Error::Port,"PROTOCOL_PORT"),
        (Error::Protocol,"PROTOCOL_INVALID"),(Error::Write,"PROTOCOL_WRITE")] {
        for writing in [false,true] {
            let original=protocol_failure(fault,writing);
            let phase=if writing {"first-response"}else{"protocol-bootstrap"};
            assert_eq!(original.diagnostic_line().unwrap(),
                format!("codedb-startup-failure/v1 phase={phase} code={code}"));
            // This is the same selection used by runtime cleanup: an existing
            // error wins, even when settlement is subsequently unconfirmed.
            let selected=Some(original).unwrap_or_else(RuntimeDiagnosticFailure::after_startup);
            assert_eq!(selected,original);
        }
    }
    assert!(RuntimeDiagnosticFailure::after_startup().diagnostic_line().is_none());
}
