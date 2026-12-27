// Parser adapted from chriszeisler16/tahoe-road-watch worker.mjs. No delivery code.
// I-80 road-change notifier. Cloudflare Worker, D1, ntfy.
export const ROADS='https://roads.dot.ca.gov/?roadnumber=I-80';
export const FEED='https://cwwp2.dot.ca.gov/data/d3/cc/ccStatusD03.json';
const dirs=['East','West'];
const BLOCK=new Set(['RC','ROAD CLOSED','HT']);
const RESTRICT=new Set(['R-1','R-1 MODIFIED','R-2','R-3','ESC','VM']);
const KNOWN=new Set([...BLOCK,...RESTRICT,'R-0','W','MAX','MIN','TH','TS','TTA','TTS','TTSD','NOT REPORTED']);
const fmt=new Intl.DateTimeFormat('en-US',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
const clean=s=>s.replace(/&amp;/gi,'&').replace(/&nbsp;|&#160;/gi,' ').replace(/&#39;|&apos;/gi,"'").replace(/&quot;/gi,'"').replace(/\s+/g,' ').trim();
const localEpoch=now=>{const p=Object.fromEntries(fmt.formatToParts(now).map(x=>[x.type,x.value])); return Date.UTC(+p.year,+p.month-1,+p.day,+p.hour,+p.minute,+p.second)};
function fresh(date,time,now,maxMinutes=12){
  const d=Date.parse(date+'T'+time+'Z');
  const age=(localEpoch(now)-d)/60000;
  if(!Number.isFinite(age)||age < -3||age>maxMinutes)throw Error('Stale or invalid source timestamp: '+date+' '+time);
  return d;
}
function reportTime(raw,now){
  const m=raw.match(/latest reported as of\s+\w+,\s+(\w+)\s+(\d+)(?:st|nd|rd|th)?,\s+(\d{4})\s+at\s+(\d{1,2}):(\d{2})\s*(AM|PM)/i);
  if(!m)throw Error('Written report timestamp not found');
  const months=['January','February','March','April','May','June','July','August','September','October','November','December'];
  const month=months.findIndex(x=>x.toLowerCase()===m[1].toLowerCase())+1;
  if(!month)throw Error('Unknown report month');
  const h=(+m[4]%12)+(m[6].toUpperCase()==='PM'?12:0);
  const date=m[3]+'-'+String(month).padStart(2,'0')+'-'+m[2].padStart(2,'0');
  const time=String(h).padStart(2,'0')+':'+m[5]+':00';
  fresh(date,time,now,20);
  return date+' '+time;
}
const canonical=s=>clean(s).replace(/\bat\s+\d{3,4}\s*hrs\s+on\s+\d{1,2}\/\d{1,2}\/\d{2,4}\b/ig,'').replace(/\bspin spinouts\b/ig,'spinouts').replace(/\s*-\s*Motorists are advised to use an alternate route\.?$/i,'').replace(/\s+/g,' ').trim();
export function parseReport(html,now=new Date()){
  const plain=clean(html.replace(/<[^>]+>/g,' '));
  const stamp=reportTime(plain,now);
  const route=html.match(/<h3[^>]*>\s*I\s*[- ]?80\s*<\/h3>([\s\S]*?)(?:<h3|<\/main>)/i);
  if(!route)throw Error('I-80 route section missing');
  const raw=route[1];
  const start=raw.search(/\[IN THE NORTHERN CALIFORNIA AREA\s*(?:&amp;|&)\s*SIERRA NEVADA\]/i);
  if(start<0)throw Error('Sierra region missing');
  const region=raw.slice(start).replace(/^\[[^\]]+\]/,'').split(/\[BUSINESS 80[^\]]*\]|<hr\b/i)[0];
  const paras=region.split(/<\/p>|<br\s*\/?>/i).map(x=>clean(x.replace(/<[^>]+>/g,' '))).filter(Boolean);
  const result={stamp,East:{blocks:[],chains:[],hazards:[],unknown:[]},West:{blocks:[],chains:[],hazards:[],unknown:[]}};
  let scope=dirs,seen=0;
  for(let p of paras){
    const header=p.match(/^\*{0,2}\s*For (Eastbound|Westbound) Traffic\s*:\s*/i);
    if(header){scope=[header[1].toLowerCase().startsWith('east')?'East':'West'];p=p.slice(header[0].length)}
    if(!p)continue;
    const directional=p.match(/^(?:\*{1,2})?\s*(Eastbound|Westbound)\b/i)||p.match(/\b(?:to|for) (eastbound|westbound) traffic\b/i);
    const target=/\bboth directions\b/i.test(p)?dirs:directional?[directional[1].toLowerCase().startsWith('east')?'East':'West']:scope;
    const s=canonical(p);
    let kind;
    if(/^(?:I[ -]?80|the highway|the road|traffic|eastbound traffic|westbound traffic) (?:is (?:now )?open|has (?:been )?reopened)(?: to all (?:traffic|vehicles))?(?: in both directions)?[.!]?$/i.test(s)){
      for(const d of target)result[d].affirmative=s;
      seen++;continue;
    }
    if(/no (?:traffic )?restrictions (?:are )?(?:reported|in effect)/i.test(s)){seen++;continue;}
    if(/\btrucks?\b|\btruck trailers?\b/i.test(s)&&!/all vehicles|all traffic|all lanes|closed|held|collision|jackknif|blocked/i.test(s)){seen++;continue;}
    if(/\b(?:is|are|remains?|road)\s+closed\b|\btraffic\s+(?:is\s+)?(?:being\s+)?held\b|\b(?:full|total) closure\b|\ball lanes (?:are )?blocked\b|\bno traffic (?:is )?allowed\b/i.test(s)&&!/\b(?:ramp|rest area|lane \d|shoulder)\b/i.test(s))kind='blocks';
    else if(/\bchains?\b|\btraction devices?\b|\bsnow tires\b/i.test(s))kind='chains';
    else if(/collision|jackknif|spinouts?|traffic hazard|lane[s]? (?:are )?(?:blocked|closed)|reduced to|one.way controlled|escort|meter|advisory|fog|snow on|icy|flood|construction|maintenance|delay|speed limit/i.test(s))kind='hazards';
    else kind='unknown';
    for(const d of target)result[d][kind].push(s);
    seen++;
  }
  if(!seen)throw Error('Empty Sierra report');
  for(const d of dirs)for(const k of ['blocks','chains','hazards','unknown'])result[d][k]=[...new Set(result[d][k])].sort();
  return result;
}
export function parseFeed(obj,now=new Date()){
  const records=obj?.data?.map(x=>x.cc).filter(c=>c?.location?.route==='I-80');
  if(!records||records.length<20)throw Error('Incomplete I-80 point feed');
  const out={stamp:null,East:[],West:[]};
  for(const c of records){
    const {recordDate,recordTime}=c.recordTimestamp||{};
    const age=fresh(recordDate,recordTime,now,8);
    const stamp=recordDate+' '+recordTime;
    if(!out.stamp||stamp<out.stamp)out.stamp=stamp;
    const d=c.location.direction;
    if(!dirs.includes(d))continue;
    const status=String(c.statusData?.status||'').toUpperCase();
    if(!KNOWN.has(status))throw Error('Unknown I-80 point status: '+status);
    if(!c.index||!c.location.locationName)throw Error('Point ID/location missing');
    out[d].push({id:c.index,place:c.location.locationName,status});
  }
  if(dirs.some(d=>out[d].length<10))throw Error('Directional feed incomplete');
  for(const d of dirs)out[d].sort((a,b)=>a.id.localeCompare(b.id));
  return out;
}
function stripHtml(value) {
  return value.replace(/<[^>]+>/g, ' ').replace(/&amp;/gi, '&').replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&#39;|&apos;/gi, "'").replace(/&quot;/gi, ' ').replace(/\s+/g, ' ').trim();
}

