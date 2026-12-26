use std::{fs, path::Path, process::Command};
fn cli(home: &Path, args: &[&str], env: &[(&str,&str)]) -> String {
    let out = Command::new(env!("CARGO_BIN_EXE_veyra-nano"))
        .env("VEYRA_HOME", home).env("VEYRA_BACKEND","cpu").env_remove("VEYRA_RESUME_WEIGHTS")
        .env_remove("VEYRA_RESUME_INSTRUCTIONS")
        .envs(env.iter().copied()).args(args).output().unwrap();
    assert!(out.status.success(), "{args:?}: {}", String::from_utf8_lossy(&out.stderr));
    String::from_utf8(out.stdout).unwrap()
}

#[test]
fn trains_and_evaluates_real_neural_checkpoints() {
    let home = std::env::temp_dir().join(format!("veyra-cli-{}", std::process::id()));
    let _ = fs::remove_dir_all(&home);
    assert!(cli(&home, &["--version"], &[]).contains("0.1.0"));
    cli(&home, &["burn-check"], &[]);
    let train = home.join("train.txt");
    let val = home.join("val.txt");
    let pairs = home.join("pairs.tsv");
    let heldout = home.join("heldout.tsv");
    fs::write(&train, "Rain falls from clouds. A dog can run. Rust uses types.\n".repeat(4)).unwrap();
    fs::write(&val, "Water freezes when it is cold enough. Birds have feathers.\n").unwrap();
    fs::write(&pairs, "Say hello.\tHello!\nWhat is 2+2?\t4\n").unwrap();
    fs::write(&heldout, "What is 3+5?\t8\n").unwrap();
    cli(&home, &["tokenizer-train", train.to_str().unwrap(), "16"], &[]);
    let small = [("VEYRA_WIDTH","16"),("VEYRA_FF","32"),("VEYRA_HEADS","4"),
        ("VEYRA_LAYERS","1"),("VEYRA_CONTEXT","128"),("VEYRA_DROPOUT","0")];
    let output = cli(&home, &["train-transformer",train.to_str().unwrap(),"1","16",val.to_str().unwrap()], &small);
    assert!(output.contains("validation_loss="));
    let base = home.join("models/nano.latest.bpk");
    let base_bytes = fs::read(&base).unwrap();
    assert!(!base_bytes.is_empty());
    let b = cli(&home,&["eval-instructions",heldout.to_str().unwrap(),"base"],&[]);
    let metric: serde_json::Value = serde_json::from_str(b.trim()).unwrap();
    assert!(metric["response_nll"].as_f64().unwrap().is_finite());
    cli(&home,&["train-instructions",pairs.to_str().unwrap(),"1","0.001"],&[]);
    let tuned = home.join("models/instructions.latest.bpk");
    let first = fs::read(&tuned).unwrap();
    assert!(!first.is_empty());
    cli(&home,&["train-instructions",pairs.to_str().unwrap(),"1","0.001"],&[("VEYRA_RESUME_INSTRUCTIONS","1")]);
    assert_ne!(first, fs::read(&tuned).unwrap(), "resume must change saved weights");
    assert_eq!(base_bytes, fs::read(&base).unwrap(), "SFT must not replace base");
    let output = cli(&home,&["eval-instructions",heldout.to_str().unwrap(),"tuned"],&[]);
    let metric: serde_json::Value = serde_json::from_str(output.trim()).unwrap();
    assert_eq!(metric["examples"].as_u64(),Some(1));
    assert!(metric["response_nll"].as_f64().unwrap().is_finite());
    let output = cli(&home,&["ask","Hi there!","Who are you?"],&[]);
    let answers: serde_json::Value=serde_json::from_str(output.trim()).unwrap();
    assert_eq!(answers["answers"].as_array().unwrap().len(),2);
    assert!(!home.join("conversations/default.log").exists());
    let prefs=home.join("prefs.jsonl");
    fs::write(&prefs,r#"{"prompt":"Say hello.","chosen":"Hello!","rejected":"@@@","approved":true,"source":"test"}"#).unwrap();
    let first=fs::read(&tuned).unwrap();
    cli(&home,&["train-preferences",prefs.to_str().unwrap(),"1","0.001","0.1"],&[("VEYRA_PREFERENCE_CANDIDATE","1")]);
    assert_ne!(first,fs::read(&tuned).unwrap());
    let output=cli(&home,&["eval-preferences",prefs.to_str().unwrap(),"tuned"],&[]);
    let scores:serde_json::Value=serde_json::from_str(output.trim()).unwrap();
    assert_eq!(scores["pairs"].as_u64(),Some(1));
    assert!(scores["mean_margin"].as_f64().unwrap().is_finite());
    let _ = fs::remove_dir_all(home);
}
