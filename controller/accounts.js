const crypto=require('node:crypto')
const {read,save}=require('../worker/common')
const groups={
 advice:['Use the configured AI assistant (provider charges may apply)'],
 logs:['Read job logs','logs'],
 jobs:['Run and stop jobs (arbitrary commands)','start','stop'],
 hostssh:['Host SSH (full access as the linked login)','host:exec','host:credential','host:targets'],
 storage:['Configure storage and attach drives','storage','drives:scan','drives:share'],
 nodes:['Add, rename, provision and remove workers','remove','setup:inspect','setup:start','setup:status'],
 updates:['Update and restart workers','updates:start','updates:status','updates:restart']
}
const scopedOps={logs:['logs'],jobs:['start','stop'],hostssh:['host:exec','host:credential'],storage:['storage','drives:scan','drives:share'],rename:['nodes:rename'],remove:['remove']}
const labels=Object.fromEntries(Object.entries(groups).map(([k,v])=>[k,v[0]]))
const dependencies={jobs:'logs'}
const file='accounts.json'
let users=read(file,[])
const sessions=new Map(),ttl=12*3600000
const random=()=>crypto.randomBytes(32).toString('hex')
function derive(password,salt){
 if(typeof password!=='string'||password.length<8||password.length>256)throw Error('Use 8–256 characters for the password.')
 return crypto.scryptSync(password,salt,64,{N:32768,maxmem:64*1024*1024})
}
function revoke(id){
 const s=sessions.get(id)
 sessions.delete(id)
 s?.socket?.terminate()
}
function session(req){
 const id=req.headers.cookie?.split(/; */).find(v=>v.startsWith(cookie+'='))?.slice(cookie.length+1)
 const s=sessions.get(id)
 if(s&&s.until<=Date.now())revoke(id)
 return sessions.get(id)
}
const cookie='rackpilot_'+Number(process.env.PORT||3080)
function setCookie(res,id){
 res.setHeader('Set-Cookie',cookie+'='+id+'; Path=/; HttpOnly; SameSite=Strict; Max-Age='+(id?ttl/1000:0))
}
function profile({name,admin,rights,disabled,servers}){
 return {name,admin,rights:rights.filter(k=>Object.hasOwn(groups,k)),disabled,servers}
}
function visible(user,pin){
 return !user?.servers||typeof pin==='string'&&Object.hasOwn(user.servers,pin)
}
function can({user},key,pin){
 if(user.admin)return true
 if(!user.servers||key==='advice')return user.rights.includes(key)
 return visible(user,pin)&&user.servers[pin].includes(key)
}
function assignments(input){
 if(!input||typeof input!=='object'||Array.isArray(input))throw Error('Invalid server assignments')
 return Object.fromEntries(Object.entries(input).map(([pin,keys])=>{
  if(!/^[\w-]{43}$/.test(pin)||!Array.isArray(keys)||keys.some(k=>typeof k!=='string'||!Object.hasOwn(scopedOps,k)))throw Error('Invalid server permissions')
  return [pin,[...new Set(keys.includes('jobs')?[...keys,'logs']:keys)]]
 }))
}
function edit(a,admin=false){
 const {name,password}=a
 if(typeof name!=='string'||!/^[a-zA-Z0-9_.-]{1,40}$/.test(name))throw Error('Use 1–40 letters, numbers, dots, underscores or dashes.')
 const old=users.find(u=>u.name.toLowerCase()===name.toLowerCase())
 if(old?.admin||Boolean(old)!==(a.op==='accounts:edit'))throw Error('Account already exists or cannot be edited.')
 const rights=admin?[]:a.rights
 if(!Array.isArray(rights)||rights.some(k=>typeof k!=='string'||!Object.hasOwn(groups,k)))throw Error('Invalid permissions')
 const user={...old,name,admin,disabled:!admin&&a.disabled===true,rights:[...new Set([...rights,...rights.map(k=>dependencies[k]).filter(Boolean)])]}
 if(!admin&&a.servers!==undefined)user.servers=a.servers===null?undefined:assignments(a.servers)
 if(user.servers&&rights.some(k=>k!=='advice'))throw Error('Choose permissions for each server')
 if(!old)user.historyId=crypto.randomUUID()
 if(!old||password){
  user.salt=random()
  user.digest=derive(password,user.salt).toString('hex')
 }
 const next=old?users.map(u=>u===old?user:u):[...users,user]
 save(file,next)
 users=next
 for(const [id,s] of sessions)if(s.user===old)revoke(id)
 return user
}
let failures=[]
function dispatch(req,res,a,api){
 const s=session(req),op=a?.op
 if(op==='auth:login'||op==='auth:setup'){
  failures=failures.filter(t=>Date.now()-t<60000)
  if(failures.length>=10)throw Error('Too many attempts. Try again in a minute.')
  let user
  if(op==='auth:setup'){
   if(users.length)throw Error('Already configured. Reload to sign in.')
   user=edit(a,true)
  }else{
   failures.push(Date.now())
   user=users.find(u=>u.name===a.name)
   const digest=derive(a.password,user?.salt||random())
   if(!user||user.disabled||!crypto.timingSafeEqual(digest,Buffer.from(user.digest,'hex')))throw Error('Incorrect username or password.')
   failures.pop()
  }
  if(s)revoke(s.id)
  const id=random()
  sessions.set(id,{id,user,until:Date.now()+ttl})
  setTimeout(()=>revoke(id),ttl).unref()
  req.actor=user.name
  setCookie(res,id)
  return {}
 }
 if(!s||(req.headers['x-rackpilot-user']&&req.headers['x-rackpilot-user']!==s.user.name)){
  res.statusCode=401
  throw Error('Sign in required')
 }
 req.actor=s.user.name
 if(s.user.admin&&typeof op==='string'&&op.startsWith('ops:'))return api(a,s.user)
 if(op==='auth:logout'){revoke(s.id);setCookie(res,'');return {}}
 if(op==='auth:me')return {...profile(s.user),labels,dependencies}
 if(['advisor:info','advisor:save','advisor:threads','advisor:read','advisor:remove','advisor:send'].includes(op)&&can(s,'advice')&&(op!=='advisor:save'||s.user.admin)){
  return require('./advisor').handle(s.user,a,res,()=>session(req)===s)
 }
 if(s.user.admin){
  if(op==='accounts:servers')return api(a,s.user)
  if(op==='accounts:list'){
   const counts=new Map()
   for(const session of sessions.values())if(session.until>Date.now())
    counts.set(session.user,(counts.get(session.user)||0)+1)
   return users.map(user=>({...profile(user),sessions:counts.get(user)||0}))
  }
  if(op==='accounts:revoke'||op==='accounts:delete'){
   const target=users.find(u=>u.name===a.name)
   if(!target||target.admin)throw Error('Select a non-admin account.')
   if(op==='accounts:delete'){
    if(!target.disabled)throw Error('Disable this account before deleting it.')
    const next=users.filter(u=>u!==target)
    save(file,next)
    users=next
   }
   for(const [id,current] of sessions)if(current.user===target)revoke(id)
   return {}
  }
  if(op==='accounts:create'||op==='accounts:edit')return profile(edit(a))
 }
 if(op==='list'||op==='host:targets'&&(can(s,'hostssh')||Object.values(s.user.servers||{}).some(keys=>keys.includes('hostssh'))))return api(a,s.user)
 if(visible(s.user,a.pin)&&(!a.useSaved||can(s,'hostssh',a.pin))){
  if(op==='inventory')return api(a,s.user)
  if(s.user.servers){
   if(Object.entries(scopedOps).some(([key,ops])=>ops.includes(op)&&can(s,key,a.pin)))return api(a,s.user)
  }else if(op==='nodes:rename'&&can(s,'nodes')||Object.keys(groups).some(k=>can(s,k)&&groups[k].slice(1).includes(op)))return api(a,s.user)
 }
 res.statusCode=403
 throw Error('Permission denied')
}
module.exports={dispatch,session,can,visible,setup:()=>users.length===0,profile}
