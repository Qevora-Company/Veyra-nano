# Veyra Kestrel Plus – experimental training
Qevora's Plus experiment uses Qwen3-0.6B (Apache-2.0), with separate LoRA weights.
The earlier Kestrel and Kestrel Q implementations are unchanged. A small CI run
is a training pipeline proof, not evidence of capable coding.

Install PyTorch for your machine and `pip install -r requirements-plus.txt`.
Run `python -m kestrel_plus.datasets --limit 100`, then
`python -m kestrel_plus.train --steps 30`. The data and adapter are saved in separate
directories in my-kestrel-plus. CPU/CUDA selection is automatic; TPU and QLoRA are not yet implemented.

Three revision-pinned sources are included: NVIDIA SWE-Hero (Qwen3-Coder-generated),
Nebius SWE-rebench OpenHands (Qwen3-Coder-generated), NVIDIA Open-SWE-Traces (multiple teachers).
See each dataset's citation and CC-BY-4.0 license at its Hugging Face repository.
The importer retains provenance, filters known permissive underlying licenses, and
uses companion repository-license metadata for Nebius. Users must retain the original
notices and follow underlying repository licenses before redistribution. Records
are data only; tool actions in training demonstrations are never executed.
Validation is split by repository; loss is not a coding benchmark.

GitHub Actions runs a limited CPU training experiment automatically on chatgpt-kernet
and uploads raw normalized data independently from adapters. For real quality, use GPU
training and held-out executable benchmarks before release. Do not deploy the
experimental artifact publicly without evaluation, security and privacy review.
 
## Public product roadmap
- Veyra Chat: original Qevora-branded responsive chat, registration/login, model
  selection, streaming, history, voice, account isolation, plugin permissions.
- Qevora developer platform: separate company and API portal with key management,
  OpenAI-compatible HTTP API, usage limits, docs, model cards and status.
- Model work: normal Kestrel based on Qwen2.5, Plus on Qwen3 plus trained adapters;
  identity, reasoning modes, persistent memory, safe multi-agent coding and plugins.
- Production requires funded inference hosting and authentication, abuse controls,
  evaluation, model licensing notices, backups and deployment testing.
