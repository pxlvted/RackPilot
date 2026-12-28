# Rackpilot contributor guide

This file applies to the whole project. Read it alongside `README.md` for user workflows, installation instructions and model limitations. Check the current source before relying on any version, live state or past test result.

## What the user is building

Rackpilot manages a home AI datacenter of spare, heterogeneous computers. Keep routine actions simple and visual, with deeper technical views and a single interactive SSH terminal for advanced work. Preserve these product decisions.

- A local controller manages paired workers, each on one reachable TCP port. A single copy-and-paste Linux installer works while the dashboard is offline. Pairing and ongoing management require network reachability.
- Users select multiple compute nodes for shared training, Hugging Face fine-tuning or model hosting and chat. Placement responds to free GPU memory. Membership changes trigger checkpoint-based redistribution.
- Jobs store AI files locally on participating workers. Keep drive selection per worker and controller storage metadata-only.
- One dashboard action updates eligible paired workers. Building a new version and rolling it out to real machines are separate actions.

## Start here

The original workspace is `C:\Users\Vemun\Desktop\Serverdashboard` on Windows. At handoff it had no Git metadata. Check the current workspace before assuming Git history or a clean checkout. Preserve unrelated changes and user data. The codebase uses CommonJS, plain browser scripts, Python and shell scripts. There is no frontend build step.

Run commands from the project root. Use Node.js 24 or newer with built-in SQLite. On Windows use `npm.cmd` if PowerShell blocks the npm script shim.

```powershell
npm.cmd ci --ignore-scripts
npm.cmd start
```