import {collect} from './public-feed.mjs'
function caltrans(body,source,parser) {
  const data=parser(body)
  const local=Date.parse(data.stamp.replace(' ','T')+'Z')
  const now=new Date(source.retrieved)
  source.issued=local+Math.round((now.getTime()-localEpoch(now))/3600000)*3600000
  return data
}
export function chp(html) {
  if (!/Traffic for\s+(Truckee|Sacramento)/i.test(html)) throw Error('Dispatch missing')
  return [...html.matchAll(/<a\b[^>]*href="\?id=[^"]+"[^>]*>([\s\S]*?)<\/a>/gi)]
    .map(m=>stripHtml(m[1])).filter(line=>/\bI[- ]?80\b/i.test(line)&&/collision|spinout|blocked|closure|hold|hazard|fire|flood|slide|debris|delay|wrong way|sigalert|traffic break|jackknife/i.test(line))
}
export function combine(report,points,incidents=[],sources=[]) {
  const cameras=['Colfax','Kingvale WB','Donner Summit','Donner Lake','Truckee Scales'].map(name=>{
    const key='hwy80at'+name.toLowerCase().replaceAll(' ','')
    return {name,url:'https://cwwp2.dot.ca.gov/data/d3/cctv/image/'+key+'/'+key+'.jpg'}
  })
  const out={cameras,incidents,sources,blocked:false,restricted:false,reliable:!!(report&&points)}
  for(const d of dirs) {
    const t=report?.[d]??{blocks:[],unknown:[],chains:[],hazards:[]}
    const pts=points?.[d]??[]
    const closed=pts.some(p=>['RC','ROAD CLOSED'].includes(p.status))||t.blocks.some(s=>!/held/i.test(s))
    const held=pts.some(p=>p.status==='HT')||t.blocks.some(s=>/held/i.test(s))
    const restriction=!!t.chains.length||pts.some(p=>RESTRICT.has(p.status))
    const unknown=!report||!points||!!t.unknown.length||pts.some(p=>p.status==='NOT REPORTED')
    out.blocked ||= closed||held
    out.restricted ||= restriction||!!t.hazards.length
    out.reliable &&= !unknown
    const details=[...t.blocks,...t.chains,...t.hazards,...t.unknown,...pts.filter(p=>BLOCK.has(p.status)||RESTRICT.has(p.status)||p.status==='NOT REPORTED').map(p=>p.place+' · '+p.status)]
    if(t.affirmative)details.push(t.affirmative)
    const status=closed?'Closure reported':held?'Traffic held':unknown?'Unknown / incomplete':restriction?'Controls reported':t.hazards.length?'Hazards reported':t.affirmative&&pts.length&&pts.every(p=>p.status==='R-0')?'Confirmed open':'No closure reported · open unconfirmed'
    out[d]={status,details}
  }
  return out
}
export async function roads() {
  const results=await Promise.all([
    collect('Caltrans I-80',ROADS,(s,o)=>caltrans(s,o,parseReport)),
    collect('District 3 chain controls',FEED,(s,o)=>caltrans(JSON.parse(s),o,parseFeed)),
    ...[['Truckee','TKCC'],['Sacramento','SACC']].map(([name,id])=>collect('CHP '+name,'https://m.chp.ca.gov/incident.aspx?DispatchId='+id,chp))
  ])
  const result=combine(results[0].data,results[1].data,results.slice(2).flatMap(x=>x.data||[]),results.map(x=>x.source))
  result.reliable &&= results.every(x=>x.data!==null)
  return result
}
