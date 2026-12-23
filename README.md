# Rackpilot

Use Node.js 24 or newer. Run `npm install` once and `npm start` to launch the dashboard. Keep the console open. Complete setup at http://127.0.0.1:3080 or a printed LAN or Tailscale address. The default profile automatically prints HTTP links for private Wi-Fi and Ethernet interfaces and Tailscale on port 3080. LAN clients must be on the corresponding subnet. Tailscale clients must use their Tailscale IPv4 address. Set RACK_NETWORK=0 for local access only.

Rackpilot prints HTTP addresses at startup and does not manage TLS certificates. Restart after interface changes. Network selection is in dashboard-network.js. HTTP carries passwords, cookies and terminal traffic in cleartext. Keep port 3080 private and restrict inbound traffic to Caddy where possible.

For HTTPS through Caddy, replace rack.example.com and 192.168.10.176 with your hostname and the printed LAN IP. The proxy must send the upstream Host and translate only the expected browser Origin for API and WebSocket requests. Keep Caddy on the allowed subnet.

    rack.example.com {
        reverse_proxy http://192.168.10.176:3080 {
            header_up Host 192.168.10.176:3080
            header_up Origin ^https://rack[.]example[.]com$ http://192.168.10.176:3080
            header_down Set-Cookie "$" "; Secure"
        }
    }

## Dashboard accounts

Complete setup immediately on the controller or through a trusted LAN, Tailscale connection or configured reverse proxy. Anyone who can reach the dashboard can claim the first administrator account until setup finishes. After that, only administrators can create accounts. Use a case-sensitive username and a password of 8–256 characters. Store the administrator password safely. There is no self-service recovery. The controller saves salted scrypt hashes in accounts.json in its profile. Include this file in protected profile backups.

Use **Accounts** to create a user or select an existing user to change permissions, reset their password or disable access. All accounts see cluster status, job names, hardware, network and volume details. Grants apply across the cluster. Chat includes shared history. Custom jobs run as the worker service account. **Host SSH** grants full shell access as the linked SSH login on every host, potentially root. Administrators already have this access. Explicitly grant Host SSH to trusted members who need it. Legacy worker terminal permissions do not grant host access. Saving an account signs out its sessions and closes its terminal. Running jobs continue.

Sessions expire after 12 hours or a controller restart. Use **Sign out** before leaving a shared browser. Local processes and other services on the loopback host must be trusted. Dashboard login does not isolate OS users or protect an unlocked session.

API clients must POST JSON with the exact dashboard Origin, sign in with `auth:login` using `name` and `password`, and retain the session cookie. Existing anonymous dashboard test clients need authentication. Run `node test-accounts.js` for an isolated Edge test.

## Dashboard assistant

Failed provider requests in Assistant and **Generate & train** retry indefinitely after 2, 4, 8 seconds and so on, up to 60 seconds between attempts. Retries can incur provider charges. Use **Stop** in Assistant or **Stop preparation** on a model card. Closing the tab ends Assistant retries. Model preparation runs on the controller until stopped or restarted. Changed provider settings or missing permissions can require manual intervention. Retries do not resubmit dashboard actions.

Choose **View logs** in Workloads for the latest training run or on a model card for its latest build. The viewer refreshes every two seconds while active. It shows up to 200 recent training events including saved steps and loss, plus up to 200 preparation and export events on cards.

Open the account menu and choose **User settings**. Enter an OpenAI-compatible base URL such as https://api.openai.com/v1, a model ID and an optional API key. The controller calls Chat Completions and expects a model that can follow JSON instructions. Administrators can also use private endpoints such as http://127.0.0.1:1234/v1 on the controller. Other accounts require public HTTPS with IPv4. The key lives in a per-account file in the controller profile in plaintext. Protect backups and use localhost or HTTPS to access the dashboard. Changing the URL clears the saved key unless you enter a replacement.

In live mode open the **Assistant** tab in the main navigation. The existing **Chat** tab still talks to models hosted on your workers. Try ?Find public astronomy text with a clear license and propose a 20-step Qwen2 LoRA run on idle GPUs.? Use **Tools** to browse the actions available to your account. The assistant sends native function schemas to supported providers and retries with a JSON action guide if the provider rejects tools with HTTP 400, 422 or 501. It can rank idle GPUs, check training prerequisites, inspect model metadata, preview dataset columns and stage up to 100 rows per page (200,000 characters). Combine pages into a deduplicated sample of up to 600,000 characters. Use manual review to inspect the dataset license, content, model and selected workers before training. This is a sample for small experiments. Dataset viewer access and text columns are required.

**Agent mode** and **Auto-approve** start enabled. All tools allowed by your account, including host SSH, deletions and fleet updates, can run without confirmation. Use a trusted provider and a limited account. Untrusted content can influence model actions. Turn off Auto-approve to review changes and SSH commands first. This preference is saved for your account in this browser. Password requests still use a separate credential field.

Enter one task per line using Shift+Enter, then choose **Send**. A task can include multiple steps. For example, enter these three lines together.

    Check idle workers and report available GPU memory.
    Find public astronomy text and fine-tune a small Qwen model on the idle workers.
    Check the completed run and list the available chat adapters.

