#!/bin/sh
# Run in a disposable test container with the one-command installer on stdin.
set -eu
mkdir -p /tmp/check-bin /run/systemd/system
export PATH="/tmp/check-bin:$PATH"
case "${1:-}" in
 mint) printf 'ID=linuxmint\nPRETTY_NAME="Mint branch fixture"\n' > /etc/os-release ;;
esac
cat >/tmp/check-bin/systemctl <<'STUB'
#!/bin/sh
case "$1" in
 is-active) exit 3 ;;
 daemon-reload) exit 0 ;;
 enable)
  grep -q '^User=rackpilot$' /etc/systemd/system/rackpilot-worker.service || exit 9
  if [ -f /tmp/mock ]; then
   echo '"native fixture ready"' >/home/rackpilot/.rackpilot/agent-status
  else
   cd /home/rackpilot/.rackpilot
   runuser -u rackpilot -- env BIND=127.0.0.1 ./node start-agent.cjs >/tmp/worker.log 2>&1 &
  fi ;;
 *) exit 2 ;;
esac
STUB
chmod +x /tmp/check-bin/systemctl
if [ "$1" != full ]; then
 touch /tmp/mock
 if [ "$1" = alpine ]; then
  mkdir -p /run/openrc /etc/init.d
  for tool in supervise-daemon npm; do
   printf '#!/bin/sh\nexit 0\n' >"/tmp/check-bin/$tool"
   chmod +x "/tmp/check-bin/$tool"
  done
  test ! -e /usr/bin/node
  ln -s /tmp/check-bin/npm /usr/bin/node
 fi
 for tool in apk rc-update rc-service apt-get docker; do
  cat >"/tmp/check-bin/$tool" <<'STUB'
#!/bin/sh
echo "$0 $*" >>/tmp/steps
case "$*" in
 "container ls "*) exit 0 ;;
 "rackpilot-worker start") echo '"alpine fixture ready"' > /home/rackpilot/.rackpilot/agent-status ;;
esac
STUB
  chmod +x "/tmp/check-bin/$tool"
 done
 if [ "$1" != alpine ]; then
  printf '#!/bin/sh\ncat >/dev/null\n' >/tmp/check-bin/runuser
  chmod +x /tmp/check-bin/runuser
  mkdir -p /home/rackpilot/.rackpilot
 fi
fi
sh -s >/tmp/result
if [ "$1" = full ]; then
 grep -q '127.0.0.1:7822/' /tmp/result || { cat /tmp/worker.log; exit 1; }
 echo 'Pairing key generated on loopback.'
elif [ "$1" = alpine ]; then
 test -s /home/rackpilot/.rackpilot/agent.js
 grep -q 'rc-update add rackpilot-worker default' /tmp/steps
 grep -Fxq 'command_user="rackpilot"' /etc/init.d/rackpilot-worker
 grep -Fxq 'supervisor=supervise-daemon' /etc/init.d/rackpilot-worker
 ! grep -Eq 'docker (run|build)' /tmp/steps
 grep -q 'alpine fixture ready' /tmp/result
else
 grep -q 'native fixture ready' /tmp/result
fi
echo "$1 passed"
