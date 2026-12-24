mod memory;
use veyra_nano::burn_runtime;
use veyra_nano::transformer::{NanoConfig,VeyraNano,train_token_stream,evaluate_token_stream};
use burn::prelude::*;
use veyra_nano::{Storage,dataset,tokenizer::BpeTokenizer};
use std::io::{self,Write};
fn main(){if let Err(e)=run(){eprintln!("Error: {e}");let mut s=String::new();let _=io::stdin().read_line(&mut s);}}
fn run()->Result<(),Box<dyn std::error::Error>>{
 let mut args=std::env::args().skip(1);
 let cmd=args.next().unwrap_or_else(||"chat".into());
 let root=std::env::var_os("VEYRA_HOME").map(std::path::PathBuf::from).unwrap_or(std::env::current_exe()?.parent().unwrap().join("veyra-data"));
 let storage=Storage::open(root)?;
 match cmd.as_str(){
 "version"|"--version"=>{println!("Veyra Nano {} | Qevora | Rust local runtime",env!("CARGO_PKG_VERSION"));}
 "status"|"doctor"=>{println!("VEYRA NANO DIAGNOSTICS");println!("Data directory: {}",storage.root.display());for (label,path) in [("Tokenizer",storage.root.join("tokenizers/bpe.bin")),("Training dataset",storage.root.join("datasets/train.txt")),("Validation dataset",storage.root.join("datasets/validation.txt")),("Model checkpoint",storage.root.join("models/nano.latest.bpk")),("Model config",storage.root.join("models/nano-config.txt"))]{println!("{label}: {}",if path.is_file(){format!("FOUND ({} bytes)",std::fs::metadata(path)?.len())}else{"MISSING".into()});}println!("Backend diagnostic: run Veyra.exe burn-check to test Flex CPU autodiff.");}
 "burn-check"=>{let loss=burn_runtime::autodiff_smoke_test().map_err(|e|format!("Burn backend: {e}"))?;println!("Burn autodiff OK; smoke loss={loss}");}
 "init"=>{let s=Storage::open(args.next().map(std::path::PathBuf::from).unwrap_or(storage.root))?;println!("Initialized {}",s.root.display());}
 "sample-corpus"=>{let dir=std::path::PathBuf::from("datasets");std::fs::create_dir_all(&dir)?;let path=dir.join("corpus.txt");let sample=[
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
 "instruction-prepare"=>{let input=std::path::PathBuf::from(args.next().ok_or("Usage: instruction-prepare pairs.tsv [output.txt]")?);let output=args.next().map(std::path::PathBuf::from).unwrap_or(storage.root.join("datasets/instructions.txt"));let count=veyra_nano::instruction::prepare_tsv(&input,&output)?;println!("Prepared {count} supervised prompt/response examples at {}.",output.display());println!("Next: tokenizer-train on the TRAIN split only, then train-transformer on the formatted instruction stream. This prepares SFT data; it does not itself tune or guarantee model quality.");}
 "tokenizer-train"=>{let input=std::fs::read_to_string(args.next().ok_or("Usage: tokenizer-train corpus.txt [merge-count]")?)?;let docs:Vec<String>=input.lines().map(str::to_owned).collect();let merges=args.next().unwrap_or("2000".into()).parse::<usize>()?;let tok=BpeTokenizer::train(&docs,merges,2);let dir=storage.root.join("tokenizers");std::fs::create_dir_all(&dir)?;tok.save(&dir.join("bpe.bin"))?;println!("Saved BPE tokenizer with {} tokens.",tok.vocab.len());}
 "tokenize"=>{let tok=BpeTokenizer::load(&storage.root.join("tokenizers/bpe.bin"))?;println!("{:?}",tok.encode(&args.collect::<Vec<_>>().join(" ")));},
 "train-transformer"=>{let train_path=std::path::PathBuf::from(args.next().ok_or("Usage: train-transformer train.txt [epochs] [sequence-length] [validation.txt]")?);let corpus=std::fs::read_to_string(&train_path)?;let epochs=args.next().unwrap_or("1".into()).parse::<usize>()?;let seq=args.next().unwrap_or("64".into()).parse::<usize>()?;let validation_path=args.next();let tok=BpeTokenizer::load(&storage.root.join("tokenizers/bpe.bin"))?;let tokens:Vec<u32>=tok.encode(&corpus);let device=Device::flex().autodiff();let config=NanoConfig{vocab_size:tok.vocab.len(),..NanoConfig::default()};let model=VeyraNano::new(config.clone(),&device)?;let base=storage.root.join("models/nano");println!("Starting Veyra Nano training: parameters={} tokens={} sequence={} epochs={} backend=Flex-CPU",model.parameter_count(),tokens.len(),seq,epochs);io::stdout().flush()?;let (trained,losses)=train_token_stream(model,&tokens,&device,seq,epochs,1e-4,&base)?;std::fs::write(storage.root.join("models/nano-config.txt"),format!("{} {} {} {} {} {}",tok.vocab.len(),config.d_model,config.d_ff,config.n_heads,config.n_layers,config.max_sequence))?;for (i,loss) in losses.iter().enumerate(){println!("epoch={} train_loss={:.5}",i+1,loss);}if let Some(validation_path)=validation_path{let validation=std::fs::read_to_string(validation_path)?;let validation_tokens:Vec<u32>=tok.encode(&validation);let val_loss=evaluate_token_stream(&trained,&validation_tokens,&device,seq)?;println!("validation_loss={:.5}",val_loss);}println!("Saved Burn checkpoints under {}",base.display());}

 "remember"=>{memory::remember(&storage.root,&args.collect::<Vec<_>>().join(" "))?;println!("Saved locally.");}
 "recall"=>{for note in memory::recall(&storage.root,&args.collect::<Vec<_>>().join(" "))?{println!("{note}");}}


 "chat"=>{use burn::module::Module;let checkpoint=storage.root.join("models/nano.latest.bpk");if !checkpoint.exists(){println!("VEYRA NANO — model not trained yet.\\n\\nNo trained checkpoint was found at: {}\\nPrepare a real dataset, train the model, then run chat again.\\n\\nPress Enter to close.",checkpoint.display());let mut wait=String::new();let _=io::stdin().read_line(&mut wait);return Ok(());}let device=Device::flex();let tok=BpeTokenizer::load(&storage.root.join("tokenizers/bpe.bin"))?;let cfg=std::fs::read_to_string(storage.root.join("models/nano-config.txt"))?;let p:Vec<usize>=cfg.split_whitespace().map(str::parse).collect::<Result<_,_>>()?;if p.len()!=6{return Err("Invalid saved Nano config".into());}let config=NanoConfig{vocab_size:p[0],d_model:p[1],d_ff:p[2],n_heads:p[3],n_layers:p[4],max_sequence:p[5],dropout:0.0};let model=VeyraNano::new(config,&device)?.try_load_file(&checkpoint).map_err(|e|format!("Cannot load model checkpoint: {e:?}"))?;println!("VEYRA NANO 0.1.0 | Qevora | local Transformer | /exit to quit");loop{print!("You: ");io::stdout().flush()?;let mut line=String::new();if io::stdin().read_line(&mut line)?==0||line.trim()=="/exit"{break;}if let Some(note)=line.trim().strip_prefix("/remember "){memory::remember(&storage.root,note)?;println!("Saved locally.");continue;}if let Some(q)=line.trim().strip_prefix("/recall "){for note in memory::recall(&storage.root,q)?{println!("Memory: {note}");}continue;}let notes=memory::recall(&storage.root,&line)?;let prompt=if notes.is_empty(){line.clone()}else{format!("Relevant memory: {}\nUser: {}",notes.join(" | "),line)};let ids=tok.encode(&prompt);let seed=ids.iter().fold(42u64,|h,id|h.wrapping_mul(0x100000001b3).wrapping_add(*id as u64));let generated=model.generate_sampled(&ids,96,&device,0.8,40,seed).map_err(|e|format!("Generation failed: {e}"))?;println!("Veyra: {}",tok.decode(&generated).unwrap_or_else(|_|"[decode error]".into()));}}
 _=>println!("Commands: chat, status, burn-check, train-transformer, instruction-prepare, init, sample-corpus, tokenize, prepare, tokenizer-train, remember, recall"),
 } Ok(())
}
