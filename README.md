# Veyra Kestrel 0.1.0

Qevora's experimental code-and-reasoning language model, with its own weights, training pipeline and a
sandboxed agent runtime. It is separate from Veyra Nano and shares no code or weights with it.

**The trained `micro` checkpoint is a 2.4M-parameter pipeline proof. It cannot write working software.**
See [docs/results.md](docs/results.md) for what was measured.

## Train it on your own PC (Windows)
1. Install Python 3.10+ and download this branch.
2. Make a folder named `learn_this` next to `train.bat` and put your own code and text files in it
   (only material you may use).
3. Double-click `train.bat`. The first run also installs PyTorch and starts training straight away.
4. Double-click `chat.bat` to talk to it.

Stop with Ctrl+C whenever you like; the next run continues. It prints a time estimate for your machine.
With an empty folder it learns from Python's standard library. To teach reasoning, add lines like
`{"question": "...", "answer": "<think>steps</think>result"}` to `my-kestrel/examples.jsonl`.

The `laptop` model has about 16M parameters and runs on the CPU. It learns patterns from your files;
it will not become a general assistant.

## Veyra Kestrel Plus
The larger model in the family (about 39M parameters), also built and trained from scratch here.
Use `train-plus.bat` and `chat-plus.bat` the same way. It shares the `learn_this` folder and saves to
`my-kestrel-plus`. It needs several times longer than Kestrel to train, and has not been trained to completion
by anyone yet, so there are no quality results for it.

## Chat in the command window

Run `talk.bat`. It shows the model's thinking in grey when the model writes some, and `/web` lets it
search Wikipedia by itself. `/teach` saves a better answer for the next training; answers must fit the
model's short context. Type `/help` for the rest.

You may paste an answer from another AI only if its terms allow training on it. DeepSeek's terms of use
(March 2026) allow training other models on its outputs but forbid automated collecting, so copy by hand.
Many other services forbid this kind of training.

## Talking and self-learning

`talk.bat` knows simple small talk. It only handles wording close to what it practised.

To talk more freely (not only practised phrases), run `get-data.bat` and then `train.bat`, and run
`train.bat` again on later nights; each run continues from the last. `get-data` includes OpenAssistant's
volunteer-written conversations (Apache-2.0) and Amazon's Topical-Chat, chats between two
people (CDLA-Sharing-1.0). A model this small will still be far from a large assistant.

Run `self-learn.bat` and leave it open. It learns from `learn_this`, the pages in `websites.txt` and the
answers you approved with `/good` or `/teach`, then tests the new model and keeps the old one if the new
one scores worse. The first round takes hours. It looks for new material every 10 minutes; reopen
`talk.bat` to use a new model. It never learns from answers you did not approve.

## Learning from a teacher model on your PC

