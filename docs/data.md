# Data

## Code (pretraining)
Built by `python -m kestrel prepare` from the CPython standard library (PSF-2.0) and installed packages
whose metadata declares MIT, BSD, Apache, PSF or ISC. `data/code/manifest.json` records package, license,
path, SHA-256 and split for every file. Exact duplicates, apparent secrets, very long lines and files sharing
a long line with HumanEval or MBPP are rejected. Splits are by file identity.

Limits: license detection reads metadata and is **not legal review**; some packages vendor third-party files.
Deduplication is exact only. Splits are per file, so train and test share projects and style. Before releasing
weights, review the manifest and keep the required license notices.

## Reasoning and tool use (fine-tuning)
`synth.py` generates two-digit addition, variable tracing, comparison and one tool-reading pattern, with exact
answers. Each problem hashes to train or held-out. These are toy tasks that test the pipeline, not general reasoning.
There is no mathematics or agent-trajectory dataset of real-world quality yet. The agent records trajectories
under `.kestrel/`, and nothing feeds them back into training automatically.

## External teachers
No adapter is implemented. Check a provider's terms first: several, including Anthropic's commercial terms,
restrict using outputs to train competing models.