Each run accepts up to 100 tasks with up to 96 provider turns per task. Provider usage charges may apply. Use **Queue** to add more tasks while the agent works. The assistant can give short updates between tools and monitor training, downloads, jobs, chat, setup and worker updates. When the agent asks for missing information, use **Reply** to resume the same task. Never send credentials through Reply. A declined action, unresolved blocker or interactive terminal handoff stops the queue. **Stop** prevents further steps and leaves submitted work running. Unstarted lines return to the composer. Switching dashboard tabs leaves the queue running and preserves your draft. The Assistant tab shows a green dot while working, amber when it needs input and blue for an unread result. Keep the dashboard browser tab open. Refreshing or closing it ends the queue. The provider must follow JSON instructions and signal task completion.

### Server administration from chat

With **Host SSH** access, try ?Check disk space and failed services on both Atlas and Nova, then explain what needs attention.? For a change, try ?Check whether the worker on Nova is idle, restart its service if idle, and verify it comes back online.? The assistant receives a recent snapshot of worker names, IDs, availability, resource usage, GPU details and SSH link status. It can discover SSH hosts even when the worker service is offline.

With Host SSH permission, Assistant automatically reuses the encrypted login for SSH commands, login checks, drive scans, drive sharing and Docker worker restarts. Drive and update permissions still apply. When a linked host needs a login, enter the password in the separate verification field in chat. The controller checks the pinned SSH identity and saves the encrypted password. You can also ask the assistant to replace a saved login. Never paste credentials into your message.

In manual review mode you can inspect targets and commands together. An ordered batch can contain up to 12 commands, each in a fresh noninteractive shell as the linked user. An unsuccessful command skips the remaining batch. Independent diagnostics continue across hosts. Expand each result for the command and output. Stop prevents further steps but cannot recall an already submitted command. Host privileges and noninteractive access determine what can run. Interactive terminal handoff ends automation.

The dashboard checks the signed-in account's permissions for each operation. Cluster status, model listings, progress, update status and searches can run automatically. Treat model output and dataset content as untrusted. Only type passwords into separate credential fields. Interactive SSH stays local. Approved SSH commands run directly on the host. The chat displays up to 12,000 characters per command and sends up to about 11,000 characters of output per batch to your provider. Avoid commands that expose credentials or private content. The default timeout is 60 seconds per command, adjustable to 900 seconds. A remote process may continue after timeout. Your provider receives messages and requested dashboard results, potentially including logs and shared chat. Searches go to Hugging Face. **New chat** opens a separate conversation. Use the conversation picker to switch while other chats work or wait for input. **Delete** stops and removes the selected conversation. It cannot undo submitted jobs or clear provider records.

Assistant saves messages and recent model context (up to 48 entries, including tool results) in assistant.sqlite in the controller profile, separately for each account and provider URL. Protect this file and backups as sensitive plaintext. Reopening Assistant after sign-in or a dashboard restart restores saved chats. Browser drafts, approval forms, SSH detail panels and staged samples are temporary. Interrupted tasks do not run again automatically. Review any queued lines returned to the composer and check submitted work before continuing. An Unsaved warning in the picker means recent changes may be lost. Avoid editing the same conversation from multiple browser tabs.

Run `node test-assistant.js` for an isolated Edge test with a local mock provider and simulated training.

## Add a Linux computer

### SSH setup

Open **Add node → Install and link via SSH**. Enter a reachable IPv4 or IPv6 address (public or private), existing SSH port (usually 22), username and password. Compare the displayed SHA256 host fingerprint with the server's host key from a trusted console before confirming. Setup requires SSH password login and root, sudo using that same password, or passwordless doas. Interactive MFA and separate sudo passwords are unsupported. SSH is the only way to link new servers. The controller rejects direct invitation pairing.

Keep the dashboard process running. After verification the controller stores the password encrypted for host SSH. On Windows this uses DPAPI under the current Windows account. On other systems AES-GCM uses a private key in the same profile, so anyone with a full profile backup can decrypt the stored credentials. Protect that profile and its backups. Use localhost or HTTPS when entering passwords. Removing a server deletes its saved host credential. The installer runs with administrator privileges, creates or uses the rackpilot service account and downloads several GB. The worker binds to 127.0.0.1:7822. The terminal connects directly to the verified host and port as the SSH login. Storage, jobs and updates use the restricted tunnel to the worker. No worker firewall rule is required. SSH setup installs netcat-openbsd and adds a restricted key tagged rackpilot-worker-tunnel in the login account's ~/.ssh/authorized_keys. OpenSSH must accept public keys and forced commands for this account. The key only connects to the local worker. The controller verifies both the SSH host and worker identity. Back up the controller's ssh-tunnel key with its profile. To revoke the tunnel, remove the tagged entry on the server. Removing the dashboard card alone keeps the remote setup intact.

For existing SSH links without a saved password, choose **Terminal ? Save login**. Use the key button there to replace a changed password. The controller verifies it against the pinned host before saving. For older direct connections, use Reinstall and relink while idle to switch to SSH management. Confirm the worker is online through the SSH port before retiring any old firewall rules. Reopen SSH setup to check progress. Use Update all workers for later program upgrades.

### Transfer an existing Linux worker

