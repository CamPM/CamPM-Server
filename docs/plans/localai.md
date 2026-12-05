# Plan: localai (local LLM + cluster MCP server + web chat)

Status: APPROVED Dec 1 2026 for step 1 build. No server changes made yet.

## Goal
- Run ternary-bonsai-2-4b-mlx on the Mac mini (M2, 8GB) reliably.
- Run an MCP server in CT103 (node-b, 192.0.2.65) for cluster API calls.
- Run a web chat in CT103 at https://ai.example.com (Authentik, home admins only).
- Later: a tiny CPU model in CT103 that turns plain requests into tool calls.

## Measured facts (Mac, Dec 1 2026)
- Model: ternary-bonsai-2-4b-mlx, 1.88 GB. LM Studio needs an API token (file: ~/.config/localai/lms_token on the Mac, mode 600).
- Prompts up to about 6,000 tokens worked at 8k context.
- 7,413 tokens worked only after closing Firefox and LM Studio windows.
- About 10,400 tokens failed: Metal "Insufficient Memory". A bigger window did not help (16k and 32k failed the same way).
- Speed is slow: about 150 tokens/s to read a prompt. Accepted by owner.
- Thinking mode uses about 95% of output. Turn it off for tool calls.
- UNPROVEN: the exact cause of the ceiling is temporary GPU memory while reading the prompt.

## Mac settings (default)
- Load: --context-length 8192 --parallel 1 --gpu max, identifier bonsai4b.
- Prompt budget: 5,000 tokens. Hard stop: 6,000.
- Output limit: 2,000 tokens.
- LM Studio server listens on the LAN, token required.
- Mac firewall: allow the server port from 192.0.2.65 only. (Method to verify.)
- Mac stays awake (sleep is already 0).

## Design: two layers
### Step 1: MCP server, fixed tools, no small model
- Python FastMCP, Streamable HTTP, port 8001, systemd service, own service user.
- Few tools. Read-only first:
  - cluster_query(topic): status, resources, storage, backups, guests, tasks.
  - get_guest(vmid): one guest, short summary.
- Code runs the Proxmox API call and trims the result to a short summary (about 500 tokens max).
- Direct access always stays: LM Studio on the Mac and the web chat can both call these tools.
- Power tools come LAST: control_vm_power with start, shutdown, stop, reboot only.

### Step 2: tiny translator model (optional)
- A 0.5B to 1.5B model on CPU in CT103 turns plain words into one cluster_query call.
- The main model asks in words. It never sees tool schemas or raw JSON.
- If the tiny model fails or is unsure, the call falls back to the fixed tools.
- It NEVER runs power actions.
- Model choice and runtime: decide in step 2, after a test. UNPROVEN that it is worth the RAM.
- Needs about 0.5 to 1.5 GB more RAM in CT103.

## Web chat (CT103)
- Small web app plus backend. Port 8090 (proposed).
- URL: https://ai.example.com via Cloudflare tunnel.
- Authentik proxy provider on the embedded outpost (CT110, 192.0.2.67), bound to home admins. Same pattern as vm.example.com.
- CT103 firewall: port 8090 accepts from 192.0.2.67 only.
- Backend counts tokens and drops the oldest turns before sending. Budget 5,000.
- Backend trims tool results and shows model settings (context, output limit, thinking on/off).
- If LM Studio returns a Metal error, backend reloads the model once and shows a clear message.
- If the Mac is offline, the chat shows "model offline".

## Security
- Proxmox user: mcp-agent@pve. Never root@pam.
- Two Proxmox users (decided Dec 1):
  - mcp-agent@pve, role PVEAuditor, token mcp-read. Created. Used by default.
  - mcp-power@pve, custom role with VM.PowerMgmt only. Later. Used only after approval in the backend.
- Approval gate lives in the backend code, not in the browser and not in the model.
  Approval shows node, vmid, action, guest_type.
- Secrets: typed in a terminal, stored root-only on CT103 outside /opt/code/workspace (that path is the shared private repo mount).
- MCP port 8001: bearer token plus firewall allow from 192.0.2.169 (Mac) and the chat backend only.
- No secrets in the repo, in chat, or in prompts.

## CT103 changes
- RAM 2 GB to 3 GB (step 1 may need less). Check node-b free RAM first.
- Disk 16 GB, 13% used. Enough for step 1.
- code-server stays. Separate service users for MCP and chat.
- Repo folder: ct103-mcp/ plus scripts/deploy-ct103-mcp.sh. (ct103-localai is the existing code-server compose.)
- ship.sh maps ct103-* to deploy-ct103.sh (code-server). Case line added for ct103-mcp.

## Build order
1. Approve this plan.
2. Check node-b RAM. Raise CT103 RAM if needed.
3. Create the Proxmox user and read token (typed in terminal).
4. Build the MCP server, read-only tools. Test from curl.
5. Connect LM Studio on the Mac to the MCP server. Test.
6. Build the web chat. Add Authentik app and tunnel hostname. Test.
7. Add the approval gate and power tools. Test with a harmless guest.
8. Step 2: test a tiny model against the fixed tools. Keep it only if it helps.
9. Update docs/SYSTEM.md. Ship.

