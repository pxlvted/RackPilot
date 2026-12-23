const assert=require('node:assert/strict')
const parse=require('./chat-corpus')
const pairs=parse('User: One\nAssistant: Two\n\nUser: Three\nAssistant: Four').split('\n')
assert.equal(pairs.length,2)
assert.equal(JSON.parse(pairs[1])[1].content,'Four')
const messages=[{role:'system',content:'Brief'},...pairs.flatMap(line=>JSON.parse(line))]
assert.deepEqual(JSON.parse(parse(JSON.stringify({messages}))),messages)
for(const bad of ['', 'User: incomplete', '{}', '{"messages":[]}', JSON.stringify({messages:messages.slice(0,-1)})]){
 assert.throws(()=>parse(bad))
}
require('./placement').place({chatTraining:true},[async()=>({placement:1})],['old'])
 .then(()=>assert.fail('Accepted old worker'),e=>assert.match(e.message,/Update all selected/))
