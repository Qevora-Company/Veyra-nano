# Qevora public developer preview
Both website experiences live in this repository: Veyra Chat at `/chat` and Qevora Developer Platform at `/developers`. They share the same origin so login cookies and D1 account data work without cross-origin credential handling. Branding uses Qevora-Company's authorized GitHub avatar locally.

## Build and test
Requires Node 22+ (Node's SQLite test support). Run:
```sh
node platform/build.mjs
node --test platform/tests/worker.test.mjs
node platform/preview.mjs
```
Open http://localhost:4173/chat and /developers. The local static preview has no authentication or cloud inference.

## Redesign notes (December 2026)

One stylesheet, `public/app.css`, serves chat, console, workspace and sign-in. Fonts are self-hosted (SIL OFL, see `public/fonts-license.txt`).

The look comes from the icon: near-black ground, steel plates, one red core, corners cut at 45 degrees top-left and bottom-right (`corner-shape: bevel`, with a rounded fallback). `public/mark.js` draws the icon as live geometry; put `data-mark` on an element for the flat mark or `data-mark="deep"` for the 3D one. Dark is the default theme; a saved choice wins. Under 850px the menus become drawers, pickers become bottom sheets and the composer stays at the bottom.

**Before deploying, apply `schema.sql` again.** It adds `projects`, `chat_meta` and `library`; existing tables are unchanged. Without it, chat history still loads, but projects, pins, renaming and library sync return errors.

- `POST /api/chat` and `/api/playground` accept `stream: true` and reply with server-sent events. The public `/v1` API stays non-streaming.
- `POST /preview` renders a generated HTML snippet in a sandbox with no scripts.
- `/api/health` times a database query. It does not call a model.
- New pages: `/projects`, `/skills`, `/developers/agents`, `/developers/credits`.
- Agents are saved model, instructions and skills. They do not run in the background.

## Cloudflare
A Cloudflare Worker serves the compiled `platform/dist/worker.mjs` and API; bind D1 as `DB`, apply `platform/schema.sql`. Build output embeds static files for a single-module REST deployment. Use Cloudflare API / cf CLI; do not commit secrets.
People sign in with Google, GitHub, or an email address that Cloudflare Access verifies, after which they can set a password. Personal-key accounts are no longer supported; their data stays in D1. D1 stores only hashes of credentials and sessions. Sessions last seven days. The console creates separate bearer keys.

Set the free **GROQ_API_KEY** secret so text keeps being answered when the Workers AI daily allowance is spent (pictures and voice still wait for the reset). 3D models per day: free 2, Plus 5, Team 15. Desktop and phone apps sign in with `/app/signin` and `/api/app/session` (one-time code with PKCE).

Search in chat uses Tavily (keyless access shares a low rate limit; set the free **TAVILY_API_KEY** secret for an own allowance) and falls back to Wikipedia, labelled as such. Only the typed text is sent.

Optional GitHub OAuth. Set Worker secrets **GITHUB_CLIENT_ID** and **GITHUB_CLIENT_SECRET** for a GitHub OAuth application. The GitHub app must have homepage URL pointing to the deployed site, callback URL exactly `https://<worker-host>/auth/callback`. The login uses verified GitHub user ID, single-use state, hashed expiring HttpOnly sessions and no password storage. No OAuth tokens are stored.
Bind Workers AI as AI for hosted Qwen previews. Each person gets 10 messages a day on Free, 40 on Plus and 100 on Team, and everyone together at most 200 attempts per UTC day and 12,000 input characters per conversation request. Thinking mode requests extra verification via instructions. The preview does not load local adapters.

For custom inference configure:
- `INFERENCE_URL`: HTTPS origin for the private model service, without /v1.
- `INFERENCE_TOKEN`: random shared secret; same value as `QEVORA_INFERENCE_TOKEN` on the origin.
- `KESTREL_ENABLED=true`, `PLUS_ENABLED=true`: enable only models that have been tested at the origin.
- On the origin install torch and requirements-plus.txt. Start `python -m kestrel_plus.serve` and use an HTTPS reverse proxy or private Cloudflare Tunnel. Define `QEVORA_PLUS_ADAPTER` with a verified Plus adapter directory; Plus refuses to run without it.
API uses bearer keys generated in the console, stored hashed, the same per-minute, daily and weekly limits as the person’s plan. First release accepts non-streaming chat completions and does not support arbitrary external tools. Chat and API return a real 503 when model inference is unavailable.
Browser voice is optional and may use browser vendor speech services. Text attachment and calculator are local explicit tools. GitHub imports public repository metadata, README or open issues. Gmail passes the current prompt to Gmail compose through a URL for manual review. Avoid sensitive content in draft URLs. No inbox access or automatic sending. No background code execution or autonomous external plugins are exposed.
Before production: consent/privacy and terms, account deletion/export, monitoring, stronger abuse controls and quota cleanup, separate staging and production resources, streaming, model benchmark validation, email/alternative identity provider options, public model cards/license review, stable funded inference. Deploying the Worker does not host neural weights.

## Email, authentication and account plans

Run schema.sql before deploying. Configure an Access self-hosted application on just the Worker path /verify-email using email PIN. Bind ACCESS_ISSUER to the HTTPS team origin without a trailing slash and ACCESS_AUD to this application's audience. The Worker verifies the signed assertion, audience, issuer, expiration and browser state. /auth/email starts registration or login. After verification a session may set a password once within ten minutes. The phone is an optional unverified contact and never authorizes sign-in. Password reset uses the same email flow. The personal-key option remains independent. Use a private browser on shared devices because Cloudflare Access can retain a separate SSO session.

Google OAuth requires GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET Worker secrets and an exact HTTPS callback path /auth/google/callback. GitHub uses /auth/callback and the GitHub secrets above. Missing credentials hide the corresponding button. Provider IDs are isolated from email accounts. No automatic account linking.

Free is the default. The console reads GET /api/plan and posts a requested tier or null. Requests do not collect payments or grant access. The owner reviews them on the private dashboard, `/admin/<link>`: it lists who asked and sets anyone's plan. It opens only with both the link and the owner's own session. The `admins` table holds the owner's user id and the SHA-256 of the link; to change the link, store a new hash. Everything else gets the same 404.

Kestrel Plus Work (`veyra-kestrel-plus-work`) runs the same hosted model as Kestrel Plus with a work prompt (finished files, stated assumptions, a list of points to check) and 24,000 characters of context instead of 12,000. Both Kestrel Plus models belong to the Plus and Team plans. `/api/status` and `/v1/models` list only the models on the caller's plan, so Free accounts and guests do not see them, and `admit`, which every delivery path passes through, refuses them with a 403. All tiers still share the hosted daily cap. There is no billing integration.

## Nano and voice

**Nano is not listed on the website.** It is still in training. Add it back only when a trained build passes its checks. Nano Local (`public/nano.js`, `public/router.js`, `local.template`) stays in the source and at the unlinked `/Veyra-Nano-Local.html`.

Nano Local runs an on-device neural intent classifier and explicit text operations. It uses reviewed responses, not generative inference. Rebuild with NumPy using OPENBLAS_NUM_THREADS=1 python platform/tests/train-local.py. This regenerates public/router.js from intent-data.json. The Worker build also packages a self-contained offline HTML download. Browser voice uses the browser vendor's speech recognition and synthesis and can transmit audio for processing. Voice chat submits recognized speech automatically until stopped. Model request activity is measured on the client. No token streaming or access to private reasoning.

The separate Windows Nano experiment uses the Rust engine pinned by .github/workflows/nano-talk.yml. It runs small CPU pretraining and supervised tuning, reports three held-out example losses plus sample completions, and packages the executable and checkpoints. The artifact is experimental, requires access to the repository and expires after 30 days.

### Dedicated Kestrel Uncensored origin

The public model ID `veyra-kestrel-uncensored` is unavailable, and hidden from every
model list, until both
`UNCENSORED_INFERENCE_URL` (trusted HTTPS base URL) and
`UNCENSORED_INFERENCE_TOKEN` (secret) are configured on the Worker.
The origin must serve Kestrel's /v1/chat/completions endpoint and report
`kestrel-uncensored` as its model. Never expose the loopback server directly;
use a separately secured inference host or authenticated tunnel. Cloudflare
Workers AI previews are not substituted for this checkpoint. This change
does not provision an inference host or change any existing credentials.
The /plugins page is intentionally empty; account connections remain in settings
and the public information utilities remain at /tools.

### Chat and developer navigation

Chat owns /plugins and /plans. Plugin records are per-account (or guest)
browser-local settings, not shared between devices. Create a skill or a
public API plugin mapped to one of the seven fixed-host lookups; type @handle
to use it in a cloud conversation. The selected skill or retrieved reference
is included visibly in the message. Create with Veyra drafts a supported
JSON configuration for the user to review and approve. Public Streamable HTTP MCP servers can execute after sign-in and explicit
review of the tool and JSON arguments. For a first integration, add a new
MCP plugin with https://learn.microsoft.com/api/mcp. Discover & run, or type
@handle in a cloud chat. The Worker negotiates a session, discovers allowed
tools and calls only approved read-only names. Only arguments are transmitted;
text output is bounded and treated as untrusted reference material.

Custom endpoints require administrator review and an MCP_PUBLIC_SERVERS
Worker JSON variable mapping exact HTTPS URLs to arrays of reviewed read-only
tool names. Do not configure servers under untrusted control. No redirects,
arbitrary egress, client tokens, OAuth MCP, local stdio, or write tools are
supported by this initial gateway. Plugin configurations remain browser-local.
Microsoft Learn is optional; the gallery is still empty until users add plugins.

Developer URLs are /developers, /developers/models, /developers/playground,
/developers/keys, /developers/usage, /developers/plans,
/developers/docs, /developers/status and /developers/account. Each response
contains only the selected main page, sharing the common navigation and
account dialogs. Usage comes from D1 and exports actual successful-call rows.
The playground uses the authenticated inference endpoint and supports the
existing mode and token limits. Status means configuration, not a live probe.

The full-screen sign-in screen chooses an installed English speech voice
automatically and attempts to speak on opening. Browser autoplay rules may
require a normal click or key press first, or no usable voice may be available.
No separate play or voice-selection control is shown. Existing OAuth callbacks
are unchanged; return paths are explicitly allowlisted.

