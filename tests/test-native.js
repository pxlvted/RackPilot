const fs=require('node:fs'),os=require('node:os'),path=require('node:path')
const assert=require('node:assert/strict'),{spawn,execFileSync}=require('node:child_process')
const {once}=require('node:events')
const {source,command}=require('../scripts/linux-command')
const key=require('ssh2').utils.generateKeyPairSync('ed25519').public
const root=fs.mkdtempSync(path.join(os.tmpdir(),'rack-native-'))
const file=name=>path.join(root,name)
const env={...process.env,RACK_HOME:root,AGENT_PORT:'0',NODE_PATH:path.resolve('node_modules')}
async function boot(){
 fs.rmSync(file('agent-status'),{force:true})
 const child=spawn(process.execPath,['start-agent.cjs'],{cwd:root,env,windowsHide:true})
 const done=once(child,'exit')
 try{
  for(let i=0;i<200&&!fs.existsSync(file('agent-status'))&&child.exitCode===null;i++)
   await new Promise(r=>setTimeout(r,50))
  assert.match(fs.readFileSync(file('agent-status'),'utf8'),/Paired/)
 }finally{child.kill();await done}
}
async function test(){
 assert.equal(fs.readFileSync('dist/Rackpilot-Linux.txt','utf8').replaceAll('\r\n','\n'),command()+'\n')
 const script=source(key,false)
 assert.match(script,/apk add --no-cache netcat-openbsd/)
 assert.match(script,/supervisor=supervise-daemon/)
 assert.doesNotMatch(script,/docker (build|run|rm) /)
 assert(script.indexOf('docker inspect')>0&&script.indexOf('docker inspect')<script.indexOf('docker stop'))
 for(const [,name,data] of script.matchAll(/^cat > ([\w.-]+) <<'RACK_FILE'\n([\s\S]*?)\nRACK_FILE$/gm))
  fs.writeFileSync(file(name),data)
 const setup=()=>execFileSync(process.execPath,['setup-agent.cjs','--alpine'],{cwd:root,env,windowsHide:true,stdio:'pipe'})
 setup()
 assert.match(fs.readFileSync(file('start-agent.cjs'),'utf8'),/process.env.BIND='127.0.0.1'/)
 const host=fs.readFileSync(file('host'),'utf8')
 await boot()
 setup()
 await boot()
 assert.equal(fs.readFileSync(file('host'),'utf8'),host)
 assert.equal(JSON.parse(fs.readFileSync(file('owner'))),key)
 console.log('Generated native launcher, loopback binding, pairing and repeat startup passed')
}
test().finally(()=>fs.rmSync(root,{recursive:true,force:true}))
