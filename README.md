# Rackpilot

## Demo sandbox

Choose **Try demo** in the dashboard, or open the standalone GitHub Pages build. Both use the same browser simulator. Changes are stored in this browser under a demo-only key. Use fictitious data only. A countdown shows the time remaining until the next UTC hour, when the original fleet, preferences and demo data are restored. Background tabs check again on return. Reset manually whenever you like.

- Use **Scenario lab** to adjust CPU, memory, disk, GPU, temperature, traffic and availability on one server or the entire fleet. Inject outages, failed jobs, service failures and SMART warnings. Select **Recover server** to restore healthy readings.
- Add up to 100 simulated servers. Freeze readings or advance the simulated clock by 15 minutes to exercise jobs and schedules. Time skips do not change the hourly reset.
- Try **Operations**, worker updates, job logs, alerts, file management, the terminal and Assistant. Terminal commands are interpreted by a limited simulator. Type `help` to see examples. Assistant answers are generated from demo readings. Uploaded sample files are limited to 1 MiB each and browser storage limits apply. No live SSH, external AI or notification requests are made.

### Publish the demo

In the repository's **Settings ? Pages**, select **GitHub Actions** as the deployment source. The workflow in `.github/workflows/demo-pages.yml` builds, checks and publishes the demo on pushes to `main` or a manual run. Only the generated `.demo-site/` directory is uploaded. No controller or worker setup is required. Resetting happens in the browser with no hourly rebuilds or Git rollbacks.

Run `npm run build:demo` followed by `node tests/test-demo.js` from the project root to check the standalone site. The browser check uses Edge on Windows and Chrome on Linux. It serves the output on a temporary loopback port under a repository subpath and verifies hourly reset and network isolation.

## Project layout

Run commands from the project root. Start the controller with `npm start` or `Start-Dashboard.cmd`. Use `npm run agent` to start the worker from source.

| Folder | Contents |
| --- | --- |
| [controller/](controller/) | Dashboard server, accounts, Assistant, SSH and update coordination |
| [public/](public/) | Login and dashboard HTML, browser scripts in `js/` and styles in `css/` |
| [worker/](worker/) | Worker runtime, shared profile and bandwidth helpers, update code and generated version |
| [scripts/](scripts/) | Build tools, shared worker file list and Linux setup templates |
| [dist/](dist/) | Generated [worker bundle](dist/join-cluster.js) and Linux installer in [HTML](dist/Rackpilot-Linux.html) and [plain text](dist/Rackpilot-Linux.txt) |
| [tests/](tests/) | Automated checks and fixtures. Run `npm test` for the SSH installation and tunnel tests. Run `tests/test-linux.sh` only in a disposable container. |
| [docs/screenshots/](docs/screenshots/) | Dashboard previews |

The Windows launchers and supervisor stay at the root so existing startup shortcuts keep working. For direct development launches use `node controller/dashboard.js` or `node dist/join-cluster.js`. Keep worker package inputs in `scripts/worker-files.json`. Building locally does not deploy updates.

## Getting started

Use Node.js 24 or newer. Run `npm install` once and `npm start` to launch the dashboard. Keep the console open. Complete setup at http://127.0.0.1:3080 or a printed LAN or Tailscale address. The default profile automatically prints HTTP links for private Wi-Fi and Ethernet interfaces and Tailscale on port 3080. LAN clients must be on the corresponding subnet. Tailscale clients must use their Tailscale IPv4 address. Set RACK_NETWORK=0 for local access only.

Rackpilot prints HTTP addresses at startup and does not manage TLS certificates. Restart after interface changes. Network selection is in `controller/dashboard-network.js`. HTTP carries passwords, cookies and terminal traffic in cleartext. Keep port 3080 private and restrict inbound traffic to Caddy where possible.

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

Use **Accounts** to create a user or select an existing user to change permissions, reset their password or disable access. All accounts see cluster status, job names, hardware, network and volume details. Grants apply across the cluster. Custom jobs run as the worker service account. **Host SSH** grants full shell access as the linked SSH login on every host, potentially root. Administrators already have this access. Explicitly grant Host SSH to trusted members who need it. Legacy worker terminal permissions do not grant host access. Saving an account signs out its sessions and closes its terminal. Running jobs continue.

Sessions expire after 12 hours or a controller restart. Use **Sign out** before leaving a shared browser. Local processes and other services on the loopback host must be trusted. Dashboard login does not isolate OS users or protect an unlocked session.

