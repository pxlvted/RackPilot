const fs=require('node:fs'),path=require('node:path')
const assets=require('../controller/assets')
const root=path.resolve(__dirname,'..')
function html(standalone=true){
 const policy="default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'none'; form-action 'none'; base-uri 'none'"
 return fs.readFileSync(path.join(root,'public/index.html'),'utf8')
  .replace('<html lang="en">','<html lang="en" data-sandbox="'+(standalone?'public':'local')+'">')
  .replace('<script src="/theme.js">','<meta http-equiv="Content-Security-Policy" content="'+policy+'">\n<script src="/demo.js"></script>\n<script src="/theme.js">')
  .replace('</head>','<link rel="stylesheet" href="/demo.css">\n</head>')
  .replace('<script>const account=ACCOUNT_DATA</script>','')
  .replace('<script src="/live.js"></script>','')
  .replaceAll('src="/','src="./').replaceAll('href="/','href="./')
}
function build(){
 const dir=path.join(root,'.demo-site')
 const page=html()
 const names=new Set([...page.matchAll(/(?:src|href)="\.\/([\w.-]+)"/g)].map(m=>m[1]))
 if(!names.has('demo.js')||names.has('live.js')||page.includes('ACCOUNT_DATA'))throw Error('Invalid demo entry point')
 fs.mkdirSync(dir,{recursive:true})
 const allowed=new Set([...names,'index.html','.nojekyll'])
 for(const old of fs.readdirSync(dir))if(!allowed.has(old))throw Error('Unexpected site file: '+old)
 for(const name of names){
  const src=assets['/'+name]
  if(!src||! /^(public\/(js|css)\/|node_modules\/(lucide|@xterm)\/)/.test(src))throw Error('Invalid asset '+name)
  fs.copyFileSync(path.join(root,src),path.join(dir,name))
 }
 fs.writeFileSync(path.join(dir,'index.html'),page)
 fs.writeFileSync(path.join(dir,'.nojekyll'),'')
 console.log('Built demo-only site with '+names.size+' assets')
}
if(require.main===module)build()
module.exports={html,build}
