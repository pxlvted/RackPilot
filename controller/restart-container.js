// A one-time fallback for a pre-IPC Docker worker. The management key can
// reach only the worker, so use the linked administrator login.
const {login}=require('./ssh-setup')
const command='if [ "$(id -u)" = 0 ]; then echo RACK_READY; exec sh -s; elif command -v sudo >/dev/null; then exec sudo -k -S -p RACK_SUDO sh -c "echo RACK_READY; exec sh -s"; else exec doas -n sh -c "echo RACK_READY; exec sh -s"; fi'
const script=String.raw`set -eu
id=$(docker inspect --type container -f '{{.Id}}' rackpilot-worker)
label=$(docker inspect -f '{{index .Config.Labels "org.rackpilot.worker"}}' "$id")
case "$label" in ''|0|*[!0-9]*) exit 43;; esac
[ "$(docker inspect -f '{{.HostConfig.NetworkMode}}' "$id")" = host ] || exit 43
[ "$(docker inspect -f '{{.Config.WorkingDir}}' "$id")" = /worker ] || exit 43
[ "$(docker inspect -f '{{.Config.User}}' "$id" | cut -d: -f1)" = "$label" ] || exit 43
docker restart -t 5 "$id" >/dev/null
`
async function admin(n,password,script,action){
 if(typeof password==='function')password=await password(n)
 if(!n.tunnel||typeof password!=='string'||!password||password.length>4096||/[\r\n\0]/.test(password))throw Error('Enter the original SSH login password.')
 const c=await login({host:n.host,port:n.port,...n.tunnel,password})
 try{
  return await new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>reject(Error('Server operation timed out. Check the worker before retrying.')),60000)
   function fail(){clearTimeout(timer);reject(Error('Could not '+action+'. Check administrator access and Docker.'))}
   c.once('close',fail)
   c.exec(command,(err,s)=>{
    if(err)return fail()
    let out='',prompt='',ready=false,sent=false
    s.on('error',fail)
    s.stderr.on('data',b=>{
     if(ready)return
     prompt=(prompt+b).slice(-256)
     if(prompt.includes('RACK_SUDO')){
      if(sent)return fail()
      sent=true;prompt='';s.write(password+'\n')
     }
    })
    s.on('data',b=>{
     out=(out+b).slice(-65536)
     if(!ready&&out.includes('RACK_READY\n')){
      ready=true;password='';s.end(script)
     }
    })
    s.once('close',code=>{
     clearTimeout(timer);c.removeListener('close',fail)
     if(ready&&code===0)resolve(out.split('RACK_READY\n').pop())
     else if(ready&&code===45)reject(Error('Linux could not safely mount this filesystem or save the boot entry. Check host filesystem support and disk health.'))
     else if(ready&&code===44)reject(Error('Drive unavailable. Check the mount and rackpilot folder ownership, then scan again.'))
     else fail()
    })
   })
  })
 }finally{c.end()}
}
module.exports=(n,password)=>admin(n,password,script,'restart the managed Rackpilot container')
module.exports.admin=admin
