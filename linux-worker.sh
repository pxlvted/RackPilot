#!/bin/sh
set -eu
umask 077
. /etc/os-release
case "$ID" in
 ubuntu|debian|linuxmint|mint) mode=systemd ;;
 alpine) mode=alpine ;;
 *) echo "Unsupported Linux distribution: $ID" >&2; exit 1 ;;
esac
case "$(uname -m)" in
 x86_64) target=linux-x64; digest=dde10a3a9dc4b3a942ecd0aef322dd9ed3ad869eebe7988cfba8101efd6ea937 ;;
 aarch64|arm64) target=linux-arm64; digest=b6f6681e3560e4d61ffbcd6686e25640624276f4b6b28015647bbeee0fb9a5a8 ;;
 *) echo 'Rackpilot requires x86-64 or ARM64.' >&2; exit 1 ;;
esac
admin(){
 if [ "$(id -u)" = 0 ]; then "$@"
 elif command -v sudo >/dev/null; then sudo "$@"
 elif command -v doas >/dev/null; then doas "$@"
 else echo 'Run as root or use an account with sudo or doas.' >&2; exit 1; fi
}
echo "Preparing Rackpilot for $PRETTY_NAME ($target)"
if [ "$mode" = alpine ]; then
 [ -d /run/openrc ] && command -v supervise-daemon >/dev/null || { echo 'Boot with OpenRC to install the native worker.' >&2; exit 1; }
 admin apk add --no-cache 'nodejs>=24' npm python3 ca-certificates
 /usr/bin/node -e 'if(Number(process.versions.node.split(".")[0])<24)process.exit(1)'
else
 [ -d /run/systemd/system ] || { echo 'Boot with systemd to install the native worker.' >&2; exit 1; }
 admin apt-get update
 admin apt-get install -y --no-install-recommends ca-certificates curl tar gzip libgomp1
fi

# Root installs use a dedicated unprivileged service account.
if [ "$(id -u)" = 0 ]; then
 user=rackpilot
 if ! id "$user" >/dev/null 2>&1; then
  if [ "$mode" = alpine ]; then adduser -D -h /home/rackpilot -s /bin/sh "$user"
  else useradd --create-home --shell /bin/sh "$user"; fi
 fi
 home=$(awk -F: -v u="$user" '$1==u {print $6}' /etc/passwd)
else
 user=$(id -un)
 home=$HOME
fi
case "$user" in ''|*[!a-zA-Z0-9_.-]*) echo 'Unsupported account name'; exit 1;; esac
case "$home" in ''|/|*[!a-zA-Z0-9_./-]*) echo 'Use a local home directory without spaces'; exit 1;; esac
uid=$(id -u "$user")
[ "$uid" != 0 ] || exit 1
root="$home/.rackpilot"
asworker(){
 if [ "$(id -u)" = "$uid" ]; then "$@"
 elif [ "$mode" = alpine ]; then su -s /bin/sh "$user" -c 'exec sh -s'
 else runuser -u "$user" -- "$@"; fi
}
if [ "$mode" = systemd ]; then
 if [ "$(id -u)" != 0 ] && systemctl --user is-active --quiet rackpilot-worker.service; then
  systemctl --user disable --now rackpilot-worker.service
 fi
 if systemctl is-active --quiet rackpilot-worker.service; then admin systemctl stop rackpilot-worker.service; fi
else
 service=/etc/init.d/rackpilot-worker
 if [ -e "$service" ]; then
  grep -Fxq "command_user=\"$user\"" "$service" && grep -Fxq "directory=\"$root\"" "$service" || { echo 'OpenRC service name already in use'; exit 1; }
 fi
 legacy=
 if command -v docker >/dev/null; then
  containers=$(admin docker container ls -a --format '{{.Names}}') || { echo 'Cannot check for an existing Docker worker.' >&2; exit 1; }
  if printf '%s\n' "$containers" | grep -Fxq rackpilot-worker; then
   [ "$(admin docker inspect -f '{{index .Config.Labels "org.rackpilot.worker"}}' rackpilot-worker)" = "$uid" ] &&
   [ "$(admin docker inspect -f '{{range .Mounts}}{{if eq .Destination "/worker"}}{{.Source}}{{end}}{{end}}' rackpilot-worker)" = "$root" ] || { echo 'Container name or profile mismatch'; exit 1; }
   legacy=yes
  fi
 fi
 if [ -n "$legacy" ]; then
  asworker sh -s <<'CHECK_AI'