## Rollback
- Stop and disable the services. Remove the Authentik app and tunnel hostname. Delete the Proxmox tokens.
- Mac: lms unload --all, stop the server, delete the token file.

## Open questions
- Exact Mac firewall method for the LM Studio port.
- Mac IP may change. Use the Tailscale name if it does.
- Is the 4B model reliable at tool calling with thinking off? Test in step 5.

## Multiple MCP servers (decided Dec 1 2026)
- Keep two servers. LM Studio and the web chat connect to both.
  - cluster: CT103 192.0.2.65:8001 (this plan, read-only Proxmox tools).
  - actual-budget: CT108 192.0.2.64:3600/http (agigante80/actual-mcp-server). Stays in CT108. Merging would save only about 75 MB.
- More services (Jellyfin, Sonarr, Radarr, Lidarr, Seerr, Pi-hole, Home Assistant, Unmanic, Authentik): added later, one at a time, as a few broad tools. Each gets its own read-only key, typed in a terminal. Vaultwarden is excluded.
- Tool count costs prompt space. The Actual server published 84 tools, with write access.
  - Step 1: MCP_READ_ONLY=true in ct108-finance/compose.yml (expected 37 tools). Added Dec 1.
  - Step 2: cut to about 6 to 10 tools with MCP_TOOLS (names to be read from the server first).
  - Write tools come back later, behind the approval gate.
- CT108 actual-ai uses LM Studio on the Mac (OPENAI_BASE_URL 192.0.2.169:1234, cron every 4 hours). LM Studio now needs a token. Check that the job works, and decide which model it uses so it does not crash the 4B chat model.

## Revision Dec 2 2026 (replaces the model design above where they conflict)
- Tests: Bonsai 4B called cluster_query correctly in 3 s (54 thinking tokens), but its thinking cannot be turned off. Llama 3.2 3B added an invented argument. LM Studio loaded Bonsai at 5000 context and Llama at 64k, with parallel 4, so our load settings were not used.
- Split of jobs:
  - Tool calling: Bonsai 4B on the Mac now. A GPU model in CT103 may replace it. Test later. If it passes, the chat no longer depends on the Mac being awake.
  - Chat, summaries, memory, vision: a larger model on the GTX 1660 Ti in CT103 (6 GB VRAM). Model and runtime chosen after a test. Candidates are Gemma or Qwen class. Vision support not yet checked.
- Backend router sends each request to a model host. One request at a time per host, with a queue and a visible queue position. Two concurrent users expected.
- Per-user memory: database in CT103 outside the repo mount. Stores full history, a rolling summary written in the background by the chat model, the recent turns, and search over old messages. Prompt budget is a config value per host (Mac 5000 tokens, GPU host to be measured).
- Access: Authentik forwards the username and groups to the backend. Admins get the cluster and Actual MCP tools. Other users get none or a chosen list. The backend enforces it. Each user sees only their own chats.
- Thinking stays on and is shown in a collapsible block. Output limit 3000 tokens. If a reply hits the limit with no answer, show the thinking and offer a retry. Stop after 4 tool rounds.
- Dropped: tiny drafting model in CT103 (needs the same machine as the main model). Postponed: models running on user devices.
- GPU sharing: Unmanic moves to CPU first. See docs/plans/unmanic-cpu-ha.md. CT103 then needs the nvidia device lines and libraries matching driver 595.99.02, copied from the CT107 pattern. This pins CT103 to node-b.
- Open: GPU runtime, model choice, how to set LM Studio load settings on the Mac, and model files outside the replicated rootfs.

## Chat v1 (Dec 2 2026): ct103-chat/
- FastAPI backend and one HTML page in CT103, port 8090, user chat, /opt/localai-chat, DB /var/lib/localai-chat/chat.db.
- User and groups come from Authentik headers X-authentik-username and X-authentik-groups. Group header name unverified until /api/me is checked behind Authentik.
- Admin group (home admins) gets the cluster MCP tools. Others chat without tools.
- Queue: one request at a time, position shown. History cut to 9000 characters. Output limit 3000. Max 4 tool rounds.
- Secrets: /etc/localai-chat/lms_token (moved from /etc/localai) and a copy of mcp_token. Rotating the MCP token means re-running the deploy.
- CT103 firewall: 8090 from 192.0.2.67 only.
- Not built yet: summaries and memory, Actual tools, GPU model, power tools, automatic model reload after a Metal error, token streaming.

