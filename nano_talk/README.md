# Veyra Nano Talk

## Veyra Nano 1.7B (recommended)

Veyra Nano 1.7B is the open Qwen3-1.7B (Apache 2.0) retrained into Veyra Nano: everyday
English conversation, Arabic, and its own name and maker. It is not trained from zero.

| File | What it is |
| --- | --- |
| `finetune_talk.py` | LoRA retraining on SmolTalk, everyday-conversations and Arabic Aya rows, with the same held-out checks before and after. |
| `kaggle_veyra_nano_1_7b.ipynb` | The same as a Kaggle notebook (GPU T4, Internet on, about 10 hours). Rebuild with `python make_notebook_1_7b.py`. |
| `export_qore_tokenizer.py` | Writes the `qore/` tokenizer files that `veyra.qore` reads. |
| `veyra.qore` | The chat program in Qore. It tokenizes, builds the chat, streams the reply, and runs the model through Qore's engine `qore-ai`. |

Run on a PC: build `qore-ai` from the Qore repository (`cargo build --release -p qore_neural`),
put it next to `veyra` (`qore build --release veyra.qore -o veyra`), then
`./veyra path/to/veyra-nano-1.7b --memory low`.

Measured on 4 cores of a 2.6 GHz Xeon, with the untouched Qwen3-1.7B:

| `--memory` | Model memory | Speed, 4 cores | 2 cores |
| --- | --- | --- | --- |
| `low` (int8) | 1.83 GB | 7 tokens/s | 4 tokens/s |
| `normal` (BF16) | 3.44 GB | 6 tokens/s | |

Checked: `veyra.qore` splits text into the same tokens as Hugging Face's tokenizer on
514 of 514 lines (300 English conversations, 200 Arabic prompts, and 14 hard cases).
With greedy decoding on Qwen3-0.6B, `--memory normal` gave the same 40 tokens as PyTorch
on 4 of 4 prompts; `--memory low` matched fully on 2 and drifted late on 2.

## Veyra Nano Talk 30M (trained from zero)

A small talking Nano (about 30M parameters) trained from random weights on Kaggle's free
GPU, and a chat program written in Qore that runs it on low-end PCs.

| File | What it is |
| --- | --- |
| `train_talk.py` | Training, held-out checks and export. Runs on a GPU (`--profile kaggle`) or a CPU (`--profile tiny`). |
| `kaggle_nano_talk.ipynb` | The same script as a Kaggle notebook. Rebuild it with `python make_notebook.py`. |
| `nano.qore` | Nano's chat program in Qore: tokenizer, Transformer and sampling, no Python. |
| `test_parity.py` | Checks that `nano.qore` gives the same tokens and answers as PyTorch. |

## Train on Kaggle

1. Upload `kaggle_nano_talk.ipynb` at kaggle.com → Create → New Notebook → File → Import.
2. Settings: accelerator **GPU T4 x2** (or P100), **Internet on**.
3. **Save Version → Save & Run All**. It runs about 11 hours, then the Output tab has
   `nano-talk.zip`, `results.json` and the checkpoint.

Data: FineWeb-Edu sample-10BT (ODC-By) for general English, SmolTalk and
everyday-conversations (Apache 2.0) for conversation, and Nano's own identity lines.
1% of conversations and every probe question are kept out of training.

## Run on a PC

```sh
qore build --release nano_talk/nano.qore -o nano     # nano.exe on Windows
unzip nano-talk.zip                                   # puts nano-talk/ next to it
./nano                                                # or: ./nano path/to/nano-talk --temp 0.7
```

Measured here with a 29.5M-parameter model: loads in 0.16 s, uses 292 MB of memory and
writes 23 tokens a second on one core of a 2.6 GHz Xeon. It needs one core and no GPU.

## Checked

On a 2.6M-parameter practice model trained for 15 minutes on a CPU, `nano.qore` produced
the same tokens as the Python tokenizer on 11 of 11 test lines (Arabic, emoji, tabs and
code included), and the same greedy answers as PyTorch on 4 of 4 prompts.

That practice model does not talk well; it only proves the pipeline. A model of 30M
parameters can learn simple, friendly English conversation, but it will make mistakes of
fact and memory, and it has almost no Arabic training data.
