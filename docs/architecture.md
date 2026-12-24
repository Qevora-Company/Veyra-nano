# Nano architecture

Target: decoder-only transformer, 8 layers, width 512, 8 attention heads, 8192 vocabulary, context 2048, tied embeddings, pre-normalization, causal attention, FFN width 2048. Approximately 30M parameters (exact count depends on positional encoding and biases). CPU baseline first; integrated GPU backend evaluated against CPU. Rust-first, no custom C++, no paid API or cloud GPU dependency.

## Rattle
Rattle is an experimental external language/toolchain candidate, not a verified available dependency. Do not claim execution or performance benefits until its actual compiler, licensing, interoperability and reproducible tests are verified. The Rust reference implementation remains authoritative. Experimental kernels must pass numerical parity, malformed input and bounds tests before activation.

## Quality gates
Tokenizer roundtrip; causal masking; finite gradients; loss reduction on a tiny corpus; checkpoint roundtrip; held-out perplexity; coding evaluation; RAM and throughput measurements on target hardware. No release quality claims until measured.
