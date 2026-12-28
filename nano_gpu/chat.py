from pathlib import Path
import json,torch
from model import Nano,generate
from tokenizers import Tokenizer
from safetensors.torch import load_file
root=Path(__file__).resolve().parent
model=Nano(**json.loads((root/"config.json").read_text()))
model.load_state_dict(load_file(str(root/"nano.safetensors")))
tok=Tokenizer.from_file(str(root/"tokenizer.json"))
torch.set_num_threads(min(4,torch.get_num_threads()))
history=[]
while True:
    text=input("You> ").strip()
    if not text or text=="/exit":break
    answer=generate(model,tok,history+[text])
    print("Nano>",answer)
    history=(history+[text,answer])[-4:]