API clients must POST JSON with the exact dashboard Origin, sign in with `auth:login` using `name` and `password`, and retain the session cookie. Existing anonymous dashboard test clients need authentication. Run `node tests/test-accounts.js` for an isolated Edge test.

## Server monitoring and jobs

**Servers** opens the inventory. The fleet health chart counts online servers with no active warning as healthy. Click a category to filter the list. Refresh runs every six seconds by default while the tab is visible. The interval menu offers 6, 15, 30 and 60 seconds. Table rows and cards show uptime and utilization for CPU, RAM and the first reported filesystem. Open Details for hardware, network interfaces and mounted volumes. Use Try demo to explore simulated servers.

Press **Ctrl+K** or **Cmd+K** to open a page, find a server or open SSH. Press **/** to focus the current search. Star important servers and filter by status or sort by usage. The list shows 36 servers per page. Click a column heading to sort and click again to reverse it. Compact rows hide addresses in list view.

Select two to four servers and choose **Compare** to see current readings, peak usage, available memory and job names side by side. Selections can span pages. **Save group** stores a named selection. Choose it in **All servers** or use the pencil to edit or delete it. Groups filter the inventory only. Fleet health, charts, jobs and worker updates retain their usual scope. Group names, membership, stars, refresh interval, density and alert thresholds are stored in this browser for the signed-in account. Demo groups are separate from live groups.

**Resource usage** keeps up to ten minutes of samples in the current tab. Choose an individual server or use the combined view. Disk is the average of reporting hosts' first filesystems. Inspect readings with the pointer or the arrow keys. Delayed hosts have no current readings. Adjust warning percentages in **Needs attention**. Select the count to see every affected host.

**Events** shows up to 200 observed availability, resource and job changes. Hidden tabs can miss changes. Reloading or switching modes clears the session history. Export filtered events or download a status snapshot as JSON. These files can include private server names and addresses. The log viewer lets you filter lines, pause display updates and download recent raw output. Keep exported files private.

Run `node tests/test-console-ui.js` with Edge installed to exercise these controls against an isolated controller and a simulated fleet.

Choose Run job on an idle server to run a preset or custom shell command. Jobs run under the worker service account. Use RACK_DATA, RACK_CACHE and RACK_OUTPUT for the folders configured under Details > Storage. Jobs shows the last command per server and its recent output. Use Terminal for interactive host administration.

Before switching from an older version, finish or stop any training, hosting and model transfers. The server dashboard leaves existing files in place and does not resume those tasks.

## Server assistant

Open **Assistant** for a local report or an AI conversation. **Local health report** summarizes the latest browser readings, even in demo mode. No provider is needed. Demo mode cannot send messages to a provider.

For AI chat, an administrator opens **Provider settings** and enters a trusted Chat Completions base URL, model ID and optional key. This is a new shared configuration. Grant the assistant permission in **Accounts** to let another user make requests billed to that provider. Only administrators can change the provider. The controller stores the key and conversations in plain text in its profile. Protect backups and use HTTPS for remote endpoints.

**Server context** defaults to no telemetry. Select a server or a fleet summary to share readings. Fleet summaries include up to 48 hosts with alerts prioritized. You can include up to 12 recent events. **Preview data** holds the displayed snapshot for your next message. The provider also receives your question and up to eight previous exchanges. Start a new conversation to reset context. Never enter passwords or secrets.

Conversations are separate by account, endpoint and model. The controller retains the latest 30 conversations with up to 30 exchanges each. Previous assistant data is not imported. Shell suggestions can be opened as an editable draft by users with job permission. Choose a specific idle server, verify every command and use **Start job** to run it. There is no automatic execution or log forwarding.

Run `node tests/test-advisor.js` for an isolated browser test with a local provider fixture.

## Add a Linux computer

### SSH setup

Open **Add server → Install and link via SSH**. Enter a reachable IPv4 or IPv6 address (public or private), existing SSH port (usually 22), username and password. Compare the displayed SHA256 host fingerprint with the server's host key from a trusted console before confirming. Setup requires SSH password login and root, sudo using that same password, or passwordless doas. Interactive MFA and separate sudo passwords are unsupported. SSH is the only way to link new servers. The controller rejects direct invitation pairing.

Keep the dashboard process running. After verification the controller stores the password encrypted for host SSH. On Windows this uses DPAPI under the current Windows account. On other systems AES-GCM uses a private key in the same profile, so anyone with a full profile backup can decrypt the stored credentials. Protect that profile and its backups. Use localhost or HTTPS when entering passwords. Removing a server deletes its saved host credential. The installer runs with administrator privileges, creates or uses the rackpilot service account and downloads the worker dependencies. The worker binds to 127.0.0.1:7822. The terminal connects directly to the verified host and port as the SSH login. Storage, jobs and updates use the restricted tunnel to the worker. No worker firewall rule is required. SSH setup installs netcat-openbsd and adds a restricted key tagged rackpilot-worker-tunnel in the login account's ~/.ssh/authorized_keys. OpenSSH must accept public keys and forced commands for this account. The key only connects to the local worker. The controller verifies both the SSH host and worker identity. Back up the controller's ssh-tunnel key with its profile. To revoke the tunnel, remove the tagged entry on the server. Removing the dashboard card alone keeps the remote setup intact.

For existing SSH links without a saved password, choose **Terminal > Save login**. Use the key button there to replace a changed password. The controller verifies it against the pinned host before saving. For older direct connections, use Reinstall and relink while idle to switch to SSH management. Confirm the worker is online through the SSH port before retiring any old firewall rules. Reopen SSH setup to check progress. Use Update all workers for later program upgrades.

### Transfer an existing Linux worker

In **Add server → Install and link via SSH**, enter the Linux administrator login and select **Reinstall and relink an existing worker**. Verify the SSH host fingerprint and confirm the transfer. Finish jobs first. Reinstallation stops the managed service and may interrupt jobs, terminals and storage access. An installation failure can leave the service stopped. Check the logs before retrying.

This supports Rackpilot-managed systemd, Alpine OpenRC and legacy Alpine Docker installs. The installer reuses the service profile, then replaces the saved controller public key. It keeps the worker host key and storage folders. The old dashboard loses worker access but retains its node entry and local catalog. Transferring a worker does not migrate a dashboard catalog, jobs or history. Keep the entered SSH port accessible. If verification fails after installation, correct connectivity and retry with the same checkbox.

### Supported Linux setups

Ubuntu, Debian and Mint use systemd. Alpine uses native OpenRC. The installer needs access to OS packages, Node.js and npm. Install any tools your custom commands need on the server.

To migrate a managed Alpine container, back up the profile and record storage selections. Leave Docker running for detection, finish jobs, then use **Reinstall and relink** via SSH. **Update all workers** only updates code. Setup checks the old label and profile mount before stopping the old container. It disables the container restart policy and renames the stopped container after native startup. Both installations share files, so never start them together. Recheck storage paths before resuming jobs.

Standalone installers remain available for maintenance. They cannot link a server using a printed invitation.



## Server names

Enter an optional **Server name** when linking a worker. To change it later, open **Overview > Details > Rename server**. Leave the field blank to restore the recorded hostname. Renaming works offline and changes only the shared Rackpilot display name. The system hostname, SSH address and storage settings stay unchanged.

## Update paired workers

In the live dashboard, click **Update all workers**. The dashboard sends its packaged Rackpilot worker over the existing authenticated SSH connection to up to three computers at a time. No inbound port on the dashboard or external download is required. The first upgrade uses the older worker's job runner and may take longer. Keep the dashboard process running until results appear.

- **Current** means the worker already matches this dashboard. **Updated** means the worker reconnected with the expected version after restart.
- **Busy** and **Offline** workers are skipped. Close terminal sessions, wait for jobs to finish or reconnect the machine, then click again.
- **Restart required** means an older Docker worker staged the release but did not exit. For SSH-installed workers, click **Restart worker** and supply the original administrator login password once. Rackpilot checks the pinned SSH host and managed container before restarting it. The password is never stored. For direct workers, restart the managed container on the host and check updates again. New managed workers exit via a private process channel so the service manager can restart them.
- **Failed** means the dashboard could not verify the update. Check the details, worker logs and write access to the launcher. The legacy job runner also needs Node on PATH and accessible storage folders.
- The updater recognizes Rackpilot's Linux systemd, OpenRC and legacy Alpine Docker launchers and manual node join-cluster.js or join-cluster.cjs on Windows and Linux. Custom launchers may require manual maintenance. The update replaces the worker program, including bundled Node modules. Pairing, storage configuration and installed runtimes are retained. Host service changes and new container mounts still require host setup.
- For development, run `npm run build` after worker changes to rebuild the version, update payload and standalone installer together.

## Operations

Sign in as an administrator and open **Operations** in the live fleet toolbar. Pick a server in the header. Demo mode uses a simulated copy of this workspace. The controller collects readings while the dashboard is closed. No worker upgrade is needed for these tools.

- **Overview** shows fleet averages and totals. Drag, resize or hide widgets and save named layouts in this browser. Manage comma-separated tags under **Power & SMART** and use the group selector on Overview or Map.
- **History** compares two servers over one hour to 90 days. SQLite stores one sample per minute in the controller profile. Long windows display bucket averages. Missing sensor readings and delayed probes can leave gaps. Disk usage comes from the worker's first filesystem and GPU readings use the busiest or hottest GPU. Network rates are the highest interface rates reported by each worker.
- **Map** shows controller links, health, recent host traffic and jobs. Choose a server for history or request running services through SSH. This represents Rackpilot connections and does not discover physical switches or network routes.
- **Alerts** controls thresholds, external delivery tests, manual maintenance, energy tariff and daily reporting. Offline and resource alerts resolve when fresh readings recover. Maintenance suppresses outbound transitions and scheduled commands. Review active alerts before ending maintenance.
- **Power & SMART** uses configured idle and peak wattage to estimate power from CPU utilization. Energy sums one minute per recorded sample. Cost uses your configured price per kWh in your own currency. Wake-on-LAN requires a configured MAC address, supported hardware and a reachable local broadcast domain. Sending a packet does not confirm power-on. SMART requires smartmontools and device access. Hourly checks are optional.
- **Services**, **Docker**, **Files** and **Logs** use the SSH login saved through Terminal. They inherit its permissions. There is no automatic privilege elevation. Services and logs require systemd and journalctl. Docker needs the CLI, daemon access and the Compose plugin for deployments. Deploy uses an existing remote Compose file. Review it before deployment.
- **Files** uses SFTP. Browse up to 2,000 entries per directory. Transfer, copy between hosts or edit UTF-8 files up to 2 MiB each. Copy uses controller memory. Save replaces a regular file through the OpenSSH rename extension after a size and modification-time check. Replacement can change metadata such as ownership, ACLs and hard links. Keep backups. Compression runs tar on the host.
- **Logs** fetches up to 60 recent journal entries per selected host, subject to the SSH output cap of 12,000 characters per command. Live tail polls every ten seconds while open. Search and filter up to 1,000 combined entries. Review for secrets before choosing AI diagnosis.
- **Automation** stores command snippets, timed commands, maintenance windows and alert-triggered recovery. Supply an existing backup or update script as the command. The first run uses the browser's local date and time. Intervals are in minutes. The controller checks every 15 seconds and runs overdue tasks once on return. Recovery can repeat while an alert persists. Use idempotent commands and allow enough time between retries. SSH tasks can time out after ten minutes and a remote process may continue. Review results in Audit. Remove schedules to stop future runs.
- **Reports** sends server names, current telemetry, active alerts and daily aggregates to the configured Assistant provider. Daily reporting defaults to off. Use 0–23 for the controller-local hour or −1 to disable it. The latest 14 reports stay in the controller profile. Provider fees may apply.
- **Audit** displays the newest 300 events. The controller retains 90 days of samples and events in `operations.sqlite`. These include account names, operation names, targets, scheduler labels and outcomes. Command contents and terminal keystrokes are excluded. Scheduled commands, snippets, settings and generated reports are stored in `operations.json`. Keep secrets out of commands and job names. Protect the profile and include it in backups.

### Optional notification delivery

Set the desired environment variables on the controller before launching Rackpilot. Leave them unset for dashboard-only alerts. Use **Alerts → Test delivery** to send a test message. Delivery uses HTTPS and includes server names and the alert condition. Check Audit for failures.

| Channel | Environment variables |
| --- | --- |
| Generic JSON webhook | `RACK_WEBHOOK` receives a POST with a `message` field |
| Discord | `RACK_DISCORD` contains the webhook URL |
| Telegram | `RACK_TELEGRAM_TOKEN` and `RACK_TELEGRAM_CHAT` |
| Email via Resend | `RACK_RESEND_KEY`, `RACK_EMAIL_FROM` and `RACK_EMAIL_TO` |

Run `node tests/test-operations.js` and `node tests/check-operations-ui.js` from the project root for isolated checks with simulated hosts and notification delivery.
