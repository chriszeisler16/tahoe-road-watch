// I-80 road-change notifier. Cloudflare Worker, D1, Pushover.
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
    if(/no (?:traffic )?restrictions (?:are )?(?:reported|in effect)/i.test(s)){seen++;continue;}
    if(/\btrucks?\b|\btruck trailers?\b/i.test(s)&&!/all vehicles|all traffic|all lanes/i.test(s)){seen++;continue;}
    if(/\b(?:is|are|remains?|road)\s+closed\b|\btraffic\s+(?:is\s+)?(?:being\s+)?held\b|\b(?:full|total) closure\b|\ball lanes (?:are )?blocked\b|\bno traffic (?:is )?allowed\b/i.test(s)&&!/\b(?:ramp|rest area|lane \d|shoulder)\b/i.test(s))kind='blocks';
    else if(/\bchains?\b|\btraction devices?\b|\bsnow tires\b/i.test(s))kind='chains';
    else if(/collision|spinouts?|traffic hazard|lane[s]? (?:are )?(?:blocked|closed)|reduced to|one.way controlled|escort|meter|advisory|fog|snow on|icy|flood|construction|maintenance|delay|speed limit/i.test(s))kind='hazards';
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
export function snapshot(report,feed,previous=null){
  const snap={reportStamp:report.stamp,feedStamp:feed.stamp};
  for(const d of dirs){
    const pts=feed[d], old=previous?.[d];
    if(old?.points.some(p=>!pts.some(q=>q.id===p.id)))throw Error('Previously known feed point missing in '+d);
    const pointBlocks=pts.filter(p=>BLOCK.has(p.status));
    const restricted=pts.filter(p=>RESTRICT.has(p.status));
    const text=report[d];
    // Unknown wording must not become a mistaken reopening.
    const unknown=text.unknown.length>0 || pts.some(p=>p.status==='NOT REPORTED');
    if(!text.blocks.length&&!pointBlocks.length&&unknown)throw Error('Cannot confirm '+d+' status: unknown report/feed wording');
    snap[d]={blocked:!!(text.blocks.length||pointBlocks.length),textBlocks:text.blocks,pointBlocks,chains:text.chains,restricted, hazards:text.hazards,points:pts};
  }
  return snap;
}
const key=x=>JSON.stringify(x);
const pointKey=p=>[p.id,p.status];
export function changes(prev,next){
  if(!prev)return [];
  const lines=[];
  for(const d of dirs){
    const a=prev[d],b=next[d],label=d+'bound';
    if(a.blocked&&!b.blocked)lines.push(label+' I-80: both official sources no longer report a closure or traffic hold.');
    else if(!a.blocked&&b.blocked)lines.push(label+' I-80: closure or hold reported.');
    else if(a.blocked&&b.blocked&&(key(a.textBlocks)!==key(b.textBlocks)||key(a.pointBlocks.map(pointKey))!==key(b.pointBlocks.map(pointKey))))lines.push(label+' closure/hold locations updated; through travel not confirmed.');
    if(key(a.chains)!==key(b.chains)||key(a.restricted.map(pointKey))!==key(b.restricted.map(pointKey)))lines.push(label+' chain controls / restrictions changed.');
    if(key(a.hazards)!==key(b.hazards)&&b.hazards.some(x=>/collision|spinout|blocked|reduced to|flood|delay/i.test(x)))lines.push(label+' traffic hazard report updated.');
  }
  return lines;
}
function details(s){
  return dirs.map(d=>{
    const x=s[d];
    const blocks=[...x.textBlocks,...x.pointBlocks.map(p=>p.place+' ('+p.status+')')];
    const chain=x.chains.length?x.chains.join('; '):x.restricted.length?'Active controls/escort: '+x.restricted.map(p=>p.place+' '+p.status).join(', '):'No active chain controls reported in checked sources';
    return d+'bound: '+(x.blocked?'CLOSED/HELD — '+blocks.join('; '):'No full closure or hold reported')+'\n'+chain;
  }).join('\n\n');
}
async function fetchOK(url,opts={}){
  const r=await fetch(url,{...opts,signal:AbortSignal.timeout(12000),headers:{'User-Agent':'TahoeRoadWatch/1.0 (personal travel condition monitor)','Cache-Control':'no-cache',...(opts.headers||{})}});
  if(!r.ok)throw Error('HTTP '+r.status+' for '+new URL(url).hostname);
  return r;
}
export async function push(env,title,message){
  const token=env.PUSHOVER_APP_TOKEN?.trim();
  const user=env.PUSHOVER_USER_KEY?.trim();
  // Keep the existing route during provisioning. Never double-send on timeout.
  if(token && user){
    const body=new URLSearchParams({
      token,user,title:title.slice(0,250),priority:'1',
      message:message.length>1024?message.slice(0,1023)+'…':message,
      url:ROADS,url_title:'Check Caltrans I-80'
    });
    const response=await fetchOK('https://api.pushover.net/1/messages.json',{method:'POST',body});
    if((await response.json()).status!==1)throw Error('Pushover rejected the alert');
    return;
  }
  if(token || user)console.warn('Incomplete Pushover configuration; using ntfy');
  if(!/^[A-Za-z0-9_-]{20,64}$/.test(env.NTFY_TOPIC||''))throw Error('Configure a random NTFY_TOPIC secret (20–64 chars)');
  const headers={'Content-Type':'application/json'};
  if(env.NTFY_TOKEN)headers.Authorization='Bearer '+env.NTFY_TOKEN;
  await fetchOK('https://ntfy.sh',{method:'POST',headers,body:JSON.stringify({topic:env.NTFY_TOPIC,title,message:message.slice(0,3900),priority:4,tags:['traffic_light'],click:ROADS})});
}
export async function run(env){
  const db=env.DB, owner=crypto.randomUUID(), t=Date.now();
  // Atomic lease prevents overlapping cron runs from sending duplicates.
  const lock=await db.prepare('UPDATE monitor SET owner=?, lease_until=? WHERE id=1 AND lease_until<?').bind(owner,t+55000,t).run();
  if(!lock.meta.changes)return;
  try{
    const row=await db.prepare('SELECT state FROM monitor WHERE id=1').first();
    const prev=row.state?JSON.parse(row.state):null;
    const [rr,fr]=await Promise.all([fetchOK(ROADS),fetchOK(FEED)]);
    const now=new Date();
    const [html,feed]=await Promise.all([rr.text(),fr.json()]);
    const next=snapshot(parseReport(html,now),parseFeed(feed,now),prev);
    const delta=changes(prev,next);
    // One initial status notification proves the pipeline; subsequent runs send only changes.
    if(!prev || delta.length){
      const reopen=prev && dirs.some(d=>prev[d].blocked&&!next[d].blocked);
      const title=!prev?'I-80 monitor activated':reopen?'I-80 reopening update':'I-80 road conditions changed';
      await push(env,title,(prev?delta.join('\n'):'Initial official road status; not a reopening alert.')+'\n\n'+details(next)+'\n\nCaltrans report '+next.reportStamp+' PT; point feed '+next.feedStamp+' PT. Recheck live before travel. No closure does not mean safe conditions.\n'+ROADS);
    }
    await db.prepare('UPDATE monitor SET state=?, last_ok=?, last_error=NULL WHERE id=1 AND owner=?').bind(JSON.stringify(next),new Date().toISOString(),owner).run();
    console.log(prev?(delta.length?'Alert sent: '+delta.join(' | '):'No change'):'Initial baseline recorded');
  }catch(e){
    // Never replace last good state on a stale/malformed response or failed delivery.
    await db.prepare('UPDATE monitor SET last_error=? WHERE id=1 AND owner=?').bind(String(e).slice(0,300),owner).run();
    console.error('Check failed (baseline preserved):',String(e));throw e;
  }finally{
    await db.prepare('UPDATE monitor SET lease_until=0, owner=NULL WHERE id=1 AND owner=?').bind(owner).run();
  }
}
export default {async scheduled(controller,env,ctx){ctx.waitUntil(run(env))},async fetch(){return new Response('Not found',{status:404})}};
