const fs=require('fs'),os=require('os'),crypto=require('crypto'),path=require('path'),{utils}=require('ssh2')
const home=process.env.RACK_HOME||path.join(os.homedir(),'.rackpilot')
fs.mkdirSync(home,{recursive:true,mode:0o700})
function save(name,obj){
 const file=path.join(home,name),tmp=file+'.'+process.pid+'.tmp'
 fs.writeFileSync(tmp,JSON.stringify(obj),{mode:0o600,flush:true})
 fs.renameSync(tmp,file)
}
function read(name,def){try{return JSON.parse(fs.readFileSync(path.join(home,name)))}catch(e){if(e.code==='ENOENT')return def;throw e}}
function keys(name){let k=read(name);if(!k){k=utils.generateKeyPairSync('ed25519');save(name,k)}return k}
const hash=b=>crypto.createHash('sha256').update(b).digest('base64url')
module.exports={home,save,read,keys,hash}

