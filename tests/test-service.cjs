const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process')
const root=process.argv[2]
assert(path.basename(root).startsWith('rackpilot-setup-'))
assert(fs.existsSync(path.join(root,'start-agent.cjs')))
fs.copyFileSync('dist/join-cluster.js',path.join(root,'join-cluster.cjs'))
const worker=cp.spawn(process.execPath,[path.join(root,'start-agent.cjs')],{env:{...process.env,BIND:'127.0.0.1',AGENT_PORT:'18340'},windowsHide:true})
worker.stderr.pipe(process.stderr)
const timeout=setTimeout(()=>{worker.kill();process.exit(1)},15000)
const poll=setInterval(()=>{
 const file=path.join(root,'agent-status')
 if(!fs.existsSync(file))return
 try{
  assert.match(JSON.parse(fs.readFileSync(file)),/127\.0\.0\.1:18340\//)
  console.log('Isolated worker launched and wrote a pairing key')
 }finally{clearTimeout(timeout);clearInterval(poll);worker.kill()}
},100)