set -eu
cd "$HOME/.rackpilot"
python=/usr/bin/python3
if [ -e native-ai/bin/python ]; then python=./native-ai/bin/python; fi
"$python" -c 'import torch,numpy,accelerate,sentencepiece,safetensors; from transformers import AutoTokenizer,LlamaForCausalLM' || {
 echo 'Prepare native Alpine AI dependencies in ~/.rackpilot/native-ai before migrating. Existing container unchanged.' >&2
 exit 1
}
CHECK_AI
  admin docker update --restart=no rackpilot-worker
  admin docker stop rackpilot-worker
 fi
 if [ -e "$service" ] && admin rc-service rackpilot-worker status >/dev/null 2>&1; then admin rc-service rackpilot-worker stop; fi
fi
asworker sh -s <<'WORKER_FILES'
set -eu
umask 077
mkdir -p "$HOME/.rackpilot"
cd "$HOME/.rackpilot"
chmod 700 .
rm -f agent-status
__WORKER_FILES__
WORKER_FILES

if [ "$mode" = systemd ]; then
 asworker sh -s -- "$root" "$target" "$digest" <<'NATIVE'
set -eu
umask 077
cd "$1"
archive="node-v24.24.0-$2"
curl -fLsS "https://nodejs.org/dist/v24.24.0/$archive.tar.gz" -o node.tar.gz
printf '%s  node.tar.gz\n' "$3" | sha256sum -c -
tar -xzf node.tar.gz "$archive/bin/node" "$archive/lib/node_modules/npm"
rm -f node.tar.gz
ln -sfn "$archive/bin/node" node
export PATH="$PWD:$PATH"
node "$archive/lib/node_modules/npm/bin/npm-cli.js" ci --omit=dev --omit=optional --ignore-scripts --no-fund --no-audit
node setup-ai.cjs
NATIVE
 admin tee /etc/systemd/system/rackpilot-worker.service >/dev/null <<UNIT
[Unit]
Description=Rackpilot AI worker
After=network-online.target
Wants=network-online.target
[Service]
User=$user
WorkingDirectory=$root
Environment=HOME=$home
ExecStart=$root/node $root/start-agent.cjs
Restart=on-failure
RestartSec=10
UMask=0077
NoNewPrivileges=true
[Install]
WantedBy=multi-user.target
UNIT
 admin systemctl daemon-reload
 admin systemctl enable --now rackpilot-worker.service
else
 asworker sh -s <<'ALPINE'
set -eu
umask 077
cd "$HOME/.rackpilot"
npm ci --omit=dev --omit=optional --ignore-scripts --no-audit --no-fund
/usr/bin/node setup-ai.cjs --alpine
ALPINE
 admin tee "$service" >/dev/null <<OPENRC
#!/sbin/openrc-run
description="Rackpilot AI worker"
supervisor=supervise-daemon
command=/usr/bin/node
command_user="$user"
directory="$root"
command_args="$root/start-agent.cjs"
export HOME="$home"
export HF_HOME="$root/.cache/huggingface"
respawn_delay=10
respawn_max=0
umask 077
depend() {
 need localmount
 use net
}
OPENRC
 admin chmod 755 "$service"
 admin rc-update add rackpilot-worker default
 admin rc-service rackpilot-worker start
fi
i=0
while [ "$i" -lt 60 ]; do
 if [ -s "$root/agent-status" ]; then
  if [ "$mode" = alpine ] && [ -n "$legacy" ]; then
   admin docker rename rackpilot-worker "rackpilot-retired-$(date +%s)"
   echo 'Previous container stopped. Review storage drive selections before starting jobs.'
  fi
  echo "Rackpilot worker started. Startup enabled. Worker data: $root"
  sed 's/^"//;s/"$//;s/\\n/\
/g' "$root/agent-status"
  echo
  exit 0
 fi
 i=$((i+1))
 sleep 1
done
echo 'No worker status. Check port 7822 and the service logs.' >&2
exit 1
