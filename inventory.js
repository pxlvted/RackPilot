const fs=require('node:fs/promises')
const path=require('node:path')
const os=require('node:os')
const crypto=require('node:crypto')
const exec=require('node:util').promisify(require('node:child_process').execFile)
const si=require('systeminformation')

function pick(obj,fields){
 return Object.fromEntries(fields.split(' ').map(key=>[key,obj?.[key]]))
}
async function optional(fn,fallback,ms=12000){
 let timer
 try{return await Promise.race([fn(),new Promise(resolve=>{timer=setTimeout(()=>resolve(fallback),ms)})])??fallback}
 catch{return fallback}finally{clearTimeout(timer)}
}
const unescapeMount=s=>s.replace(/\\([0-7]{3})/g,(_,oct)=>String.fromCharCode(parseInt(oct,8)))
function linuxMounts(text){
 const mounts=new Map()
 for(const line of text.trim().split('\n')){
  const [before,after]=line.split(' - ')
  if(!after)continue
  const [,,dev,sub,mnt,opts]=before.split(' ')
  const [type,source]=after.split(' ')
  if(!mnt||!source)continue
  const root=unescapeMount(mnt)
  if(/^(proc|sysfs|devtmpfs|devpts|tmpfs|ramfs|cgroup2?|securityfs|pstore|debugfs|tracefs|autofs|squashfs|mqueue|hugetlbfs|nsfs|fusectl|bpf|configfs|binfmt_misc|efivarfs)$/.test(type))continue
  if(/^\/(proc|sys|dev|run\/credentials|snap|var\/lib\/docker\/overlay2)(\/|$)/.test(root))continue
  mounts.set(root,{path:root,fs:type,dev,source:unescapeMount(source),sub:unescapeMount(sub),readonly:opts.split(',').includes('ro')})
 }
 return [...mounts.values()]
}
function windowsMounts(text){
 const result=[]
 let guid
 for(const raw of text.split(/\r?\n/)){
  const line=raw.trim()
  if(/^\\\\\?\\Volume\{[\da-f-]+\}\\$/i.test(line))guid=line.toLowerCase()
  else if(guid&&/^[a-z]:\\/i.test(line))result.push({path:line,source:guid,identity:guid})
 }
 return result
}
async function discover(){
 if(process.platform==='win32'){
  const exe=path.join(process.env.SystemRoot||'C:\\Windows','System32','mountvol.exe')
  return windowsMounts((await exec(exe,[],{windowsHide:true,timeout:5000})).stdout)
 }
 if(process.platform==='linux'){
  const rows=linuxMounts(await fs.readFile('/proc/self/mountinfo','utf8'))
  const uuidDir='/dev/disk/by-uuid',uuids=new Map()
  await Promise.all((await optional(()=>fs.readdir(uuidDir),[])).map(async id=>{
   const device=await optional(()=>fs.realpath(path.join(uuidDir,id)),null)
   if(device)uuids.set(device,id)
  }))
  for(const row of rows){
   const real=row.source.startsWith('/dev/')?await optional(()=>fs.realpath(row.source),row.source):row.source
   const uuid=uuids.get(real)
   row.identity=[uuid||[row.source,row.dev],row.fs,row.sub]
  }
  return rows
 }
 return (await si.fsSize()).map(v=>({path:v.mount,fs:v.type,source:v.fs,identity:[v.fs,v.type],readonly:v.rw===false}))
}
async function describe(row){
 const stat=await fs.stat(row.path)
 if(!stat.isDirectory())return null
 const disk=await fs.statfs(row.path)
 if(!disk.blocks)throw Error('No capacity reported')
 const id=crypto.createHash('sha256').update(JSON.stringify([row.path,row.identity,stat.ino])).digest('hex')
 const total=disk.blocks*disk.bsize,free=disk.bavail*disk.bsize
 const writable=!row.readonly&&await optional(async()=>{await fs.access(row.path,fs.constants.W_OK);return true},false)
 return {id,path:row.path,label:path.basename(row.path)||row.path,fs:row.fs,total,free,
  used:(disk.blocks-disk.bfree)*disk.bsize,writable}
}
async function inspectMounts(mounts,probe=describe){
 const unavailableMounts=[]
 const volumes=await Promise.all(mounts.map(async row=>{
  const result=await optional(async()=>{
   try{return {volume:await probe(row)}}
   catch(e){return {reason:['EPERM','EACCES'].includes(e.code)?'Worker lacks permission to access this mount':'Cannot read filesystem capacity'}}
  },{reason:'Filesystem timed out'},3000)
  if(result.reason)unavailableMounts.push({path:row.path,fs:row.fs,reason:result.reason})
  return result.volume
 }))
 return {volumes:volumes.filter(Boolean),unavailableMounts}
}
function unmountedBlocks(blocks,mounts){
 const seen=new Set(mounts.map(m=>m.source))
 const rows=[]
 for(const b of blocks){
  if(!b.name||b.mount||!b.size||!['disk','part','lvm','crypt'].includes(b.type))continue
  if(/^(swap|crypto_LUKS|LVM2_member|linux_raid_member|zfs_member)$/i.test(b.fsType))continue
  if(b.type==='disk'&&blocks.some(p=>p.type==='part'&&p.name?.startsWith(b.name)&&/^p?\d+$/.test(p.name.slice(b.name.length))))continue
  const device=b.name.startsWith('/')?b.name:'/dev/'+b.name
  if(seen.has(device))continue
  seen.add(device)
  rows.push({device,fs:b.fsType||'',label:b.label||'',size:b.size})
 }
 return rows
}
async function drives(){
 return (await inspectMounts(await discover())).volumes
}
async function drivePath(id){
 const row=(await drives()).find(d=>d.id===id)
 if(!row)throw Error('Storage volume missing or changed. Check the mount and storage settings.')
 return row.path
}

