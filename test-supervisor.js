const {test}=require('node:test')
const assert=require('node:assert/strict')
const {EventEmitter}=require('node:events')
const source=require('node:fs').readFileSync(require.resolve('./supervisor'),'utf8')

function fixture(){
 const proc=new EventEmitter()
 const children=[],timers=[]
 function spawn(){
  const child=new EventEmitter()
  child.exitCode=null
  child.kill=()=>child.emit('close',null,'SIGTERM')
  children.push(child)
  return child
 }
 require('node:vm').runInNewContext(source,{
  __dirname,process:proc,require:id=>id==='node:child_process'?{spawn}:require(id),
  setTimeout(fn,delay){const timer={fn,delay};timers.push(timer);return timer},
  clearTimeout(timer){if(timer)timers.splice(timers.indexOf(timer),1)}
 })
 return {proc,children,timers}
}

test('repeated crashes back off and shutdown cancels a pending restart',()=>{
 const {children,timers,proc}=fixture()
 for(const delay of [4000,8000,16000,32000,60000,60000]){
  children.at(-1).emit('close',1)
  assert.equal(timers[0].delay,delay)
  timers.shift().fn()
 }
 children.at(-1).emit('close',1)
 proc.emit('SIGTERM')
 assert.equal(timers.length,0)
})

test('clean exits, occupied ports and intentional stops stay stopped',()=>{
 for(const [code,signal] of [[0],[98],[null,'SIGINT']]){
  const {children,timers}=fixture()
  children[0].emit('close',code,signal)
  assert.equal(timers.length,0)
 }
 const {proc,timers}=fixture()
 proc.emit('SIGINT')
 assert.equal(timers.length,0)
})
