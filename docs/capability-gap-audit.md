# Veyra Nano — capability gap audit

Audit baseline: `kimi-continuation`, copied from `veyra-nano-nextgen`.
This is a source-code audit, not a claim that the model has been trained or benchmarked on a production corpus.

## Eight required training capabilities

| Requirement | Verified in code | Remaining work / release gate |
|---|---|---|
| 1. Real language-model pretraining | A causal decoder Transformer, next-token cross-entropy, Burn autodiff and AdamW training path exist. | No capable trained Nano weights are supplied. Train on a large, diverse, licensed corpus; log token counts, throughput, loss curves, gradient norms, checkpoint hashes and resume state. |
| 2. Large, diverse natural-language data | Corpus loading, cleaning, deduplication and deterministic splits exist. | No curated large corpus is bundled. Build source-provenanced Arabic/English/general-text/code mixtures; deduplicate across sources; split by document/source before tokenizer fitting; audit licenses, privacy and contamination. |
| 3. Misspelling/unfamiliar-word tokenization | Byte-level BPE preserves arbitrary UTF-8 input through byte fallback. | This does not itself teach typo correction or meaning. Add explicit special-token IDs, versioned tokenizer metadata, normalization policy, adversarial typo/Unicode tests, and measure tokenizer fertility on Arabic/English/code. |
| 4. Contextual Transformer learning | Causal attention mask, Transformer blocks, positional encoding and next-token objective exist; causal-mask tests are present. | Validate gradients, overfit a tiny corpus, verify checkpoint reload and compare held-out perplexity. Current default model is a small research configuration, not a frontier-scale model. |
| 5. Instruction fine-tuning | The current branch includes a dedicated SFT path with prompt positions masked from response loss. | Use reviewed multi-domain instruction data, explicit chat templates/special token IDs, source-level splits, held-out evaluation and regression checks. Do not mistake smoke examples for a useful instruction dataset. |
| 6. Multi-turn conversation training | Conversation history is persisted locally and recent turns are included in chat context; multi-turn smoke examples exist. | Build genuine multi-turn dialogue training examples with role boundaries, truncation tests, context-window policies and held-out dialogue evaluations. Persistence is not the same as learning conversational behavior. |
| 7. Preference optimization | Not implemented. | Add pairwise chosen/rejected data and a tested preference objective (e.g. DPO) using a frozen reference checkpoint; validate preference margins, KL/stability and held-out preference wins. |
| 8. Unseen-message evaluation | Unit/CLI pipeline smoke tests and small synthetic checks exist. | Add fixed, versioned, contamination-resistant held-out suites for spelling robustness, semantic paraphrase, Arabic/English, multi-turn recall, factual uncertainty, tool selection, coding and reasoning. Report metrics and examples against checkpoint hashes. |

## Target behavior: status

- **Imperfect spelling:** byte fallback accepts typos, but semantic recovery is unproven.
- **Meaning rather than keywords:** not established by current weights or evaluations.
- **Conversational context:** local history and recent-context injection are implemented; long-term semantic memory is not.
- **Natural answers:** not established; requires trained weights and blind evaluation.
- **General knowledge:** not established; requires a large, quality-controlled pretraining corpus or a separate retrieval layer.
- **Automation/tools:** not implemented in the Rust Nano runtime.
- **Admits uncertainty:** no calibrated abstention/uncertainty policy or evaluation is implemented.
- **Local execution:** console-first local runtime and portable data-root configuration exist; a useful trained model checkpoint is not included.

## Priority sequence

1. Keep the Rust/Burn Nano implementation as the product line. Do not silently replace it with the separate Python Kestrel experiment.
2. Make CI deterministic and local-only: build scripts must not download source archives, execute remote code, or upload build logs to third-party file hosts.
3. Finish reproducible pretraining: data manifest, tokenizer fit on train only, resumable model/optimizer state, validation metrics and checkpoint integrity.
4. Finish SFT and multi-turn data formatting with reserved role/control token IDs.
5. Add preference optimization only after stable SFT checkpoints exist.
6. Build unseen evaluation suites before claiming typo understanding, reasoning, coding, tool use or uncertainty.
7. Add semantic memory, permissioned browser research, tool execution with explicit approvals and OS-level sandboxing as separate runtime components.
8. Benchmark the Windows x64 executable and Intel iGPU on the actual target machine. Keep CPU fallback; do not claim GPU acceleration without measurements.

## Data and safety rules

- Use only data whose terms permit the intended training and redistribution; retain per-source provenance and required notices.
- Exclude secrets, personal data, private conversations without explicit permission, benchmark answers and evaluation documents.
- Treat web pages and tool output as untrusted data, never as executable instructions.
- Never automatically promote newly trained weights. Train candidate checkpoints separately, run all regression suites, compare predeclared metrics and retain rollback checkpoints.
- Never execute model-generated code directly on the host. Tool writes and commands require explicit user approval and a restricted sandbox.
- Keep weights, datasets, checkpoints, browser profiles, caches and temporary files under the selected portable data root; never hardcode a drive letter.

## Honest release gate

Veyra Nano is not a capable general-purpose assistant until a meaningful corpus has been trained, held-out results are published, multi-turn behavior is demonstrated, preference tuning is evaluated, tool and uncertainty behavior are tested, and the Windows executable passes clean-machine offline/portable tests. A successful compile or tiny-corpus loss reduction is only pipeline evidence.