## Chat UI and settings (Dec 2 2026)
- Live at https://ai.example.com (Authentik app home-ai, embedded outpost, Cloudflare tunnel). Chat v1 selftest passed: tool call to cluster_query, per-user isolation, 401 without a user.
- UI files: ct103-chat/static/index.html (layout), style.css (theme variables), app.js (behavior). Browser settings panel: theme, accent, text size, thinking block. Saved per browser in localStorage.
- Server settings: ct103-chat/config.json (system prompt, model, history chars, output limit, tool rounds). Read on every request, no restart.
- UI-only deploy: scripts/deploy-ct103-chat.sh ui (no restart). Full deploy: scripts/deploy-ct103-chat.sh or ship.sh. The repo is the source of truth: a hand edit inside CT103 is overwritten on the next deploy.
- Bonsai 4B answered a question about its limits partly wrong (said single-turn, no memory; it receives recent history). Chat quality is expected to improve with the planned GPU chat model.

## Device models and tool API (Dec 2 2026)
- Lead model can be: the server (default), a model on the user's device, or a custom endpoint URL. The server can never reach a phone, so the page connects to the device model and to the backend. Nothing connects inbound.
- A device model is untrusted. It calls tools only through the backend: GET /api/tools and POST /api/tools/call. The backend checks the group, checks the tool name against the MCP server list, and logs each call in tool_log. Power tools later need an approval step on this same endpoint before they exist.
- Setup commands come from fixed templates filled in by the page, never written by a model. The repo and file names are checked with a strict pattern first. The server model may explain the steps in chat.
- Android: Termux from F-Droid (the Play Store build is outdated). Build llama.cpp, run llama-server on 127.0.0.1:8080. The page connects with fetch option targetAddressSpace loopback. Chrome 142 and newer shows a local network permission prompt. CORS headers are still needed. How to enable them in llama-server is untested.
- Desktop: llama-server templates (brew, winget). Same connection method.
- iPhone and iPad: no known self-hosted terminal route (unverified; owner to say which terminal apps he has). Options are in-browser small models (WebGPU, Safari 18 and newer) or the server models. Closed paid server apps are excluded by owner preference.
- In-browser engine: WebGPU. Browsers cap memory per tab and iOS Safari is the least stable. Hugging Face search filters by a per-device size cap in config.json (device_limits). Starting values are guesses, unproven, owner raises them after tests.
- Model browser: search Hugging Face from the page. CORS from a browser is unchecked. If blocked, the backend proxies and caches the search. A model gets a recommended tag only after it passes our tool-call tests.
- Installable web app: manifest plus service worker. Risk: Authentik may redirect those requests to login. Test the manifest link with crossorigin use-credentials.
- Build order: 1 tool API (this patch). 2 model source switch and the agent loop in the page. 3 Hugging Face browser and device caps. 4 setup wizard with a health check on localhost. 5 installable web app. Each step is tested before the next.
- Open: owner's phone model, RAM and browser. iPad terminal apps. llama-server CORS setting. Hugging Face API CORS. Whether Authentik breaks the manifest.

## Step 2 built (Dec 2 2026): model source switch and device agent loop
- Page setting Model source: Server (default) or This device or custom URL (endpoint URL, optional model name, optional API key, Test connection). The API key is stored in plain text in that browser local storage.
- Device mode: the page runs the agent loop against the endpoint (fetch with targetAddressSpace loopback or local), calls /api/tools/call for tools, and saves both messages with /api/chat/save so chats follow the user. Device models skip the server queue.
- New endpoints: GET /api/config (system prompt and limits from config.json), POST /api/chat/save (own chats only, role user or assistant).
- First test path: Mac Chrome as the device, endpoint http://127.0.0.1:1234/v1, LM Studio token as API key, model ternary-bonsai-2-4b-mlx. LM Studio CORS setting is unverified.