In **Add node → Install and link via SSH**, enter the Linux administrator login and select **Reinstall and relink an existing worker**. Verify the SSH host fingerprint and confirm the transfer. Finish jobs first. Reinstallation stops the managed service and may interrupt jobs, terminals and storage access. An installation failure can leave the service stopped. Check the logs before retrying.

This supports Rackpilot-managed systemd, Alpine OpenRC and legacy Alpine Docker installs. The installer reuses the service profile, checks the AI environment, then replaces the saved controller public key. It keeps the worker host key and storage folders. The old dashboard loses worker access but retains its node entry and local catalog. Transferring a worker does not migrate a dashboard catalog, jobs or history. Keep the entered SSH port accessible. If verification fails after installation, correct connectivity and retry with the same checkbox.

### Supported Linux setups

Use current x86-64 or ARM64 installations. Public software sources include the OS package repositories, Node.js, npm, GitHub, PyPI, PyTorch and Alpine repositories. Installation depends on available packages and network access.

- Ubuntu, Debian and Linux Mint use a native systemd service. The installer adds a private Node.js runtime, Python environment and PyTorch dependencies under ~/.rackpilot. Restart with sudo systemctl restart rackpilot-worker. Disable with sudo systemctl disable --now rackpilot-worker.
- Alpine Linux runs Node.js directly under OpenRC. Use a release with Node.js 24+ and npm available in apk. Restart with `rc-service rackpilot-worker restart`. The worker can see host mounts and devices subject to service account permissions. Grant access only to the folders and devices it needs.
- Alpine uses musl. Provide a compatible native Python environment with PyTorch and the packages in requirements-hf.txt at `~/.rackpilot/native-ai/bin/python` under the worker account, or install them for /usr/bin/python3. Restart after provisioning. A fresh installation without these packages supports management and shell jobs, but AI features require their dependencies. For automated AI package installation use Debian, Ubuntu or Mint.

To migrate a managed Alpine container, back up the profile and record storage selections. Prepare native AI dependencies first. Leave Docker running for detection, finish jobs, then use **Reinstall and relink** via SSH. **Update all workers** only updates code. Setup checks the old label, profile mount and native Python imports before stopping the old container. It disables the container restart policy and renames the stopped container after native startup. Both installations share files, so never start them together. The default model cache stays in the profile. Recheck Storage before resuming jobs. A former container path /mnt/ssd/models may now be /mnt/ssd/rackpilot/models on the host. Select the host drive and enter rackpilot/models as the relative folder. No model files are moved.

Standalone installers remain available for maintenance. They cannot link a server using a printed invitation.

### Rebuild and test

After packaged worker edits run node bundle.js followed by node linux-command.js. Run node test-ssh-setup.js and node test-tunnel.js for SSH integration checks.

## Run work

Exit demo to see real nodes. Select Run job and choose a preset. PyTorch GPU check requires Python and torch. Python training expects your own train.py, environment and dataset already on the node. Edit the command to match your script, or choose Ollama server if installed. Use absolute paths for virtual environments. Each node accepts one managed foreground job at a time. View logs shows the last 16,000 characters. Stop job requests termination of the process tree. Stop jobs before restarting the agent. Job history is in memory and detached processes may survive shutdown.

The Terminal tab opens a single interactive host SSH session. The worker may be offline if the SSH service is reachable. NVIDIA telemetry needs nvidia-smi. Cards show the first GPU and details list all detected GPUs. CPU-only nodes can still run jobs. Run job remains independent. Use Train together for the shared model below.

### Automatic transfer limits

Open a worker's **Network** tab to see recent receive and send traffic, SSH handshake time and the bulk transfer limit. Rackpilot samples the busiest non-loopback interfaces roughly every five seconds. These readings include other applications and LAN traffic. They measure current use, not maximum internet capacity. No external speed-test server is contacted.

The limit starts at 512 KiB/s. It rises gradually under sustained load when SSH responds promptly and drops when handshakes slow down or feedback goes missing during heavy traffic. The range is 64 KiB/s to 32 MiB/s. The controller refreshes status during managed jobs even when the browser is closed. Small control messages bypass the bulk queue.

The limit applies separately to managed Hugging Face downloads in each Python process and to outgoing bulk SSH traffic per peer, including model copies, checkpoint transfers and binary updates. Concurrent transfers can add up. Custom commands, installer downloads and unrelated applications use their own network settings. Update the worker and restart the controller to enable all limits.

### When the worker connection drops

Run job commands and Models downloads keep running under the worker service while the dashboard is unreachable. Downloads still need access to their source. Leave the worker service running. The dashboard automatically refreshes status and the latest log output when the link returns. Delayed indicates a previous report. After two minutes without a report, Workloads retains the last job name and marks the worker offline.

Update participating workers and the optional model server to enable SSH session recovery. Keep the worker service and controller running. Once a single training worker has the model, training data and step instructions, it runs the remaining GRU or LoRA steps locally. A dashboard connection loss does not interrupt that loop. Progress may jump after reconnecting because the controller publishes only the latest confirmed step after saving its matching optimizer checkpoint on the worker. Final export requires the controller. A stop issued while disconnected takes effect when the controller can reach that session.

Offline progress stays in worker memory. After a disconnect the worker checks hourly and releases an idle training process at the next check. If that session expires or the worker restarts, recovery uses the last durable checkpoint. The controller keeps retrying a disconnected autonomous training session and transient save failures while the run is active.

