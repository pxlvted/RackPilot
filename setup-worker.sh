#!/bin/sh
set -eu
umask 077
if [ "$(id -u)" = 0 ]; then echo 'Run as a regular user with sudo access, not as root.' >&2; exit 1; fi
os=$(uname -s)
case "$os-$(uname -m)" in
 Linux-x86_64) target=linux-x64; digest=dde10a3a9dc4b3a942ecd0aef322dd9ed3ad869eebe7988cfba8101efd6ea937 ;;
 Linux-aarch64) target=linux-arm64; digest=b6f6681e3560e4d61ffbcd6686e25640624276f4b6b28015647bbeee0fb9a5a8 ;;
 Darwin-arm64) target=darwin-arm64; digest=a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14 ;;
 Darwin-x86_64) target=darwin-x64; digest=584e8ea7a28ae61bd74d550c23883026b6febf7c0def35588a0ff62128875272 ;;
 *) echo 'Unsupported OS or CPU.' >&2; exit 1 ;;
esac
root="$HOME/.rackpilot"
mkdir -p "$root"
chmod 700 "$root"
cd "$root"
if [ "$os" = Linux ]; then
 command -v systemctl >/dev/null && command -v loginctl >/dev/null || { echo 'Linux with systemd is required.'; exit 1; }
 systemctl --user stop rackpilot-worker.service 2>/dev/null || true
else
 sudo launchctl bootout system/com.rackpilot.worker 2>/dev/null || true
fi
echo 'Installing private Node.js 24...'
archive="node-v24.24.0-$target"
curl -fLsS "https://nodejs.org/dist/v24.24.0/$archive.tar.gz" -o node.tar.gz
if command -v sha256sum >/dev/null; then actual=$(sha256sum node.tar.gz); else actual=$(shasum -a 256 node.tar.gz); fi
[ "${actual%% *}" = "$digest" ] || { echo 'Node.js checksum mismatch'; exit 1; }
tar -xzf node.tar.gz "$archive/bin/node"
mv "$archive/bin/node" ./node
rm -f node.tar.gz
./node -e "require('fs').writeFileSync('setup-agent.cjs',Buffer.from(require('fs').readFileSync(0,'utf8'),'base64'))" <<'PAYLOAD'
__SETUP__
PAYLOAD
./node setup-agent.cjs
rm -f agent-status
if [ "$os" = Linux ]; then
 mkdir -p "$HOME/.config/systemd/user"
 cat > "$HOME/.config/systemd/user/rackpilot-worker.service" <<'UNIT'
[Unit]
Description=Rackpilot server agent
After=network.target
[Service]
WorkingDirectory=%h/.rackpilot
ExecStart="%h/.rackpilot/node" start-agent.cjs
Restart=on-failure
RestartSec=10
[Install]
WantedBy=default.target
UNIT
 sudo loginctl enable-linger "$(id -un)"
 systemctl --user daemon-reload
 systemctl --user enable --now rackpilot-worker.service
else
 plist=com.rackpilot.worker.plist
 ./node -e 'const esc=s=>s.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;");const d=esc(process.cwd()),u=esc(require("os").userInfo().username);console.log("<plist version=\"1.0\"><dict><key>Label</key><string>com.rackpilot.worker</string><key>UserName</key><string>"+u+"</string><key>WorkingDirectory</key><string>"+d+"</string><key>ProgramArguments</key><array><string>"+d+"/node</string><string>start-agent.cjs</string></array><key>RunAtLoad</key><true/><key>KeepAlive</key><true/></dict></plist>")' > "$plist"
 plutil -lint "$plist"
 sudo install -o root -g wheel -m 644 "$plist" "/Library/LaunchDaemons/$plist"
 sudo launchctl bootstrap system "/Library/LaunchDaemons/$plist"
fi
for i in $(seq 1 45); do
 if [ -s agent-status ]; then
  echo 'Rackpilot Worker is configured for startup. You can close this terminal.'
  ./node -e "console.log(JSON.parse(require('fs').readFileSync('agent-status','utf8')))"
  exit 0
 fi
 sleep 1
done
echo 'Worker did not report ready. Check the service and port 7822.' >&2
exit 1