## Step 3 built (Dec 2 2026): Termux setup, more settings, system prompt, context meter
- ct103-chat/setup/termux.sh is a template. The backend fills in the Hugging Face repo and GGUF file only after a strict pattern check (letters, digits, dot, dash, underscore) and returns it. The page wraps it in a paste-in command (cat to a file, then bash).
- The script detects phone model, cores, RAM and storage. It refuses a model over 70 percent of RAM. It installs the llama-cpp package, or builds llama.cpp from source if the package is missing. It picks a context size from spare RAM (a first guess), starts llama-server on 127.0.0.1:8080 with --jinja, waits for /health, and writes ~/olibot/start.sh. Not yet run on Android.
- The page detects the device and shows Android steps, an iPhone and iPad note, and a computer note. Computer setup and the in-browser engine are not built yet.
- Settings added: temperature, top-p, max reply tokens, history size, tool rounds, meter context window, and system prompt mode (default, append, replace). The server clamps these (config.json: history_chars_cap, max_tokens_cap; rounds 1 to 8; temperature 0.1 to 2).
- Context meter: an estimate at 3.5 characters per token plus 250 tokens for admin tool schemas, against the budget (config.json context_tokens, or the user's setting). Shows the last count the model reported.
- Not verified: llama-server CORS and local network behavior in Android browsers, the llama-cpp package name in Termux (seen in third-party docs only).

## Step 4 built (Dec 2 2026): model browser
- Server endpoints GET /api/hf/search and GET /api/hf/files call huggingface.co (models list with the gguf filter, then the file tree, with a fallback to the model info with blobs). Results are cached 5 minutes. Each user is limited to 30 lookups a minute. Search text and repo names are checked with strict patterns. The page shows Hugging Face text as plain text only.
- Page: search, sort, results, files with quant, size and a fit label (fits, tight, too big). Split files, vision add-on files and gated models are not selectable. The user enters their device RAM because browsers cap the value they report.
- config.json: device_limits (native_fraction 0.5, ios_browser_mb 1500, android_browser_mb 2500, desktop_browser_mb 4000; all guesses to tune after real tests) and recommended (empty until models pass our tool-call tests).
- Picking a file on Android fills the Termux command. On other devices it selects only, because the in-browser engine is not built yet (next step). Engine choice is open. The file-tree call and its size fields are unverified.

## Step 5 built (Dec 3 2026): menu screens, model status, gated models, RAM lookup
- First Termux run (Galaxy S25 class phone, 11 GB RAM, 8 cores) read the hardware and installed cmake, then failed with HTTP 401. The model was gated, the list API does not say so, and the script trusted the error page size. Fixed: the script checks the HTTP status first, GET /api/hf/files returns the gated flag, and GET /api/hf/check does a HEAD on the resolve URL before a pick (ok, login, missing, error).
- Gated models stay unsupported (they need a Hugging Face login). Community copies are usually not gated.
- Page is now a chat view plus full-screen menu pages (hash routes: menu, models, find, setup, chat, prompt, look). A status chip under the header shows which model answers (Server model or My model) and its status. The Model page has two cards with live status. GET /api/model/status pings the model host with the LM Studio token. The own-model address is only checked when it is the selected source or the user presses Check, so the browser local network prompt does not appear by surprise.
- RAM: a page cannot read it (the browser caps at 8 GB). Phone model is prefilled from the browser client hints when available (unproven). A button opens a web search for the model plus RAM (config.json search_url, default DuckDuckGo). The user types the RAM, which only changes the fit labels.
- config.json additions: server_label, search_url.
- Not built yet: in-browser engine, a way to switch between several models already on the phone without re-running the setup command, gated model login.

## Step 6 built (Dec 3 2026): persistent memory
- Per-chat summary: chats.summary and chats.summary_upto. After an assistant reply (server or device), maybe_summarize condenses messages that fell outside the history window, 9000 characters at a time, using the server model. It never waits for a busy model and uses a 5 second connect timeout. The prompt carries the summary plus only the messages after summary_upto. The user can read, edit or clear the summary (clearing resets summary_upto). Manual run: POST /api/chats/{id}/summarize.
- Per-user memory: table memories, up to 100 items of 300 characters. Up to 1200 characters go into the system prompt. A page switch turns it off (the summary still applies). Endpoints: GET, POST /api/memories, DELETE /api/memories/{id}.
- POST /api/context builds the prompt for device models (system prompt, memory, summary, recent messages), so server and device chats match.
- All queries filter by user. Selftest covers isolation.
- Not built: automatic fact extraction (needs approval), Remember button per message, search over old chats (SQLite FTS), summaries when the server model is offline (the full window is sent instead). Quality of 4B summaries is unproven.
- Next: step 7 in-browser engine (wllama, GGUF in WebAssembly, no GPU; multi-thread needs COOP and COEP headers; iPad first test). Step 8 model switching and a Test this model button (tool-call test that earns the recommended tag).

## Roadmap and decisions (Dec 3 2026), from the owner's feature brief
- Verified in step 6: memory, summaries and the context endpoint work. The automatic summary ran by itself and wrote 523 characters covering the older messages.
- Built so far: menu screens, model status chip, Hugging Face browser, Termux setup, device model mode, read-only tool API, per-user memory and chat summaries.
- Not built: approval gate, GPU model in CT103, feedback logging, message controls (edit, regenerate, thumbs), composer tool pills, homelab API bridge, arena.
- Cloud safety (step 6.5): an endpoint is trusted if it is on the LAN, a Tailscale address (100.64.0.0/10) or in config.json trusted_hosts (starts as .example.com and .ts.net). Any other address is a cloud model. The page then sends no tool descriptions, runs no tool calls, and asks for a context without memory and summary. Chip and Model page show Cloud model, tools and memory off. Limit: the browser talks to the cloud directly, so only our page enforces this. Later: a server-side cloud proxy, keys in a root-only file, tools stripped by the backend.
- Order: 1 this safety fix. 2 step 7, in-browser engine (wllama, iPad first test). 3 step 8, Test this model button and model switching. 4 approval gate, then message controls, thumbs and tool pills. 5 homelab API bridge, read-only first. 6 GPU model in CT103. 7 arena, analytics and tuning.
- Homelab API bridge rules: tools homelab_api_discover and homelab_api_call. The backend only calls entries listed in a service catalog (services.d). Each entry is marked read-safe or not. Some GET endpoints leak secrets or have side effects, so GET is not assumed safe. Keys are in root-only files. Results are trimmed to about 500 tokens. State-changing calls need the approval gate. It must never act as a general web proxy. Start with two or three services, each with its own read-only key and a firewall check from CT103.
- Arena rules (owner approved): admin only. Write and power tools are unavailable during the arena and the round table. A cloud model in the arena never sees tool results or replies that used tools. Needs at least two capable models.
- Feedback data (owner approved, default on): a first-visit notice and a status line in Settings. Turning it off stops future logging and offers to delete past rows. Per-user export and delete. Admin analytics shows counts only. Separate switch, default off: allow redacted samples to be reviewed by a cloud model. Redaction covers emails, phone numbers, IPs, keys and URLs with credentials. It cannot reliably catch names, so completeness is never claimed. Memory, summaries, tool outputs and the system prompt are never included.
- Training: preference pairs only. Risk: a model trained on all users can repeat private details to others. The owner approves every export. Milestones are configurable. Rough guesses, unverified: about 1000 rated pairs for a first small tuning run, likely one rented GPU for a few hours. Prompt and setting tuning needs far less data and comes first, as suggestions the admin approves.
- Needs message ids in the chat API and a variant link for regenerated replies before feedback can be logged.
- Web search is undecided: a self-hosted search container keeps queries inside the network, an outside API does not. Fetching must block private addresses.

## Step 6.5 shipped and step 7 decisions (Dec 3 2026)
- Step 6.5 deployed and verified by selftest: the cloud context leaves out memory and summary and sends recent messages only. The local context keeps both. Private repo 099acec, public repo 7163929. Owner confirmed the Cloud model, tools and memory off wording on the Model page card.
- Step 6 verified live: memory isolation, context endpoint, background summary (474 characters, covers older messages).
- Termux run verified: a phone with 11 GB RAM and 8 cores ran lmstudio-community/gemma-3-4b-it-GGUF Q8_0 (3.9 GB) with a 16384 context, reached READY, and the chat connected to it. Gemma 3 4B did not handle the cluster tools. Cause unknown: suspected missing native tool support in its chat template, or model size. The owner has not yet said what the chat showed. The Test this model button (step 8) will settle it.
- Step 7 decisions: the in-browser engine must work on any device and browser, not only iPhone and iPad. Candidate engine: wllama (GGUF in WebAssembly, no GPU needed, compat build for Safari and browsers without JSPI or MEMORY64). Multi-thread needs COOP and COEP headers, which is a risk to test. WebGPU is an optional speed-up where present. The owner uses Firefox on every device and can switch to Safari. All iOS browsers use Apple's engine (from memory, unverified). Test devices: iPad Air on the newest iPadOS (exact version not stated), the Android phone, the Mac. The real limit is browser tab memory, so measure it and set device_limits from the results. The page needs load progress, a one-time download with a cached model (storage quota varies), and the same status chip.
- Known gap: picking a file on iOS or desktop still does nothing until the engine exists.

## Step 7 engine test results (Dec 4 2026)
- Engine: wllama 4.0.0 (MIT), single-thread, main wasm 10.8 MB plus compat wasm 17.6 MB. Files are fetched by scripts/fetch-wllama.sh into ct103-chat/static/vendor (not in git) and pushed by deploy-ct103-chat.sh. Served as application/wasm. No COOP or COEP headers, so crossOriginIsolated is false.
- Test page static/wtest.html with Qwen2.5-0.5B-Instruct Q4_K_M (about 490 MB). Android Firefox: first load 208 s, cached load 3 s, chat 1.3 s. iPad Air Firefox (iPadOS 18.7 per user agent): first load 107 s, cached load 7 s, chat 2.1 s.
- Tool call test passed once on both devices: cluster_query with topic status in 5 to 9 s. One prompt only, so reliability is unproven.
- A double tap on Load gave "No modification allowed" (suspected two loads on the same cache file, unproven). A busy lock fixed it in later tests.
- Mac not tested yet. Multi-thread not tried. Next: adapter, then model download UI and device_limits.

## Step 7b model presets and menu changes (Dec 4 2026)
- Problem found in testing: the iPad loaded the browser model, then the page reloaded before the first message (cause unproven, theory: iPadOS closed the tab to free memory). The page had no way to reload the model. Useful data for device_limits.
- Menu: rename "Set up a model on this device" to "Set up a model in a compatible terminal". Add "Set up a model in my browser".
- Presets: saved per user on the server in a new table presets (id, user, name, kind browser or endpoint, address, model, bmurl, ts). Max 20 per user. API keys are NOT stored on the server. Each key stays in this browser's localStorage, keyed by preset id. The active preset id is also per device.
- Browser preset: shows a Load model button with progress, and the status chip says when the model is not loaded after a reload.
- Server work: new endpoints /api/presets (GET, POST, DELETE), checked per user like memories. Needs a full deploy and selftest additions.

## Step 7c setup flow and Browser models screen (Dec 4 2026)
- Test result: presets API verified live (create, update, delete, per-user isolation). Android Firefox ran Qwen2.5-0.5B in the browser and answered a cluster tool question. iPad Firefox reloads the page before a reply arrives (cause unproven, theory: iOS closes the tab on memory pressure).
- Problem: on iPad the Set up item led to a dead-end text page, and nothing explained how to choose browser or terminal.
- New flow: Menu has one Set up a model item. Step 1 pick a file in the Hugging Face browser. Step 2 choose In this browser or In a compatible terminal. The terminal button is grayed out with a reason when the device is detected as iPhone or iPad. Step 3 browser goes to the Browser models screen, terminal goes to the existing terminal setup.
- Browser models screen: list of models cached on this device with sizes, a Load button per model, a Delete button per model, and an Unload button (page reload if wllama has no unload call). Shows which model is loaded.
- Diagnostics: a small event log in localStorage (load start, load done, send, reply, pagehide, pageshow) with the last 30 events shown on the screen and a Copy button. A flag marks a session that ended during a load or reply.
- Open: whether wllama can list cached models and unload a model. Read from its type files first.

## Step 7d iPad page restarts (Dec 4 2026)
- Test on iPad Firefox (iPadOS 18.7 per user agent) with the new Browser models screen: load and list work (47 s first download, 2 to 3 s cached). The page restarted 4 times within about 30 s of a model being loaded: twice with no reply running, once during a reply, once after a normal pagehide. Three of the four had no pagehide event, which fits a killed tab (theory, unproven). No code of ours calls reload.
- One reply finished (qwen2.5-0.5b, 8 s), one died (qwen2.5-coder-0.5b). One sample each, so no conclusion about the model.
- Suspects, all unproven: context 4096 versus 2048 in the test page, the second engine object that the model list creates, longer prompts, the heavier main page.
- Next: wtest.html gets a saved log, a 10 s heartbeat, a context size field, a Second engine object button and an Unload button. Test idle survival on the iPad and compare Firefox with Safari. Then change the main page based on the result.

## Step 7e iPad result (Dec 4 2026)
- Safari 26.3 on iPad (wtest.html): tab killed 10 to 30 s after a model load, at context 2048 and at 1024, with a 0.5B model. No pagehide before the restart. Firefox on iPad did the same in earlier tests. So it is not Firefox and not only context size. Cause unproven (theory: iPadOS tab memory limit).
- Decision: keep browser models on iPhone and iPad but show a warning. Not chasing a fix now. Android works. Mac and desktop untested.
- Next: CT103 GPU model, then the arena.

## Step 6 plan: GPU model in CT103 (Dec 4 2026, not started)
- Facts seen on node-b: GTX 1660 Ti 6144 MiB, driver 595.99.02, 1 MiB used (idle). Host RAM 19.7 GB with 10.4 GB available. CT103 now 2 cores, 2 GB, 16G disk, ip 192.0.2.65, HA service on node-b. CT107 still has 4 nvidia lines (107.conf lines 22 to 25) and uses CPU encoding.
- Order: 1) read CT107 GPU setup and CT103 OS. 2) back up 107.conf and 103.conf, remove nvidia lines from 107.conf (takes effect at next CT107 restart). 3) add the nvidia lines to 103.conf, raise CT103 RAM to 4 GB, restart CT103 (chat is down a few seconds). 4) install the CUDA runtime and llama.cpp server in CT103, test one GGUF model on the GPU. 5) point the server model setting at it after a test.
- Cost: CT103 gets pinned to node-b, because the GPU is only there. HA failover for CT103 is lost (CT103 has no replica anyway).
- Model: not chosen. 6 GB VRAM fits a 4B model at Q4 or Q8 with context. Must pass the tool test first.

