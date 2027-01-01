"""Write kaggle_veyra_nano_1_7b.ipynb, with finetune_talk.py and export_qore_tokenizer.py inside."""
import json
from pathlib import Path
here = Path(__file__).parent
ft = (here / "finetune_talk.py").read_text(); ex = (here / "export_qore_tokenizer.py").read_text()
cells = [
    ("markdown", "# Veyra Nano 1.7B on Kaggle\n\nRetrains the open **Qwen3-1.7B** (Apache 2.0) into **Veyra Nano by Qevora**: everyday English conversation, Arabic, and its own name and maker. LoRA adapters, then merged into the weights. The same held-out checks run before and after.\n\nSettings: **Accelerator GPU T4 x2** (or P100), **Internet on**. Press **Save Version → Save & Run All**; it runs about 10 hours and keeps going after you close the tab.\n\nOutput: folder `veyra-nano-1.7b/` (about 4 GB: `model.safetensors`, `config.json`, tokenizer, `qore/` for the Qore chat program, `LICENSE`, `NOTICE`) and `results.json`."),
    ("code", "!pip install -q -U \"transformers>=4.51\" peft accelerate datasets safetensors\nimport torch, transformers; print(torch.__version__, transformers.__version__, torch.cuda.is_available(), torch.cuda.get_device_name() if torch.cuda.is_available() else '')"),
    ("code", "%%writefile finetune_talk.py\n" + ft),
    ("code", "%%writefile export_qore_tokenizer.py\n" + ex),
    ("code", "!python finetune_talk.py --minutes 600 --out /kaggle/working/veyra-nano-1.7b 2>&1 | grep -v -E 'it/s\\]|examples/s'"),
    ("code", "!python export_qore_tokenizer.py /kaggle/working/veyra-nano-1.7b\n!ls -la /kaggle/working/veyra-nano-1.7b\nimport json\nr = json.load(open('/kaggle/working/results.json'))\nfor side in ('before', 'after'):\n    print(side, 'single', r[side]['single']['passed'], '/', r[side]['single']['total'], 'dialogues', r[side]['dialogues']['passed'], '/', r[side]['dialogues']['total'])\nprint('held-out loss', r['held_out_loss_before'], '->', r['held_out_loss_after'], 'steps', r['train_steps'])"),
]
nb = {"cells": [{"cell_type": t, "metadata": {}, "source": s.splitlines(True), **({"outputs": [], "execution_count": None} if t == "code" else {})} for t, s in cells],
      "metadata": {"kernelspec": {"name": "python3", "display_name": "Python 3", "language": "python"}, "language_info": {"name": "python"},
                   "kaggle": {"accelerator": "gpu", "isInternetEnabled": True, "isGpuEnabled": True}},
      "nbformat": 4, "nbformat_minor": 4}
(here / "kaggle_veyra_nano_1_7b.ipynb").write_text(json.dumps(nb, indent=1))
print("wrote", here / "kaggle_veyra_nano_1_7b.ipynb")
