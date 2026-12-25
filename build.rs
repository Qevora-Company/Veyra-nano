use std::{env, fs, path::{Path, PathBuf}};

fn main() {
    let manifest_dir = PathBuf::from(env::var("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR"));
    let src_dir = env::var_os("VEYRA_PRETRAINED_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|| manifest_dir.join("pretrained"));
    let out_dir = PathBuf::from(env::var("OUT_DIR").expect("OUT_DIR")).join("embedded");
    fs::create_dir_all(&out_dir).expect("create embedded output directory");

    // Build scripts must be deterministic and must never fetch or execute remote source.
    // Optional model assets are copied only from the explicitly selected local directory.
    let names = [
        "model.bpk",
        "config.json",
        "tokenizer.bin",
        "int8.vq8",
        "int8.vq8.quant.json",
        "int4.vq4",
        "int4.vq4.quant.json",
        "embedder-vectors.bin",
        "embedder-vocab.json",
    ];
    for name in names {
        let source = src_dir.join(name);
        println!("cargo:rerun-if-changed={}", source.display());
        let target = out_dir.join(name);
        if source.is_file() {
            fs::copy(&source, &target).unwrap_or_else(|e| panic!("copy {}: {e}", source.display()));
        } else {
            fs::write(&target, []).expect("write empty optional asset");
        }
    }

    let has_weights = Path::new(&src_dir.join("model.bpk")).is_file()
        && src_dir.join("config.json").is_file()
        && src_dir.join("tokenizer.bin").is_file();
    println!("cargo:rustc-env=VEYRA_HAS_EMBEDDED_WEIGHTS={}", if has_weights { "1" } else { "0" });
    println!("cargo:rerun-if-env-changed=VEYRA_PRETRAINED_DIR");
}