Multi-worker training, chat, model transfers and initial model setup require connectivity between operations. A disconnected worker can finish its current request and hold the reply. The controller retries for up to 90 seconds after detecting a dropped connection. The worker releases these detached processes after two minutes. Longer interruptions use the existing redistribution and checkpoint recovery path. For these jobs, transient network failures affecting all checkpoint writes are retried for up to 90 seconds.

## Development

Run node bundle.js after agent or common changes. It packages the agent and dependency sources including license files. npm test uses an isolated SSH installer fixture, then tests a host SSH server and worker tunnel with the controller and agent on ports 13871 and 18871. With a fresh empty dashboard running on 3080, node check-ui.js exercises demo controls in Edge.


## Using a single server

Pair one server. It stores files locally by default. Select the idle server and choose **Train model** or **Run & chat**. Finish training before hosting on that worker. The whole model must fit on the selected device. Enable CPU fallback for a CPU-only machine.

## Train one shared text model

1. Stop any previous agent after finishing its jobs. Replace join-cluster.js on each worker and restart it with the same account. Pairing is retained. Install PyTorch in the worker Python environment. Verify with `python -c "import torch; print(torch.__version__,torch.cuda.is_available())"`. The default interpreter is python on Windows and python3 on Unix. Set RACK_PYTHON to the interpreter path before starting the agent to use a virtual environment.
2. In Cluster, exit demo and tick one or more idle nodes. Choose Train model or Train together. Replace the example with your own UTF-8 training text or import a plain text file. The request limit is 4 MiB including JSON escaping. Aim for at least several thousand bytes per worker. Choose a model name and steps, then start. The model starts from scratch.
3. Keep the controller and all agents running. The browser may close. The panel reports the last completed step and mean cross-entropy loss. Stop training cancels the whole run. If a worker disconnects, the controller restores the last completed step on available workers. One shared training run can be active at a time. Its latest committed step is saved on the participating workers.
4. The final PyTorch state dictionary is saved on the participating workers. Locate the file ending in -model.pt for the displayed run ID. To generate 200 bytes on a machine with PyTorch, copy trainer.py and the .pt file there and run the command below.

    python trainer.py "path/to/model.pt" "Once upon a time"

This is synchronous data parallel training for the included byte-level GRU. Each machine holds a full model and processes eight random 48-byte sequences from its own equal contiguous shard per step. Any trailing bytes left over after the equal split are ignored. The controller averages gradients equally and the first selected worker applies AdamW. Updated parameters go back to every worker on the next step. All messages use the existing SSH port. Only use trusted workers and data you can share with them.

Each worker uses its first available CUDA device or CPU. The slowest worker and network can limit speed. This does not combine VRAM, distribute arbitrary scripts, or fine-tune existing LLMs. The small model learns byte patterns and may output invalid UTF-8 or nonsense, particularly on short runs.

Run node test-training.js with Python and PyTorch installed for the two-agent integration test.

## Hugging Face model-parallel fine-tuning

1. Use a clean Python environment on each worker with a CUDA-enabled build of PyTorch for its GPU. Install the text dependencies with `python -m pip install -r requirements-hf.txt`. Verify `python -c "import torch; print(torch.cuda.is_available())"`. Set RACK_PYTHON to that interpreter before launching the updated join-cluster.js. On Linux the default is python3. Each agent uses its first visible CUDA GPU. CUDA_VISIBLE_DEVICES can select a different one.
2. For gated or private repositories, obtain access and authenticate on the model storage server, or on each worker when storage is independent, with `hf auth login`. Hub search is public and sends your search term to Hugging Face. Paste a private owner/model ID directly. No Hub credentials are collected in the dashboard.
3. Select one or more idle workers and choose Train model or Train together, then Hugging Face · sharded LoRA. Search for a model or paste its ID. Use unquantized causal language models with model_type llama, mistral, qwen2 or qwen3, standard Transformers code and safetensors. Other architectures, remote Python code, multimodal models and quantized weights are unsupported. Search results may include incompatible models. Try a few steps first. For an inexpensive connectivity test use hf-internal-testing/tiny-random-LlamaForCausalLM, which has random weights and cannot generate useful text.
4. Replace the example text with your own plain UTF-8 corpus. For instruction tuning, format examples using the model's chat template beforehand. This trains on all next tokens, including prompts. The controller sends the text to the first worker. Other workers receive token IDs and activations. Only use trusted machines. A model download can take time. The training panel reports the model revision in the saved config, assigned layers, loss, step and final controller folder. If a worker disconnects, leave the controller running while it restores the last confirmed step.
5. The completed LoRA adapter is available directly from Chat. For external use, copy the two files ending in -adapter_model.safetensors and -adapter_config.json for the same run ID into one folder and remove the ID and checksum prefixes. Use that folder with Transformers and PEFT.