Install dependencies only when needed. The normal Windows launcher is `Start-Dashboard.cmd`. Both it and npm start use `supervisor.js`, which restarts a failed controller with backoff. `Startup.ps1` relates to Windows sign-in startup. Check for an existing controller at [the local dashboard](http://127.0.0.1:3080) before starting another. An occupied port produces exit code 98.

Prefer isolated development processes. Use a fresh PowerShell session per process, different homes for each worker and controller, and unused ports. Close the sessions after testing so their environment variables do not affect normal launches.

```powershell
# Controller in one terminal
$env:RACK_HOME = Join-Path $env:TEMP ("rack-controller-" + [guid]::NewGuid())
$env:PORT = "13881"
node controller/dashboard.js
```

```powershell
# Worker in another terminal. Repeat with a different port and home for each worker.
$env:RACK_HOME = Join-Path $env:TEMP ("rack-worker-" + [guid]::NewGuid())
$env:BIND = "127.0.0.1"
$env:AGENT_PORT = "18821"
$env:HF_HUB_CACHE = Join-Path $env:RACK_HOME "hub"
node dist/join-cluster.js
```

Open the isolated controller at `http://127.0.0.1:13881`, pair using the printed invitation. For tests, keep every storage folder inside a disposable test directory. A separate `RACK_HOME` alone does not isolate the default Hugging Face cache or a manually selected drive folder.

## Safety and live operations

- The controller can run commands and open shells on every paired worker. Keep it bound to loopback. Preserve Host, Origin, content-type, WebSocket and SSH host-key checks. Never publish credentials, invitation keys, private paths, chat contents or training data in logs, fixtures or generated installers.
- `worker/common.js` resolves `RACK_HOME` or the account's `~/.rackpilot`. Each profile contains sensitive identity and configuration files. Keep the same controller keys and catalog for recovery. Never reset a pairing, delete a profile, remove replicas, change live storage targets or perform a fleet rollout merely to test code.
- Before restarting a live controller, check training, chat, worker updates and active terminals. Verify the listening PID, command line and supervisor parent again immediately before any authorized restart. Do not kill unrelated Node or Python processes. A running supervisor may automatically relaunch its child.
- Workers execute trusted workloads as their service account. SSH-installed workers bind to loopback. Preserve the restricted key and both host pins in controller/ssh-tunnel.js and controller/dashboard.js. Run node tests/test-tunnel.js for nested SSH reconnects. Manually paired workers still use the direct port 7822 on a trusted LAN or VPN. Treat every selected compute and storage host as trusted with private AI data. SSH protects transfers. Rackpilot files are not encrypted at rest.
- Avoid running installer or service test fixtures on the host. In particular, `tests/test-linux.sh` can overwrite `/etc/os-release` and belongs in a disposable container.

## Code map

| Area | Files and responsibilities |
| --- | --- |
| Controller | `controller/dashboard.js` serves an explicit asset allowlist, handles JSON POST `/api`, SSH connections and WebSocket terminal sessions. `worker/common.js` handles keys, profile paths and JSON state. |
| Browser | `public/index.html`, `public/js/app.js`, `style.css` provide navigation, live/demo mode, node cards, terminal, modal and shared helpers. `shared-ui.js` handles training and `chat-ui.js` handles hosting. Feature scripts share browser globals. |
| Worker | `worker/agent.js` authenticates the controller, samples metrics, starts jobs and Python workers, and handles shell, inventory, storage and update requests. `channel.js` carries sequential JSON messages to a Python process over an SSH exec channel. |
| Model library | models-ui.js and models.css manage worker cache entries through models:list, models:download and models:delete. model-library.js runs model_library.py. Test with node test-models.js (offline) and node check-models-ui.js (public tiny model). |
| Technical overview | `worker/inventory.js`, `public/js/overview-ui.js`, `public/css/overview.css` discover mounted volumes, CPU, RAM, GPU, OS, network and hardware. Some sensors may be unavailable. `worker/storage.js`, `public/js/storage-ui.js`, `public/css/storage.css` handle worker-specific caches and custom-job folders. |
| Worker storage | pool.js resolves participating workers and records file locations. vault.js validates and transfers worker-local files. |
| Recovery | `recovery.js` uses SQLite WAL and full synchronization. `training.js` and `chat.js` orchestrate remote checkpoints and restoration. Base models use worker-local caches. |
| Compute | `trainer.py` implements the byte-level GRU. `finetune.js` and `hf_worker.py` handle sharded LoRA. `placement.js` plans layer ranges. `elastic.js` owns reservations, capacity checks, membership changes and retries. |
| Delivery | `scripts/bundle.js`, `scripts/linux-command.js`, `scripts/linux/linux-worker.sh`, `setup-ai.cjs`, `copy-linux.template.html` build the worker and standalone Linux installer. `installer.js` and older setup scripts are separate legacy paths. |
| Updates | `controller/updates.js` coordinates upgrades, `worker/receive-update.js` receives a staged release, `worker/update-worker.cjs` validates the launcher, swaps files and supervises first boot. `public/js/update-ui.js` and `public/css/update.css` expose progress. |

When adding browser files, update both the asset allowlist in `controller/dashboard.js` and load order in `public/index.html`. Use existing `api`, `modal`, `esc` and DOM helpers. Treat worker names, paths and error text as untrusted. Preserve mobile layout and edits during refresh. Demo actions must never trigger real jobs or updates.

## API and persistence contracts

Use the exact controller origin, including port. The browser sends JSON with an `op` field to `/api`. Inspect the JSON `error` field even when HTTP succeeds. The request body limit is 4 MiB. Use the existing authenticated channel protocols for large transfers.

| Purpose | Operations |
| --- | --- |
| Workers | `list`, `pair`, `remove`, `inventory`, `storage`, `start`, `stop`, `logs` |
| Training | `hub`, `train`, `progress`, `cancel` |
| Chat | `chat:adapters`, `chat:load`, `chat:state`, `chat:send`, `chat:stop`, `chat:clear`, `chat:unload` |
| SSH provisioning | `setup:inspect`, `setup:start`, `setup:status` in `controller/ssh-setup.js`. Verify the host key before authentication. Keep credentials out of logs, commands, state and files. Run `node tests/test-ssh-setup.js` for an isolated SSH fixture. |
| Installation and updates | `install:linux`, `updates:start`, `updates:status`, `updates:restart` |

Worker-only `vault` and `update` operations are internal. Keep direct browser access blocked. Pairing pins the SSH host key, exchanges a short-lived invitation for a controller public key, and rejects invitation replay. Removing a dashboard record leaves the remote service installed.

### Storage invariants

1. Store controller metadata in the profile and `recovery.sqlite`. The object catalog maps logical IDs to hashes, sizes and locations. A surviving replica alone does not reconstruct a lost controller catalog. Back up the profile consistently, including SQLite state and keys.
2. A target is a paired `pin`, discovered `drive` ID and relative `folder`. Validate drive identity and path components on the worker. Preserve traversal, symlink and nested-mount checks. Do not accept absolute client paths. Use the local data and output settings for each participating worker.
3. Each job writes to its current workers. At least one durable write must succeed. Do not add a separate storage pool, automatic repair or copy count.
4. Read legacy records without deleting older files. Base model downloads stay in the worker cache.
5. Publish completed steps and generated tokens only after durable storage succeeds. Preserve exact token replay, pinned model revisions and optimizer state. Explicit cancel or unload must remain stopped after restart. Retain backward readers for older local checkpoints until an intentional migration is complete.

### Compute limits

- One shared training run and one hosted chat session can be tracked. Training and hosting accept one or more distinct workers. A single worker may also provide storage. Test this with node test-chat.js --solo. Each participating worker stores its own files.
- GRU training replicates the model and averages gradients. Hugging Face training and inference use sequential model-parallel decoder layers. GPU memory is distributed in whole layers with headroom. Each worker initially loads a full model into CPU memory and uses its first visible CUDA GPU. CPU fallback is optional.
- Current HF support is unquantized Llama, Mistral, Qwen2 and Qwen3 causal models with safetensors. LoRA targets query and value projections. Preserve `trust_remote_code=False`. Do not promise arbitrary architectures or seamless shared VRAM.
- `RACK_PYTHON` selects the worker interpreter. Install PyTorch appropriate for the hardware and dependencies from `requirements-hf.txt`. The managed installer uses private Python 3.12. `RACK_TEST_MODEL` is for the local `rackpilot/tiny-test` fixture only.
- Initial model archival and frequent optimizer snapshots can be bandwidth-intensive. Check message limits in `channel.js`, snapshot chunk sizes in both languages and worker-side object limits before changing serialization.

## Build and rollout

After changing any packaged worker source, Python helper or dependency, run these from the project root in this order.

```powershell
node scripts/bundle.js
node scripts/linux-command.js
```

The first command computes `worker/worker-version.json` from the included files and creates `dist/join-cluster.js`. The second generates `dist/Rackpilot-Linux.txt` and `dist/Rackpilot-Linux.html`. Never hand-edit generated artifacts. Both builders use the shared list in `scripts/worker-files.json`. Include new dependencies in the bundle and installer manifest/lockfile logic. Rebuild before tests that launch `dist/join-cluster.js`. Controller-only changes normally require a controller restart. Browser-only edits usually need a refresh.

The one-paste installer embeds the worker sources. It still downloads public packages and runtimes. Ubuntu, Debian and Mint use systemd. Alpine uses OpenRC and a Debian Docker container for glibc-based AI packages. Alpine sees only explicitly bound storage folders. See `README.md` for the `/mnt` and `/media` sharing convention.

Authorized **Update all workers** operations process up to three workers concurrently. Older agents use authenticated shell jobs for first transfer. Updated agents accept a binary SSH stream. Preserve checksums, job and terminal guards, atomic replacement, startup rollback, `rackpilot-ready` and version verification on reconnect. Offline or busy nodes need a retry. Older Docker workers can need a one-time explicit restart via controller/restart-container.js. Never use a stored setup password. Worker updates retain host runtimes, Python dependencies, mounts and service configuration. Changes to those can require host setup.

## Verification menu

Choose tests for the touched code. Run integration tests serially because several reuse fixed ports or the same model fixture. Read a test before launching it. Some target a running dashboard or download dependencies. Use isolated profiles for any state-changing test.

| Change | Checks |
| --- | --- |
| Basic worker and SSH | `npm.cmd test` runs only `tests/test.js`. Check changed JS with `node --check <file>`. |
| Hardware and folders | `node tests/test-inventory.js`, `node tests/test-storage.js`, `node tests/check-overview-ui.js` |
| Local storage | Run node check-pool-ui.js, node test-training.js and node test-restart.js on isolated workers. |
| Placement and membership | `node test-placement.js`, `node test-elastic.js`, `node test-grow.js`, `node test-hotchat.js` |
| Fine-tuning and chat | `node test-hf.js`, `node test-chat.js`. Use local tiny fixtures before expensive public models. |
| Restart and updates | `node tests/test-supervisor.js`, `node tests/test-updates.js`, `node tests/check-update-ui.js`. These intentionally restart temporary processes. |
| Live UI and packaging | `node check-ui.js`, `node check-placement-ui.js`, `node tests/check-install-ui.js`. Inspect their localhost assumptions. Browser tests use Playwright Core and installed Microsoft Edge. Hub search requires internet access. |

## Handoff status

Worker-local storage supersedes replicated storage. The old catalog remains readable. Confirm live state and use isolated profiles to verify changes.

## Optional shared model library
The later user request supersedes the local-only base model rule. One optional storage worker is configured in Models via models:settings and models:configure. model-store.js handles model-store.json, pinned revision transfers through channel.js and the elastic job startup path. model:source is internal. Keep the dashboard metadata-only and preserve worker-local data and outputs. Test with node test-models.js.
