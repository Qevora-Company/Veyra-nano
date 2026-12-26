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
          "--allow-provider-training"|"--auto-verify-arithmetic"|"--no-open"|"--batch"=>{collection.push(args[i].clone());i+=1;},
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

/// The state directory is always a sibling of the portable data directory.
/// Candidates are immutable and only a validated relative round can be active.
fn teacher_dir(home:&Path)->Result<PathBuf,Box<dyn std::error::Error>>{
    let home=home.canonicalize()?;
    let mut name=home.file_name().ok_or("Model home must not be a filesystem root")?.to_os_string();
    name.push("-teacher");
    Ok(home.with_file_name(name))
}

fn hash_file(path:&Path)->Result<String,Box<dyn std::error::Error>>{
    use sha2::{Digest,Sha256};
    use std::io::Read;
    let mut file=std::fs::File::open(path)?;
    let mut sha=Sha256::new();
    let mut buffer=[0u8;64*1024];
    loop{
        let n=file.read(&mut buffer)?;
        if n==0{break;}
        sha.update(&buffer[..n]);
    }
    Ok(format!("{:x}",sha.finalize()))
}

pub fn active_home(home:&Path)->Result<PathBuf,Box<dyn std::error::Error>>{
    if std::env::var_os("VEYRA_BASE_ONLY").is_some(){return Ok(home.to_path_buf());}
    let directory=teacher_dir(home)?;
    let state_path=directory.join("state.json");
    if !state_path.is_file(){return Ok(home.to_path_buf());}
    if directory.is_symlink(){return Err("Invalid teacher state symlink".into());}
    let state:serde_json::Value=serde_json::from_str(&std::fs::read_to_string(state_path)?)?;
    if state["version"].as_u64()!=Some(1){return Err("Invalid automatic teacher state version".into());}
    if state["active"].is_null(){return Ok(home.to_path_buf());}
    let name=state["active"].as_str().ok_or("Invalid active teacher pointer")?;
    if !name.starts_with("round-")||name.len()!=38||!name[6..].bytes().all(|b|b.is_ascii_hexdigit()){
        return Err("Invalid active teacher checkpoint name".into());
    }
    let candidate=directory.join(name);
    if candidate.is_symlink()||candidate.canonicalize()?.parent()!=Some(directory.canonicalize()?.as_path()){
        return Err("Active checkpoint must remain inside the portable teacher directory".into());
    }
    // Ensure it still corresponds to this base, including tokenizer/config.
    let hashes=state["identity"]["base_hashes"].as_object().ok_or("Missing automatic teacher baseline")?;
    for rel in ["tokenizers/bpe.bin","models/nano-config.txt","models/nano.latest.bpk",
                "models/instructions.latest.bpk","models/instructions-config.txt"]{
        let path=home.join(rel);
        match hashes.get(rel).and_then(|v|v.as_str()){
            Some(expected) if path.is_file()&&hash_file(&path)?==expected=>{},
            None if !path.exists()=>{},
            _=>return Err("Base model changed; set VEYRA_BASE_ONLY=1 to chat with the base checkpoint".into())
        }
    }
    let report:serde_json::Value=serde_json::from_str(&std::fs::read_to_string(candidate.join("teacher-evaluation.json"))?)?;
    if report["accepted"].as_bool()!=Some(true)
        || report["candidate_sha256"].as_str()!=Some(hash_file(&candidate.join("models/instructions.latest.bpk"))?.as_str()){
        return Err("Accepted teacher checkpoint is missing or changed; set VEYRA_BASE_ONLY=1 to use original weights".into());
    }
    Ok(candidate)
}

pub fn automatic(home:&Path,args:Vec<String>)->Result<(),Box<dyn std::error::Error>>{
    if args.is_empty()||!args.iter().any(|a|a=="--retention")||!args.iter().any(|a|a=="--behavior"){
        return Err("Usage: teacher-auto inbox --retention heldout.tsv --behavior private.jsonl [--replay train.tsv] [--watch]".into());
    }
    run_script(home,"teacher_auto.py",&args)
}