async function gpuList(){
 const fields='name,driver_version,memory.total,memory.used,utilization.gpu,temperature.gpu'
 const {stdout}=await exec('nvidia-smi',['--query-gpu='+fields,'--format=csv,noheader,nounits'],{windowsHide:true,timeout:4000})
 return stdout.trim().split(/\r?\n/).filter(Boolean).map(line=>{
  const [name,driverVersion,total,used,busy,temp]=line.split(/,\s*/)
  return {name,driverVersion,total:+total*1048576,used:+used*1048576,busy:+busy,temp:+temp,vendor:'NVIDIA'}
 })
}
let pending
async function collect(){
 const ask=(name,fallback={})=>optional(()=>si[name](),fallback)
 const mounts=await discover()
 const [{volumes,unavailableMounts},blocks,system,info,cpu,temp,load,mem,modules,net,stats,gpus,graphics,disks]=await Promise.all([
  inspectMounts(mounts),ask('blockDevices',[]),ask('system'),ask('osInfo'),ask('cpu'),ask('cpuTemperature'),ask('currentLoad'),
  ask('mem'),ask('memLayout',[]),ask('networkInterfaces',[]),ask('networkStats',[]),optional(gpuList,[]),ask('graphics'),ask('diskLayout',[])
 ])
 for(const vol of volumes){
  const block=blocks.find(b=>b.mount&&path.resolve(/^[a-z]:$/i.test(b.mount)?b.mount+'\\':b.mount)===path.resolve(vol.path))
  if(block?.label)vol.label=block.label
  if(block?.fsType)vol.fs=block.fsType
 }
 const total=mem.total||os.totalmem(),free=mem.free??os.freemem()
 const available=mem.available??free,processors=os.cpus()
 const network=net.filter(n=>!n.internal).map(n=>{
  const s=stats.find(row=>row.iface===n.iface)
  return {...pick(n,'iface ip4 ip6 mac speed type operstate'),rx:s?.rx_bytes,tx:s?.tx_bytes}
 })
 return {
  drives:volumes,unavailableMounts,unmounted:process.platform==='linux'?unmountedBlocks(blocks,mounts):[],
  system:{...pick(system,'manufacturer model'),hostname:os.hostname(),platform:os.platform(),distro:info.distro||os.type(),release:info.release,kernel:os.release(),arch:os.arch(),uptime:os.uptime(),node:process.version},
  cpu:{...pick(cpu,'manufacturer physicalCores processors speed'),brand:cpu.brand||processors[0]?.model,cores:cpu.cores||processors.length,
   load:load.currentLoad,temperature:temp.main>=0?temp.main:null,loads:(load.cpus||[]).map(c=>c.load)},
  memory:{total,free,available,used:total-available,swapTotal:mem.swaptotal,swapUsed:mem.swapused,
   modules:modules.map(m=>pick(m,'size type clockSpeed manufacturer'))},
  network,
  gpus:gpus.length?gpus:(graphics.controllers||[]).map(g=>({name:g.model,vendor:g.vendor,driverVersion:g.driverVersion,
   total:g.vram>0?g.vram*1048576:null,used:g.memoryUsed==null?null:g.memoryUsed*1048576,busy:g.utilizationGpu,temp:g.temperatureGpu})),
  disks:disks.map(d=>pick(d,'name device type interfaceType size temperature vendor'))
 }
}
async function inventory(){
 if(!pending)pending=collect().finally(()=>{pending=undefined})
 return pending
}
module.exports={inventory,drives,drivePath,linuxMounts,windowsMounts,inspectMounts,unmountedBlocks}
