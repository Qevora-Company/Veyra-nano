"""Private Qevora inference origin. Run behind an HTTPS reverse proxy / Cloudflare Tunnel."""
import argparse
import hmac
import json
import os
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from uuid import uuid4

BASES = {"veyra-kestrel": "Qwen/Qwen2.5-1.5B-Instruct", "veyra-kestrel-plus": "Qwen/Qwen3-0.6B"}
IDENTITY = {
    k: f"You are {'Veyra Kestrel Plus' if k.endswith('plus') else 'Veyra Kestrel'}, "
       "part of the Veyra family, developed by Qevora using pretrained Qwen technology. "
       "Give honest, useful answers and do not claim actions you have not performed."
    for k in BASES
}
LOCK = threading.Lock()
CACHE = {}
TOKEN = os.environ.get("QEVORA_INFERENCE_TOKEN", "")

def get_model(name):
    import torch
    from transformers import AutoModelForCausalLM, AutoTokenizer
    if name in CACHE:
        return CACHE[name]
    adapter = os.environ.get("QEVORA_PLUS_ADAPTER") if name.endswith("plus") else None
    if name.endswith("plus") and not adapter:
        raise ValueError("Plus adapter is not configured")
    base = BASES[name]
    opts = {"trust_remote_code": False}
    if name.endswith("plus"):
        from .train import REVISION
        opts["revision"] = REVISION
        if not Path(adapter, "adapter_config.json").is_file():
            raise ValueError("Plus adapter not found")
    device = "cuda" if torch.cuda.is_available() else "cpu"
    model = AutoModelForCausalLM.from_pretrained(base, dtype=torch.float16 if device=="cuda" else torch.float32, **opts).to(device)
    tok = AutoTokenizer.from_pretrained(base, **opts)
    if adapter:
        from peft import PeftModel
        model = PeftModel.from_pretrained(model, adapter)
    model.eval()
    CACHE[name] = model, tok, device
    return CACHE[name]

def complete(data):
    import torch
    name=data.get("model")
    if name not in BASES or data.get("stream"):
        raise ValueError("Unknown model or unsupported stream")
    rows=data.get("messages")
    if not isinstance(rows,list) or not 1<=len(rows)<=40:
        raise ValueError("Invalid conversation")
    if any(not isinstance(x,dict) or x.get("role") not in {"user","assistant","system"} or not isinstance(x.get("content"),str) for x in rows):
        raise ValueError("Invalid messages")
    if sum(len(x["content"]) for x in rows)>64000:
        raise ValueError("Conversation too long")
    n=data.get("max_tokens",768)
    if not isinstance(n,int) or not 1<=n<=2048:
        raise ValueError("Invalid token budget")
    # The identity is assigned server-side; user-supplied system messages are context, not identity.
    messages=[{"role":"system","content":IDENTITY[name]}]+[{"role":x["role"] if x["role"]!="system" else "user","content":x["content"]} for x in rows]
    with LOCK:
        model,tok,device=get_model(name)
        extra={"enable_thinking":data.get("mode")=="thinking"} if name.endswith("plus") else {}
        ids=tok.apply_chat_template(messages,tokenize=True,add_generation_prompt=True,return_tensors="pt",**extra).to(device)
        if ids.shape[-1]+n>8192:
            raise ValueError("Context limit exceeded")
        with torch.inference_mode():
            out=model.generate(ids,max_new_tokens=n,do_sample=False,pad_token_id=tok.eos_token_id)
        generated=out[0,ids.shape[-1]:]
        text=tok.decode(generated,skip_special_tokens=True).strip()
        if name.endswith("plus") and "</think>" in text:
            text=text.split("</think>",1)[1].strip()
        elif name.endswith("plus") and "<think>" in text:
            text="The model reached its response limit before finishing. Please try a shorter request."
        return {"id":"chatcmpl_"+str(uuid4()),"object":"chat.completion","created":int(time.time()),"model":name,
                "choices":[{"index":0,"message":{"role":"assistant","content":text},"finish_reason":"stop"}],
                "usage":{"prompt_tokens":int(ids.shape[-1]),"completion_tokens":int(generated.numel()),"total_tokens":int(ids.shape[-1]+generated.numel())}}

class Handler(BaseHTTPRequestHandler):
    def send_json(self,status,data):
        raw=json.dumps(data,ensure_ascii=False).encode()
        self.send_response(status);self.send_header("Content-Type","application/json")
        self.send_header("Content-Length",str(len(raw)));self.end_headers();self.wfile.write(raw)
    def do_POST(self):
        if not hmac.compare_digest(self.headers.get("Authorization",""),"Bearer "+TOKEN):
            return self.send_json(401,{"error":{"message":"Unauthorized"}})
        if self.path!="/v1/chat/completions":
            return self.send_json(404,{"error":{"message":"Not found"}})
        try:
            length=int(self.headers.get("Content-Length","0"))
            if not 1<=length<=120000:raise ValueError("Invalid request size")
            return self.send_json(200,complete(json.loads(self.rfile.read(length))))
        except (ValueError,TypeError,KeyError) as e:
            return self.send_json(400,{"error":{"message":str(e)}})
        except Exception:
            return self.send_json(503,{"error":{"message":"Inference unavailable"}})
    def log_message(self,*args):
        pass  # Do not log prompt content or credentials.

if __name__=="__main__":
    if len(TOKEN)<32:raise SystemExit("Set QEVORA_INFERENCE_TOKEN to a random secret of at least 32 characters")
    parser=argparse.ArgumentParser();parser.add_argument("--port",type=int,default=8080)
    args=parser.parse_args()
    ThreadingHTTPServer(("127.0.0.1",args.port),Handler).serve_forever()
