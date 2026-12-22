const {DatabaseSync}=require('node:sqlite')
const {home}=require('./common')
const path=require('path')
const db=new DatabaseSync(path.join(home,'recovery.sqlite'))
db.exec(`
 PRAGMA journal_mode=WAL;
 PRAGMA synchronous=FULL;
 PRAGMA secure_delete=ON;
 CREATE TABLE IF NOT EXISTS snapshots (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`)
const get=db.prepare('SELECT value FROM snapshots WHERE key=?')
const put=db.prepare('INSERT OR REPLACE INTO snapshots(key,value) VALUES (?,?)')
const remove=db.prepare('DELETE FROM snapshots WHERE key=?')
const clearWeights=db.prepare("DELETE FROM snapshots WHERE key LIKE 'weight/%'")
function read(key){const row=get.get(key);return row?JSON.parse(row.value):null}
function write(key,obj){put.run(key,JSON.stringify(obj))}
function atomic(fn){
 try{db.exec('BEGIN IMMEDIATE');fn();db.exec('COMMIT')}
 catch(e){
  if(db.isTransaction)db.exec('ROLLBACK')
  const err=new Error('Disk checkpoint failed. Check free space and permissions. '+e.message)
  err.checkpoint=true
  throw err
 }
}
function training(run){
 const time=Date.now()
 atomic(()=>{
  if(run.remote){clearWeights.run();remove.run('corpus')}
  write('training',{...run,savedAt:time})
 })
 run.savedAt=time
}
// Read-only compatibility for checkpoints created before cluster storage.
function recover(run){
 const saved={}
 const data=run.dataFile?require('fs').readFileSync(run.dataFile):Buffer.from(read('corpus'),'base64')
 if(run.digest&&require('crypto').createHash('sha256').update(data).digest('hex')!==run.digest)throw Error('Training corpus changed on disk')
 if(run.step){
  if(run.repo){
   saved.layers=Array.from({length:run.layerCount},(_,i)=>read('weight/'+i))
   if(!saved.layers.length||saved.layers.some(x=>!x))throw Error('Incomplete LoRA checkpoint')
  }else{
   saved.gru=read('weight/gru')
   if(!saved.gru)throw Error('Missing GRU checkpoint')
  }
 }
 return {saved,data}
}
function forgetTraining(ids){
 atomic(()=>{
  if(ids.has(read('training')?.id)){
   remove.run('training')
   remove.run('corpus')
   clearWeights.run()
  }
 })
}
function unload(){atomic(()=>remove.run('chat'))}
module.exports={forgetTraining,metadata:(key,value)=>atomic(()=>write(key,value)),training,recover,unload,read}
