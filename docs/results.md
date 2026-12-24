# Measured results (2-core CPU, 25 December 2026)

Experimental checkpoint, 2,361,024 parameters. **Not a capable coding, math or planning assistant.**

## Training
- Pretraining on 4.0M code tokens. Stopped deliberately at step 3697 of a planned 4,000 to save time (weights used are from step 3500).
  It was also stopped at step 2,000 and resumed from its checkpoint. Validation perplexity fell 61.9 (step 500) to 15.3 (step 3500).
- Instruction tuning: 600 steps on 12,000 generated examples.

## Evaluation
| Test | Result |
|---|---|
| HumanEval pass@1, greedy, pretrained model (context 256; 61 prompts cut) | **0 / 164** |
| Held-out code perplexity, pretrained model | 12.1 |
| Held-out problems of the four trained patterns | 79 / 80 |
| Same, INT4 weights | 77/80 |

The 79/80 covers only two-digit addition, one code-tracing template, comparing two numbers and one
read-a-file pattern. Outside those it fails:

| Prompt | Answer | Correct answer |
|---|---|---|
| 47 + 38 | 85 | 85 |
| 12 * 13 | 25 | 156 |
| 345 + 678 | 101 | 1023 |
| Write a function that reverses a string | a file-read tool call | code |
| Plan how to fix a failing test | a file-read tool call | a plan |

MBPP and SWE-bench were not run. The agent's bug-fix test uses a scripted planner, not this model.
GPU, Windows and the included CI workflow have not been tried.
