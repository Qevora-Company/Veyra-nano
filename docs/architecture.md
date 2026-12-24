# Architecture

| Choice | Why | Where |
|---|---|---|
| Decoder-only transformer, pre-normalisation | Well understood and stable to train | `model.py` |
| RoPE | No learned position table; works with a KV cache. Longer context still has to be trained for | `model.py` |
| Grouped-query attention | Smaller KV cache, which dominates memory at long context | `model.py` |
| RMSNorm, SwiGLU, tied embeddings | Fewer parameters for the same quality in published models | `model.py` |
| Scaled dot-product attention | PyTorch picks a fused kernel where one exists | `model.py` |
| Optional top-k MoE | Off by default: at micro scale it only adds cost, and it lacks a load-balancing loss | `model.py` |
| Gradient checkpointing | Trades compute for memory on long sequences | `model.py` |
| Weight-only INT4/INT8 | Shrinks files. It does not speed up inference | `quantize.py` |
| Byte-level BPE, digits split, whitespace runs merged | Lossless on any text; suits indentation and arithmetic | `tokenizer.py` |
| PyTorch | Same code runs on this CPU and on rented GPUs | |

Reserved ids for `<think>` and `<tool_call>` are only produced from assistant training text.
Text from users and tools can never encode to them.

Not implemented: ring or sliding-window attention, FSDP/tensor parallelism, mixed precision,
speculative decoding, a native (non-PyTorch) inference runtime.
