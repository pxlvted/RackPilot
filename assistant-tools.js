// One permission-filtered catalog for native function calls and JSON-only providers.
// A trailing ? marks an optional argument. Secrets are collected outside the model.
const diagnostics={
 system:'hostname; id; uname -srmo; cat /etc/os-release; uptime; for cmd in systemctl rc-service docker podman nvidia-smi apt-get apk dnf; do command -v "$cmd" || :; done',
 resources:'uptime; free -m; ps -eo comm,pcpu,pmem --sort=-pcpu | head -16',
 storage:'df -hP; df -iP; if command -v lsblk >/dev/null; then lsblk -o NAME,SIZE,TYPE,FSTYPE,MOUNTPOINT; fi',
 gpu:'nvidia-smi --query-gpu=name,driver_version,temperature.gpu,utilization.gpu,memory.used,memory.total --format=csv',
 services:'if command -v systemctl >/dev/null; then systemctl --failed --no-pager; systemctl list-units --type=service --state=running --no-pager --no-legend; else rc-status; fi',
 containers:'if command -v docker >/dev/null; then docker ps -a --format "{{.Names}}  {{.Image}}  {{.Status}}"; docker stats --no-stream --format "{{.Name}}  {{.CPUPerc}}  {{.MemUsage}}"; else podman ps -a; fi',
 worker:'if command -v systemctl >/dev/null; then systemctl show rackpilot-worker -p ActiveState -p SubState -p Result -p NRestarts -p MainPID; else docker inspect --format "{{.State.Status}} exit={{.State.ExitCode}} restarts={{.RestartCount}}" rackpilot-worker; fi'
}
const catalog={
 list:['Discover workers, exact pins, resource readings, host login availability and running jobs.'],
 'cluster:health':['Summarize online, offline, busy and low memory workers.'],
 'cluster:capacity':['Rank idle workers by free memory on their first GPU. Include CPU-only options.'],
 'cluster:jobs':['List running and recently finished jobs, exit codes and worker pins.'],
 'cluster:find':['Match workers by name, platform or GPU model.','query'],
 inventory:['Inspect hardware, network and mounted volumes.','pin'],
 'disk:summary':['Check free storage and writable drives on a worker.','pin'],
 logs:['Read the latest job output.','pin'],
 start:['Launch a shell command in the worker service environment, possibly a container.','pin name command'],
 stop:['Stop the current worker job.','pin'],
 terminal:['Hand off to interactive HOST SSH and end automation. Output stays local.','pin'],
 'host:targets':['List SSH-linked hosts, pins and saved login availability independently of worker health.'],
 'host:login':['Verify the saved SSH login. Missing passwords are collected privately. Set replace only for an explicit password change or failed authentication.','pin replace?'],
 'host:diagnose':['Run a built-in diagnostic on selected SSH hosts. Topics: '+Object.keys(diagnostics).join(', ')+'.','pins topic'],
 'host:exec':['Run a command or multiline script on the SSH host as the linked login. Returns exit code and output. Default 60 seconds.','pin command timeoutSeconds?'],
 'host:batch':['Run up to 12 ordered SSH commands across servers with one review. Each commands entry is {pin,command}. Fresh shell per entry. Stops on first failure.','commands timeoutSeconds?'],
 progress:['Read training status, run id, step, loss and failure details.'],
 'training:check':['Check idle selected workers, GPU availability, HF support and training conflicts before train.','pins repo? allowCPU?'],
 train:['Start training. Include repo for HF LoRA. Omitting repo creates a new byte GRU. Supply exactly one of sampleId or text.','pins name steps repo? allowCPU? sampleId? text?'],
 cancel:['Cancel the active training run using the id from progress.','id'],
 hub:['Search Hugging Face text generation model IDs.','query'],
 'hub:inspect':['Check model architecture, safetensors, access, license and revision on Hugging Face.','repo'],
 'datasets:search':['Search public Hugging Face datasets by topic. Returns dataset IDs and licenses.','query'],
 'datasets:splits':['Get available configurations and splits.','dataset'],
 'datasets:columns':['Inspect a few example values and column types before choosing text fields.','dataset config split'],
 'datasets:rows':['Stage a text sample from a split. Returns sampleId for train. Specify text columns in order.','dataset config split fields? offset? length?'],
 'samples:list':['List staged training sample IDs and sources for this tab.'],
 'samples:combine':['Join multiple staged sample IDs into one new sample with duplicate paragraphs removed.','sampleIds'],
 'chat:state':['Inspect hosted chat status, session id and shared conversation.'],
 'chat:adapters':['List installed trained models by title and ID, including scratch models and LoRA adapters.'],
 'chat:load':['Load a base model or its fine-tuned adapter for shared chat.','pins repo adapter? allowCPU?'],
 'chat:send':['Send one prompt to the ready hosted model.','id text maxTokens temperature'],
 'chat:stop':['Stop generating a response.','id'],
 'chat:clear':['Clear shared conversation history.','id'],
 'chat:unload':['Unload hosted model and release resources.','id'],
 'models:list':['List trained models, local and shared cached models and download status.','pin'],
 'models:settings':['Read shared storage and local cache preferences.','pin'],
 'models:configure':['Set shared model server and local retention for a worker.','pin server keep'],
 'models:download':['Download a model to configured worker storage.','pin repo'],
 'models:delete':['Delete cached model using key from models:list.','pin repo key'],
 storage:['Set worker-local models, data, cache and output locations. Preserve unchanged locations.','pin storage'],
 'drives:scan':['Find host drives that can be shared with the container.','pin'],
 'drives:share':['Share a drive using its scan token.','pin token mount'],
 'setup:inspect':['Fetch SSH host key for user verification.','host port reinstall?'],
 'setup:start':['Install and link via SSH only after verifying fingerprint. User supplies password separately.','host port username expected reinstall?'],
 'setup:status':['Read SSH installation progress.'],
 remove:['Remove worker record and saved SSH login.','pin'],
 'updates:status':['Read fleet update progress and versions.'],
 'updates:start':['Roll out packaged worker version to all eligible servers.'],
 'updates:restart':['Restart a staged Docker worker.','pin'],
 'accounts:list':['List dashboard users and permissions.'],
 'accounts:create':['Create user with specified rights.','name rights'],
 'accounts:edit':['Update user. Preserve intended permissions. Set changePassword only for a requested password reset.','name rights disabled changePassword?'],
 'ask':['Request missing non-secret information in chat, then continue the same task with the answer.','question'],
 'note':['Give one short progress update between actions and keep working. Prefer text alongside a tool call.','summary'],
 done:['Finish current task with verified results.','summary'],
 pause:['Stop and ask for missing information or report a blocker.','summary']
}
const array={type:'array',items:{type:'string'}}
const bool={type:'boolean'}
const fields={
 topic:{type:'string',enum:Object.keys(diagnostics)},
 timeoutSeconds:{type:'integer',minimum:1,maximum:900},
 command:{type:'string',minLength:1,maxLength:8000},
 commands:{type:'array',minItems:1,maxItems:12,items:{type:'object',additionalProperties:false,required:['pin','command'],properties:{pin:{type:'string'},command:{type:'string',minLength:1,maxLength:8000}}}},
 pin:{type:'string',description:'Exact worker pin from list'},pins:array,rights:array,fields:array,sampleIds:array,
 replace:bool,allowCPU:bool,server:bool,keep:bool,mount:bool,reinstall:bool,disabled:bool,changePassword:bool,
 storage:{type:'object',required:['locations'],properties:{locations:{type:'object',additionalProperties:{type:'object',required:['drive','folder'],properties:{drive:{type:'string'},folder:{type:'string'}}}}}},
 repo:{type:'string',description:'owner/model'},temperature:{type:'number',minimum:0,maximum:2}
}
for(const [name,min,max] of [['steps',1,500000],['port',1,65535],['maxTokens',1,1024],['length',1,100],['offset',0,10000000]])
 fields[name]={type:'integer',minimum:min,maximum:max}
