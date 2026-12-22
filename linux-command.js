const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),zlib=require('node:zlib')
const read=name=>fs.readFileSync(path.join(__dirname,name),'utf8').replaceAll('\r\n','\n')
// Included only in a fingerprint-verified SSH reinstall. Runs as the worker account.
function assignController(publicKey){
 process.env.RACK_HOME=__dirname
 const common=require('./common')
 const parse=require('ssh2').utils.parseKey
 const host=common.keys('host')
 const pin=common.hash(parse(host.public).getPublicSSH())
 if(parse(publicKey) instanceof Error)throw Error('Invalid controller key')
 common.save('owner',publicKey)
 console.log('RACK_RELINK '+pin)
}
function source(publicKey,reinstall=!!publicKey){
 const lock=JSON.parse(read('package-lock.json'))
 const deps=lock.packages[''].dependencies
 const manifest={name:'rackpilot-worker',private:true,dependencies:{ssh2:deps.ssh2,systeminformation:deps.systeminformation}}
 const packages={'':manifest}
 function include(name){
  const key='node_modules/'+name
  if(packages[key])return
  const pkg=packages[key]=lock.packages[key]
  for(const dep of Object.keys({...pkg.dependencies,...pkg.optionalDependencies}))include(dep)
 }
 Object.keys(manifest.dependencies).forEach(include)
 const files={
  'package.json':JSON.stringify(manifest),
  'package-lock.json':JSON.stringify({name:manifest.name,lockfileVersion:3,requires:true,packages}),
  'setup-ai.cjs':read('setup-ai.cjs').replace('__AGENT__',Buffer.from("require('./agent.js')").toString('base64'))
    .replace('__REQ__',Buffer.from(read('requirements-hf.txt')).toString('base64'))
 }
 for(const file of ['model-library.js','model_library.py','vault.js','common.js','agent.js','bandwidth.js','rack_bandwidth.py','solo-training.js','resumable-worker.js','receive-update.js','worker-version.json','storage.js','inventory.js','hf_worker.py','snapshot.py','trainer.py'])files[file]=read(file)
 if(publicKey){
  if(!/^ssh-ed25519 [A-Za-z0-9+/=]+$/.test(publicKey))throw Error('Invalid controller key')
  files['setup-ai.cjs']=files['setup-ai.cjs'].replace("process.env.RACK_SERVICE='1'","process.env.BIND='127.0.0.1'\nprocess.env.RACK_SERVICE='1'")
  files['setup-ai.cjs']=files['setup-ai.cjs'].replace(" console.log('AI environment verified.')",line=>line+'\n ;('+assignController.toString()+')('+JSON.stringify(publicKey)+')')
 }
 const body=Object.entries(files).map(([name,data])=>"cat > "+name+" <<'RACK_FILE'\n"+data+"\nRACK_FILE").join('\n')
 let script=read('linux-worker.sh')
 if(publicKey)script=script.replace('admin apk add --no-cache docker','admin apk add --no-cache netcat-openbsd docker').replace('admin apt-get install -y','admin apt-get install -y netcat-openbsd')
 return script.replace(' user=rackpilot',reinstall?' user=$RACK_REINSTALL_USER':' user=rackpilot').replace('__WORKER_FILES__',()=>body)
}
function command(publicKey,reinstall){
 const payload=zlib.gzipSync(source(publicKey,reinstall),{level:9})
 const hash=crypto.createHash('sha256').update(payload).digest('hex')
 return [
  "sh -c 'set -eu",
  'umask 077',
  'd=$(mktemp -d)',
  'cleanup(){ rm -f "$d/setup.gz" "$d/setup.sh"; rmdir "$d"; }',
  'trap cleanup EXIT',
  'base64 -d > "$d/setup.gz"',
  'echo "'+hash+'  $d/setup.gz" | sha256sum -c -',
  'gzip -dc "$d/setup.gz" > "$d/setup.sh"',
  'sh "$d/setup.sh"\' <<\'RACKPILOT_INSTALL\'',
  ...payload.toString('base64').match(/.{1,76}/g),
  'RACKPILOT_INSTALL'
 ].join('\n')
}
module.exports={command,source}
if(require.main===module){
 const text=command()
 fs.writeFileSync(path.join(__dirname,'Rackpilot-Linux.txt'),text+'\n')
 const page=read('copy-linux.template.html').replace('__COMMAND__',()=>text.replaceAll('&','&amp;').replaceAll('<','&lt;'))
 fs.writeFileSync(path.join(__dirname,'Rackpilot-Linux.html'),page)
}
