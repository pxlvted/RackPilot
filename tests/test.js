// New links go through SSH. Exercise installation and the host/worker tunnel separately.
const {spawnSync}=require('node:child_process')
for(const test of ['test-ssh-setup.js','test-tunnel.js']){
 const result=spawnSync(process.execPath,[require.resolve('./'+test)],{stdio:'inherit'})
 if(result.error)throw result.error
 if(result.status!==0)process.exit(result.status||1)
}
