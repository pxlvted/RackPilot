const {DatabaseSync}=require('node:sqlite')
const db=new DatabaseSync(require('node:path').join(require('./common').home,'assistant.sqlite'))
db.exec(`PRAGMA secure_delete=ON;
 CREATE TABLE IF NOT EXISTS threads (
 owner TEXT, provider TEXT, id TEXT, version INTEGER, updated INTEGER, data TEXT,
 PRIMARY KEY(owner,provider,id))`)

module.exports=function threads(owner,provider,a){
 if(a.op==='assistant:threads'){
  return db.prepare('SELECT id,version,data FROM threads WHERE owner=? AND provider=? ORDER BY updated DESC')
   .all(owner,provider).map(({id,version,data})=>({id,version,...JSON.parse(data)}))
 }
 const {id,version}=a
 if(typeof id!=='string'||!/^[a-f0-9-]{36}$/.test(id)||!Number.isSafeInteger(version)||version<0)throw Error('Invalid conversation')
 const keys=[owner,provider,id]
 let result
 if(a.op==='assistant:delete'){
  result=db.prepare('DELETE FROM threads WHERE owner=? AND provider=? AND id=? AND version=?').run(...keys,version)
 }else{
  const {lines,history,queue,running,agent}=a
  if(!Array.isArray(lines)||!lines.every(l=>typeof l?.text==='string'&&['','mine','note'].includes(l.style))||
     !Array.isArray(history)||history.length>48||!history.every(m=>typeof m?.content==='string'&&['assistant','user'].includes(m.role))||
     !Array.isArray(queue)||!queue.every(t=>typeof t==='string'))throw Error('Invalid conversation data')
  const data=JSON.stringify({lines,history,queue,running:!!running,agent:!!agent})
  // A stale browser must never overwrite or recreate a deleted conversation.
  result=version===0?
   db.prepare('INSERT OR IGNORE INTO threads VALUES (?,?,?,1,?,?)').run(...keys,Date.now(),data):
   db.prepare('UPDATE threads SET version=version+1,updated=?,data=? WHERE owner=? AND provider=? AND id=? AND version=?')
    .run(Date.now(),data,...keys,version)
 }
 if(!result.changes)throw Error('Conversation changed elsewhere. Refresh before continuing.')
 return {version:version+1}
}
