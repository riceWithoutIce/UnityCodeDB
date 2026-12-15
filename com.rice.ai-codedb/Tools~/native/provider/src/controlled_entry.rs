// Explicit controlled entries. Neither route falls back to the legacy main.
fn main() {
    let args = std::env::args().skip(1).collect::<Vec<_>>();
    if args.len() != 2 {
        eprintln!("controlled stdio requires one explicit trusted descriptor");
        std::process::exit(2);
    }
    let outcome=match args[0].as_str() {
        "--codedb-session-backend-v1"=>codebase_mcp::controlled_stdio_runtime::run_backend(&args[1]),
        "--controlled-stdio-experiment-v1"=>codebase_mcp::controlled_stdio_runtime::run(&args[1]),
        _=>{eprintln!("unsupported controlled stdio entry");std::process::exit(2);}
    };
    if let Err(mut failure)=outcome {
        // Never log descriptor, nonce, query or control-frame bytes.
        failure.report();
        eprintln!("controlled stdio failed; service stop is not confirmed by process exit");
        std::process::exit(2);
    }
}
