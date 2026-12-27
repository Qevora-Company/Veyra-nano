# Qevora public developer preview
Both website experiences live in this repository: Veyra Chat at `/chat` and Qevora Developer Platform at `/developers`. They share the same origin so login cookies and D1 account data work without cross-origin credential handling. Branding uses Qevora-Company's authorized GitHub avatar locally.

## Build and test
Requires Node 22+ (Node's SQLite test support). Run:
```sh
node platform/build.mjs
node --test platform/tests/worker.test.mjs
node platform/preview.mjs
```
Open http://localhost:4173/chat and /developers. The local static preview intentionally has no authentication or inference.

## Cloudflare
A Cloudflare Worker serves the compiled `platform/dist/worker.mjs` and API; bind D1 as `DB`, apply `platform/schema.sql`. Build output embeds static files for a single-module REST deployment. Use Cloudflare API / cf CLI; do not commit secrets.
Registration uses a display name and generates a private reusable sign-in key shown once. Save it in a password manager. There is no recovery yet. D1 stores only hashes of credentials and sessions. Sessions last seven days. The console creates separate bearer keys.

Optional GitHub OAuth route only. Set Worker secrets **GITHUB_CLIENT_ID** and **GITHUB_CLIENT_SECRET** for a GitHub OAuth application. The GitHub app must have homepage URL pointing to the deployed site, callback URL exactly `https://<worker-host>/auth/callback`. The login uses verified GitHub user ID, single-use state, hashed expiring HttpOnly sessions and no password storage. No OAuth tokens are stored. Personal key login works independently.
Bind Workers AI as AI for hosted Qwen previews. Shared hosted allowance is 50 attempts per UTC day and 12,000 input characters per conversation request. Thinking mode requests extra verification via instructions. The preview does not load local adapters.

For custom inference configure:
- `INFERENCE_URL`: HTTPS origin for the private model service, without /v1.
- `INFERENCE_TOKEN`: random shared secret; same value as `QEVORA_INFERENCE_TOKEN` on the origin.
- `KESTREL_ENABLED=true`, `PLUS_ENABLED=true`: enable only models that have been tested at the origin.
- On the origin install torch and requirements-plus.txt. Start `python -m kestrel_plus.serve` and use an HTTPS reverse proxy or private Cloudflare Tunnel. Define `QEVORA_PLUS_ADAPTER` with a verified Plus adapter directory; Plus refuses to run without it.
API uses bearer keys generated in the console, stored hashed, 8 requests/minute and 100/day per user. First release accepts non-streaming chat completions and does not support arbitrary external tools. Chat and API return a real 503 when model inference is unavailable.
Browser voice is optional and may use browser vendor speech services. Text attachment and calculator are local explicit tools. GitHub imports public repository metadata, README or open issues. Gmail passes the current prompt to Gmail compose through a URL for manual review. Avoid sensitive content in draft URLs. No inbox access or automatic sending. No background code execution or autonomous external plugins are exposed.
Before production: consent/privacy and terms, account deletion/export, monitoring, stronger abuse controls and quota cleanup, separate staging and production resources, streaming, model benchmark validation, email/alternative identity provider options, public model cards/license review, stable funded inference. Deploying the Worker does not host neural weights.
