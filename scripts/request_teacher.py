"""Request optional teacher examples via an authorized OpenAI-compatible API.
No provider credentials, browser cookies, or live conversation history are persisted.
Examples requiring human review are NEVER marked approved automatically.
"""
import argparse
import json
import os
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
try:
    from .teacher_validation import arithmetic_answer, verify_arithmetic
except ImportError:
    from teacher_validation import arithmetic_answer, verify_arithmetic

MAX_BYTES=256_000
class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None

def endpoint_url(value):
    url=urllib.parse.urlsplit(value)
    if url.scheme!="https" or not url.hostname or url.username or url.password or url.query or url.fragment:
        raise ValueError("Use an HTTPS API endpoint without embedded credentials, query or fragment")
    if not url.path.rstrip("/").endswith("/chat/completions"):
        raise ValueError("Provide the complete /chat/completions endpoint")
    return value

def request(endpoint, key, model, prompt, numeric_only=False):
    body={"model":model,"messages":[
        {"role":"system","content":("Return only the integer result." if numeric_only else "Give a concise correct response and an independently checkable explanation when appropriate. Return only the answer text. If uncertain, say so.")},
        {"role":"user","content":prompt}],"max_tokens":512,"temperature":0.2}
    req=urllib.request.Request(endpoint,data=json.dumps(body).encode(),headers={
        "Authorization":"Bearer "+key,"Content-Type":"application/json","Accept":"application/json"},method="POST")
    with urllib.request.build_opener(NoRedirect()).open(req,timeout=45) as response:
        data=response.read(MAX_BYTES+1)
        if len(data)>MAX_BYTES:
            raise ValueError("Teacher response exceeds byte limit")
    item=json.loads(data)["choices"][0]
    if item.get("finish_reason")!="stop":
        raise ValueError("Incomplete teacher answer")
    answer=item["message"]["content"]
    if not isinstance(answer,str) or not answer.strip() or len(answer)>8000:
        raise ValueError("Invalid teacher answer")
    return answer.strip()

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("prompts",type=Path,help="JSONL with prompt and optional category; explicitly reviewed for sharing")
    p.add_argument("output",type=Path)
    p.add_argument("--provider",choices=["deepseek","qwen","custom"],required=True)
    p.add_argument("--endpoint",required=True,type=endpoint_url)
    p.add_argument("--model",required=True)
    p.add_argument("--key-env",default="VEYRA_TEACHER_API_KEY")
    p.add_argument("--limit",type=int,default=10)
    p.add_argument("--delay",type=float,default=2)
    p.add_argument("--auto-verify-arithmetic",action="store_true",help="Approve only exact independently checked integer arithmetic answers")
    p.add_argument("--allow-provider-training",action="store_true",help="Confirm provider permits these requests and use of outputs for training")
    args=p.parse_args()
    if not args.allow_provider_training:
        p.error("Confirm provider permission and applicable training-use terms first")
    if not 1<=args.limit<=100 or not 1<=args.delay<=3600:
        p.error("limit must be 1..100, delay 1..3600 seconds")
    key=os.environ.get(args.key_env)
    if not key:
        p.error("API key environment variable missing")
    rows=[]
    seen=set()
    with args.prompts.open(encoding="utf-8") as src:
        for line in src:
            if not line.strip(): continue
            row=json.loads(line)
            prompt=row["prompt"].strip()
            if not prompt or len(prompt)>4000:
                raise ValueError("Empty or oversized teacher prompt")
            normalized=" ".join(prompt.casefold().split())
            if normalized in seen: continue
            seen.add(normalized)
            rows.append((prompt,row.get("category","general")))
            if len(rows)==args.limit: break
    if not rows:
        p.error("No prompts")
    args.output.parent.mkdir(parents=True,exist_ok=True)
    with args.output.open("x",encoding="utf-8") as out:
        for i,(prompt,category) in enumerate(rows):
            if i: time.sleep(args.delay)
            try:
                numeric=args.auto_verify_arithmetic and arithmetic_answer(prompt) is not None
                answer=request(args.endpoint,key,args.model,prompt,numeric)
            except urllib.error.HTTPError as error:
                # Never log potentially sensitive request/response bodies. Respect limits;
                # stop instead of retrying paid operations or bypassing access controls.
                raise SystemExit(f"Teacher API HTTP {error.code}; stopped after {i} examples") from None
            approved=bool(numeric and verify_arithmetic(prompt,answer))
            out.write(json.dumps({"prompt":prompt,"answer":answer,"source":f"{args.provider}:{args.model}",
                                  "category":category,"approved":approved,"verification":"exact-integer-v1" if approved else "pending-review"},ensure_ascii=False)+"\n")
            out.flush()
    print(f"Saved {len(rows)} teacher responses. Unverified examples require review before training.")

if __name__=="__main__":
    main()
