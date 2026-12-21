const {EventEmitter}=require('node:events')
const assert=require('node:assert/strict')
const fs=require('node:fs'),os=require('node:os'),path=require('node:path')
process.env.RACK_HOME=fs.mkdtempSync(path.join(os.tmpdir(),'rack-write-'))
const pool=require('./pool')
const job={id:require('crypto').randomUUID(),active:true,pins:['worker']}
const requests=[]
const storage={locations:{output:{drive:'drive',folder:'output'}}}
const client=new EventEmitter()
client.exec=(command,callback)=>{
 requests.push(JSON.parse(command))
 const channel=new EventEmitter()
 channel.close=()=>{}
 channel.write=()=>{
  if(requests.length===1)return channel.emit('close')
  assert.deepEqual(pool.objects(),[])
  channel.emit('data',Buffer.from('{"ok":true}\n'))
  channel.emit('end')
 }
 callback(null,channel)
}
pool.init([{pin:'worker'}],async()=>client,async()=>({storage}))
async function test(){
 await pool.put(job,'checkpoint.json',Buffer.from('{}'))
 assert.equal(requests.length,2)
 assert.deepEqual(requests[0],requests[1])
 assert.equal(pool.objects().length,1)
 client.exec=(_,cb)=>cb(Error('Disk full'))
 await assert.rejects(pool.put(job,'chat.json',Buffer.from('{}')),/Disk full/)
 assert.equal(pool.objects().length,1)
 console.log('Interrupted checkpoint retried before publication and disk failure preserved')
}
test().catch(e=>{console.error(e);process.exitCode=1})