function operations(base){
 const extra=['cluster:health','cluster:capacity','cluster:jobs','cluster:find','disk:summary']
 if(base.includes('train'))extra.push('training:check','datasets:columns','samples:list','samples:combine')
 if(base.includes('hub'))extra.push('hub:inspect')
 if(base.includes('host:exec'))extra.push('host:login','host:diagnose','host:batch')
 return [...new Set([...base,...extra])].filter(op=>Object.hasOwn(catalog,op))
}
function tools(ops){
 return ops.map(op=>{
  const [description,args='']=catalog[op],properties={},required=[]
  for(const arg of args.split(' ').filter(Boolean)){
   const name=arg.replace('?','')
   properties[name]=fields[name]||{type:'string'}
   if(name===arg)required.push(name)
  }
  return {type:'function',function:{name:op.replace(':','_'),description,parameters:{type:'object',properties,required,additionalProperties:false}}}
 })
}
function validate(action,ops){
 const def=tools(ops).find(t=>t.function.name===action.op?.replace?.(':','_'))?.function
 if(!def||!ops.includes(action.op))return 'Unknown or unauthorized tool. Choose an available tool.'
 const {properties,required}=def.parameters
 for(const key of required)if(action[key]==null||action[key]==='')return 'Missing '+key+' for '+action.op
 for(const [key,value] of Object.entries(action)){
  if(key==='op')continue
  if(!Object.hasOwn(properties,key))return 'Unexpected field '+key+' for '+action.op
  const f=properties[key]
  if(key==='commands'){
   if(!Array.isArray(value)||!value.length||value.length>12||value.some(x=>!x||typeof x.pin!=='string'||!x.pin||typeof x.command!=='string'||!x.command.trim()||x.command.length>8000||Object.keys(x).length!==2))return 'Use 1-12 commands with only pin and command in each.'
   continue
  }
  if(f.enum&&!f.enum.includes(value))return 'Choose '+key+' from '+f.enum.join(', ')
  const valid=f.type==='array'?Array.isArray(value)&&value.every(v=>typeof v==='string'):
   f.type==='integer'?Number.isInteger(value):typeof value===f.type&&value!==null
  if(!valid||value<f.minimum||value>f.maximum)return 'Invalid '+key+' for '+action.op+' (expected '+f.type+')'
 }
 if(action.op==='train'&&!!action.sampleId===!!action.text)return 'Supply either sampleId or text for training.'
 if(action.op==='host:diagnose'&&(!action.pins.length||action.pins.length>12||new Set(action.pins).size!==action.pins.length))return 'Select 1-12 distinct host pins.'
 if(action.op==='host:exec'&&(!action.command.trim()||action.command.length>8000))return 'Use a command of 1-8000 characters.'
}
module.exports={catalog,operations,tools,validate,diagnostics}
