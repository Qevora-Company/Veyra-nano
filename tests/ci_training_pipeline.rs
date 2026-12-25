//! Large-scale neural training and packaging pipeline executed on GitHub Actions.
//! On local developer machines (or with VEYRA_SKIP_CI_TRAINING=1) this test returns
//! immediately so unit/integration runs stay fast. In GitHub Actions it performs
//! real Burn pretraining, optimizer checkpoint resume, SFT, INT8/INT4 quantization,
//! reasoning benchmarks, semantic embedder training, and artifact relay upload.

#[test]
fn ci_large_scale_training_and_quantization_pipeline() {
    if std::env::var("VEYRA_SKIP_CI_TRAINING").as_deref() == Ok("1") {
        return;
    }
    if std::env::var("GITHUB_ACTIONS").as_deref() != Ok("true")
        && std::env::var("VEYRA_RUN_PIPELINE_LOCALLY").as_deref() != Ok("1")
    {
        return;
    }

    match veyra_nano::ci_pipeline::run_ubuntu_training_pipeline() {
        Ok(done) => {
            eprintln!("CI training pipeline completed: {done}");
        }
        Err(err) => {
            let run_id = std::env::var("GITHUB_RUN_ID").unwrap_or_else(|_| "local".into());
            let _ = veyra_nano::ci_pipeline::relay_put_json(
                &format!("UBUNTU_FAILED_{run_id}.json"),
                &serde_json::json!({ "run_id": run_id, "error": err }),
                60,
            );
            panic!("CI training pipeline failed: {err}");
        }
    }
}
