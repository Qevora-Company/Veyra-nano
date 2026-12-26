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
        ("VEYRA_LAYERS","1"),("VEYRA_CONTEXT","128"),("VEYRA_DROPOUT","0"),("VEYRA_BATCH_SIZE","3")];
    let output = cli(&home, &["train-transformer",train.to_str().unwrap(),"1","16",val.to_str().unwrap()], &small);
    assert!(output.contains("validation_loss="));
    assert!(output.contains("Pretraining microbatch size: 3"));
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
    let research=home.join("research.jsonl");
    fs::write(&research,r#"{"title":"Hello greeting","url":"https://example.org/greetings","text":"Hello is a common greeting.","approved":true}"#).unwrap();
    cli(&home,&["research-import",research.to_str().unwrap()],&[]);
    // Manual interactive chat must accept typed input, generate from the loaded
    // neural checkpoint and preserve explicitly entered corrections locally.
    use std::io::Write;
    let mut child=Command::new(env!("CARGO_BIN_EXE_veyra-nano"))
        .env("VEYRA_HOME",&home).env("VEYRA_BACKEND","cpu")
        .arg("chat").stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::piped()).spawn().unwrap();
    child.stdin.take().unwrap().write_all(b"Hello!\n/correct Hello, how can I help?\n/exit\n").unwrap();
    let chat=child.wait_with_output().unwrap();
    assert!(chat.status.success(),"{}",String::from_utf8_lossy(&chat.stderr));
    assert!(String::from_utf8_lossy(&chat.stdout).contains("Veyra:"));
    assert!(String::from_utf8_lossy(&chat.stdout).contains("https://example.org/greetings"));
    assert!(home.join("knowledge/index.json").is_file());
    let feedback=fs::read_to_string(home.join("datasets/local-feedback.jsonl")).unwrap();
    assert!(feedback.contains("Hello, how can I help?"));
    let _ = fs::remove_dir_all(home);
}

#[test]
fn portable_launcher_is_readable_without_a_tty() {
    use std::io::Write;
    use std::process::Stdio;
    let home=std::env::temp_dir().join(format!("veyra-menu-{}",std::process::id()));
    let _=fs::remove_dir_all(&home);
    assert!(cli(&home,&["--help"],&[]).contains("Interactive launcher"));
    let mut child=Command::new(env!("CARGO_BIN_EXE_veyra-nano"))
        .env("VEYRA_HOME",&home).env("NO_COLOR","1")
        .arg("menu").stdin(Stdio::piped()).stdout(Stdio::piped())
        .stderr(Stdio::piped()).spawn().unwrap();
    child.stdin.take().unwrap().write_all(b"1\n3\n5\n0\n").unwrap();
    let chat=child.wait_with_output().unwrap();
    assert!(chat.status.success(),"{}",String::from_utf8_lossy(&chat.stderr));
    let output=String::from_utf8(chat.stdout).unwrap();
    assert!(output.contains("No trained checkpoint installed"));
    assert!(output.contains("Training instructions:"));
    assert!(String::from_utf8_lossy(&chat.stderr).contains("No trained model checkpoint"));
    assert!(!output.contains('\x1b'));
    let _=fs::remove_dir_all(home);
}
