set -eu
# Only accept a mount from the current host namespace. Never take a client path.
candidates(){
 awk '{
   for(i=7;i<=NF;i++)if($i=="-")break
   if($(i+2) !~ /^\/dev\/[A-Za-z0-9_.\/-]+$/ || $6 !~ /^rw(,|$)/)next
   if($5 !~ /^\/[a-zA-Z0-9_.\/-]+$/ || $5 ~ /^\/(worker|proc|sys|dev|boot|etc|usr|bin|sbin|lib|lib64|root|home|var|tmp|opt|run)(\/|$)/)next
   print $1,$3,$5,$(i+2),$(i+1)
 }' /proc/self/mountinfo
}
inspectWorker(){
 name=rackpilot-worker
 old=$(docker inspect --type container -f '{{.Id}}' "$name")
 inspect(){ docker inspect -f "$1" "$old"; }
 uid=$(inspect '{{index .Config.Labels "org.rackpilot.worker"}}')
 case "$uid" in ''|0|*[!0-9]*) exit 43;; esac
 user=$(inspect '{{.Config.User}}')
 [ "$(echo "$user" | cut -d: -f1)" = "$uid" ] && [ "$(inspect '{{.HostConfig.NetworkMode}}')" = host ] && [ "$(inspect '{{.Config.WorkingDir}}')" = /worker ] || exit 43
 mounts='{{range .Mounts}}{{println .Source .Destination}}{{end}}'
 previous=$(inspect "$mounts")
 echo "$previous" | grep -q ' /worker$' || exit 43
}
# Look for data devices even on Alpine hosts without lsblk.
blocks(){
 for sys in /sys/class/block/*; do
  disk=$(basename "$sys")
  echo "$disk" | grep -Eq '^((sd|vd|xvd)[a-z]+[0-9]*|(nvme[0-9]+n[0-9]+|mmcblk[0-9]+)(p[0-9]+)?)$' || continue
  dev=/dev/$disk
  [ -b "$dev" ] && [ "$(cat "$sys/ro")" = 0 ] || continue
  [ -z "$(ls "$sys/holders")" ] || continue
  if [ ! -f "$sys/partition" ]; then
   [ -z "$(ls "$sys"/*/partition 2>/dev/null)" ] || continue
  fi
  number=$(cat "$sys/dev")
  if awk -v d="$number" '$3==d {seen=1} END{exit !seen}' /proc/self/mountinfo; then continue; fi
  if grep -Fq "$dev " /proc/swaps; then continue; fi
  sectors=$(cat "$sys/size")
  [ "$sectors" -ge 2048 ] || continue
  info=$(blkid "$dev" 2>/dev/null || true)
  kind=$(echo "$info" | sed -n 's/.* TYPE="\([A-Za-z0-9_-]*\)".*/\1/p')
  uuid=$(echo "$info" | sed -n 's/.* UUID="\([a-fA-F0-9-]*\)".*/\1/p')
  reason=unsupported
  case "$kind" in
   ext4|ext3|xfs) reason=mount;;
   '') kind=unknown; reason=unknown;;
  esac
  if [ "$reason" = mount ]; then
   if [ -z "$uuid" ]; then reason=unknown
   elif grep -Fq "$uuid" /etc/fstab || grep -Fq "$dev " /etc/fstab; then reason=configured
   elif [ -e "/mnt/rackpilot-$uuid" ]; then reason=occupied
   fi
  fi
  token=$(printf '%s\n' "$old $number $dev $kind $uuid $sectors" | sha256sum | cut -d' ' -f1)
  printf 'VOLUME %s /mnt/rackpilot-%s %s %s %s %s\n' "$token" "$uuid" "$dev" "$kind" "$reason" "$sectors"
 done
}
mountData(){
 uuid=$(basename "$volume" | cut -c11-)
 [ -n "$uuid" ] && [ "$(readlink -f /mnt)" = /mnt ] || exit 45
 mkdir -m 755 "$volume" || exit 45
 if ! mount -t "$kind" -o rw,nodev,nosuid,noexec "$dev" "$volume"; then
  rmdir "$volume" || true
  exit 45
 fi
 if ! awk -v p="$volume" -v d="$dev" '$5==p && $6~/^rw(,|$)/ {for(i=7;i<=NF;i++)if($i=="-" && $(i+2)==d)ok=1} END{exit !ok}' /proc/self/mountinfo; then
  umount "$volume" || true
  exit 45
 fi
 if ! printf '\nUUID=%s %s %s rw,nodev,nosuid,noexec,nofail 0 0\n' "$uuid" "$volume" "$kind" >> /etc/fstab; then
  umount "$volume" || true
  exit 45
 fi
}
share(){
 inspectWorker
 candidates | while read -r number device volume source fs; do
  [ "$(readlink -f "$volume")" = "$volume" ] || continue
  folder=$volume/rackpilot
  if echo "$previous" | awk -v path="$folder" -v dest="$volume" '$1==path || $2==dest || index(dest,$2"/")==1 || index($2,dest"/")==1 {seen=1} END{exit !seen}'; then continue; fi
  token=$(printf '%s\n' "$old $number $device $volume $source $fs" | sha256sum | cut -d' ' -f1)
  printf 'VOLUME %s %s %s %s\n' "$token" "$volume" "$source" "$fs"
 done
 blocks
}
apply(){
 inspectWorker
 choices=$(share)
 [ "$(inspect '{{.Id}}')" = "$(docker inspect -f '{{.Id}}' "$name")" ] || exit 44
 # Resolve the selection again immediately before making changes.
 volume=$(echo "$choices" | awk -v token="$1" '$1=="VOLUME" && $2==token {print $3}')
 [ -n "$volume" ] || exit 44
 record=$(echo "$choices" | awk -v token="$1" '$1=="VOLUME" && $2==token {print $4,$5,$6}')
 read -r dev kind mode <<EOF
$record
EOF
 case "$mode/$2" in
  mount/mount) mountData;;
  /share) ;;
  *) exit 44;;
 esac
 folder=$volume/rackpilot
 [ ! -L "$folder" ] || exit 44
 if [ ! -e "$folder" ]; then
  mkdir -m 700 "$folder" || exit 44
  chown -h "$user" "$folder" || exit 44
 fi
 [ -d "$folder" ] && [ ! -L "$folder" ] && [ "$(stat -c %u "$folder")" = "$uid" ] && [ "$(stat -c %d "$folder")" = "$(stat -c %d "$volume")" ] || exit 44
 awk -v p="$folder" '$5==p || index($5,p"/")==1 {exit 1}' /proc/self/mountinfo || exit 44
 set -- --user "$user" --cap-drop ALL --security-opt no-new-privileges --env HOME=/worker --workdir /worker --network host --hostname "$(inspect '{{.Config.Hostname}}')" --label "org.rackpilot.worker=$uid" --restart unless-stopped
 if [ "$(inspect '{{len .HostConfig.DeviceRequests}}')" != 0 ]; then set -- "$@" --gpus all; fi
 new=$(docker create "$@" --volumes-from "$old" --mount "type=bind,src=$folder,dst=$volume" "$(inspect '{{.Image}}')" node start-agent.cjs)
 rollback(){
  docker rm -f "$new" >/dev/null || true
  docker rename "$old" "$name" 2>/dev/null || true
  docker start "$old" >/dev/null || true
 }
 trap rollback EXIT
 trap "exit 43" HUP INT TERM
 actual=$(docker inspect -f "$mounts" "$new")
 [ "$(printf '%s\n%s %s\n' "$previous" "$folder" "$volume" | sort)" = "$(echo "$actual" | sort)" ] || exit 43
 docker stop -t 15 "$old" >/dev/null
 docker rename "$old" "rackpilot-before-share-$$"
 docker rename "$new" "$name"
 docker start "$new" >/dev/null
 i=0
 until docker exec "$new" sh -c 'test -w "$1" && node -e "require(\"net\").connect(7822,\"127.0.0.1\",()=>process.exit(0))"' sh "$volume" 2>/dev/null; do
  i=$((i+1)); [ "$i" -lt 25 ] || exit 43
  sleep 1
 done
 trap - EXIT HUP INT TERM
 docker rm "$old" >/dev/null || true
}
