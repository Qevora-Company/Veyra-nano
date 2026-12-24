Experimental 2.4M-parameter checkpoints; see ../docs/results.md. Not capable assistants.
`kestrel-pretrained.pt` (code pretraining), `kestrel-chat.pt` (tuned), `kestrel-chat-int4.pt`.
`data-manifest.json` lists every training file with its license. Review it and keep the
required notices before redistributing the weights.

    python -m kestrel chat --model checkpoints/kestrel-chat.pt --tokenizer checkpoints/tokenizer.json