```python
import json
from pathlib import Path
from transformers import AutoModelForCausalLM, AutoTokenizer
from peft import PeftModel

folder = Path("path/to/adapter")
config = json.loads((folder / "adapter_config.json").read_text())
repo = config["base_model_name_or_path"]
revision = config["revision"]
tokenizer = AutoTokenizer.from_pretrained(repo, revision=revision)
base = AutoModelForCausalLM.from_pretrained(repo, revision=revision, use_safetensors=True, dtype="auto")
model = PeftModel.from_pretrained(base, str(folder)).eval()
tokens = tokenizer("Once upon a time", return_tensors="pt")
print(tokenizer.decode(model.generate(**tokens, max_new_tokens=40)[0]))
```

### Capacity and performance

The first worker resolves the Hub commit and all workers load the same revision. Each downloads and initially loads the full checkpoint on CPU, so allow full checkpoint disk space and enough system memory on every computer. The worker keeps only its consecutive block of decoder layers before moving weights to the GPU. The first also holds the embeddings and the last holds the output head and final normalization. Rackpilot measures free CUDA memory after staging the checkpoint and automatically assigns contiguous blocks. It can reorder workers to put embeddings and the output head on suitable devices. A smaller GPU can run out of memory even if the total appears sufficient. For example, two 8 GiB GPUs cannot fit a single layer requiring 10 GiB. Launch estimates use free memory, while selection previews use the most recent first-GPU telemetry and may differ if CUDA_VISIBLE_DEVICES is set.

Each step processes one random window of up to 64 next-token predictions. Frozen weights use BF16 where available, otherwise FP16 on CUDA or FP32 on optional CPU workers. Trainable rank-8 LoRA matrices on query and value projections use FP32 and AdamW at 0.0002. Stages run sequentially and exchange activations and gradients over the existing SSH connections. This trades speed for capacity. No additional listening port is required. Worker and controller recovery use the same disk checkpoint.

Run `node test-hf.js` for an offline four-layer fixture or `node test-hf.js hf-internal-testing/tiny-random-LlamaForCausalLM` for a public download. The tests launch two loopback agents and check for nonzero adapter updates in every decoder layer.

## Host a sharded model and chat

Use the same Python setup and updated join-cluster.js as Hugging Face training. Each worker needs access to the shared model or the Hub and enough CPU memory and disk space to load the full checkpoint. The model is split before moving layers onto GPUs. A CUDA worker uses its first visible GPU. Each assigned block, its key/value cache and any embedding or output weights must fit on that device. Use trusted computers only. Workers process sensitive prompts, token IDs and intermediate model states.

1. Select one or more idle computers in Cluster and click **Run & chat**, or open **Chat** and pick the computers there. Demo nodes cannot host a model.
2. Search for an instruction-tuned checkpoint or paste its owner/model ID. Alternatively select **Installed models** and choose a trained model by name. The dashboard uses the adapter's pinned base revision and sends each computer only its matching adapter layers.
3. Click **Load model** or **Load across computers**. The controller keeps the model running and displays the assigned layer ranges. Enable CPU fallback only if you want to include machines without CUDA. A failed load releases the other stages. Check the error panel for dependency, access and memory issues.
4. Send with Enter or add a line with Shift+Enter. Temperature 0 uses greedy decoding. Increase it for more varied replies. Stop interrupts generation after the current pass. New chat clears the transcript while keeping weights loaded. Unload model ends the session. Closing a browser tab leaves the model running until unload or controller shutdown.

One chat session is shared across local dashboard tabs. The active conversation is saved locally until you clear it or unload the model. The prompt is rebuilt each turn with the tokenizer's chat template when available, otherwise plain role labels. Open **Load settings** before loading in Chat, on a trained card or in a server library. Context includes the requested reply and defaults to 4,096 tokens. Choose **Preview memory & layers** to read the model configuration without loading weights, then **Use model limit** for its declared maximum context. The preview estimates full startup RAM on each worker, attention cache and memory for assigned layers using the latest dashboard sample. Actual usage varies with runtime overhead and available hardware. In **Manual**, choose CPU or the first GPU on each worker and assign all decoder layers in displayed order, at least one per worker. Deselect unused computers. Rackpilot checks measured memory at load, keeps assignments for the same group and redistributes automatically if membership changes. Choose GPU precision, eager or SDPA attention, and 10 to 75% free VRAM reserve for base models and LoRA. CPU-only mode overrides fallback. CPU threads and prompt batch size also apply to scratch and GRU models, which keep their fixed windows. The batch can shrink to fit the transfer limit. Settings follow the session through recovery. Unload to change them. Update workers before using custom settings. Up to 1,024 new tokens can be requested. Each worker caches attention keys and values during a reply. Every token travels sequentially through all stages over SSH. Expect slower replies on high-latency networks. No extra listening port is required.

Use node test-chat.js to test a locally generated adapter on two agents. For a browser test with a public checkpoint, run node test-chat-ui.js HuggingFaceTB/SmolLM2-135M-Instruct with Edge installed.



## Automatic GPU placement

Restart every selected worker with the latest join-cluster.js. No additional configuration is needed for Hugging Face LoRA training or chat. The small GRU mode still replicates the model for data parallelism.

At each load, Rackpilot measures free memory on each worker's first visible CUDA GPU using PyTorch. It budgets for the largest decoder layer, the embedding and output weights, and mode-specific extras. Chat includes the key/value cache up to the session context limit. Training includes activations, LoRA gradients and optimizer memory. The planner also reserves the larger of the configured percentage (default 10%) or 384 MiB for chat and 15% or 512 MiB for training. Each selected node must fit at least one whole layer. If CPU fallback is enabled, CPU workers receive one layer each and share any overflow after GPUs reach estimated capacity. CPU-only groups split evenly.

