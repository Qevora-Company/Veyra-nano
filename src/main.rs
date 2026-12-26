mod local_tools;
mod memory;
mod web_teacher;
mod voice;
mod learning_cli;
mod knowledge;
mod terminal;
mod local_api;
use veyra_nano::burn_runtime;
use burn::prelude::*;
use veyra_nano::transformer::{NanoConfig,VeyraNano,train_token_file,evaluate_token_file,train_sft_example,adamw_optimizer};
use veyra_nano::{Storage,dataset,tokenizer::BpeTokenizer};
use std::io::{self,Write,IsTerminal};
fn main(){if let Err(e)=run(){eprintln!("Error: {e}");if std::env::args_os().len()==1&&io::stdin().is_terminal(){eprintln!("Press Enter to close.");let mut wait=String::new();let _=io::stdin().read_line(&mut wait);}std::process::exit(1);}}
fn run()->Result<(),Box<dyn std::error::Error>>{
 let args:Vec<String>=std::env::args().skip(1).collect();
 let exe_dir=std::env::current_exe()?.parent().ok_or("Cannot locate executable directory")?.to_path_buf();
 let root=std::env::var_os("VEYRA_HOME").map(std::path::PathBuf::from).unwrap_or_else(||exe_dir.join("veyra-data"));
 if args.first().map(String::as_str)==Some("menu") || (args.is_empty() && io::stdin().is_terminal() && io::stdout().is_terminal()){
   return launcher(root,&exe_dir);
 }
 dispatch(args,root)
}
fn launcher(root:std::path::PathBuf,exe_dir:&std::path::Path)->Result<(),Box<dyn std::error::Error>>{
 let term=terminal::Terminal::new();
 let demo=exe_dir.join("smoke-data");
 let has_demo=demo.join("model-status.json").is_file();
 loop {
   term.menu(&root,has_demo);
   let Some(choice)=term.input("Select > ")? else {return Ok(())};
   let result=match choice.as_str(){
     "0"|"exit"|"/exit"=>return Ok(()),
     "1"=>dispatch(vec!["chat".into()],root.clone()),
     "2" if has_demo=>dispatch(vec!["chat".into()],demo.clone()),
     "3"=>dispatch(vec!["status".into()],root.clone()),
     "4"=>{
       println!("Website teacher uses your browser, not an API. Copy a batch request and paste answers for review.");
       let Some(provider)=term.input("Provider (deepseek / qwen, Enter to cancel): ")? else {return Ok(())};
       if provider.is_empty(){continue;}
       if !matches!(provider.as_str(),"deepseek"|"qwen"){println!("Choose deepseek or qwen.");continue;}
       let prompts=exe_dir.join("examples/website-teacher-prompts.jsonl");
       println!("Default prompts: {}",terminal::clean(&prompts.display().to_string()));
       let Some(path)=term.input("Prompt JSONL path (Enter for default): ")? else {return Ok(())};
       let input=if path.is_empty(){prompts}else{std::path::PathBuf::from(path.trim_matches('"'))};
       let Some(consent)=term.input("Confirm provider permits using its responses for training. Type ALLOW: ")? else {return Ok(())};
       if consent!="ALLOW"{println!("Website session cancelled.");continue;}
       let output=root.join("datasets").join("teacher-inbox").join(format!("{provider}-website.jsonl"));
       dispatch(vec!["teacher-web".into(),provider,input.to_string_lossy().into_owned(),output.to_string_lossy().into_owned(),"--allow-provider-training".into(),"--batch".into(),"--auto-verify-arithmetic".into()],root.clone())
     },
     "5"=>{term.guide(exe_dir);Ok(())},
     "6"=>dispatch(vec!["burn-check".into()],root.clone()),
     "7"=>{
       if !root.join("models/nano.latest.bpk").is_file(){println!("Pretrain the local model on a real corpus first. See option 5.");continue;}
       let Some(retention)=term.input("Independent held-out TSV path (Enter to cancel): ")? else {return Ok(())};
       if retention.is_empty(){continue;}
       let Some(behavior)=term.input("Independent behavior benchmark JSONL path (Enter to cancel): ")? else {return Ok(())};
       if behavior.is_empty(){continue;}
       let Some(watch)=term.input("Watch for future reviewed exports continuously? Type YES or Enter for one round: ")? else {return Ok(())};
       let inbox=root.join("datasets/teacher-inbox");
       let mut command=vec!["teacher-auto".into(),inbox.to_string_lossy().into_owned(),
           "--retention".into(),retention.trim_matches('"').to_owned(),
           "--behavior".into(),behavior.trim_matches('"').to_owned()];
       if watch=="YES"{command.push("--watch".into());}
       dispatch(command,root.clone())
     },
     _=>{println!("Select one of the numbered options.");continue;}
   };
   if let Err(error)=result{eprintln!("Error: {}",terminal::clean(&error.to_string()));}
 }
}
fn dispatch(args:Vec<String>,root:std::path::PathBuf)->Result<(),Box<dyn std::error::Error>>{
 let mut args=args.into_iter();
 let cmd=args.next().unwrap_or_else(||"chat".into());
 let storage=Storage::open(root)?;
 match cmd.as_str(){
 "version"|"--version"=>{println!("Veyra Nano {} | Qevora | Rust local runtime",env!("CARGO_PKG_VERSION"));}
 "help"|"--help"|"-h"=>terminal::Terminal::new().help(),
 "status"|"doctor"=>{
   let term=terminal::Terminal::new();
   term.status(&storage.root);
   let selected=learning_cli::active_home(&storage.root)?;
   if selected!=storage.root{println!("Accepted teacher checkpoint: {}",terminal::clean(&selected.display().to_string()));}
 },
 "burn-check"|"gpu-check"=>{let (device,backend)=burn_runtime::select_device(true)?;if cmd=="gpu-check"&&backend=="Flex CPU"{return Err("Select VEYRA_BACKEND=intel or wgpu before gpu-check".into());}let started=std::time::Instant::now();let loss=burn_runtime::autodiff_smoke_test_on(&device)?;println!("Burn autodiff OK; backend={backend}; smoke loss={loss}; seconds={:.3}",started.elapsed().as_secs_f64());}
 "init"=>{let s=Storage::open(args.next().map(std::path::PathBuf::from).unwrap_or(storage.root))?;println!("Initialized {}",s.root.display());}
 "sample-corpus"=>{let dir=storage.root.join("datasets");std::fs::create_dir_all(&dir)?;let path=dir.join("corpus.txt");let sample=[
"Rust is a systems programming language designed for performance and memory safety.",
"Python is widely used for automation, data analysis, machine learning and software development.",
"A transformer language model predicts the next token from the tokens that came before it.",
"Self attention lets each token combine information from earlier positions in a sequence.",
"Backpropagation calculates gradients that describe how model parameters should change.",
"AdamW is an optimizer that combines adaptive gradient updates with decoupled weight decay.",
"A tokenizer converts written text into token identifiers that a neural network can process.",
"Training data should be diverse, accurate, legally usable and separated from evaluation data.",
"Validation loss measures how well a model predicts tokens from documents excluded from training.",
"An algorithm is a sequence of well-defined steps for solving a computational problem.",
"An array stores a sequence of values that can be accessed using numeric indices.",
"A function accepts inputs, performs a task and may return a result to its caller.",
"HTTP is a protocol used by clients and servers to exchange web resources.",
"SQL is a language for querying and modifying structured relational data.",
"Git records changes to source code and helps developers collaborate on software projects.",
"Linux is an operating system widely used on servers and development machines.",
"Mathematics uses definitions and logical reasoning to establish properties and solve problems.",
"Physics studies matter, energy, motion and the fundamental laws of nature.",
"Clear explanations define important terms and use examples to make difficult ideas understandable.",
"Reliable software should be tested with normal inputs, edge cases and invalid data."
];std::fs::write(&path,sample.join("\n"))?;println!("Created {} with {} starter documents. This is only a pipeline smoke-test corpus, not enough to train a capable assistant.",path.display(),sample.len());}
 "prepare"=>{let input=std::path::PathBuf::from(args.next().ok_or("Usage: prepare corpus.txt [validation-percent]")?);let pct=args.next().unwrap_or("5".into()).parse::<u8>()?;let corpus=dataset::load_and_split(&input,pct)?;std::fs::write(storage.root.join("datasets/train.txt"),corpus.train.join("\n"))?;std::fs::write(storage.root.join("datasets/validation.txt"),corpus.validation.join("\n"))?;println!("Prepared {} training and {} validation documents.",corpus.train.len(),corpus.validation.len());}
 "train-instructions"=>{let input=std::path::PathBuf::from(args.next().ok_or("Usage: train-instructions pairs.tsv [epochs] [learning-rate]")?);let epochs=args.next().unwrap_or("1".into()).parse::<usize>()?;let lr=args.next().unwrap_or("0.0001".into()).parse::<f64>()?;if epochs==0||!lr.is_finite()||lr<=0.0{return Err("epochs and learning rate must be positive".into());}let raw=std::fs::read_to_string(&input)?;let tok=BpeTokenizer::load(&storage.root.join("tokenizers/bpe.bin"))?;let (device,backend)=burn_runtime::select_device(true)?;let cfg=std::fs::read_to_string(storage.root.join("models/nano-config.txt"))?;let p:Vec<usize>=cfg.split_whitespace().map(str::parse).collect::<Result<_,_>>()?;if p.len()!=6||p[0]!=tok.vocab.len(){return Err("Invalid base checkpoint configuration or tokenizer mismatch".into());}let config=NanoConfig{vocab_size:p[0],d_model:p[1],d_ff:p[2],n_heads:p[3],n_layers:p[4],max_sequence:p[5],dropout:0.05};config.validate()?;let base_checkpoint=if std::env::var_os("VEYRA_RESUME_INSTRUCTIONS").is_some(){
let saved=std::fs::read_to_string(storage.root.join("models/instructions-config.txt"))?;
if saved.trim()!=cfg.trim(){return Err("Instruction checkpoint architecture mismatch".into());}
storage.root.join("models/instructions.latest.bpk")
}else{storage.root.join("models/nano.latest.bpk")};if !base_checkpoint.is_file(){return Err("SFT requires a pretrained base checkpoint at models/nano.latest.bpk; run train-transformer first".into());}let mut model=VeyraNano::new(config.clone(),&device)?.try_load_file(&base_checkpoint).map_err(|e|format!("Cannot load pretrained base checkpoint: {e:?}"))?;let mut optimizer=adamw_optimizer();let examples=veyra_nano::instruction::encoded_examples(&raw,&tok,config.max_sequence)?;println!("SFT training: {} examples, {} epochs, {backend}, prompt tokens masked from loss",examples.len(),epochs);for epoch in 0..epochs{let mut total=0.0f64;for (index,(ids,prompt_len)) in examples.iter().enumerate(){let (updated,loss)=train_sft_example(model,&mut optimizer,ids,*prompt_len,&device,lr)?;model=updated;total+=loss as f64;println!("epoch {}/{} example {}/{} response_loss={:.5}",epoch+1,epochs,index+1,examples.len(),loss);}let checkpoint=storage.root.join("models/instructions.latest.bpk");model.clone().save_file(&checkpoint).map_err(|e|format!("SFT checkpoint: {e:?}"))?;println!("epoch={} mean_response_loss={:.5}",epoch+1,total/examples.len() as f64);}std::fs::write(storage.root.join("models/instructions-config.txt"),format!("{} {} {} {} {} {}",tok.vocab.len(),config.d_model,config.d_ff,config.n_heads,config.n_layers,config.max_sequence))?;println!("Saved instruction-tuned checkpoint at {}",storage.root.join("models/instructions.latest.bpk").display());}
 "train-preferences"|"eval-preferences"=>{
    let input=args.next().ok_or("Usage: train-preferences pairs.jsonl [epochs] [lr] [beta] | eval-preferences pairs.jsonl [base|tuned]")?;
    let training=cmd=="train-preferences";
    let mode=if training{if storage.root.join("models/instructions.latest.bpk").exists(){"tuned".into()}else{"base".into()}}else{args.next().unwrap_or("tuned".into())};
    let (checkpoint,config_path)=match mode.as_str(){
       "tuned"=>("models/instructions.latest.bpk","models/instructions-config.txt"),
       "base"=>("models/nano.latest.bpk","models/nano-config.txt"),
       _=>return Err("Expected base or tuned checkpoint".into())
    };
    let tok=BpeTokenizer::load(&storage.root.join("tokenizers/bpe.bin"))?;
    let cfg=std::fs::read_to_string(storage.root.join(config_path))?;
    let p:Vec<usize>=cfg.split_whitespace().map(str::parse).collect::<Result<_,_>>()?;
    if p.len()!=6||p[0]!=tok.vocab.len(){return Err("checkpoint configuration or tokenizer mismatch".into());}
    let config=NanoConfig{vocab_size:p[0],d_model:p[1],d_ff:p[2],n_heads:p[3],n_layers:p[4],max_sequence:p[5],dropout:0.0};
    let pairs=veyra_nano::preferences::load(std::path::Path::new(&input),&tok,config.max_sequence)?;
    let (device,backend)=burn_runtime::select_device(training)?;
    let mut model=VeyraNano::new(config,&device)?.try_load_file(storage.root.join(checkpoint)).map_err(|e|format!("Preference checkpoint: {e:?}"))?;
    if training{
       if std::env::var("VEYRA_PREFERENCE_CANDIDATE").as_deref()!=Ok("1"){return Err("Use the isolated scripts/learn_preferences.py workflow; raw training requires VEYRA_PREFERENCE_CANDIDATE=1 on a separate candidate home".into());}
       let epochs=args.next().unwrap_or("1".into()).parse::<usize>()?;
       let lr=args.next().unwrap_or("0.00005".into()).parse::<f64>()?;
       let beta=args.next().unwrap_or("0.1".into()).parse::<f64>()?;
       if epochs==0||!lr.is_finite()||lr<=0.0||!beta.is_finite()||beta<=0.0{return Err("Invalid preference hyperparameters".into());}
       println!("Reference-free pairwise preference training: {} pairs on {backend}",pairs.len());
       let mut optimizer=adamw_optimizer();
       for epoch in 0..epochs{
          let mut loss=0.0f64;
          for pair in &pairs{
             let (updated,value)=veyra_nano::transformer::train_preference_pair(model,&mut optimizer,&pair.chosen,&pair.rejected,pair.prompt_len,&device,lr,beta)?;
             model=updated;loss+=value as f64;
          }
          println!("epoch={} preference_loss={:.5}",epoch+1,loss/pairs.len() as f64);
       }
       model.save_file(storage.root.join("models/instructions.latest.bpk")).map_err(|e|format!("Preference save: {e:?}"))?;
       std::fs::write(storage.root.join("models/instructions-config.txt"),cfg)?;
    }else{
       let mut margin=0.0f64;
       let mut correct=0;
       for pair in &pairs{
          let chosen=veyra_nano::transformer::evaluate_sft_example(&model,&pair.chosen,pair.prompt_len,&device)? as f64;
          let rejected=veyra_nano::transformer::evaluate_sft_example(&model,&pair.rejected,pair.prompt_len,&device)? as f64;
          margin+=rejected-chosen;
          if chosen<rejected{correct+=1;}
       }
       println!("{}",serde_json::json!({"pairs":pairs.len(),"accuracy":correct as f64/pairs.len() as f64,"mean_margin":margin/pairs.len() as f64}));
    }
 }
 "eval-instructions"=>{
    let input=args.next().ok_or("Usage: eval-instructions heldout.tsv [base|tuned]")?;
    let tuned=match args.next().as_deref(){None|Some("tuned")=>true,Some("base")=>false,_=>return Err("expected base or tuned".into())};
    let (checkpoint,config_path)=if tuned {("models/instructions.latest.bpk","models/instructions-config.txt")} else {("models/nano.latest.bpk","models/nano-config.txt")};
    let tok=BpeTokenizer::load(&storage.root.join("tokenizers/bpe.bin"))?;
    let p:Vec<usize>=std::fs::read_to_string(storage.root.join(config_path))?.split_whitespace().map(str::parse).collect::<Result<_,_>>()?;
    if p.len()!=6||p[0]!=tok.vocab.len(){return Err("checkpoint configuration or tokenizer mismatch".into());}
    let config=NanoConfig{vocab_size:p[0],d_model:p[1],d_ff:p[2],n_heads:p[3],n_layers:p[4],max_sequence:p[5],dropout:0.0};
    let (device,_backend)=burn_runtime::select_device(false)?;
    let model=VeyraNano::new(config.clone(),&device)?.try_load_file(storage.root.join(checkpoint)).map_err(|e|format!("Evaluation checkpoint: {e:?}"))?;
    let raw=std::fs::read_to_string(input)?;
    let examples=veyra_nano::instruction::encoded_examples(&raw,&tok,config.max_sequence)?;
    let mut total=0.0f64;
    let mut n=0usize;
    for (ids,prompt_len) in &examples{
        let count=ids.len()-*prompt_len;
        total+=veyra_nano::transformer::evaluate_sft_example(&model,ids,*prompt_len,&device)? as f64*count as f64;
        n+=count;
    }
    let loss=total/n as f64;
    println!("{}",serde_json::json!({"response_nll":loss,"perplexity":loss.exp(),"examples":examples.len(),"response_tokens":n}));
 }
 "instruction-prepare"=>{let input=std::path::PathBuf::from(args.next().ok_or("Usage: instruction-prepare pairs.tsv [output.txt]")?);let output=args.next().map(std::path::PathBuf::from).unwrap_or(storage.root.join("datasets/instructions.txt"));let count=veyra_nano::instruction::prepare_tsv(&input,&output)?;println!("Prepared {count} supervised prompt/response examples at {}.",output.display());println!("Next: tokenizer-train on the TRAIN split only, then train-transformer on the formatted instruction stream. This prepares SFT data; it does not itself tune or guarantee model quality.");}
 "tokenizer-train"=>{let input=args.next().ok_or("Usage: tokenizer-train corpus.txt [merge-count]")?;if storage.root.join("models/nano.latest.bpk").exists()||storage.root.join("models/instructions.latest.bpk").exists(){return Err("Refusing to change tokenizer for an existing checkpoint; choose a fresh VEYRA_HOME".into());}let budget=std::env::var("VEYRA_TOKENIZER_SAMPLE_BYTES").ok().map(|v|v.parse::<usize>()).transpose()?.unwrap_or(1024*1024);let docs=veyra_nano::tokenizer::sample_corpus(std::path::Path::new(&input),budget)?;println!("Tokenizer fit bytes: {}",docs.iter().map(|s|s.len()).sum::<usize>());let merges=args.next().unwrap_or("2000".into()).parse::<usize>()?;let tok=BpeTokenizer::train(&docs,merges,2);let dir=storage.root.join("tokenizers");std::fs::create_dir_all(&dir)?;tok.save(&dir.join("bpe.bin"))?;println!("Saved BPE tokenizer with {} tokens.",tok.vocab.len());}
 "tokenize"=>{let tok=BpeTokenizer::load(&storage.root.join("tokenizers/bpe.bin"))?;println!("{:?}",tok.encode(&args.collect::<Vec<_>>().join(" ")));},
 "train-transformer"=>{let train_path=std::path::PathBuf::from(args.next().ok_or("Usage: train-transformer train.txt [epochs] [sequence-length] [validation.txt]")?);let epochs=args.next().unwrap_or("1".into()).parse::<usize>()?;let seq=args.next().unwrap_or("64".into()).parse::<usize>()?;let validation_path=args.next();let tok=BpeTokenizer::load(&storage.root.join("tokenizers/bpe.bin"))?;let (device,backend)=burn_runtime::select_device(true)?;let config=NanoConfig::from_env(tok.vocab.len())?;let base=storage.root.join("models/nano");let resume=std::env::var_os("VEYRA_RESUME_WEIGHTS").is_some();if !resume&&base.with_extension("latest.bpk").is_file(){return Err("A base checkpoint already exists. Choose a fresh VEYRA_HOME or set VEYRA_RESUME_WEIGHTS=1 to continue training.".into());}let model=VeyraNano::new(config.clone(),&device)?;let model=if resume{let saved=std::fs::read_to_string(storage.root.join("models/nano-config.txt"))?;let expected=format!("{} {} {} {} {} {}",tok.vocab.len(),config.d_model,config.d_ff,config.n_heads,config.n_layers,config.max_sequence);if saved.trim()!=expected{return Err("Resume architecture differs from checkpoint".into());}model.try_load_file(base.with_extension("latest.bpk")).map_err(|e|format!("Resume checkpoint: {e:?}"))?}else{model};if resume{println!("Continuing from saved weights with a fresh optimizer");}println!("Starting Veyra Nano training: parameters={} corpus_bytes={} sequence={} epochs={} backend={backend}",model.parameter_count(),std::fs::metadata(&train_path)?.len(),seq,epochs);io::stdout().flush()?;let lr=std::env::var("VEYRA_PRETRAIN_LR").ok().map(|v|v.parse::<f64>()).transpose()?.unwrap_or(1e-4);println!("Pretraining microbatch size: {}",veyra_nano::transformer::pretraining_batch_size()?);std::fs::write(storage.root.join("models/nano-config.txt"),format!("{} {} {} {} {} {}",tok.vocab.len(),config.d_model,config.d_ff,config.n_heads,config.n_layers,config.max_sequence))?;let losses=train_token_file(model,&train_path,&tok,&device,seq,epochs,lr,&base)?;for (i,loss) in losses.iter().enumerate(){println!("epoch={} train_loss={:.5}",i+1,loss);}if let Some(validation_path)=validation_path{let (inference_device,_)=burn_runtime::select_device(false)?;let mut eval_config=config.clone();eval_config.dropout=0.0;let eval_model=VeyraNano::new(eval_config,&inference_device)?.try_load_file(base.with_extension("latest.bpk")).map_err(|e|format!("Validation checkpoint: {e:?}"))?;let val_loss=evaluate_token_file(&eval_model,std::path::Path::new(&validation_path),&tok,&inference_device,seq)?;println!("validation_loss={:.5} perplexity={:.5}",val_loss,val_loss.exp());}println!("Saved Burn checkpoints under {}",base.display());}

 "research-import"=>{let input=args.next().ok_or("Usage: research-import approved.jsonl")?;println!("Imported {} cited research entries",knowledge::import(&storage.root,std::path::Path::new(&input))?);}
 "teacher-web"=>{web_teacher::run(&storage.root,args.collect())?;}
 "teacher-auto"=>{learning_cli::automatic(&storage.root,args.collect())?;}
 "teacher-web-learn"=>{learning_cli::web_then_learn(&storage.root,args.collect())?;}
 "learn-teacher"=>{learning_cli::teacher(&storage.root,args.collect())?;}
 "learn-preferences"=>{learning_cli::preferences(&storage.root,args.collect())?;}
 "remember"=>{memory::remember(&storage.root,&args.collect::<Vec<_>>().join(" "))?;println!("Saved locally.");}
 "recall"=>{for note in memory::recall(&storage.root,&args.collect::<Vec<_>>().join(" "))?{println!("{note}");}}


 "tool"=>{let request=args.collect::<Vec<_>>().join(" ");println!("{}",local_tools::execute(&storage.root,&request)?);}
 "image"=>{
   let exe=std::env::current_exe()?;
   let script=std::env::var_os("VEYRA_SCRIPTS_DIR").map(std::path::PathBuf::from)
       .unwrap_or_else(||exe.parent().unwrap_or(std::path::Path::new(".")).join("scripts")).join("generate_image.py");
   if !script.is_file(){return Err("Image script missing; set VEYRA_SCRIPTS_DIR to the packaged scripts folder".into());}
   let python=std::env::var_os("VEYRA_PYTHON").unwrap_or_else(||if cfg!(windows){"python".into()}else{"python3".into()});
   let status=std::process::Command::new(python).arg(script).args(args).status()?;
   if !status.success(){return Err("Optional diffusion image generation failed".into());}
 }
 "serve"=>{let port=args.next().unwrap_or("8765".into()).parse::<u16>()?;if args.next().is_some(){return Err("Usage: serve [port]".into());}local_api::serve(&storage.root,port)?;}
 "ask"=>{
   let model_home=learning_cli::active_home(&storage.root)?;
   let tuned=model_home.join("models/instructions.latest.bpk");
   let (checkpoint,config_path)=if tuned.exists(){(tuned,model_home.join("models/instructions-config.txt"))}else{(model_home.join("models/nano.latest.bpk"),model_home.join("models/nano-config.txt"))};
   if !checkpoint.is_file(){return Err(format!("No trained model checkpoint found at {}. Veyra cannot chat until real weights are trained and installed.",checkpoint.display()).into());}
   let tokenizer_path=model_home.join("tokenizers/bpe.bin");
   if !tokenizer_path.is_file(){return Err(format!("Tokenizer is missing: {}",tokenizer_path.display()).into());}
   let (device,_backend)=burn_runtime::select_device(false)?;
   let tok=BpeTokenizer::load(&tokenizer_path)?;
   let cfg=std::fs::read_to_string(&config_path).map_err(|e|format!("Cannot read model config {}: {e}",config_path.display()))?;
   let p:Vec<usize>=cfg.split_whitespace().map(str::parse).collect::<Result<_,_>>()?;
   if p.len()!=6{return Err("Invalid saved Nano config: expected six dimensions".into());}
   let config=NanoConfig{vocab_size:p[0],d_model:p[1],d_ff:p[2],n_heads:p[3],n_layers:p[4],max_sequence:p[5],dropout:0.0};
   config.validate().map_err(|e|format!("Invalid model config: {e}"))?;
   if tok.vocab.len()!=config.vocab_size{return Err(format!("Tokenizer/model vocabulary mismatch: tokenizer={}, model={}",tok.vocab.len(),config.vocab_size).into());}
   let context_limit=config.max_sequence;
   let model=VeyraNano::new(config,&device)?.try_load_file(&checkpoint).map_err(|e|format!("Cannot load model checkpoint: {e:?}"))?;
   let questions:Vec<String>=args.collect();
   if questions.is_empty()||questions.iter().any(|q|q.trim().is_empty()){return Err("Usage: ask \"first turn\" [\"follow-up turn\"]".into());}
   let reserve=(context_limit/4).clamp(1,96);
   let budget=context_limit.saturating_sub(reserve);
   let stops=vec![tok.encode("<|end|>"),tok.encode("<|user|>"),tok.encode("<|assistant|>"),tok.encode("<|system|>")];
   let mut history=Vec::new();
   let mut answers=Vec::new();
   for user in questions {
      let ids=veyra_nano::conversation::build_prompt_with_system(&tok,&user,&history,budget,&[],&std::env::var("VEYRA_SYSTEM_PROMPT").unwrap_or_default())?;
      let generated=model.generate_sampled_until(&ids,reserve,&device,0.0,1,42,&stops)?;
      let decoded=tok.decode_generated(&generated)?;
      let answer=decoded.split("<|end|>").next().unwrap_or("").split("<|user|>").next().unwrap_or("").split("<|assistant|>").next().unwrap_or("").split("<|system|>").next().unwrap_or("").trim().to_owned();
      history.push((user,answer.clone()));
      answers.push(answer);
   }
   println!("{}",serde_json::json!({"answers":answers}));
 }
 "chat"=>{
   use burn::module::Module;
   let model_home=learning_cli::active_home(&storage.root)?;
   let tuned=model_home.join("models/instructions.latest.bpk");
   let (checkpoint,config_path)=if tuned.exists(){(tuned,model_home.join("models/instructions-config.txt"))}else{(model_home.join("models/nano.latest.bpk"),model_home.join("models/nano-config.txt"))};
   if !checkpoint.is_file(){return Err(format!("No trained model checkpoint found at {}. Veyra cannot chat until real weights are trained and installed.",checkpoint.display()).into());}
   let tokenizer_path=model_home.join("tokenizers/bpe.bin");
   if !tokenizer_path.is_file(){return Err(format!("Tokenizer is missing: {}",tokenizer_path.display()).into());}
   let (device,backend)=burn_runtime::select_device(false)?;
   let tok=BpeTokenizer::load(&tokenizer_path)?;
   let cfg=std::fs::read_to_string(&config_path).map_err(|e|format!("Cannot read model config {}: {e}",config_path.display()))?;
   let p:Vec<usize>=cfg.split_whitespace().map(str::parse).collect::<Result<_,_>>()?;
   if p.len()!=6{return Err("Invalid saved Nano config: expected six dimensions".into());}
   let config=NanoConfig{vocab_size:p[0],d_model:p[1],d_ff:p[2],n_heads:p[3],n_layers:p[4],max_sequence:p[5],dropout:0.0};
   config.validate().map_err(|e|format!("Invalid model config: {e}"))?;
   if tok.vocab.len()!=config.vocab_size{return Err(format!("Tokenizer/model vocabulary mismatch: tokenizer={}, model={}",tok.vocab.len(),config.vocab_size).into());}
   let context_limit=config.max_sequence;
   let model=VeyraNano::new(config,&device)?.try_load_file(&checkpoint).map_err(|e|format!("Cannot load model checkpoint: {e:?}"))?;
   let research=match knowledge::Knowledge::open(&storage.root,&checkpoint,&tokenizer_path,&tok,&model,&device){Ok(index)=>index,Err(e)=>{eprintln!("Research unavailable: {e}");knowledge::Knowledge::empty()}};
   let history_path=storage.root.join("conversations/default.log");
   let mut history=veyra_nano::conversation::load(&history_path)?;
   let term=terminal::Terminal::new();
   term.chat_header(&model_home,&backend,&checkpoint,context_limit,history.len());
   if model_home!=storage.root{println!("Using accepted teacher checkpoint. Original model remains available with VEYRA_BASE_ONLY=1.");}
   let voice_args:Vec<String>=args.collect();
   if voice_args.iter().any(|a|a!="--voice"){return Err("Usage: chat [--voice]".into());}
   let mut voice_enabled=voice_args.iter().any(|a|a=="--voice");
   let mut tools_enabled=false;
   loop{
     let Some(mut user)=term.input("You: ")? else {break};
     if user=="/exit"{break;}
     if user=="/help"{term.chat_help();continue;}
     if user=="/status"{println!("Backend: {} | Context: {} | History: {} | Voice: {} | Tools: {}",terminal::clean(&backend),context_limit,history.len(),voice_enabled,tools_enabled);continue;}
     if user=="/tools on"{tools_enabled=true;println!("Read-only tool proposals enabled; every tool requires approval.");continue;}
     if user=="/tools off"{tools_enabled=false;println!("Tool proposals disabled.");continue;}
     if user=="/voice on"{voice_enabled=true;println!("Voice replies enabled.");continue;}
     if user=="/voice off"{voice_enabled=false;println!("Voice replies disabled.");continue;}
     if user=="/listen"{
       println!("Listening once (up to 12 seconds)...");
       match voice::listen(){
         Ok(text) if !text.trim().is_empty()=>{println!("You (heard): {}",terminal::clean(&text));user=text;},
         Ok(_)=>{println!("No confident speech recognized. Type instead or retry /listen.");continue;},
         Err(e)=>{eprintln!("{e}");continue;}
       }
     }
     if user.is_empty(){continue;}
     if let Some(corrected)=user.strip_prefix("/correct "){
       match history.last(){
         Some((question,rejected))=>{
           let correction=corrected.trim();
           if correction.is_empty()||correction.len()>8000||correction==rejected||["<|user|>","<|assistant|>","<|end|>"].iter().any(|m|correction.contains(*m)){println!("Invalid or unchanged correction.");continue;}
           let path=storage.root.join("datasets/local-feedback.jsonl");
           let mut file=std::fs::OpenOptions::new().create(true).append(true).open(&path)?;
           serde_json::to_writer(&mut file,&serde_json::json!({"prompt":question,"answer":correction,"chosen":correction,"rejected":rejected,"source":"human:local-correction","category":"conversation","approved":true}))?;
           writeln!(file)?;file.sync_data()?;
           println!("Saved local training feedback to {}. Weights are unchanged until a separate training/evaluation run.",path.display());
         },
         None=>println!("No previous response to correct."),
       }
       continue;
     }
     if user=="/reset"{std::fs::create_dir_all(storage.root.join("conversations"))?;history.clear();std::fs::write(&history_path,b"")?;println!("Conversation history cleared.");continue;}
     if let Some(note)=user.strip_prefix("/remember "){memory::remember(&storage.root,note)?;println!("Saved locally.");continue;}
     if let Some(q)=user.strip_prefix("/recall "){for note in memory::recall(&storage.root,q)?{println!("Memory: {}",terminal::clean(&note));}continue;}
     let mut notes=memory::recall(&storage.root,&user)?;
     if tools_enabled{notes.insert(0,"Optional tools: output only JSON with tool calculate, a, b, op (+ - * /), or tool list_workspace, when useful.".into());}
     let cited=match research.retrieve(&user,&tok,&model,&device){Ok(docs)=>docs,Err(e)=>{eprintln!("Research retrieval failed: {e}");Vec::new()}};
     // Only include short, bounded excerpts that fit the existing context budget.
     for (i,doc) in cited.iter().enumerate(){
       let excerpt:String=doc.text.chars().take(320).collect();
       notes.push(format!("Research source {}: {} — {}",i+1,doc.title,excerpt));
     }
     let single_turn=std::env::var_os("VEYRA_SINGLE_TURN").is_some();
     let reserve=(context_limit/4).clamp(1,96);
     let budget=context_limit.saturating_sub(reserve);
     let prior=if single_turn {&[][..]}else{history.as_slice()};
     let ids=match veyra_nano::conversation::build_prompt_with_system(&tok,&user,prior,budget,&notes,&std::env::var("VEYRA_SYSTEM_PROMPT").unwrap_or_default()){
       Ok(ids)=>ids,
       Err(error)=>{println!("Veyra: {error}. Please shorten the message.");continue;}
     };
     if ids.is_empty(){println!("Veyra: I couldn't tokenize that input.");continue;}
     let seed=ids.iter().fold(42u64,|h,id|h.wrapping_mul(0x100000001b3).wrapping_add(*id as u64));
     let generation_started=std::time::Instant::now();
     let stops=vec![tok.encode("<|end|>"),tok.encode("<|user|>"),tok.encode("<|assistant|>"),tok.encode("<|system|>")];
     let temperature=std::env::var("VEYRA_TEMPERATURE").ok().map(|v|v.parse::<f32>()).transpose()?.unwrap_or(0.8);
     let top_k=std::env::var("VEYRA_TOP_K").ok().map(|v|v.parse::<usize>()).transpose()?.unwrap_or(40);
     if term.interactive{println!("Generating locally...");}
     let generated=match model.generate_sampled_until(&ids,reserve,&device,temperature,top_k,seed,&stops){
       Ok(tokens)=>tokens,Err(e)=>{eprintln!("Generation failed: {}",terminal::clean(&e.to_string()));continue;}
     };
     let elapsed=generation_started.elapsed().as_secs_f64();
     if std::env::var_os("VEYRA_BENCHMARK").is_some(){eprintln!("generated_tokens={} generation_seconds={:.6} tokens_per_second={:.2}",generated.len(),elapsed,generated.len() as f64/elapsed.max(1e-9));}
     let decoded=tok.decode_generated(&generated).map_err(|e|format!("Generated token decoding failed: {e}"))?;
     let mut answer=decoded.split("<|end|>").next().unwrap_or("").split("<|user|>").next().unwrap_or("").split("<|assistant|>").next().unwrap_or("").split("<|system|>").next().unwrap_or("").trim().to_string();
     if tools_enabled {
       if let Ok(proposal)=serde_json::from_str::<serde_json::Value>(&answer){
         if matches!(proposal.get("tool").and_then(|v|v.as_str()),Some("calculate"|"list_workspace")){
           println!("Veyra proposes read-only tool: {proposal}. Execute? Type YES.");
           let mut consent=String::new();
           if io::stdin().read_line(&mut consent)?==0 {break;}
           if consent.trim()=="YES" {
             match local_tools::execute(&storage.root,&answer) {
               Ok(result)=>{
                 println!("Tool result: {result}");
                 let mut tool_notes=vec![format!("Verified local tool result: {result}. Explain this result directly.")];
                 tool_notes.extend(notes.iter().cloned());
                 if let Ok(input)=veyra_nano::conversation::build_prompt_with_system(&tok,&user,prior,budget,&tool_notes,&std::env::var("VEYRA_SYSTEM_PROMPT").unwrap_or_default()){
                   let result_tokens=model.generate_sampled_until(&input,reserve,&device,temperature,top_k,seed,&stops)?;
                   let decoded=tok.decode_generated(&result_tokens)?;
                   answer=decoded.split("<|end|>").next().unwrap_or("").split("<|user|>").next().unwrap_or("").split("<|assistant|>").next().unwrap_or("").split("<|system|>").next().unwrap_or("").trim().to_owned();
                 }else{answer=format!("Tool result: {result}");}
               },
               Err(e)=>{answer=format!("Tool was rejected: {e}");}
             }
           }else{answer="Tool not executed.".into();}
         }
       }
     }
     term.answer(answer.trim(),generated.len(),elapsed);
     if !cited.is_empty(){println!("Retrieved research (not necessarily used in the answer):");for doc in &cited{println!("- {}: {}",terminal::clean(&doc.title),terminal::clean(&doc.url));}}
     if voice_enabled{if let Err(e)=voice::speak(&answer){eprintln!("{e}");voice_enabled=false;}}
     veyra_nano::conversation::append(&history_path,&user,&answer)?;
     history.push((user,answer));
   }
 }
 _=>return Err("Unknown command. Commands: research-import, teacher-web, teacher-auto, teacher-web-learn, learn-teacher, learn-preferences, tool, ask, chat, serve, image, status, burn-check, gpu-check, train-transformer, train-instructions, train-preferences, eval-preferences, instruction-prepare, init, sample-corpus, tokenize, prepare, tokenizer-train, eval-instructions, remember, recall".into()),
 } Ok(())
}
