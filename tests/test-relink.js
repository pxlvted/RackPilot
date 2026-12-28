const assert=require('node:assert/strict'),fs=require('fs'),os=require('os'),path=require('path')
const {Client}=require('ssh2'),{spawn}=require('child_process')
const home=fs.mkdtempSync(path.join(os.tmpdir(),'rack-transfer-'))
process.env.RACK_HOME=home
const common=require('../worker/common'),linux=require('../scripts/linux-command')
const old=common.keys('previous'),next=common.keys('next'),host=common.keys('host')
common.save('owner',old.public)
common.save('storage.json',{test:true})
const pin=common.hash(require('ssh2').utils.parseKey(host.public).getPublicSSH())
const script=linux.source(next.public)
assert(script.includes('user=$RACK_REINSTALL_USER'))
const fresh=linux.source(next.public,false)
assert(fresh.includes(' user=rackpilot')&&!fresh.includes('$RACK_REINSTALL_USER'))
for(const source of [fresh,script]){
 assert(source.includes("process.env.BIND='127.0.0.1'"))
 assert(source.includes('netcat-openbsd'))
}
assert(!linux.source().includes('RACK_RELINK'))
assert(!script.includes(next.private))
const setup=script.split("cat > setup-agent.cjs <<'RACK_FILE'\n")[1].split('\nRACK_FILE')[0]
new (require('vm').Script)(setup)
const transfer=setup.slice(setup.indexOf(';(function assignController'),setup.lastIndexOf('\n}'))
let result
require('vm').runInNewContext(transfer,{require:require("node:module").createRequire(require.resolve("../worker/agent")),process,__dirname:home,console:{log:value=>result=value}})
assert.equal(result,'RACK_RELINK '+pin)
assert.equal(common.read('owner'),next.public)
assert.deepEqual(common.read('host'),host)
assert(common.read('storage.json').test)
const port=18796
const worker=spawn(process.execPath,['worker/agent.js'],{env:{...process.env,BIND:'127.0.0.1',AGENT_PORT:String(port)}})
function access(key){
 return new Promise((resolve,reject)=>{
  const c=new Client()
  c.once('ready',()=>{resolve(true);c.end()}).on('error',e=>e.level==='client-authentication'?resolve(false):reject(e))
  c.connect({host:'127.0.0.1',port,username:'pilot',privateKey:key.private,hostVerifier:b=>common.hash(b)===pin})
 })
}
worker.once('exit',code=>{if(code)process.exitCode=1})
worker.stdout.once('data',async()=>{
 try{assert.equal(await access(old),false);assert.equal(await access(next),true)
 console.log('Preserved host and settings, rejected old controller and accepted new controller')}
 finally{worker.kill()}
})
