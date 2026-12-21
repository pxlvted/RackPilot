#!/bin/sh
# Run the actual Alpine worker image in isolation. No Docker socket or host data in the container.
set -eu
image=$(tr -d '\r' < linux-worker.sh | sed -n '/^FROM node:/,/^DOCKER$/p' | sed '$d' | docker build -q -)
sed -n "/^sh .*<<'RACKPILOT_INSTALL'/,/^RACKPILOT_INSTALL$/p" Rackpilot-Linux.txt |
 sed '1d;$d' | base64 -d | gzip -dc |
 sed -n '/^cat > package.json /,/^WORKER_FILES$/p' | sed '$d' |
 docker run --rm -i --user 1000:1000 --cap-drop ALL --security-opt no-new-privileges --env HOME=/home/node --env BIND=127.0.0.1 --workdir /home/node "$image" sh -ec '
  sh -es
  npm ci --omit=dev --omit=optional --ignore-scripts --no-audit --no-fund
  node setup-ai.cjs
  node start-agent.cjs &
  worker=$!
  sleep 5
  grep -q "127.0.0.1:7822/" agent-status
  kill "$worker"
  echo "Alpine worker image generated pairing key on loopback."
 '
