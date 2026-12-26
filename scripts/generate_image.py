"""Optional actual diffusion image generation; no network or model downloading at inference."""
import argparse
from pathlib import Path

IMAGE_REPO="stable-diffusion-v1-5/stable-diffusion-v1-5"
IMAGE_FILES=["model_index.json","scheduler/*.json","tokenizer/*.json","tokenizer/*.txt",
             "feature_extractor/*.json","text_encoder/*.json","unet/*.json","vae/*.json","safety_checker/*.json",
             "text_encoder/model.fp16.safetensors","unet/diffusion_pytorch_model.fp16.safetensors",
             "vae/diffusion_pytorch_model.fp16.safetensors","safety_checker/model.fp16.safetensors"]

def download(model,approved):
    if not approved:
        raise ValueError("Review the model license and use --approve-license before downloading")
    from huggingface_hub import HfApi,snapshot_download
    info=HfApi().model_info(IMAGE_REPO)
    if not info.sha or info.gated or info.private:
        raise ValueError("Image model must be public and ungated")
    snapshot_download(repo_id=IMAGE_REPO,revision=info.sha,local_dir=str(model.resolve()),allow_patterns=IMAGE_FILES)
    for rel in IMAGE_FILES:
        if "*" not in rel and not (model/rel).is_file():
            raise RuntimeError(f"Image model missing expected component: {rel}")
    print(f"Downloaded approved safetensors model at {model} (revision {info.sha})")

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
    variant={"variant":"fp16"} if (model/"unet/diffusion_pytorch_model.fp16.safetensors").is_file() else {}
    pipe = StableDiffusionPipeline.from_pretrained(
        str(model.resolve()), local_files_only=True, use_safetensors=True, **variant,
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
    p.add_argument("--prompt")
    p.add_argument("--output",type=Path)
    p.add_argument("--download-model",action="store_true")
    p.add_argument("--approve-license",action="store_true")
    p.add_argument("--device",choices=["auto","cpu","cuda"],default="auto")
    p.add_argument("--steps",type=int,default=20)
    p.add_argument("--size",type=int,default=512)
    p.add_argument("--seed",type=int,default=42)
    a=p.parse_args()
    if a.download_model:
        download(a.model,a.approve_license)
        return
    if not a.prompt or not a.output:p.error("--prompt and --output are required for generation")
    generate(a.model,a.prompt,a.output,a.device,a.steps,a.size,a.seed)

if __name__=="__main__":
    main()
