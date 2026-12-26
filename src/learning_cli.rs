//! Portable entry point for evaluated candidate workflows. Python is only
//! an orchestration dependency; actual model training runs in this Rust EXE.
use std::{path::{Path,PathBuf},process::Command};

fn scripts_dir()->Result<PathBuf,Box<dyn std::error::Error>>{
    if let Some(path)=std::env::var_os("VEYRA_SCRIPTS"){
        let p=PathBuf::from(path);
        if !p.is_dir(){return Err("VEYRA_SCRIPTS does not name a directory".into());}
        return Ok(p);
    }
    let exe=std::env::current_exe()?;
    if let Some(parent)=exe.parent(){
        let beside=parent.join("scripts");
        if beside.is_dir(){return Ok(beside);}
    }
    let source=std::env::current_dir()?.join("scripts");
    if source.is_dir(){return Ok(source);}
    Err("Training scripts not found. Put scripts beside Veyra.exe or set VEYRA_SCRIPTS.".into())
}
fn run_script(home:&Path,script:&str,args:&[String])->Result<(),Box<dyn std::error::Error>>{
    let path=scripts_dir()?.join(script);
    if !path.is_file(){return Err(format!("Missing workflow script: {}",path.display()).into());}
    let python=std::env::var_os("VEYRA_PYTHON").unwrap_or_else(||"python".into());
    let status=Command::new(python).arg(path).arg(std::env::current_exe()?).arg(home.canonicalize()?).args(args).status()
        .map_err(|e|format!("Cannot run Python 3.11+ orchestration: {e}. Set VEYRA_PYTHON if needed."))?;
    if !status.success(){return Err(format!("Candidate workflow failed or rejected weights: {status}. Live model unchanged.").into());}
    Ok(())
}

pub fn teacher(home:&Path,args:Vec<String>)->Result<(),Box<dyn std::error::Error>>{
    if args.len()<4||!args.iter().any(|s|s=="--retention"){return Err("Usage: learn-teacher teacher.jsonl candidate --retention heldout.tsv [--replay train.tsv] [--behavior benchmark.jsonl]".into());}
    run_script(home,"learn_teacher.py",&args)
}
pub fn preferences(home:&Path,args:Vec<String>)->Result<(),Box<dyn std::error::Error>>{
    if args.len()<4{return Err("Usage: learn-preferences train.jsonl heldout.jsonl retention.tsv candidate [--epochs N]".into());}
    run_script(home,"learn_preferences.py",&args)
}
pub fn web_then_learn(home:&Path,args:Vec<String>)->Result<(),Box<dyn std::error::Error>>{
    if args.len()<6{return Err("Usage: teacher-web-learn deepseek|qwen prompts.jsonl teacher.jsonl candidate --allow-provider-training --retention heldout.tsv [options]".into());}
    let (provider,prompt,export,candidate)=(&args[0],&args[1],&args[2],&args[3]);
    let mut collection=vec![provider.clone(),prompt.clone(),export.clone()];
    let mut training=vec![export.clone(),candidate.clone()];
    let mut i=4;
    while i<args.len(){
        match args[i].as_str(){
          "--allow-provider-training"|"--auto-verify-arithmetic"|"--no-open"=>{collection.push(args[i].clone());i+=1;},
          "--retention"|"--replay"|"--behavior"|"--epochs"|"--lr"|"--max-retention-regression"=>{
             if i+1>=args.len(){return Err(format!("Missing value for {}",args[i]).into());}
             training.extend_from_slice(&args[i..i+2]);i+=2;
          },
          _=>return Err(format!("Unknown website learning option: {}",args[i]).into())
        }
    }
    if !training.iter().any(|s|s=="--retention"){return Err("Independent --retention TSV is required before starting website collection".into());}
    if !scripts_dir()?.join("learn_teacher.py").is_file(){return Err("Missing teacher learning workflow scripts".into());}
    if !home.join("models/nano.latest.bpk").is_file(){return Err("Train a base checkpoint before teacher learning. Use teacher-web to collect examples without a checkpoint.".into());}
    crate::web_teacher::run(home,collection)?;
    teacher(home,training)
}
