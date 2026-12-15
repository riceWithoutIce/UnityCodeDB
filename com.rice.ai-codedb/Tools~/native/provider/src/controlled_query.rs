// Rice-authored typed indexed lane. No queue, Manager, filesystem or model IO.
#[derive(Clone,Copy,Debug,PartialEq,Eq)]
pub(crate) struct QuerySample {pub ticks:i64,pub frequency:i64,pub domain:[u8;16]}
#[derive(Clone,Copy,Debug,PartialEq,Eq)]
pub(crate) struct QueryDeadline {pub ticks:i64,pub frequency:i64,pub domain:[u8;16]}
use serde_json::Value;
use crate::indexer::ReadySemanticResources;

#[derive(Clone,Debug,PartialEq,Eq)]
pub(crate) enum IndexedQuery {
    Read {path:String,start_line:u32,end_line:u32},
    TextSearch {query:String,limit:u8},
    Search {query:String,limit:u8,resources:Option<ReadySemanticResources>},
    Context {query:String,max_files:u8,resources:Option<ReadySemanticResources>},
    /// Mainline code-index search. This is deliberately distinct from the
    /// semantic Search variant: it cannot carry or lazily acquire model
    /// resources and is dispatched only by the deterministic profile.
    DeterministicSearch {query:String,limit:u8},
    DeterministicContext {query:String,max_files:u8},
}
impl std::fmt::Display for QueryFailure {
    fn fmt(&self,f:&mut std::fmt::Formatter<'_>)->std::fmt::Result {f.write_str(self.text())}
}
impl std::error::Error for QueryFailure {}
#[derive(Clone,Copy,Debug,PartialEq,Eq)]
pub(crate) enum QueryFailure {Invalid,Unsupported,Expired,Clock,Query,OutputTooLarge}
impl QueryFailure {
    pub(crate) fn text(self)->&'static str {match self {
        Self::Invalid=>"controlled query input rejected",Self::Unsupported=>"controlled query capability unavailable",
        Self::Expired=>"controlled query original deadline expired",Self::Clock=>"controlled query clock unavailable",
        Self::Query=>"controlled indexed query failed",Self::OutputTooLarge=>"controlled query output too large",
    }}
}
fn exact(v:&Value,keys:&[&str])->bool {
    v.as_object().is_some_and(|o|o.len()==keys.len()&&keys.iter().all(|k|o.contains_key(*k)))
}
pub(crate) fn relative(path:&str)->bool {
    !path.is_empty()&&!path.contains(['\\',':','\0','*','?','"','<','>','|'])&&
        path.split('/').all(|p|!p.is_empty()&&p!="."&&p!=".."&&!p.ends_with(['.',' '])&&
            !p.chars().any(|c|c<' '||c=='\u{7f}')&&{
                let stem=p.split('.').next().unwrap_or("").to_ascii_uppercase();
                !matches!(stem.as_str(),"CON"|"PRN"|"AUX"|"NUL"|"COM1"|"COM2"|"COM3"|"COM4"|"COM5"|"COM6"|"COM7"|"COM8"|"COM9"|"LPT1"|"LPT2"|"LPT3"|"LPT4"|"LPT5"|"LPT6"|"LPT7"|"LPT8"|"LPT9")
            })
}
impl IndexedQuery {
    pub(crate) fn parse(name:&str,args:&Value,root:&str,max_input:usize,max_results:u8)->Result<Self,QueryFailure> {
        if args.get("project").and_then(Value::as_str)!=Some(root) {return Err(QueryFailure::Invalid);}
        match name {
            "codedb_read"=>{
                if !exact(args,&["project","path","start_line","end_line","language"]) {return Err(QueryFailure::Invalid);}
                if !args["language"].is_null() {return Err(QueryFailure::Unsupported);}
                let path=args["path"].as_str().ok_or(QueryFailure::Invalid)?;
                let start=args["start_line"].as_u64().ok_or(QueryFailure::Invalid)?;
                let end=args["end_line"].as_u64().ok_or(QueryFailure::Invalid)?;
                // Native candidate hardcap, not a product default. The trusted
                // host additionally supplies its explicit per-route policy.
                if !relative(path)||path.len()>max_input||start==0||end<start||end>u64::from(u32::MAX)||end-start>=200 {return Err(QueryFailure::Invalid);}
                Ok(Self::Read {path:path.to_owned(),start_line:start as u32,end_line:end as u32})
            },
            "codedb_text_search"|"codedb_search"|"codedb_context"=>{
                if !exact(args,&["project","query","path_glob","limit","language","regex"]) {return Err(QueryFailure::Invalid);}
                if !args["language"].is_null()||!args["path_glob"].is_null()||args["regex"]!=Value::Bool(false) {return Err(QueryFailure::Unsupported);}
                let query=args["query"].as_str().ok_or(QueryFailure::Invalid)?;
                let count=args["limit"].as_u64().ok_or(QueryFailure::Invalid)?;
                let maximum=if name=="codedb_context" {max_results.min(40)}else{max_results.min(50)};
                if query.trim().is_empty()||query.contains('\0')||query.len()>max_input||count==0||count>u64::from(maximum) {return Err(QueryFailure::Invalid);}
                Ok(match name {
                    "codedb_search"=>Self::Search {query:query.to_owned(),limit:count as u8,resources:None},
                    // Canonical wire limit is explicitly mapped to the real
                    // context handler's max_files. No alias/default fallback.
                    "codedb_context"=>Self::Context {query:query.to_owned(),max_files:count as u8,resources:None},
                    _=>Self::TextSearch {query:query.to_owned(),limit:count as u8},
                })
            },
            _=>Err(QueryFailure::Unsupported),
        }
    }
    pub(crate) fn parse_deterministic(name:&str,args:&Value,root:&str,max_input:usize,max_results:u8)->Result<Self,QueryFailure> {
        let parsed=Self::parse(name,args,root,max_input,max_results)?;
        match parsed {
            Self::Read {path,start_line,end_line} => Ok(Self::Read {path,start_line,end_line}),
            Self::TextSearch {query,limit} => Ok(Self::TextSearch {query,limit}),
            Self::Search {query,limit,resources:None} if name=="codedb_search" => Ok(Self::DeterministicSearch {query,limit}),
            Self::Context {query,max_files,resources:None} if name=="codedb_context" => Ok(Self::DeterministicContext {query,max_files}),
            _=>Err(QueryFailure::Unsupported),
        }
    }
    pub(crate) fn bytes(&self)->usize {match self {Self::Read {path,..}=>path.len(),Self::TextSearch {query,..}|Self::Search {query,..}|Self::Context {query,..}|Self::DeterministicSearch {query,..}|Self::DeterministicContext {query,..}=>query.len()}}
    /// Only the trusted constructor's ORIGINAL resource capability may travel
    /// with this request to the existing worker. Wire parsing always sets None.
    pub(crate) fn bind_semantic(mut self,ready:&ReadySemanticResources)->Result<Self,QueryFailure> {
        match &mut self {
            Self::Search {resources,..}|Self::Context {resources,..}=>{
                if resources.is_some()||!ready.matches(ready.index()) {return Err(QueryFailure::Unsupported);}
                *resources=Some(ready.clone());Ok(self)
            },
            _=>Err(QueryFailure::Unsupported),
        }
    }
}
fn before(sample:QuerySample,cutoff:QueryDeadline,binding:QuerySample)->Result<(),QueryFailure> {
    if cutoff.ticks<2||cutoff.frequency<=0||cutoff.domain!=binding.domain||cutoff.frequency!=binding.frequency||
        sample.ticks<0||sample.domain!=binding.domain||sample.frequency!=binding.frequency {return Err(QueryFailure::Clock);}
    if sample.ticks>=cutoff.ticks-1 {return Err(QueryFailure::Expired);}Ok(())
}
/// Guard the actual synchronous worker invocation, not only frame receipt.
/// Clock uncertainty rejects success; no replacement reader grants new time.
pub(crate) fn execute_checked<T>(cutoff:QueryDeadline,binding:QuerySample,mut read:impl FnMut()->Result<QuerySample,()>,
    execute:impl FnOnce(&mut dyn FnMut()->Result<(),QueryFailure>)->Result<T,QueryFailure>)->Result<T,QueryFailure> {
    let mut previous=None;
    let mut check=||{
        let sample=read().map_err(|_|QueryFailure::Clock)?;
        if previous.is_some_and(|last|sample.ticks<last) {return Err(QueryFailure::Clock);}
        previous=Some(sample.ticks);before(sample,cutoff,binding)
    };
    check()?;
    let result=execute(&mut check);
    check()?;result
}

