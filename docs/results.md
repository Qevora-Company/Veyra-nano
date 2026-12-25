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

## Update: column arithmetic (current `kestrel-chat.pt`)
1,500 further tuning steps (stopped early; loss had levelled off). Held-out problems of the trained kinds:
**119 / 120** (addition and subtraction up to 3 digits, 2-3 digit by 1 digit multiplication, tracing,
comparison, file reading). INT4: 120/120.

- 345+678, 902-457 and 234*7 are now correct.
- **4-digit addition: 0 / 50.** It learned the lengths it saw, not the general procedure.
- 12*13 (multiplying by two digits, never trained) is wrong.
- Coding ability is unchanged: none. The HumanEval result above is from the pretrained model.

The earlier tables describe the first tuned checkpoint.

## Update: small talk (current `kestrel-chat.pt`)
1,500 further tuning steps on the sums above mixed with hand-written talk lessons (`identity.py`).

| Test | Result |
|---|---|
| Held-out problems of the trained kinds | 120 / 120 (INT4 120/120) |
| Talk phrases it practised, including lower-case and unpunctuated forms | 157 / 157 (INT4 157/157) |
| Ten new wordings ("how are you today?", "tell me a joke", ...) | about 2 sensible |

It has memorised the phrases; it does not hold a free conversation.
