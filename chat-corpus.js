// Accept the model-card provider's plain turns or one messages object per line.
module.exports=function chatCorpus(input){
 const text=String(input||'').trim()
 const rows=[]
 function add(messages,line){
  const invalid=()=>Error('Check conversation at line '+line+'. Use an optional system message, then alternating user and assistant messages ending with a reply.')
  if(!Array.isArray(messages)||messages.length<2||messages.length>33)throw invalid()
  let expected='user'
  const turns=messages.map((m,i)=>{
   if(typeof m?.content!=='string'||!m.content.trim())throw invalid()
   if(i!==0||m.role!=='system'){
    if(m.role!==expected)throw invalid()
    expected=expected==='user'?'assistant':'user'
   }
   return {role:m.role,content:m.content}
  })
  if(expected!=='user')throw invalid()
  rows.push(JSON.stringify(turns))
 }
 if(/^User:/i.test(text)){
  for(const pair of text.split(/\r?\n(?=User:)/i)){
   const parts=pair.split(/\r?\nAssistant:/i)
   if(parts.length!==2)throw Error('Use User: and Assistant: on separate lines for each pair.')
   add([{role:'user',content:parts[0].slice(5).trim()},{role:'assistant',content:parts[1].trim()}],1)
  }
 }else{
  text.split(/\r?\n/).forEach((line,i)=>{
   if(!line.trim())return
   let row
   try{row=JSON.parse(line)}catch{throw Error('Invalid JSONL at line '+(i+1)+'. Use one messages object per line or User: and Assistant: pairs.')}
   add(row?.messages,i+1)
  })
 }
 if(!rows.length)throw Error('Add at least one conversation')
 const corpus=rows.join('\n')
 if(Buffer.byteLength(corpus)>3500000)throw Error('Split the conversations into smaller files')
 return corpus
}
