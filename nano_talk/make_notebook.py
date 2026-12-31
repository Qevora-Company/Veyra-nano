"""Write kaggle_nano_talk.ipynb with train_talk.py inside, so it runs with no other files."""
import json
from pathlib import Path
here = Path(__file__).parent
src = (here / "train_talk.py").read_text()
cells = [
    ("markdown", "# Veyra Nano Talk on Kaggle\n\nTrains Veyra Nano (about 30M parameters) from random weights to hold a conversation, then exports it for Nano's chat program in Qore (`nano.qore`).\n\nSettings: **GPU T4 x2 or P100**, **Internet on** (it downloads FineWeb-Edu and SmolTalk from Hugging Face). Use **Save Version → Save & Run All** so it keeps running for about 11 hours after you close the tab.\n\nOutput: `nano-talk.zip` (the folder for `nano.qore`), `results.json` (scores and sample answers) and the full checkpoint."),
    ("code", "!pip install -q \"tokenizers>=0.20,<0.23\" datasets safetensors\nimport torch; print(torch.__version__, torch.cuda.is_available(), torch.cuda.get_device_name() if torch.cuda.is_available() else '')"),
    ("code", "%%writefile train_talk.py\n" + src),
    ("code", "!python train_talk.py --profile kaggle --minutes 650 --out /kaggle/working/run 2>&1 | grep -v -E 'it/s|examples/s'"),
    ("code", "import shutil, json\nshutil.make_archive('/kaggle/working/nano-talk', 'zip', '/kaggle/working/run', 'nano-talk')\nshutil.copy('/kaggle/working/run/results.json', '/kaggle/working/results.json')\nfor f in ['pretrain.u16']:\n    p = '/kaggle/working/run/' + f\n    import os\n    if os.path.exists(p): os.remove(p)\nr = json.load(open('/kaggle/working/results.json'))\nprint({k: v for k, v in r.items() if k not in ('history', 'probes')})\nprint('probes', r['probes']['single']['passed'], '/', r['probes']['single']['total'], 'dialogues', r['probes']['dialogues']['passed'], '/', r['probes']['dialogues']['total'])"),
]
nb = {"cells": [{"cell_type": t, "metadata": {}, "source": s.splitlines(True), **({"outputs": [], "execution_count": None} if t == "code" else {})} for t, s in cells],
      "metadata": {"kernelspec": {"name": "python3", "display_name": "Python 3", "language": "python"}, "language_info": {"name": "python"},
                   "kaggle": {"accelerator": "gpu", "isInternetEnabled": True, "isGpuEnabled": True}},
      "nbformat": 4, "nbformat_minor": 4}
(here / "kaggle_nano_talk.ipynb").write_text(json.dumps(nb, indent=1))
print("wrote", here / "kaggle_nano_talk.ipynb")
