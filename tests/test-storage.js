const assert=require('node:assert/strict')
const os=require('node:os'),fs=require('node:fs'),path=require('node:path')
const root=fs.mkdtempSync(path.join(os.tmpdir(),'rp-storage-'))
process.env.RACK_HOME=path.join(root,'worker')
const common=require('../worker/common'),{storage}=require('../worker/storage')
async function test(){
 const drives={a:path.join(root,'a'),b:path.join(root,'b')}
 for(const d of Object.values(drives))fs.mkdirSync(d)
 const service=storage(common,async id=>{if(!drives[id])throw Error('Drive disconnected');return drives[id]})
 assert.equal((await service.paths()).cache,path.join(common.home,'cache'))
 const locations={cache:{drive:'a',folder:'cache'},data:{drive:'b',folder:'inputs/corpus'},output:{drive:'b',folder:'runs'}}
 await service.configure({locations})
 const p=await service.paths()
 assert.equal(p.cache,path.join(drives.a,'cache'))
 assert.equal(p.data,path.join(drives.b,'inputs','corpus'))
 assert.equal(p.output,path.join(drives.b,'runs'))
 const controller=require('../worker/storage').forController()
 assert.deepEqual(await controller.paths(),{data:path.join(common.home,'data'),output:path.join(common.home,'models')})
 const dashboard=storage(common,async id=>drives[id],true)
 await dashboard.configure({locations:{data:{drive:'a',folder:'corpus'},output:{drive:'b',folder:'exports'}}})
 assert.deepEqual(await dashboard.paths(),{data:path.join(drives.a,'corpus'),output:path.join(drives.b,'exports')})
 assert.deepEqual(await service.paths(),p)
 for(const folder of ['../outside','/absolute','C:\\outside','test/../../outside','a:b','test/CON']){
  await assert.rejects(service.configure({locations:{...locations,cache:{drive:'a',folder}}}))
 }
 fs.symlinkSync(drives.b,path.join(drives.a,'link'),'junction')
 await assert.rejects(service.configure({locations:{...locations,cache:{drive:'a',folder:'link/moved'}}}),/links/)
 assert(!fs.existsSync(path.join(drives.b,'moved')))
 assert.equal((await service.paths()).cache,p.cache)
 delete drives.a
 assert.match((await service.settings()).locations.cache.error,/disconnected/)
 await assert.rejects(service.paths(),/disconnected/)
 locations.cache={drive:'',folder:''}
 await service.configure({locations})
 assert.equal((await service.paths()).cache,path.join(common.home,'cache'))
 console.log('Default paths, multi-drive settings, traversal, symlink and unavailable volume tests passed')
}
test().finally(()=>fs.rmSync(root,{recursive:true,force:true})).catch(e=>{console.error(e);process.exitCode=1})
