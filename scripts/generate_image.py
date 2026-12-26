"""Optional actual diffusion image generation; no network or model downloading at inference."""
import argparse
from pathlib import Path

def generate(model, prompt, output, device, steps, size, seed):
    if not model.is_dir() or not (model / "model_index.json").is_file():
        raise ValueError("Install a compatible local Diffusers checkpoint first")
    if not prompt.strip() or len(prompt) > 4000:
        raise ValueError("Prompt must contain 1–4000 characters")
    if not 1 <= steps <= 100 or size not in (256, 384, 512, 640, 768):
        raise ValueError("Invalid image size or steps")
    if output.suffix.lower() != ".png" or output.exists():
        raise ValueError("Select a new .png output path")
    import torch
    from diffusers import StableDiffusionPipeline
    if device == "auto":
        device = "cuda" if torch.cuda.is_available() else "cpu"
    if device == "cuda" and not torch.cuda.is_available():
        raise RuntimeError("CUDA not available; use --device cpu")
    pipe = StableDiffusionPipeline.from_pretrained(
        str(model.resolve()), local_files_only=True, use_safetensors=True,
        torch_dtype=torch.float16 if device == "cuda" else torch.float32)
    pipe.enable_attention_slicing()
    pipe = pipe.to(device)
    rng = torch.Generator(device=device).manual_seed(seed)
    result = pipe(prompt, width=size, height=size, num_inference_steps=steps, generator=rng)
    if result.nsfw_content_detected and any(result.nsfw_content_detected):
        raise RuntimeError("Image rejected by model safety checker")
    output.parent.mkdir(parents=True, exist_ok=True)
    result.images[0].save(output, format="PNG")
    print(f"Generated image: {output}")

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--model",type=Path,required=True)
    p.add_argument("--prompt",required=True)
    p.add_argument("--output",type=Path,required=True)
    p.add_argument("--device",choices=["auto","cpu","cuda"],default="auto")
    p.add_argument("--steps",type=int,default=20)
    p.add_argument("--size",type=int,default=512)
    p.add_argument("--seed",type=int,default=42)
    a=p.parse_args()
    generate(a.model,a.prompt,a.output,a.device,a.steps,a.size,a.seed)

if __name__=="__main__":
    main()
