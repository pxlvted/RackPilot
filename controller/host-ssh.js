const crypto=require('node:crypto')
const {read,save,home,hash}=require('../worker/common')
const {login}=require('./ssh-setup')
const path=require('node:path')
const fs=require('node:fs')
function identity(n){
 if(!n.tunnel?.expected||!n.tunnel.username)throw Error('Link this server via SSH first.')
 return JSON.stringify([n.pin,n.host,n.port,n.tunnel.username,n.tunnel.expected])
}
const file=n=>'host-'+hash(n.pin)+'.json'
function exists(n){return !!n.tunnel&&fs.existsSync(path.join(home,file(n)))}
function forget(n){fs.rmSync(path.join(home,file(n)),{force:true})}

// Only ciphertext is stored in the credential record. Bind it to both SSH identities.
async function protect(n,input,decrypt){
 const context=Buffer.from(identity(n))
 if(process.platform==='win32'){
  const script=`$ErrorActionPreference="Stop"
Add-Type -AssemblyName System.Security
$data=[Convert]::FromBase64String([Console]::ReadLine())
$context=[Convert]::FromBase64String([Console]::ReadLine())
$result=[Security.Cryptography.ProtectedData]::${decrypt?'Unprotect':'Protect'}($data,$context,[Security.Cryptography.DataProtectionScope]::CurrentUser)
[Console]::Write([Convert]::ToBase64String($result))`
  return new Promise((resolve,reject)=>{
   const child=require('node:child_process').execFile(path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'),
    ['-NoProfile','-NonInteractive','-Command',script],{windowsHide:true,timeout:15000},(error,stdout)=>{
     if(error||!stdout.trim())return reject(Error('Windows credential protection unavailable.'))
     resolve(Buffer.from(stdout,'base64'))
    })
   child.stdin.on('error',()=>reject(Error('Windows credential protection unavailable.')))
   child.stdin.end(input.toString('base64')+'\n'+context.toString('base64')+'\n')
  })
 }
 const keyFile=path.join(home,'host-secret')
 if(!decrypt&&!fs.existsSync(keyFile))fs.writeFileSync(keyFile,crypto.randomBytes(32),{flag:'wx',mode:0o600})
 const key=fs.readFileSync(keyFile)
 if(decrypt){
  const cipher=crypto.createDecipheriv('aes-256-gcm',key,input.subarray(0,12))
  cipher.setAAD(context);cipher.setAuthTag(input.subarray(12,28))
  return Buffer.concat([cipher.update(input.subarray(28)),cipher.final()])
 }
 const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',key,iv)
 cipher.setAAD(context)
 const body=Buffer.concat([cipher.update(input),cipher.final()])
 return Buffer.concat([iv,cipher.getAuthTag(),body])
}
async function remember(n,password,current=()=>true){
 try{
  const sealed=(await protect(n,Buffer.from(password),false)).toString('base64')
  if(!current())throw Error('Host changed')
  save(file(n),{sealed})
 }
 catch{throw Error('Cannot protect the SSH password. Check controller profile access.')}
}
async function savedPassword(n){
 identity(n)
 try{return (await protect(n,Buffer.from(read(file(n)).sealed,'base64'),true)).toString()}
 catch{throw Error('Save the host SSH password from Terminal first.')}
}
async function open(n,password){
 identity(n)
 if(password===undefined)password=await savedPassword(n)
 if(typeof password!=='string'||!password||password.length>4096||/[\r\n\0]/.test(password))throw Error('Enter a valid SSH password.')
 const {username,expected}=n.tunnel
 return login({host:n.host,port:n.port,username,expected,password})
}
async function execute(n,command,timeoutSeconds=60,current=()=>true){
 if(!Number.isInteger(timeoutSeconds)||timeoutSeconds<1||timeoutSeconds>900)throw Error('Choose a timeout of 1-900 seconds.')
 if(typeof command!=='string'||!command.trim()||command.length>8000||command.includes('\0'))throw Error('Invalid SSH command.')
 const c=await open(n)
 try{return await new Promise((resolve,reject)=>{
  if(!current())return reject(Error('SSH link changed before command execution.'))
  const timer=setTimeout(()=>reject(Error('SSH command timed out. Verify host state before retrying.')),timeoutSeconds*1000)
  c.once('close',()=>{clearTimeout(timer);reject(Error('Host disconnected'))})
  c.exec(command,(err,s)=>{
   if(err)return reject(Error('SSH command refused'))
   let output='',truncated=false
   function collect(data){
    output+=data.toString()
    if(output.length>12000){truncated=true;output=output.slice(0,12000)}
   }
   s.stderr.on('data',collect)
   s.on('data',collect).on('error',()=>reject(Error('SSH channel failed'))).on('close',(code,signal)=>{
    clearTimeout(timer);resolve({code,signal,output,truncated})
   })
   s.end()
  })
 })}finally{c.end()}
}
module.exports={savedPassword,remember,exists,forget,open,execute}
