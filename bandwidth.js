// Use observed throughput and the normal authenticated SSH handshake as a
// congestion signal. No synthetic speed tests or separate listening ports.
const KiB=1024,minimum=64*KiB,initial=512*KiB,maximum=32*1024*KiB
function monitor(now=Date.now){
 let limit=initial,base=Infinity,delay=null,seen=null,slow=false,fresh=false,quiet=0,rx=null,tx=null
 function feedback(ms){
  if(!Number.isFinite(ms)||ms<0)return
  delay=Math.round(ms)
  seen=now()
  fresh=true
  base=Math.min(base,delay)
  if(delay>Math.min(2000,base*1.6+120))slow=true
 }
 function sample(rows){
  rows=rows.filter(r=>!/^lo[0-9]*$|loopback/i.test(r.iface||''))
  function speed(key){
   const rates=rows.map(r=>r[key]).filter(v=>Number.isFinite(v)&&v>=0)
   return rates.length?Math.round(Math.max(...rates)):null
  }
  rx=speed('rx_sec')
  tx=speed('tx_sec')
  const traffic=Math.max(rx,tx)
  const busy=traffic>=limit*0.65
  const stale=seen===null||now()-seen>30000
  if(slow||stale&&traffic>minimum){
   const target=traffic>minimum?Math.min(traffic*0.75,limit*0.6):limit*0.6
   limit=Math.max(minimum,Math.floor(target))
   quiet=0
  }else if(busy&&fresh&&!stale){
   limit=Math.min(maximum,Math.ceil(limit*1.16))
   quiet=0
  }else if(++quiet>=6){
   limit=initial
   quiet=0
  }
  slow=false
  fresh=false
  return {rx,tx,limit,handshake:stale?null:delay}
 }
 return {feedback,sample}
}

// One outgoing budget per peer. Short control messages bypass bulk queues.
const peers=new WeakMap(),local={}
function peer(node){
 if(!peers.has(node))peers.set(node,{rate:initial,next:0})
 return peers.get(node)
}
function setRate(node,rate){
 if(Number.isFinite(rate))peer(node).rate=Math.max(minimum,Math.min(maximum,rate))
}
async function write(stream,data,node=local,valid=()=>true){
 const bytes=Buffer.isBuffer(data)?data:Buffer.from(data)
 if(bytes.length<=32768){if(valid()&&!stream.destroyed&&!stream.writableEnded)stream.write(bytes);return}
 const budget=peer(node)
 for(let offset=0;offset<bytes.length;offset+=32768){
  const chunk=bytes.subarray(offset,offset+32768)
  const now=performance.now(),start=Math.max(budget.next,now)
  budget.next=start+1000*chunk.length/budget.rate
  if(start>now)await new Promise(resolve=>setTimeout(resolve,start-now))
  if(!valid()||stream.destroyed||stream.writableEnded)return
  if(stream.write(chunk)===false)await new Promise(resolve=>{
   function done(){stream.off('drain',done);stream.off('close',done);resolve()}
   stream.once('drain',done).once('close',done)
  })
 }
}
module.exports={monitor,setRate,write,local,initial}
