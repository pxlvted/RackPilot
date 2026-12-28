const assert=require('node:assert/strict'),fs=require('node:fs'),{once}=require('node:events')
const home=process.env.RACK_HOME=fs.mkdtempSync(require('node:path').join(require('node:os').tmpdir(),'rack-net-'))
process.env.PORT='13982'
const {gateway,targets}=require('../controller/dashboard-network')
const child=require('node:child_process').spawn(process.execPath,['controller/dashboard.js'],{stdio:['ignore','pipe','inherit']})
async function test(){
 const ip='127.0.0.2',origin='http://'+ip+':13982',local='http://127.0.0.1:13982'
 const peers=new (require('node:net').BlockList)()
 peers.addSubnet('127.0.0.0',8)
 let server
 try{
  await once(child.stdout,'data')
  const [lan,tail]=targets({Ethernet:[{family:'IPv4',address:'192.168.1.2',cidr:'192.168.1.2/24'}],Tailscale:[{family:'IPv4',address:'100.64.0.1'}]})
  assert(lan.peers.check('192.168.1.3'))
  assert(!lan.peers.check('192.168.2.3'))
  assert(tail.peers.check('100.64.0.2'))
  assert(!tail.peers.check('192.168.1.3'))
  server=gateway(ip,peers,13982).listen(13982,ip)
  await once(server,'listening')
  const credentials={name:'owner',password:require('node:crypto').randomUUID()}
  function post(op,headers={}){
   return new Promise((resolve,reject)=>{
    require('node:http').request(origin+'/api',{method:'POST',headers:{origin,'content-type':'application/json',...headers}},res=>{
     res.resume();resolve(res)
    }).on('error',reject).end(JSON.stringify({op,...credentials}))
   })
  }
  assert.match(await (await fetch(origin)).text(),/const setup=true/)
  const create=()=>fetch(origin+'/api',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({op:'auth:setup',...credentials})})
  assert.equal((await post('auth:setup',{origin:local})).statusCode,403)
  const setup=await create()
  assert.deepEqual(await setup.json(),{})
  assert.match((await (await create()).json()).error,/Already configured/)
  assert.match(await (await fetch(origin)).text(),/const setup=false/)
  assert.equal((await post('list',{origin:local})).statusCode,403)
  assert.equal((await post('list',{host:ip+':1234'})).statusCode,403)
  assert.equal((await post('list')).statusCode,401)
  const value=(await post('auth:login')).headers['set-cookie'][0]
  assert.doesNotMatch(value,/; Secure/i)
  assert.match(value,/; HttpOnly; SameSite=Strict/)
  const cookie=value.split(';')[0]
  assert.equal((await post('list',{cookie})).statusCode,200)
  const WebSocket=require('ws')
  const ws=new WebSocket(origin.replace('http','ws')+'/ssh/test',{origin,headers:{cookie}})
  await once(ws,'open')
  await once(ws,'close')
  assert.equal(fs.existsSync(require('node:path').join(home,'dashboard-tls.json')),false)
  console.log('Network tests passed')
 }finally{
  server?.close()
  const done=once(child,'exit');child.kill();await done
  fs.rmSync(home,{recursive:true,force:true})
 }
}
test().catch(e=>{console.error(e);process.exitCode=1})

