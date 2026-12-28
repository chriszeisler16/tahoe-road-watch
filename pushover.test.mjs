import assert from 'node:assert/strict';
import {push,ROADS} from './worker.mjs';
const env={PUSHOVER_APP_TOKEN:'app',PUSHOVER_USER_KEY:'user',NTFY_TOPIC:'a'.repeat(30)};
const calls=[];
let response={status:1};
globalThis.fetch=async (url,options)=>{
  calls.push({url,...options});
  return Response.json(response);
};
await push(env,'Test','A & B');
assert.equal(calls[0].url,'https://api.pushover.net/1/messages.json');
assert.deepEqual(Object.fromEntries(calls[0].body),{
  token:'app',user:'user',title:'Test',message:'A & B',priority:'1',url:ROADS,url_title:'Check Caltrans I-80'
});
await push(env,'Test','a'.repeat(2000));
assert.equal(calls[1].body.get('message').length,1024);
response={status:0};
await assert.rejects(push(env,'Test','Rejected'),/rejected/);
assert.equal(calls.length,3);
await push({NTFY_TOPIC:env.NTFY_TOPIC},'Test','Legacy');
assert.equal(calls[3].url,'https://ntfy.sh');