The assignment panels display estimated usage and free memory measured before placement. Estimates are conservative and cannot guarantee a fit. The agent checks memory again before moving weights to CUDA. Worker membership changes trigger a new placement calculation. If the remaining memory is insufficient, free VRAM or pair another worker. The controller retries automatically.

Run node test-placement.js for synthetic mixed-memory tests and node check-placement-ui.js for the two placement panels in Edge with the controller running on port 3080.


## Automatic redistribution and recovery

Replace join-cluster.js on every computer and restart the agent before launching new runs. Use the existing account to retain pairing. This applies to shared GRU training, sharded Hugging Face LoRA training and hosted Chat. Standalone shell commands and SSH terminals cannot be migrated.

Start with one or more selected workers. During a run, Rackpilot watches for lost connections, returning participants and newly paired idle workers. Existing computers you did not select remain excluded. Pair only trusted workers because pairing during a run can immediately share model data, prompts and training examples with that computer. A worker belongs to only one job at a time. There cannot be more model stages than decoder layers. If a new worker cannot load the model, Rackpilot can retry without it.

Redistribution temporarily pauses work and reloads the model. One remaining computer can take over if it has sufficient memory. With no workers or insufficient capacity, the controller waits and retries automatically. A returning worker or newly paired replacement can bring the job back online. An intentional stop or unload ends recovery.

- Training commits a step only after the controller receives updated weights and optimizer state. For LoRA it stores each layer by its original index, so the next placement can use different layer boundaries. A partially computed step may run again. Transferring snapshots every step costs bandwidth and controller RAM.
- Chat keeps the transcript and exact prompt and generated token IDs on the participating workers. When a worker changes, Rackpilot rebuilds attention caches by replaying those IDs and continues the reply. Future sampled tokens can differ after a restart.
- Closing the browser is fine. When the controller restarts, it restores active training and hosted chat. Explicit Stop training and Unload model end automatic recovery. Completed models and adapters remain on disk.

Run node test-elastic.js for a two-agent LoRA and chat failure test with a local tiny model. Run node test-grow.js to pair a third worker during GRU training and then disconnect the leader.


## Controller restart and disk recovery

On this PC the current Windows user has a Rackpilot controller shortcut in the Startup folder. At sign-in it starts node supervisor.js minimized, without opening a browser. Start-Dashboard.cmd and npm start use the same supervisor. It relaunches a crashed controller with backoff. If you close the supervisor itself, launch Rackpilot again or sign in again. To disable automatic sign-in startup run .\Startup.ps1 -Remove in PowerShell. Run .\Startup.ps1 to install or refresh the shortcut if you move the folder or change Node installations.

The supervisor never starts a second controller on a port already in use. Keep the same user profile, project files, agent credentials and model access. Agents must be running and reachable. When the dashboard reloads, open Chat to see the restored transcript. Recovery can take as long as loading the model, and the controller waits for eligible workers if necessary.

- The dashboard keeps pairing keys, server settings, a catalog of object IDs and checksums, and job progress metadata in its profile. Back up the profile including recovery.sqlite and its WAL. The catalog is necessary to find the replicas. Data is transferred over authenticated SSH and passes through dashboard RAM.
- Datasets, optimizer and weight snapshots, model exports, chat state and base model files are written to selected worker drives. Recovery replays the saved token IDs and uses the last saved model state. Keep these drives private. Files are not encrypted at rest by Rackpilot.
- A completed step or visible chat token requires at least one saved copy. Insufficient storage can stop a job. Reconnect the drives and restart the dashboard to restore the last saved active run. Ending a run or unloading a chat stops automatic recovery. Files may remain on storage servers.
- Standalone shell commands, SSH sessions and arbitrary third-party training scripts do not support controller recovery. Their own checkpoint and restart mechanisms still apply.

Run node test-restart.js to kill and restore a controller during LoRA training and generation, while idle and after unload. Run node test-supervisor.js to exercise automatic process restart and GRU recovery. Both use temporary profiles and isolated loopback ports.

## Worker-local AI files

Select the workers for a job. No storage server or copy count is required. Each participating worker caches the base model and saves training text, rolling checkpoints, model exports or chat state locally. The controller keeps metadata, including file locations and checksums. New jobs ignore former storage pool settings. No background replication or repair runs.

On each server, open **… → Storage** to change the local folders. By default, training text uses the worker profile's data folder and checkpoints, exports and chat use output. Model weights use the Hugging Face cache. Files carry a run ID and checksum prefix. Keep sufficient space on each participating machine.

Recovery needs at least one reachable worker with each required file. A single server has no independent backup. Existing files remain in place. Older adapter and checkpoint records can still be read when their original servers are available. Missing base model caches may require another Hugging Face download.

## Server names

Enter an optional **Server name** when linking a worker. To change it later, open **Cluster ? Details ? Rename server**. Leave the field blank to restore the recorded hostname. Renaming works offline and changes only the shared Rackpilot display name. The system hostname, SSH address and model storage selection stay unchanged.

