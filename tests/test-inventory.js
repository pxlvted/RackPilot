const assert=require('node:assert/strict')
const path=require('node:path')
const {linuxMounts,windowsMounts,inventory,drivePath,inspectMounts,unmountedBlocks}=require('../worker/inventory')

async function check(){
 const rows=linuxMounts([
  '10 1 0:23 / / rw - overlay overlay rw',
  '11 1 8:2 /data /mnt/Fast\\040Disk rw shared:23 - ext4 /dev/sdb2 rw',
  '12 1 8:3 / /media/archive ro - xfs /dev/sdc ro',
  '13 1 0:2 / /proc rw - proc proc rw',
  '14 1 0:3 / /tmp rw - tmpfs tmpfs rw'
 ].join('\n'))
 assert.deepEqual(rows.map(r=>r.path),['/','/mnt/Fast Disk','/media/archive'])
 assert.equal(rows[1].sub,'/data')
 assert.equal(rows[2].readonly,true)
 const probe=await inspectMounts(rows,async r=>{
  if(r===rows[1])throw Object.assign(Error('internal'),{code:'EACCES'})
  return r===rows[0]?r:null
 })
 assert.deepEqual(probe.volumes,[rows[0]])
 assert.deepEqual(probe.unavailableMounts,[{path:'/mnt/Fast Disk',fs:'ext4',reason:'Worker lacks permission to access this mount'}])
 const blocks=[
  {type:'disk',name:'nvme0n1',size:300},
  {type:'part',name:'nvme0n1p1',size:100,mount:'/'},
  {type:'part',name:'nvme0n1p2',size:200,fsType:'ext4',label:'AI'},
  {type:'part',name:'sdb2',size:100},
  {type:'part',name:'sdd1',size:100,fsType:'swap'},
  {type:'disk',name:'sde',size:400}
 ]
 assert.deepEqual(unmountedBlocks(blocks,rows),[
  {device:'/dev/nvme0n1p2',size:200,fs:'ext4',label:'AI'},
  {device:'/dev/sde',size:400,fs:'',label:''}
 ])
 const win=windowsMounts('   \\\\?\\Volume{abcd-1234}\\\r\n  C:\\\r\n  D:\\workspace\\\r\n')
 assert.deepEqual(win.map(r=>r.path),['C:\\','D:\\workspace\\'])
 assert.equal(win[0].identity,win[1].identity)
 const report=await inventory()
 assert.ok(report.system.kernel&&report.cpu.cores&&report.memory.total>0)
 for(const key of ['network','disks','gpus','drives'])assert.ok(Array.isArray(report[key]))
 assert.ok(report.drives.length)
 for(const d of report.drives){
  assert.ok(path.isAbsolute(d.path)&&d.total>0&&d.used>=0&&d.free>=0)
  assert.equal(typeof d.writable,'boolean')
  assert.equal(await drivePath(d.id),d.path)
 }
 await assert.rejects(drivePath('missing'),/missing or changed/)
 console.log('Inventory checks passed for',report.drives.length,'mounted volumes')
}
check().catch(e=>{console.error(e);process.exitCode=1})