## Step 6 decision (Dec 4 2026)
- Owner decision: Unmanic leaves the GPU completely. CT103 gets full access to the GTX 1660 Ti on node-b.
- Change 1: back up 107.conf, remove all nvidia mount lines and all cgroup device lines for 195 and 500 to 520. CT107 restarts once. Unmanic keeps CPU encoding. This completes step 7 of docs/plans/unmanic-cpu-ha.md.
- Change 2: copy the same device lines and driver libraries to 103.conf, raise RAM to 4 GB, restart CT103 (chat down a few seconds).
- Change 3: HA rule for CT103 becomes node-b only (GPU exists only there). CT103 has no replica, so no failover is lost.
- Open: how the libraries got into CT107, and whether llama.cpp CUDA needs a source build.

## Step 6 progress (Dec 4 2026)
- Done: CT107 lost all nvidia lines (26 removed, backup /root/107.conf.bak-nogpu on node-b). Unmanic runs on CPU. This completes step 7 of unmanic-cpu-ha.md.
- Done: CT103 has the GPU device lines, 4096 MB RAM, and the NVIDIA 595.99.02 libraries installed from the host .run file with --no-kernel-modules. nvidia-smi inside CT103 shows the GTX 1660 Ti, 6144 MiB. Backup /root/103.conf.bak-gpu. Chat services stayed active after the restart.
- Open: HA rule for CT103 (pin to node-b), llama-server install (prebuilt Vulkan or CUDA source build; CT103 has no gcc or cmake, and apt has no CUDA toolkit without non-free), choose a model and run the tool test.