## Teach a chat assistant

Update the controller and workers first. In **Cluster**, select idle workers and choose **Train model** or **Train together** → **Chat assistant**. Start with an instruction-tuned base that fits your hardware. The suggested Qwen/Qwen2.5-1.5B-Instruct is a compact starting point. Use a larger supported Instruct model if resources permit. Each worker needs RAM for the full base. This path uses your examples directly without calling an example-generation provider.

Paste independent pairs with `User:` and `Assistant:` on separate lines, or import UTF-8 JSONL with one conversation per line, up to 3 MB. Include an optional system message followed by alternating user and assistant turns (up to 16 pairs). For example

```jsonl
{"messages":[{"role":"user","content":"Can I change my pickup time?"},{"role":"assistant","content":"Yes. Which day did you book?"},{"role":"user","content":"Friday."},{"role":"assistant","content":"Open Friday’s booking, choose Change time, then select an available slot."}]}
```

Each step trains one reply including its end token. Earlier turns provide context using the same prompt formatting as hosted chat. Keep the formatted conversation within 512 tokens (less for smaller contexts or very wide distributed models). Oversized examples stop the run. Each pass shuffles all replies. Start with one pass and compare **Chat → Installed models** against the original base on questions you kept out of training. Check accuracy, follow-up questions and cases where the assistant should admit uncertainty. Add reviewed examples for recurring mistakes. Repeating a small dataset can cause memorization.

**Models → Generate & train** also uses reply-only training when a base is selected. Generated examples can contain mistakes. Prefer curated conversations for factual work.

## Model cards and GGUF exports

Open **Models** in live mode. **Storage** selects the paired worker that holds base models and LoRA exports. **Download model** takes a Hugging Face owner/model ID. Workers borrow the pinned base as needed. The page lists this library and saved cards. It does not scan or migrate other caches.

1. Choose **New model** to save a named draft, or **Edit .md** on a downloaded model. Describe the audience, behavior and tone and include sample requests and ideal replies. **Download .md** saves a copy. Card metadata and Markdown are shared with model readers and kept in the controller profile.
2. Configure an OpenAI-compatible Chat Completions provider in **User settings**. **Train & export** requires both model management and training permissions. Choose idle workers and optionally enter a step count. On a new card, leave the base blank to train a small randomly initialized byte-level Llama Transformer. It trains in floating point and exports 4-bit Q4_0 GGUF directly on the training workers. Download it from the card while a worker holding the file is reachable. This experimental model has about 400,000 parameters and a 512-token context. Expect limited text completion quality. Choose **Run & chat** on the finished card and select one updated worker, or use llama.cpp. Chat reads only Rackpilot scratch GGUF exports. It also supports saved byte GRU runs. Scratch training needs updated workers with PyTorch (including RMSNorm) and NumPy. It needs no model server or external converter. Leave steps blank for an assistant recommendation (up to 500 scratch or 100 LoRA steps). If missing or invalid, Rackpilot estimates scratch steps from corpus size or uses 20 LoRA steps. Explicit values from 1 to 500,000 override this. **Generate & train** sends the saved brief to that provider for a small synthetic training corpus. Check provider terms, fees and data sensitivity. The provider receives the brief and generates examples. With a supported unquantized base selected, Rackpilot fine-tunes a fresh LoRA adapter locally. Results depend on the examples and base model. Review the output before using it.
3. Check training in **Workloads**. For base-model runs, the storage worker merges the adapter into the pinned base and builds F16, Q4_K_M and Q8_0 files in the Model weights folder under rackpilot-exports/<run-id>. Download them from the card. **Run & chat** loads the trained adapter with its pinned safetensors base, even if GGUF conversion failed. Find completed runs in **Chat** by choosing **Installed models**. Edit the model name on its card to rename it in Chat, the installed library and future downloads. Keep a worker holding the training output reachable. Training files remain on compute workers. Keep them available for **Retry export** if conversion fails. After training, use **Fine-tune** on that card. Add a brief with **Edit .md** first for runs started in Cluster. Fine-tuning continues from the saved scratch checkpoint or LoRA weights and pinned base revision. Keep the training workers reachable. Create a new card to start over or switch bases. A successful run replaces the installed version and leaves earlier files on disk.

### Storage server prerequisites for base-model exports

Update the worker program separately. Install a trusted llama.cpp checkout on the storage worker under /opt/llama.cpp or set RACK_LLAMA_CPP in the service environment to its absolute directory. Provide convert_hf_to_gguf.py with its Python dependencies in the worker interpreter and a matching llama-quantize binary on PATH or in build/bin. For containers these must be accessible inside the container. The Rackpilot updater does not install these tools. Allow CPU RAM for the full base and disk space for the base, merged weights, and three exports. Conversion uses the storage worker even when it was not selected for training.

## Server model library

In **Models**, users with model management permission can choose **Delete cache** to remove all cached revisions from the displayed storage server. **Delete card** removes a draft. **Delete model** permanently removes a trained card, its recorded versions, training text, checkpoints, weights, adapters and GGUF exports on the workers. Unload the model and connect the workers and drives first. Update older workers before deleting. If cleanup is interrupted, reconnect them and retry deletion. Shared base caches, chat history, original input files and copies downloaded outside Rackpilot are kept. Files from older installations without recorded locations may need manual cleanup.

