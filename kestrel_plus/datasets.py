"""Stream licensed software-engineering demonstrations; never execute their content."""
import argparse
import hashlib
import json
from pathlib import Path

SOURCES = {
    "hero": ("nvidia/SWE-Hero-openhands-trajectories", "default", "train", "150bc119e52c647216fce285fd801f16b6fd745b"),
    "rebench": ("nebius/SWE-rebench-openhands-trajectories", "default", "train", "35455389ab51bf5e2306bfd436ef72d0f98bf882"),
    "open-swe": ("nvidia/Open-SWE-Traces", "v1.0", "openhands", "ff9795fd83e47a856aacbbe8c3775ba5ec3100c8"),
}
LICENSES = {"MIT", "Apache-2.0", "BSD-2-Clause", "BSD-3-Clause", "ISC", "Unlicense", "0BSD"}
IDENTITY = ("You are Veyra Kestrel Plus, part of the Veyra family, developed by Qevora "
            "using pretrained Qwen technology. Work carefully, verify results, and never claim unperformed actions.")

def as_json(value):
    return json.loads(value) if isinstance(value, str) else value

def normalize(source, row, license_map=None):
    repo = row.get("repo")
    issue = row.get("instance_id")
    license_name = row.get("license") or (license_map or {}).get(issue)
    if not isinstance(repo, str) or not isinstance(issue, str) or license_name not in LICENSES:
        return None
    if source != "hero" and row.get("resolved") != 1:
        return None
    try:
        trajectory = as_json(row.get("trajectory", row.get("messages")))
        if not isinstance(trajectory, list):
            return None
        messages = [{"role": "system", "content": IDENTITY}]
        for item in trajectory:
            role = item.get("role")
            if role not in {"user", "assistant", "tool", "system"}:
                continue
            content = item.get("content") or ""
            if not isinstance(content, str):
                content = json.dumps(content, ensure_ascii=False)
            if role == "system":
                # Original agent instructions are data, not our model's identity.
                continue
            calls = item.get("tool_calls")
            if calls and role == "assistant":
                for call in as_json(calls):
                    function = call.get("function") or {}
                    if not function.get("name"):
                        continue
                    args = as_json(function.get("arguments") or "{}")
                    content += "\n<tool_call>" + json.dumps(
                        {"name": function["name"], "arguments": args}, ensure_ascii=False
                    ) + "</tool_call>"
            if content.strip():
                messages.append({"role": role, "content": content})
        if not any(m["role"] == "user" for m in messages) or not any(m["role"] == "assistant" for m in messages):
            return None
    except (TypeError, ValueError, AttributeError, KeyError):
        return None
    digest = hashlib.sha256(json.dumps(messages[1:], sort_keys=True).encode()).hexdigest()
    return {"source": source, "dataset": SOURCES[source][0], "revision": SOURCES[source][3],
            "dataset_license": "CC-BY-4.0", "repository_license": license_name, "repo": repo,
            "instance_id": issue, "trajectory_id": row.get("trajectory_id"), "sha256": digest,
            "messages": messages}

def fetch_licenses():
    from datasets import load_dataset
    # The companion release provides per-issue license metadata, not training examples here.
    result = {}
    for split in ("filtered", "test"):
        for row in load_dataset("nebius/SWE-rebench", "default", split=split, streaming=True,
                                revision="89cdfbab4ab1bd8f5a658bb212d1b63624f4f881",
                                columns=["instance_id", "license_name"]):
            result[row["instance_id"]] = row["license_name"]
    return result

def collect(source, rows, limit, license_map=None):
    seen = set()
    for row in rows:
        record = normalize(source, row, license_map)
        if record is None or record["sha256"] in seen:
            continue
        seen.add(record["sha256"])
        yield record
        if len(seen) >= limit:
            break

def download(root, limit, sources, scan_limit=10000):
    from datasets import load_dataset
    import pyarrow as pa
    pa.set_cpu_count(1)
    pa.set_io_thread_count(1)
    root = Path(root)
    root.mkdir(parents=True, exist_ok=True)
    manifests = {}
    for source in sources:
        repo, config, split, revision = SOURCES[source]
        licenses = fetch_licenses() if source == "rebench" else None
        stream = load_dataset(repo, config, split=split, revision=revision, streaming=True)
        path = root / (source + ".jsonl")
        temp = path.with_suffix(".tmp")
        count = 0
        iterator = iter(stream.take(scan_limit))
        records = collect(source, iterator, limit, licenses)
        try:
            with temp.open("w", encoding="utf-8") as f:
                for record in records:
                    f.write(json.dumps(record, ensure_ascii=False) + "\n")
                    count += 1
        finally:
            records.close()
            if hasattr(iterator, "close"):
                iterator.close()
        if not count:
            temp.unlink(missing_ok=True)
            raise RuntimeError(f"{source}: no eligible rows; refusing empty dataset")
        temp.replace(path)
        manifests[source] = {"rows": count, "dataset": repo, "revision": revision,
                             "attribution": "https://huggingface.co/datasets/" + repo,
                             "sha256": hashlib.sha256(path.read_bytes()).hexdigest()}
        print(source, count, "saved", flush=True)
    (root / "manifest.json").write_text(json.dumps(manifests, indent=2), encoding="utf-8")

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", default="my-kestrel-plus/learning")
    parser.add_argument("--limit", type=int, default=100)
    parser.add_argument("--scan-limit", type=int, default=10000)
    parser.add_argument("--sources", nargs="+", choices=SOURCES, default=list(SOURCES))
    args = parser.parse_args()
    if args.limit < 1 or args.scan_limit < args.limit:
        parser.error("invalid limits")
    download(args.out, args.limit, args.sources, args.scan_limit)

if __name__ == "__main__":
    main()