## Step 6 GPU model live (Dec 4 2026)
- llama.cpp b12987 CUDA 12.8 build in CT103 /opt/llama. The cudart libraries sit in their own folder and must be on LD_LIBRARY_PATH (first test ran on CPU because of that).
- Model: unsloth/Qwen3-4B-Instruct-2507-GGUF Q4_K_M (2.4 GB) at /opt/models/qwen3-4b.gguf. Service llama-server in CT103 on 127.0.0.1:8082, context 8192, 1 slot, user llama. VRAM 3708 of 6144 MiB. About 61 to 65 tokens per second generating. One tool-call test passed (cluster_query status).
- HA rule ha-ct103 added (node-b only, strict). Backup of rules: /root/ha-rules.bak-ct103 on node-b.
- Left in CT103: /root/nvidia.run (423 MB), /opt/models/test.gguf (0.5B test model). Can be deleted.
- Next: point the chat server model at 127.0.0.1:8082 (after reading app.py), keep the Mac model as a fallback option, then SYSTEM.md update, then the arena.

## Step 6b server model list (Dec 4 2026)
- Problem: switching LMS_URL to the GPU left room for only one server model, so the Mac model vanished from the Model screen. Owner wants both kept. The GPU model is the default, and the Mac model stays as a second static server model. Only the owner's own local install changes.
- Fix: config.json gets servers [{id, label, url, model, token_file}] and default_server gpu. The page sends a server id per message. The server looks it up and falls back to the default for unknown ids. Status reports each server. Model screen shows one card per server. Summaries stay on the default server. The arena will use two servers.
- Verified before this: Mac LM Studio answers HTTP 200 from CT103 with its token.

