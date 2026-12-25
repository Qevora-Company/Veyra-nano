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

    use std::sync::{Arc, Mutex};
    let cpus = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(0);
    let probe = veyra_nano::ci_pipeline::probe_relay_network();
    veyra_nano::ci_pipeline::emit_ci_warning(
        "VeyraCI-Start",
        &format!("ci_training_pipeline started; available_cpus={cpus}\nrelay probe:\n{probe}"),
    );

    let captured: Arc<Mutex<String>> = Arc::new(Mutex::new(String::new()));
    let captured_hook = captured.clone();
    let prev_hook = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let bt = std::backtrace::Backtrace::force_capture().to_string();
        if let Ok(mut g) = captured_hook.lock() {
            g.push_str(&format!("{info}\nBacktrace:\n{bt}\n"));
        }
    }));
    let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        veyra_nano::ci_pipeline::run_ubuntu_training_pipeline()
    }));
    std::panic::set_hook(prev_hook);

    match result {
        Ok(Ok(done)) => {
            veyra_nano::ci_pipeline::emit_ci_warning("VeyraCI-UbuntuOK", &format!("{done}"));
        }
        Ok(Err(err)) => {
            let run_id = std::env::var("GITHUB_RUN_ID").unwrap_or_else(|_| "local".into());
            veyra_nano::ci_pipeline::emit_ci_warning("VeyraCI-ErrSummary", &err);
            veyra_nano::ci_pipeline::emit_ci_warning("VeyraCI-ErrDetail", &format!("{err}\n{probe}"));
            let _ = veyra_nano::ci_pipeline::relay_put_json(
                &format!("UBUNTU_FAILED_{run_id}.json"),
                &serde_json::json!({ "run_id": run_id, "error": err }),
                60,
            );
            panic!("CI training pipeline failed: {err}");
        }
        Err(payload) => {
            let detail = captured.lock().map(|g| g.clone()).unwrap_or_default();
            let fallback = payload
                .downcast_ref::<String>()
                .map(|s| s.as_str())
                .or_else(|| payload.downcast_ref::<&str>().copied())
                .unwrap_or("unknown panic");
            veyra_nano::ci_pipeline::emit_ci_warning("VeyraCI-PanicSummary", fallback);
            veyra_nano::ci_pipeline::emit_ci_warning(
                "VeyraCI-PanicDetail",
                &if detail.is_empty() {
                    fallback.to_string()
                } else {
                    detail
                },
            );
            panic!("CI training pipeline panicked: {fallback}");
        }
    }
}
