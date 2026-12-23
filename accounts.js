const crypto=require('node:crypto')
const {read,save}=require('./common')
const groups={
 logs:['Read job logs','logs'],
 jobs:['Run and stop jobs (arbitrary commands)','start','stop'],
 hostssh:['Host SSH (full access as the linked login)','host:exec','host:credential','host:targets'],
 train:['View, start and cancel training','progress','train','cancel','hub'],
 chat:['Read and use shared chat','chat:state','chat:send','chat:stop','chat:clear'],
 host:['Load and unload chat models','chat:load','chat:preview','chat:unload','chat:adapters','hub'],
 models:['Browse model libraries','models:list','models:settings'],
 manage:['Download, delete and configure models','models:download','models:delete','models:configure','hub'],
 storage:['Configure storage and attach drives','storage','drives:scan','drives:share'],
 nodes:['Add, rename, provision and remove workers','remove','setup:inspect','setup:start','setup:status'],
 updates:['Update and restart workers','updates:start','updates:status','updates:restart']
}
const labels=Object.fromEntries(Object.entries(groups).map(([k,v])=>[k,v[0]]))
const dependencies={jobs:'logs',host:'chat',manage:'models'}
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
function profile({name,admin,rights,disabled}){return {name,admin,rights,disabled}}
function can(s,key){return s.user.admin||s.user.rights.includes(key)}
function edit(a,admin=false){
 const {name,password}=a
 if(typeof name!=='string'||!/^[a-zA-Z0-9_.-]{1,40}$/.test(name))throw Error('Use 1–40 letters, numbers, dots, underscores or dashes.')
 const old=users.find(u=>u.name.toLowerCase()===name.toLowerCase())
 if(old?.admin||Boolean(old)!==(a.op==='accounts:edit'))throw Error('Account already exists or cannot be edited.')
 const rights=admin?[]:a.rights
 if(!Array.isArray(rights)||rights.some(k=>typeof k!=='string'||!Object.hasOwn(groups,k)))throw Error('Invalid permissions')
 const user={...old,name,admin,disabled:!admin&&a.disabled===true,rights:[...new Set([...rights,...rights.map(k=>dependencies[k]).filter(Boolean)])]}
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
  setCookie(res,id)
  return {}
 }
 if(!s||(req.headers['x-rackpilot-user']&&req.headers['x-rackpilot-user']!==s.user.name)){
  res.statusCode=401
  throw Error('Sign in required')
 }
 if(op==='auth:logout'){revoke(s.id);setCookie(res,'');return {}}
 if(op==='auth:me')return {...profile(s.user),labels,dependencies}
 const modelInspection=op==='hub:inspect'&&['train','host','manage'].some(k=>can(s,k))
 const datasetRead=can(s,'train')&&['datasets:search','datasets:splits','datasets:rows','datasets:columns'].includes(op)
 if(modelInspection||datasetRead||['assistant:settings','assistant:save','assistant:ask','assistant:threads','assistant:store','assistant:delete'].includes(op)){
  const operations=['list','inventory',...Object.keys(groups).filter(k=>can(s,k)).flatMap(k=>groups[k].slice(1))]
  if(can(s,'train'))operations.push('datasets:search','datasets:splits','datasets:rows')
  if(can(s,'hostssh'))operations.push('terminal')
  if(s.user.admin)operations.push('accounts:list','accounts:create','accounts:edit')
  return require('./assistant')(s.user,a,[...new Set(operations)].filter(op=>op!=='host:credential'))
 }
 if(s.user.admin){
  if(op==='accounts:list')return users.map(profile)
  if(op==='accounts:create'||op==='accounts:edit')return profile(edit(a))
 }
 if(op==='nodes:rename'&&can(s,'nodes'))return api(a)
 if(op==='cards:list'&&can(s,'models')||['cards:save','cards:delete'].includes(op)&&can(s,'manage')||
    ['cards:train','cards:retry','cards:stop'].includes(op)&&can(s,'manage')&&can(s,'train'))return api(a,s.user)
 if(a.useSaved&&!can(s,'hostssh'))throw Error('Permission denied')
 if(['list','inventory'].includes(op)||Object.keys(groups).some(k=>can(s,k)&&groups[k].slice(1).includes(op)))return api(a)
 res.statusCode=403
 throw Error('Permission denied')
}
module.exports={dispatch,session,can,setup:()=>users.length===0,profile}