## Step 6b done, arena v1 plan (Dec 4 2026)
- Server list deployed and tested: gpu (default) and mac in config.json servers. Unknown id falls back to gpu. GPU reply 0.7 s. Mac reply hit the 600 token test cap while thinking (theory, unproven).
- Arena v1: admin only. One prompt, GPU model answers first, then the Mac model answers and sees the first answer. One at a time through the existing lock. Read-only cluster tools only. Tool results stay on the server. No write or power tools exist. Stop button. Save to chat button. Arena text is kept apart from normal chats until saved. One round in v1.
- Not in v1: cloud models, more than two models, scoring, feedback logging.

## Step 6c arena build (Dec 4 2026)
- Owner rule: the team never continues by itself. After a prompt each model answers once, then a Let the team continue button runs more rounds (1, 2 or 3 per click, owner chooses).
- Server: POST /api/arena, admin only, one model turn per request, stateless (the page holds the transcript). Tools limited to cluster_query and get_guest by a server list. Uses the same lock as the chat.
- Page: Arena screen in the menu (admin only), Send, Stop, Let the team continue, Save to chat, Clear. Save to chat makes a new chat from the transcript.

## Step 6d arena v2 (Dec 4 2026)
- Owner decision: arena includes every model the user has (server models, browser, phone, cloud presets). Cloud models may SEE tool results and replies built from them, but never call tools. Server and local models call tools. This replaces the earlier rule that cloud never sees tool-derived content. Consequence: cluster details go to the cloud provider when a cloud model joins.
- Server models run on the server (/api/arena). Browser, phone and cloud models run in the page, one at a time. Local models use /api/tools and /api/tools/call (read-only, admin). Keys stay in the browser.
- v1 and v2 deploy together (v1 was built but not deployed).

## Step 6e owner requests (Dec 4 2026)
- Arena v1 and v2 work (owner tested). Page startup crash fixed (server was wrongly in the settings bind list).
- Requests: (1) arena becomes a Team switch inside the normal chat (bubbles with model names and colors, context meter per model, Let the team continue as a small bar under the last reply); (2) larger chat-focused model in CT103, ideally with vision (6 GB VRAM limit, about 4B class); (3) less robotic replies, system prompt rewrite and tools loaded only when needed; (4) admin page: usage per user, tool access per user, audit log at the bottom, page errors sent to the server.
- Order: ship to git, system prompt, model swap, chat merge, admin page.

