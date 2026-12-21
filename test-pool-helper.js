const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict')
module.exports=async function configure(api,root,pins){
 const workers=await api('list')
 const homes=pins.map(pin=>path.join(root,String(workers.find(n=>n.pin===pin).port)))
 return (name,i=0)=>{
  const dir=path.join(homes[i],name==='corpus.txt'?'data':'output')
  if(name==='adapter'){
   const verify=path.join(root,'verify')
   fs.mkdirSync(verify,{recursive:true})
   for(const file of ['adapter_model.safetensors','adapter_config.json'])fs.copyFileSync(path.join(dir,fs.readdirSync(dir).find(f=>f.endsWith('-'+file))),path.join(verify,file))
   return verify
  }
  return path.join(dir,fs.readdirSync(dir).find(file=>file.endsWith('-'+name)))
 }
}
