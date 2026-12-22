const {Client}=require('ssh2')
const {isIP}=require('node:net')
const {createHash}=require('node:crypto')
const fingerprint=b=>'SHA256:'+createHash('sha256').update(b).digest('base64').replace(/=+$/,'')
function validIP(host){return typeof host==='string'&&isIP(host)!==0}
function login({host,port,username,password,expected}){
 return new Promise((resolve,reject)=>{
  const c=new Client()
  let seen
  c.on('error',e=>{
   c.end()
   if(seen&&!expected)return resolve(seen)
   reject(Error(seen&&seen!==expected?'SSH host key changed. Verify the server again.':
    e.level==='client-authentication'?'SSH login failed. Check username, password and password login settings.':'SSH connection failed. Check the IP address and SSH port.'))
  }).once('close',()=>reject(Error('SSH disconnected'))).once('ready',()=>resolve(c))
  c.connect({host,port,username:username||'rackpilot',password,readyTimeout:30000,keepaliveInterval:15000,
   hostVerifier:b=>{seen=fingerprint(b);return seen===expected}})
 })
}
// During installation only SSH authentication and sudo stdin receive the password.
// Send the installer only after the privileged shell confirms readiness.
const command='if [ "$(id -u)" = 0 ]; then echo RACK_READY; exec sh -s; elif command -v sudo >/dev/null; then exec sudo -k -S -p RACK_SUDO sh -c "echo RACK_READY; exec sh -s"; else exec doas -n sh -c "echo RACK_READY; exec sh -s"; fi'
const preflight=String.raw`set -eu
export DEBIAN_FRONTEND=noninteractive
if [ -e /etc/init.d/rackpilot-worker ] || [ -e /etc/systemd/system/rackpilot-worker.service ] || [ -e /home/rackpilot/.rackpilot/owner ] || (command -v docker >/dev/null && docker container inspect rackpilot-worker >/dev/null 2>&1); then
 echo RACK_EXISTS
 exit 42
fi
`
const reinstall=String.raw`set -eu
export DEBIAN_FRONTEND=noninteractive
unit=/etc/systemd/system/rackpilot-worker.service
if [ -f "$unit" ]; then
 account=$(sed -n 's/^User=//p' "$unit")
elif [ -f /etc/init.d/rackpilot-worker ]; then
 account=$(sed -n 's/^command_user="\(.*\)"$/\1/p' /etc/init.d/rackpilot-worker)
elif command -v docker >/dev/null && docker container inspect rackpilot-worker >/dev/null 2>&1; then
 uid=$(docker inspect -f '{{index .Config.Labels "org.rackpilot.worker"}}' rackpilot-worker)
 case "$uid" in ''|*[!0-9]*) exit 43;; esac
 account=$(id -nu "$uid")
elif [ -f /home/rackpilot/.rackpilot/owner ]; then
 account=rackpilot
else
 exit 43
fi
case "$account" in ''|-*|*[!a-zA-Z0-9_.-]*) exit 43;; esac
home=$(awk -F: -v u="$account" '$1==u {print $6}' /etc/passwd)
[ -n "$home" ] && [ "$(id -u "$account")" != 0 ] && [ -f "$home/.rackpilot/start-agent.cjs" ] || exit 43
if [ -f "$unit" ]; then
 grep -Fxq "ExecStart=$home/.rackpilot/node $home/.rackpilot/start-agent.cjs" "$unit" || exit 43
else
 if command -v docker >/dev/null && docker container inspect rackpilot-worker >/dev/null 2>&1; then
  mount=$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/worker"}}{{.Source}}{{end}}{{end}}' rackpilot-worker)
  [ "$mount" = "$home/.rackpilot" ] || exit 43
 fi
fi
export RACK_REINSTALL_USER="$account"
echo "Reinstalling the existing Rackpilot service"
`
function lines(write,secret){
 const decoder=new (require('node:string_decoder').StringDecoder)('utf8')
 let pending='',skip=false
 return (chunk,flush=false)=>{
  const parts=(pending+(flush?decoder.end()+'\n':decoder.write(chunk))).split(/[\r\n]/)
  pending=parts.pop()
  for(const raw of parts){
   const line=raw.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g,'').trim()
   if(!skip&&line&&line.length<=4096&&!/RACK_RELINK|RACK_READY|RACK_EXISTS|RACK_SUDO|:7822\/|[\w-]{43}\/[\w-]{22}|address key|password|authorization|bearer|token=|hf_[\w-]{10,}/i.test(line))
    write(line.replaceAll(secret,'[hidden]').replace(/https?:\/\/\S+/g,'[url]').replace(/\/(?:home|root|tmp|worker|Users)\/\S+/g,'[path]').slice(0,500))
   skip=false
  }
  if(pending.length>4096){skip=true;pending=''}
 }
}
function install(c,password,progress,write=()=>{},publicKey,replace=false){
 const stdout=lines(write,password),stderr=lines(write,password)

 return new Promise((resolve,reject)=>{
  let output='',err='',sent=false,ready=false
  const timer=setTimeout(()=>fail('Setup timed out. Check the worker service before retrying.'),90*60000)
  function fail(msg){clearTimeout(timer);reject(Error(msg))}
  c.once('close',()=>fail('SSH disconnected during setup. Check the worker service.'))
  c.exec(command,(e,s)=>{
   if(e)return fail('SSH server refused the setup session.')
   s.on('error',()=>fail('SSH setup stream closed.'))
   s.stderr.on('data',b=>{
    if(ready)return stderr(b)
    err=(err+b).slice(-1024)
    if(err.includes('RACK_SUDO')){
     if(sent)return fail('sudo rejected the login password.')
     sent=true;err='';s.write(password+'\n')
    }
   })
   s.on('data',b=>{
    if(ready)stdout(b)
    output=(output+b).slice(-16000)
    if(!ready&&output.includes('RACK_READY\n')){
     ready=true;password=''
     stdout(Buffer.from(output.split('RACK_READY\n').pop()))
     progress('Installing system packages and Node.js')
     s.end((replace?reinstall:preflight)+require('./linux-command').command(publicKey,replace)+'\n')
    }
    if(!output.includes('AI environment verified')&&output.includes('Installing private Python'))progress('Downloading Python, PyTorch and AI packages')
    if(output.includes('AI environment verified'))progress('Starting the worker service')
   })
   s.on('close',code=>{
    stdout(null,true);stderr(null,true)
    clearTimeout(timer)
    if(!ready)return fail('Administrator access required. Use root, sudo with the login password, or passwordless doas.')
    if(code===42||output.includes('RACK_EXISTS'))return fail('Worker already installed. Select Reinstall and relink to transfer it.')
    if(code===43)return fail('No supported managed worker found. Use normal installation for a new server.')
    if(code!==0)return fail('Linux setup failed. Check OS support, package access, disk space and service logs.')
    if(publicKey){
     const pin=output.match(/^RACK_RELINK ([\w-]{43})$/m)?.[1]
     if(!pin||!output.includes('Rackpilot worker started.'))return fail('Could not verify the reinstalled worker.')
     return resolve(pin)
    }
    const m=output.match(/:7822\/([\w-]{43}\/[\w-]{22})(?=\s|$)/)
    if(!m)return fail('No new invitation found. Check the worker service and retry SSH setup.')
    resolve(m[1])
   })
  })
 })
}
function serverName(value=''){
 if(typeof value!=='string'||value.trim().length>64||/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/.test(value))throw Error('Use a single-line server name up to 64 characters.')
 return value.trim()
}
function setup(nodes,tunnelKey,controllerKey,reconnect){
 let state={active:false}
 return async function handle(a){
  if(a.op==='setup:status')return state
  const {host,port,username,password,expected}=a
  if(!validIP(host)||!Number.isInteger(port)||port<1||port>65535)throw Error('Enter an IPv4 or IPv6 address and valid SSH port.')
  if(state.active)throw Error('Another installation is running.')
  const replace=a.reinstall===true
  if(replace&&!controllerKey)throw Error('Relinking unavailable')
  if(!replace&&nodes.some(n=>n.host===host&&n.port===port&&n.tunnel))throw Error('This address is already paired.')
  if(a.op==='setup:inspect')return {fingerprint:await login({host,port})}
  if(a.op!=='setup:start'||!/^SHA256:[A-Za-z0-9+/]{43}$/.test(expected)||typeof username!=='string'||!username.trim()||username.length>128||typeof password!=='string'||!password||password.length>4096||/[\r\n\0]/.test(password))throw Error('Check the SSH credentials and fingerprint.')
  const name=serverName(a.name)
  state={active:true,host,logs:[]}
  const log=line=>{state.logs.push(new Date().toISOString().slice(11,19)+'  '+line);if(state.logs.length>250)state.logs.shift()}
  const progress=message=>{if(state.message!==message)log(message);state.message=message}
  progress('Connecting over SSH')
  ;(async()=>{
   const c=await login({host,port,username,password,expected})
   let pin
   try{
    progress('Checking administrator access')
    pin=await install(c,password,progress,log,controllerKey,replace)
    progress('Installation complete. Configuring the restricted SSH connection')
    await require('./ssh-tunnel').authorize(c,tunnelKey)
   }finally{c.end()}
   progress('Verifying the worker through SSH port '+port)
   try{await reconnect({host,port,pin,tunnel:{username,expected}},password,name)}
   catch(e){if(e.message.startsWith("Cannot protect"))throw e;throw Error('Installed, but the SSH tunnel failed. Check public key login and the worker service, then retry Reinstall and relink.')}
   progress('Worker installed and linked');state.active=false;state.linked=true
  })().catch(e=>{progress(e.message);state.active=false;state.failed=true})
  return state
 }
}
module.exports={serverName,setup,login,install,validIP}
