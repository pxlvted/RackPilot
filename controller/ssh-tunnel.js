const {Client}=require('ssh2')
const crypto=require('node:crypto')

// Install as the authenticated login, without sudo. No shell, PTY or generic
// port forwarding is granted by this key. Preserve unrelated authorized keys.
function authorize(c,key){
 if(!/^ssh-ed25519 [A-Za-z0-9+/=]+$/.test(key))throw Error('Invalid tunnel key')
 const script=String.raw`set -eu
umask 077
cd "$HOME"
mkdir -p .ssh
cd .ssh
[ ! -L authorized_keys ]
nc=$(command -v nc)
case "$nc" in /bin/nc|/usr/bin/nc) ;; *) exit 1;; esac
tmp=$(mktemp ./rackpilot.XXXXXX)
trap 'rm -f "$tmp"' EXIT
if [ -f authorized_keys ]; then
 awk '!/^restrict,command="exec \/(usr\/)?bin\/nc 127\.0\.0\.1 7822" ssh-ed25519 [A-Za-z0-9+\/=]+ rackpilot-worker-tunnel$/' authorized_keys > "$tmp"
fi
printf 'restrict,command="exec %s 127.0.0.1 7822" %s rackpilot-worker-tunnel\n' "$nc" 'PUBLIC_KEY' >> "$tmp"
mv "$tmp" authorized_keys
`.replace('PUBLIC_KEY',key)
 return new Promise((resolve,reject)=>{
  const fail=()=>reject(Error('Could not configure the restricted SSH key. Check account permissions and netcat.'))
  c.once('close',fail)
  c.exec('sh -s',(e,s)=>{
   if(e)return fail()
   s.on('error',fail).on('close',code=>{c.removeListener('close',fail);if(code===0)resolve();else fail()})
   s.stderr.resume();s.resume();s.end(script)
  })
 })
}
function open(n,privateKey){
 return new Promise((resolve,reject)=>{
  const client=new Client()
  const timer=setTimeout(()=>fail(Error('SSH tunnel timed out')),45000)
  function fail(e){clearTimeout(timer);reject(e);client.end()}
  client.on('error',fail).once('close',()=>{clearTimeout(timer);reject(Error('SSH tunnel closed'))})
  client.once('ready',()=>client.exec('rackpilot-worker',(e,stream)=>{
   if(e)return fail(e)
   clearTimeout(timer)
   stream.stderr.resume()
   stream.on('error',()=>client.end()).once('close',()=>client.end())
   resolve({client,stream})
  }))
  client.connect({host:n.host,port:n.port,username:n.tunnel.username,privateKey,readyTimeout:30000,
   keepaliveInterval:10000,keepaliveCountMax:12,hostVerifier:b=>'SHA256:'+crypto.createHash('sha256').update(b).digest('base64').replace(/=+$/,'')===n.tunnel.expected})
 })
}
module.exports={open,authorize}
