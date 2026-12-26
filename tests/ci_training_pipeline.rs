//! The checked-in runtime must never claim it can chat with no trained weights.
#[test]
fn missing_checkpoint_is_a_real_error() {
    let home = std::env::temp_dir().join(format!("veyra-empty-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&home);
    let out = std::process::Command::new(env!("CARGO_BIN_EXE_veyra-nano"))
        .env("VEYRA_HOME", &home).arg("chat").output().unwrap();
    assert!(!out.status.success());
    assert!(String::from_utf8_lossy(&out.stderr).contains("No trained model checkpoint"));
    let _ = std::fs::remove_dir_all(home);
}
