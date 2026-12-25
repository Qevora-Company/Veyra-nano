use std::{fs, path::PathBuf, process::Command};

fn run_cli(home: &PathBuf, args: &[&str], extra_env: &[(&str, &str)]) -> String {
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_veyra-nano"));
    cmd.env("VEYRA_HOME", home).args(args);
    for (k, v) in extra_env {
        cmd.env(k, v);
    }
    let out = cmd.output().expect("spawn Veyra CLI");
    assert!(
        out.status.success(),
        "Veyra {:?} failed:\nstdout={}\nstderr={}",
        args,
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    );
    format!(
        "{}{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    )
}

#[test]
fn full_cli_train_sft_quantize_and_infer_pipeline() {
    let home = std::env::temp_dir().join(format!("veyra-cli-e2e-{}", std::process::id()));
    let _ = fs::remove_dir_all(&home);
    let version = run_cli(&home, &["--version"], &[]);
    assert!(version.contains("0.1.0"));

    let ds = home.join("curriculum");
    run_cli(
        &home,
        &[
            "generate-curriculum",
            "--per-family",
            "8",
            "--dir",
            ds.to_str().unwrap(),
        ],
        &[],
    );
    let fit = ds.join("tokenizer-fit.txt");
    run_cli(
        &home,
        &["tokenizer-train", fit.to_str().unwrap(), "45"],
        &[],
    );

    let pre = home.join("tiny-pretrain.txt");
    fs::write(
        &pre,
        "Rust ownership and neural language models predict tokens. Answer: 4 <|end|>\n".repeat(80),
    )
    .unwrap();
    run_cli(
        &home,
        &[
            "train-transformer",
            pre.to_str().unwrap(),
            "--epochs",
            "1",
            "--seq",
            "16",
            "--batch-size",
            "2",
            "--max-steps",
            "2",
            "--lr",
            "0.001",
        ],
        &[
            ("VEYRA_WIDTH", "16"),
            ("VEYRA_FF", "32"),
            ("VEYRA_HEADS", "4"),
            ("VEYRA_LAYERS", "1"),
            ("VEYRA_CONTEXT", "48"),
            ("VEYRA_DROPOUT", "0"),
        ],
    );

    let pairs = home.join("pairs.tsv");
    fs::write(&pairs, "What is 2 + 2?\tAnswer: 4\nSay yes.\tAnswer: Yes\n").unwrap();
    run_cli(
        &home,
        &[
            "train-sft",
            pairs.to_str().unwrap(),
            "--epochs",
            "1",
            "--max-steps",
            "2",
            "--seq",
            "32",
            "--batch-size",
            "1",
        ],
        &[],
    );

    let qout = run_cli(
        &home,
        &["quantize", "int4", "--val-pairs", pairs.to_str().unwrap()],
        &[],
    );
    assert!(qout.contains("quantized_weight_tensors"));
    let answer = run_cli(
        &home,
        &[
            "ask",
            "What is 2 + 2?",
            "--quant",
            "int4",
            "--max-new",
            "3",
            "--temperature",
            "0",
        ],
        &[],
    );
    assert!(answer.lines().next().is_some());

    let gpu = run_cli(&home, &["gpu-check"], &[]);
    assert!(gpu.contains("is_intel") || gpu.contains("vendor_id"));
    let _ = fs::remove_dir_all(home);
}
