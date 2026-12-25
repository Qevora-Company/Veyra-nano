"""Is your graphics chip faster than your processor for Kestrel? Measures both; changes nothing.

Run it with gpu-test.bat, which installs Microsoft's torch-directml in a separate folder (.venv-gpu).
"""
import torch
import torch_directml

from kestrel.config import PRESETS
from kestrel.model import Kestrel
from kestrel.speed import step_seconds

torch.manual_seed(0)
model = Kestrel(PRESETS["laptop"])
x = torch.randint(0, model.config.vocab_size, (8, model.config.max_seq_len))
cpu = x.numel() / step_seconds(model, x)
print(f"processor: {cpu:.0f} tokens/second")
try:
    device = torch_directml.device()
    print("graphics chip:", torch_directml.device_name(0))
    gpu = x.numel() / step_seconds(model.to(device), x.to(device))
    print(f"graphics:  {gpu:.0f} tokens/second")
    print("The graphics chip is faster." if gpu > cpu * 1.2 else "The processor is as good or better; keep using it.")
except Exception as error:  # any failure here is the answer
    print(f"The graphics chip could not run Kestrel: {error}")