Install [Ollama](https://ollama.com), run `ollama pull qwen2.5:1.5b`, then run `teacher.bat` together with
`self-learn.bat`. The teacher writes questions and answers, and Kestrel trains on them. Its weights stay
separate: nothing is copied from the teacher's files. Teacher answers can be wrong. Use only teachers whose
license allows this. Kestrel does not collect answers from chat websites.

## Kestrel.exe (no Python needed)

GitHub builds it: open the repository's **Actions** tab, choose **Kestrel exe**, open the newest green run and
download **Kestrel-windows** (you must be signed in to GitHub). Unzip it on a drive that is not C: and run
`Kestrel.exe`. Choice 2 downloads the training data and trains until you close it. Choice 3 starts training
each time you sign in to Windows. The program is not code-signed, so Windows may warn you.

## Training for days

1. Run `get-data.bat` once. It includes MBPP, small Python tasks with solutions (CC BY 4.0), so MBPP can
   no longer be used as an honest test of this model.
2. Run `train-days.bat` and leave it open. It trains the larger model round after round, testing each one.
   Closing it is safe; it continues next time. `teacher.bat` can run beside it.

In `talk.bat`, `/add` saves a question and answer you paste. Days of training will improve a model of this
size, but it will not reach the level of large assistants.

## Training on a free cloud GPU

`cloud_train.ipynb` is for [Kaggle](https://www.kaggle.com). It trains a bigger Kestrel Plus (about 94M
parameters) from scratch on TinyStories (CDLA-Sharing-1.0, written by GPT models), openly licensed Python
code and the `get-data` sets. Turn on GPU T4 and Internet, then **Save Version > Save & Run All**. Download
`my-kestrel-plus` from the Output tab and put it beside `Kestrel.exe` to chat (do not train that folder on
your PC). To continue, add that output as input and run again. It has not been run on Kaggle or any GPU.

## Kestrel Uncensored by Qevora

Run `python -m kestrel q` for the default 1.7B, or add `--size 0.6b` for lower memory use.
Use `/think`, `/think on` or `/think off` in the terminal. Thinking is off by default.
The local model uses mlabonne/Qwen3-0.6B-abliterated or mlabonne/Qwen3-1.7B-abliterated
with the corresponding official Qwen3 tokenizer and Apache-2.0 license. Qevora supplies
the runtime and UI. The community modification may still decline requests and may give
inaccurate or unsafe advice. No generated commands run automatically.

Run `python -m kestrel q-api --size 0.6b` and open http://127.0.0.1:8001/ on this PC.
Use the local key from `kestrel-q/api-key.txt` only on that loopback page. The local endpoint
`/v1/chat/completions` requires bearer authentication. Set `thinking` to true to include
model-generated thinking. Default output budget 8192 tokens, total context 16384.
Long requests on CPU can take significant time and memory.

## Speed

`speed.bat` times your CPU and saves the fastest thread count. `gpu-test.bat` (needs Python 3.12) checks
whether your graphics chip can run Kestrel faster; it has not been run on a real graphics chip, and
training does not use the graphics chip.

## Keeping C: free, and using less RAM
Put the folder on another drive before the first run. The `.bat` files keep the Python environment, downloads,
caches and temporary files inside it. Python itself and the Windows page file stay wherever you installed them.

`python -m kestrel stream` runs a model one layer at a time from any drive (much slower, less RAM):

    python -m kestrel stream --export my-kestrel\chat.pt --directory D:\layers --tokenizer my-kestrel\tokenizer.json --prompt "Hello"

Today's Kestrel models are small enough to fit in RAM, so you do not need this yet.

## Talking, reasoning and the internet
| Double-click | What it does |
|---|---|
| `get-data.bat` | Downloads human-written conversations (Dolly, CC BY-SA 3.0) and worked math (GSM8K, MIT) |
| `learn-web.bat` | Saves the pages listed in `websites.txt` for training |
| `browser.bat` | Opens Kestrel Browser: chat, Wikipedia search, page reader, "Learn this page", Wikipedia-assisted answers, thumbs up/down |

For the best result run `get-data.bat`, then `learn-web.bat`, then `train.bat` or `train-plus.bat`.
New material is only learned when you train. The model does not look things up by itself while chatting.
No other AI model is used. If you share weights trained on these sources, follow their licenses.

## Developer quick start

```bash
pip install -r requirements.txt
python -m pytest -q tests
python -m kestrel params
python -m kestrel prepare --out data/code --exclude HumanEval.jsonl.gz mbpp.jsonl --max-bytes 12000000
python -m kestrel pretrain --data data/code --run runs/pretrain --steps 4000 --eval-every 500
python -m kestrel sft --base runs/pretrain/best.pt --tokenizer data/code/tokenizer.json --run runs/sft --steps 3000 --batch 32 --lr 1e-3
python -m kestrel chat --model runs/sft/best.pt --tokenizer data/code/tokenizer.json
python -m kestrel agent --model runs/sft/best.pt --tokenizer data/code/tokenizer.json --workspace path/to/repo --task "..."
```

Add `--resume` to continue an interrupted run with the same settings. For several processes, launch the same
command with `torchrun --nproc_per_node=N -m kestrel ...`.

## Agent safety
Reads are automatic; writes, commands and network need your approval; deletion and arbitrary git commands are
always asked. Commands run without network and with a read-only filesystem outside the workspace **on Linux only**.
On Windows and macOS there is no isolation, so execution is refused unless you pass `--allow-unsandboxed`.
This is not a virtual machine: files such as `/etc` stay readable. Use a VM or container for untrusted code.

Docs: [architecture](docs/architecture.md) · [data](docs/data.md) · [scaling](docs/scaling.md) · [results](docs/results.md)