#[cfg(test)]
mod tests {
    use super::*;use serde_json::json;use std::cell::Cell;
    fn binding()->QuerySample {QuerySample {ticks:10,frequency:1000,domain:[1;16]}}
    fn cutoff()->QueryDeadline {QueryDeadline {ticks:100,frequency:1000,domain:[1;16]}}
    #[test]fn read_is_index_relative_and_explicitly_bounded() {
        let args=json!({"project":"G:/p","path":"Assets/A.cs","start_line":1,"end_line":200,"language":null});
        assert!(IndexedQuery::parse("codedb_read",&args,"G:/p",256,50).is_ok());
        for key in ["../A.cs","C:/A.cs","A.cs:stream","a//b","a/CON.cs","a/.","a. ","a\\b"] {
            let mut a=args.clone();a["path"]=json!(key);assert!(IndexedQuery::parse("codedb_read",&a,"G:/p",256,50).is_err());
        }
        let mut a=args.clone();a["end_line"]=json!(201);assert!(IndexedQuery::parse("codedb_read",&a,"G:/p",256,50).is_err());
    }
    #[test]fn unsupported_options_and_legacy_aliases_are_rejected() {
        let args=json!({"project":"G:/p","query":"needle","path_glob":null,"limit":2,"language":null,"regex":false});
        assert!(IndexedQuery::parse("codedb_text_search",&args,"G:/p",256,50).is_ok());
        for (field,value) in [("regex",json!(true)),("language",json!("csharp")),("path_glob",json!("*.cs")),("limit",json!(51)),("max_results",json!(2))] {
            let mut a=args.clone();a[field]=value;assert!(IndexedQuery::parse("codedb_text_search",&a,"G:/p",256,50).is_err());
        }
    }
    #[test]fn expired_or_wrong_binding_never_executes() {
        for sample in [QuerySample {ticks:99,..binding()},QuerySample {domain:[2;16],..binding()},QuerySample {frequency:2000,..binding()}] {
            let calls=Cell::new(0);assert!(execute_checked(cutoff(),binding(),||Ok(sample),|_|{calls.set(calls.get()+1);Ok(())}).is_err());assert_eq!(calls.get(),0);
        }
    }
    #[test]fn delayed_completion_cannot_report_success_or_refresh_original_cutoff() {
        let tick=Cell::new(10);let calls=Cell::new(0);
        let result=execute_checked(cutoff(),binding(),||Ok(QuerySample {ticks:tick.get(),..binding()}),|_|{calls.set(1);tick.set(99);Ok("late")});
        assert_eq!(result,Err(QueryFailure::Expired));assert_eq!(calls.get(),1);
    }
    #[test]fn clock_failure_or_regression_rejects_a_completed_result() {
        let reads=Cell::new(0);
        assert_eq!(execute_checked(cutoff(),binding(),||{let n=reads.get();reads.set(n+1);if n==0 {Ok(binding())}else{Err(())}},|_|Ok(())),Err(QueryFailure::Clock));
        let reads=Cell::new(0);assert_eq!(execute_checked(cutoff(),binding(),||{let n=reads.get();reads.set(n+1);Ok(QuerySample {ticks:10-n,..binding()})},|_|Ok(())),Err(QueryFailure::Clock));
    }
    #[test]fn slow_preflight_rechecks_before_real_handler_and_never_invokes_it_late() {
        let tick=Cell::new(10);let invoked=Cell::new(false);
        let result=execute_checked(cutoff(),binding(),||Ok(QuerySample {ticks:tick.get(),..binding()}),|check|{
            tick.set(99);check()?;invoked.set(true);Ok(())
        });
        assert_eq!(result,Err(QueryFailure::Expired));assert!(!invoked.get());
    }
    #[test]fn search_and_context_map_explicit_canonical_limits_to_real_handler_fields() {
        let args=json!({"project":"G:/p","query":"player movement","path_glob":null,"limit":40,"language":null,"regex":false});
        assert_eq!(IndexedQuery::parse("codedb_context",&args,"G:/p",256,50),
            Ok(IndexedQuery::Context {query:"player movement".into(),max_files:40,resources:None}));
        let mut args=args;args["limit"]=json!(50);
        assert_eq!(IndexedQuery::parse("codedb_search",&args,"G:/p",256,50),
            Ok(IndexedQuery::Search {query:"player movement".into(),limit:50,resources:None}));
        assert_eq!(IndexedQuery::parse("codedb_context",&args,"G:/p",256,50),Err(QueryFailure::Invalid));
        assert_eq!(IndexedQuery::parse("codedb_search",&args,"G:/p",256,12),Err(QueryFailure::Invalid));
    }
    #[test]fn search_context_reject_aliases_options_foreign_root_and_excess_counts() {
        for name in ["codedb_search","codedb_context"] {
            let args=json!({"project":"G:/p","query":"needle","path_glob":null,"limit":2,"language":null,"regex":false});
            for (field,value) in [("limit",json!(0)),("limit",json!(51)),("limit",json!(2.0)),("project",json!("G:/other")),("query",json!(" ")),
                ("regex",json!(true)),("language",json!("cs")),("path_glob",json!("*.cs")),("max_files",json!(2)),("max_results",json!(2)),("semantic_ready",json!(true))] {
                let mut bad=args.clone();bad[field]=value;
                assert!(IndexedQuery::parse(name,&bad,"G:/p",256,50).is_err(),"{name} accepted {field}");
            }
        }
    }
    #[test]fn deterministic_profile_retypes_search_and_context_without_resources() {
        let args=json!({"project":"G:/p","query":"needle","path_glob":null,"limit":2,"language":null,"regex":false});
        assert_eq!(IndexedQuery::parse_deterministic("codedb_search",&args,"G:/p",256,50),
            Ok(IndexedQuery::DeterministicSearch {query:"needle".into(),limit:2}));
        assert_eq!(IndexedQuery::parse_deterministic("codedb_context",&args,"G:/p",256,50),
            Ok(IndexedQuery::DeterministicContext {query:"needle".into(),max_files:2}));
        assert_eq!(IndexedQuery::parse_deterministic("codedb_read",&json!({"project":"G:/p","path":"A.cs","start_line":1,"end_line":2,"language":null}),"G:/p",256,50),
            Ok(IndexedQuery::Read {path:"A.cs".into(),start_line:1,end_line:2}));
        assert_eq!(IndexedQuery::parse_deterministic("codedb_text_search",&args,"G:/p",256,50),
            Ok(IndexedQuery::TextSearch {query:"needle".into(),limit:2}));
        let mut bad=args.clone();bad["limit"]=json!(51);
        assert!(IndexedQuery::parse_deterministic("codedb_search",&bad,"G:/p",256,50).is_err());
    }
}
