const fs=require('node:fs'),path=require('node:path'),root=__dirname
async function main(){
 const agent=path.join(root,'join-cluster.cjs')
 fs.writeFileSync(agent+'.new',Buffer.from('__AGENT__','base64'),{mode:0o600})
 fs.renameSync(agent+'.new',agent)
 fs.writeFileSync(path.join(root,'start-agent.cjs'),`
const p=require('node:path')
process.env.RACK_HOME=__dirname
process.env.PATH=[__dirname,process.env.PATH].join(p.delimiter)
process.env.RACK_SERVICE='1'
process.chdir(__dirname)
require('./join-cluster.cjs')
`,{mode:0o600})
 console.log('Worker launcher ready.')
 // CONTROLLER_LINK
}
main().catch(e=>{console.error(e.message,e.cause?.message||'');process.exitCode=1})
