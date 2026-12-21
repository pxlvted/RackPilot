const fs=require('node:fs/promises')
const os=require('node:os')
const path=require('node:path')

function storage(config,drivePath,controller=false){
 const file=controller?'controller-storage.json':'storage.json'
 const home=path.resolve(config.home)
 const env=process.env
 const hf=env.HF_HOME||path.join(env.XDG_CACHE_HOME||path.join(os.homedir(),'.cache'),'huggingface')
 const defaults=controller==='vault'?{root:home}:controller?{data:path.join(home,'data'),output:path.join(home,'models')}:{
  models:env.HF_HUB_CACHE||env.HUGGINGFACE_HUB_CACHE||path.join(hf,'hub'),
  data:env.HF_DATASETS_CACHE||path.join(home,'data'),
  cache:path.join(home,'cache'),
  output:path.join(home,'output')
 }
 const keys=Object.keys(defaults)
 function validate(value){
  const drive=value?.drive,folder=value?.folder
  if(typeof drive!=='string'||typeof folder!=='string')throw Error('Invalid storage setting')
  if(!drive&&!folder)return {drive,folder}
  if(!drive||!folder||folder.length>512)throw Error('Select a drive and enter a relative folder')
  const parts=folder.split(/[\\/]/)
  if(parts.some(p=>!p||p!==p.trim()||p.endsWith('.')||/[<>:"|?*\x00-\x1f]/.test(p)||/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(p)))
   throw Error('Use a relative folder without empty segments, reserved names, or dot paths')
  return {drive,folder:parts.join('/')}
 }
 async function resolveAll(input,create){
  const mounts=new Map()
  const locations={}
  for(const key of keys){
   const defaultPath=path.resolve(defaults[key].replace(/^~(?=[\\/])/,os.homedir()))
   const value=input[key]??{drive:'',folder:''}
   const row=locations[key]={...value,defaultPath}
   try{
    const {drive,folder}=validate(value)
    if(!drive){
     row.path=defaultPath
     if(create)await fs.mkdir(defaultPath,{recursive:true,mode:0o700})
    }else{
     if(!mounts.has(drive))mounts.set(drive,drivePath(drive))
     const mount=await mounts.get(drive)
     if(!path.isAbsolute(mount))throw Error('Drive unavailable')
     let current=mount
     const base=await fs.stat(mount)
     const parts=folder.split('/')
     row.path=path.join(mount,...parts)
     for(const part of parts){
      current=path.join(current,part)
      if(create)try{await fs.mkdir(current,{mode:0o700})}catch(e){if(e.code!=='EEXIST')throw e}
      const stat=await fs.lstat(current)
      if(stat.isSymbolicLink()||!stat.isDirectory()||stat.dev!==base.dev)
       throw Error('Choose a real directory on the selected drive without links or nested mounts')
     }
    }
    if(create||row.drive)await fs.access(row.path,fs.constants.W_OK|fs.constants.X_OK)
   }catch(e){
    row.error=e.message
    if(create)throw Error(key+': '+e.message)
   }
  }
  return {home,locations}
 }
 const read=()=>config.read(file,{})
 async function settings(){return resolveAll(read(),false)}
 async function configure(input){
  if(!input?.locations||!keys.every(k=>Object.hasOwn(input.locations,k)))throw Error('Provide all storage locations')
  const values=Object.fromEntries(keys.map(k=>[k,validate(input.locations[k])]))
  const result=await resolveAll(values,true)
  config.save(file,values)
  return result
 }
 async function paths(){
  const {locations}=await resolveAll(read(),true)
  return Object.fromEntries(keys.map(k=>[k,locations[k].path]))
 }
 return {settings,configure,paths,prepare:()=>resolveAll(read(),true),inspect:values=>resolveAll(values,false)}
}
const common=require('./common')
const drivePath=id=>require('./inventory').drivePath(id)
module.exports={...storage(common,drivePath),storage,forController:()=>storage(common,drivePath,true)}
