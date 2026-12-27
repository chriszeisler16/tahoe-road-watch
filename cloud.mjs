import {readFileSync,writeFileSync,copyFileSync,mkdirSync} from 'node:fs'
import {roads} from './roads.mjs'
import {weather} from './weather.mjs'
import {mountain} from './mountain.mjs'
import {assess} from './engine.mjs'
import {gzipSync,gunzipSync} from 'node:zlib'
const dir='site/'
mkdirSync(dir,{recursive:true})
let prior={}
try{prior=JSON.parse(gunzipSync(readFileSync(dir+'cache.gz')))}catch{}
const now=Date.now(),due=(k,min)=>!prior[k]||now-prior[k].at>=min*60000
const run=async(k,minutes,fn)=>due(k,minutes)?{at:now,value:await fn()}:prior[k]
const [r,w,m]=await Promise.all([roads(),run('weather',prior.storm?55:180,weather),run('mountain',prior.storm?15:45,mountain)])
const a=assess({roads:r,weather:w.value,mountain:m.value,now,calendar:null})
const history=[{t:now,snow:a.snow,decision:a.decision},...(prior.history||[])].slice(0,80)
const data={now,decision:a.decision,risk:a.risk,reason:'Public conditions only. No personal travel clearance. '+a.reason,
 days:a.days,weather:{hours:w.value.hours.filter(x=>x.t+3600000>now).map(({nwsPeriod,route,...h})=>({...h,route:route.map(({nwsPeriod,...v})=>v)}))},
 roads:r,mountain:m.value,sources:[...r.sources,...w.value.sources,...m.value.sources],busy:null,
 agents:a.agents.map(({name,finding,confidence,objection,recommendation})=>({name,finding,confidence,objection,recommendation})),history,
 alerts:[{t:now,priority:'Cloud',status:'Read only',message:'GitHub schedules can lag. Verify road reports before departure.'}]}
writeFileSync(dir+'cache.gz',gzipSync(JSON.stringify({weather:w,mountain:m,history,storm:a.storm||a.active})))
writeFileSync(dir+'conditions.json',JSON.stringify(data))
copyFileSync('tripdesk.html',dir+'index.html')
writeFileSync(dir+'.nojekyll','')
console.log(a.decision,a.risk,data.weather.hours.length,'hours',data.sources.filter(s=>s.error).map(s=>s.name))
