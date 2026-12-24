# Scaling plan

Parameter counts are computed by `python -m kestrel params`. **Everything about hardware and
time below is an estimate** (training FLOPs ~ 6 x parameters x tokens); only `micro` has been run.

| Preset | Params | Context | Training data | Rough compute | Plausible hardware |
|---|---|---|---|---|---|
| micro | 2.4M | 256 | 8M tokens | measured: ~6k tokens/s | 2 CPU cores |
| small | 52M | 2k | ~1B tokens | 3e17 FLOP | one consumer GPU, hours to a day |
| base-1b | 1.2B | 8k | ~25B tokens | 2e20 FLOP | hundreds of data-centre GPU-hours |
| large-8b | 7.2B | 32k | ~150B tokens | 6e21 FLOP | roughly ten thousand GPU-hours |

Even `large-8b` would be far below current frontier coding assistants. Matching them is not a
realistic claim for this plan; the measurable goal is steady gains on the benchmarks.

## Gates before each step up
1. **small:** add mixed precision and streaming shards; collect about 1B licensed tokens. Gate: HumanEval above 0.
2. **base-1b:** add FSDP (current multi-process mode replicates the whole model and optimizer), an
   RTX-class cluster run, long-context data. Gate: MBPP/HumanEval improve on `small`; multi-file tasks added.
3. **large-8b:** only if base-1b gains justify the cost. Add SWE-bench Verified runs in containers, and consider MoE.

The user's 16 GB laptop can run `micro` and `small`. A 4-bit `base-1b` (~0.6 GB of weights) should fit,
but would be slow with this runtime.