Use **Update all workers** to install the model library on existing workers. Open the box icon on a server card or choose **… → Models**. The list covers Hugging Face repositories in that worker's current Model weights cache. Each size counts regular files in the repository directory including shared blobs once, skipping symlinks. Incomplete downloads and older revisions can take up space. The totals exclude training outputs, chat, temporary files, unrelated directories and external model managers.

Search the Hub or enter an owner/model ID. **Download** fetches a pinned revision on the configured model storage server or the selected worker when sharing is off. The downloading server needs Hub access, enough free space and its own credentials for gated models. Progress shows completed files and bytes. Close and reopen the panel to check progress. Only one job can run per worker.

**Run & chat** uses the selected cached revision on this worker, with optional CPU fallback. Use Chat for distributed hosting and trained adapters. **Delete** asks before removing every cached revision of that repository on the selected idle worker. It leaves other workers and training outputs untouched. Stop external processes using the same cache yourself before deletion. Shared network folders can affect other machines. Models may need downloading again for later recovery.

## Server details and storage

Open the three-dot button on a node card. Overview, Hardware and Network show readings available to the agent. Storage lists mounted filesystems and their free space. The worker needs write access to the chosen subfolder. If a drive root is protected, select an existing writable folder beneath it.

- Worker **Storage** controls Hugging Face model weights, dataset cache, temporary files and custom job output. Custom scripts can use RACK_MODELS, RACK_DATA, RACK_CACHE and RACK_OUTPUT. The output setting requires the script to write there.
- Choices apply to new jobs. Each category uses one folder. Existing files stay in place and a new model cache may need to download weights again. Chat searches previous export folders for compatible adapters. Reconnect a missing drive before resuming work.
- Use **Update all workers** while nodes are idle. On legacy Docker installations the container sees its worker directory and explicitly shared folders. Before installation, create a writable rackpilot subdirectory on each desired mounted volume directly beneath /mnt or /media. Use letters, digits, underscores, periods or hyphens for mount names. For example, /mnt/ssd/rackpilot appears as /mnt/ssd inside the container. For an SSH-linked managed Docker worker, open Storage → Scan host drives. Enter the original SSH password, choose a mounted data filesystem, then re-enter the password and confirm Share drive. This creates or reuses a worker-owned rackpilot folder, replaces the idle container using the existing image and mounts, and checks startup. Changes outside mounted folders in the container are discarded. Select the new drive for each purpose and save. For manual workers rerun installation to add a share. Mount and share drive mounts an existing ext3, ext4 or XFS data filesystem read-write and saves its UUID in /etc/fstab for future boots. Rackpilot does not partition or format disks. Mount the drives before Docker starts. Hardware readings inside containers may be limited.

## Update paired workers

In the live dashboard, click **Update all workers**. The dashboard sends its packaged Rackpilot worker over the existing authenticated SSH connection to up to three computers at a time. No inbound port on the dashboard or external download is required. The first upgrade uses the older worker's job runner and may take longer. Keep the dashboard process running until results appear.

- **Current** means the worker already matches this dashboard. **Updated** means the worker reconnected with the expected version after restart.
- **Busy** and **Offline** workers are skipped. Close terminal sessions, wait for jobs to finish or reconnect the machine, then click again.
- **Restart required** means an older Docker worker staged the release but did not exit. For SSH-installed workers, click **Restart worker** and supply the original administrator login password once. Rackpilot checks the pinned SSH host and managed container before restarting it. The password is never stored. For direct workers, restart the managed container on the host and check updates again. New managed workers exit via a private process channel so the service manager can restart them.
- **Failed** means the dashboard could not verify the update. Check the details, worker logs and write access to the launcher. The legacy job runner also needs Node on PATH and accessible storage folders.
- The updater recognizes Rackpilot's Linux systemd, OpenRC and legacy Alpine Docker launchers and manual node join-cluster.js or join-cluster.cjs on Windows and Linux. Custom launchers may require manual maintenance. The update replaces the worker program, including bundled Node modules and Python scripts. Pairing, storage configuration, models and the installed Node, Python, PyTorch and GPU driver environments are retained. Host service changes and new container mounts still require host setup.
- For development, run node bundle.js followed by node linux-command.js after worker changes to rebuild the version, update payload and standalone installer together.

## Shared model storage

Update participating workers first. Open the chosen server’s **Models** tab, enable **Use this server for all model downloads** and save. The **Model weights** location in Storage determines its library drive. Saving this choice on a different server switches the source. Uncheck it on the current server to return to independent downloads.

New dashboard downloads and missing Hugging Face base models for chat and fine-tuning use this server. Existing caches stay where they are. Each worker’s Models tab lists local and shared entries. Manage shared deletions on the storage server. The storage server must be reachable at job startup and redistribution. Model transfers use the existing SSH connections and stream through controller memory. Each compute worker needs disk space for the full revision.

By default each borrowed copy is removed when its worker process exits, including after unload, cancellation or redistribution. Enable **Keep local copies after training or chat** on a compute server before starting a job to retain new copies in its model cache. Changing this setting does not delete previously retained models. A hard worker crash may leave temporary folders. Training data, checkpoints and adapters remain on participating workers.