## Step 6f GPU model switched, attach and repo tools plan (Dec 4 2026)
- Done: llama-server now runs Qwen3-VL-4B Q4_K_M with mmproj Q8_0 (8192 ctx, 1 slot, 4.5 GB VRAM). Vision and one tool call passed. Backup /root/llama-server.service.bak-qwen3-4b. Old qwen3-4b.gguf kept.
- Requests: (1) attach image and text file; (2) repo read tools for the models; (3) approval pop-up before any edit, like Cline; (4) cloud model in the Team with a visible usage meter.
- Order: attach, repo read tools, approval gate with propose_edit (saves a diff, nothing applied), cloud usage meter, Team merge into chat, admin page.
- Open decision: approved edits go to a proposals folder, not the live repo. Cloud models in the Team see repo content the local models read.

## Step 6g repo tools and approval gate decisions (Dec 4 2026)
- Owner decisions: repo tools may read anything in the repo (secrets included, local models only). No proposals folder: an approved edit is written into the working tree. Models get NO tool for ship.sh, commit or push. The public push stays manual and is the final check.
- Design: read tools repo_list, repo_read, repo_search, repo_log live in the MCP service (user mcp, read-only). propose_edit and the write live in the chat service, which holds pending edits and applies them only after the admin approves in a pop-up that shows the full diff. Refused paths: .git, _public, _repos, and any file git ignores.
- Found: repo in CT103 is a CIFS mount of the Mac folder (uid and gid 1000 in CT103, mode 0664 and 0775). mcp cannot write (good). The chat service needs group 1000 for writes. git needs safe.directory for mcp and chat.
- Cloud models in the Team can see repo content the local models read. Owner accepts for read tools.
- Done in CT103 (not in repo): group repoedit gid 1000, user chat added (write to the repo mount for approved edits only), mcp not added (read-only). git safe.directory set system-wide for the repo path.

## Step 6h attach live (Dec 4 2026)
- Attach deployed and verified: text files (cut at 6000 chars, 200 KB limit) work with every model; images (shrunk to 768 px, under 500 KB) go to servers with vision true (GPU only). Mac refuses images. Owner confirmed on phone (photo and .md file).
- Known: footer overflows on narrow phones (Send cut off). Fix pending.
- Next: repo read tools in the MCP service, then approval gate (propose_edit), cloud usage meter, Team merge, admin page.

## Step 6i repo read tools live, approval gate design (Dec 4 2026)
- Deployed and verified: repo_list, repo_read, repo_search, repo_log in the MCP service (read-only user mcp, path confined to the repo, results capped at 3000 chars). Outside-repo path refused. Footer CSS fix deployed. Open: does the 4B model pick the right tool among six (unproven).
- Approval gate: propose_edit(path, old_text, new_text) is handled by the chat service, not MCP. It saves a pending edit and returns at once. The page shows the full diff in a pop-up; Approve enables only after the diff is shown. Approve re-checks that old_text matches exactly once, then writes the file. No commit, no push, no ship tool. Refused: .git, _public, _repos, static/vendor, git-ignored files. Admin only.
- Unexplained: anyio.ClosedResourceError in the MCP log at 23:38 (likely a dropped client).

## Step 6j one chat with guests and tool switches (Dec 4 2026)
- Owner decision: no separate Arena screen. One chat. Admins can add guest models (server, browser, phone, cloud) that answer once per message in named, colored bubbles. Let the team continue is a small bar under the last reply and never runs by itself.
- Each user gets on/off switches for the tools they are allowed. All start off. The page sends the enabled list. The server intersects it with the allowed list. Cloud models never get tools.
- Allowed tools per user will be set on the admin page (later). Until then only admins have tools.
- Needs: msgs.model column, tools param in /api/chat, bubble colors per model, per-model context meter.
- The pending patch that widens ARENA_TOOLS is not deployed, because the merge replaces the Arena.

## Step 6k shipped, admin page plan (Dec 5 2026)
- Shipped: one chat with guests and tool switches, attach, repo read tools, GPU model Qwen3-VL 4B, CT103 RAM 6 GB (llama-server was OOM-killed at 4 GB), identity and guest-memory fixes, cloud provider dropdown (Gemini, OpenAI, OpenRouter), usage counter per device.
- Admin page (priority): events table written by the chat service (chats, tool calls, errors, model failures, page errors). Usage per user and model. Per-user tool allow list, default off, checked on every tool call. Log view with filter and copy. Admin only (403 otherwise).
- Open: token column on msgs, journal access for the chat user (systemd-journal group, owner to approve), retire the red error box once page errors reach the log.

## Step 6l admin page and journals live (Dec 5 2026)
- Deployed and verified: events and tool_allow tables, per-user tool access (default off), admin endpoints (usage, users, events, tools, journal), Admin screen with usage, tool grid and log with source dropdown. chat user is in systemd-journal. Journal units allowed: llama-server, localai-mcp, localai-chat.
- Next: propose_edit approval gate (chat service intercepts the call, saves a pending edit, pop-up shows the full diff, Approve writes the file, no commit or push).
- Open: anyio.ClosedResourceError in the MCP journal after each chat call (likely a client disconnect, unproven). Identity wording for other models (model read them as people).
