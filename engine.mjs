const H=3600000
export const zone='America/Los_Angeles'
export const day=t=>new Date(t).toLocaleDateString('sv-SE',{timeZone:zone})
export const hour=t=>+new Date(t).toLocaleTimeString('en-GB',{timeZone:zone,hour:'2-digit',hourCycle:'h23'})
export const defaults={thresholds:[6,12,18,24,36],briefing:false,imminent:false,location:'SF',cooldown:180,minSnow:6,daysOff:[]}
const time=t=>new Date(t).toLocaleString('en-US',{timeZone:zone,weekday:'short',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})
const sum=(a,k)=>a.length&&a.every(x=>Number.isFinite(x[k]))?Math.round(a.reduce((n,x)=>n+x[k],0)*10)/10:null
const grade=(v,limits)=>Number.isFinite(v)?limits.filter(l=>v>=l).length*25:null
export const roles={
Weather:'Compare hourly snow, phase, wind, elevation and timing. Flag uncertainty and storms behind storms.',
Roads:'Reject stale feeds. Inspect directional controls and weather along the route at passage plus delay margin.',
Mountain:'Distinguish observed lift status from inferred powder preservation, wind exposure and operating potential.',
Logistics:'Use free/busy only. Reserve daylight, work, sleep and arrival setup on both legs.',
Reviewer:'Independently veto incomplete, unsafe or unrealistic proposals. Identify failure and reversal evidence.',
Coordinator:'Compare itineraries in safety-first order. Resolve requests once. Keep unresolved objections binding.'}
export function assess({weather:w,roads:r,mountain:m,calendar:c,prefs:p=defaults,now=Date.now(),previous={},feedback=[]}){
 const hours=w.hours.filter(x=>x.t>=now-H).sort((a,b)=>a.t-b.t),events=[],agents=[]
 const emit=(from,to,type,data)=>events.push({from,to,type,data,t:now})
 function record(name,finding,confidence,objection,recommendation,evidence=[]){
 const a={name,finding,confidence,objection,recommendation,evidence,t:now,prior:previous[name]?.finding||null}
 agents.push(a);emit(name,'Coordinator','finding',a);return a}
 const dates=[...new Set(hours.map(x=>day(x.t)))].slice(0,7)
 const snow=sum(hours.slice(0,168),'summit'),onset=hours.find(x=>x.summit>=0.1)?.t??null
 const storm=hours.slice(0,72).some(x=>x.summit>=.4||x.route?.some(y=>y.snow>=.2))||sum(hours.slice(0,72),'summit')>=6
 const active=p.imminent||r.blocked||r.restricted||hours.slice(0,3).some(x=>x.summit>=.2)
 const wx=record('Weather',snow==null?'Incomplete summit forecast':snow+' in summit total over available week · '+(onset?time(onset)+' first ≥0.1 in/h':'no clear onset'),w.reliable?'Moderate':'Low',w.reliable?'':'Forecast unverified','Recheck phase and onset',w.sources)
 for(const to of ['Roads','Mountain'])emit('Weather',to,storm?'storm':'forecast',{storm,onset,snow})
 const hazard=r.restricted||r.incidents?.some(v=>!/\bofr\b|off.?ramp/i.test(v)||/blocked|closure|spinout/i.test(v))||hours.slice(0,7).some(x=>x.route?.slice(0,9).some(y=>y.snow>0||y.visibility!=null&&y.visibility<2||y.gust>=40||y.temp<=35&&y.rain>0))
 const risk=r.blocked?'Red':hazard?'Orange':!r.reliable||!w.reliable||!hours.length?'Gray':!r.incidents?.length&&r.East.status==='Confirmed open'&&r.West.status==='Confirmed open'?'Green':'Yellow'
 const road=record('Roads','EB '+r.East.status+' · WB '+r.West.status,r.reliable?'High':'Low',risk==='Green'?'':'Travel clearance withheld · '+risk,'Verify both directions on QuickMap',r.sources)
 const targets=m.lifts.filter(x=>/martis|comstock|promised|backside|lookout/i.test(x.name))
 const open=targets.filter(x=>/^open$/i.test(x.status)).length
 const mt=record('Mountain',targets.length?open+' of '+targets.length+' tracked lifts reporting open':'Priority lifts unknown',m.reliable?'Moderate':'Low',!m.reliable||!open?'Priority terrain unconfirmed':'','Check patrol releases and wind holds',m.sources)
 const busy=c&&now>=c.at&&now-c.at<12*H?c.busy:null
 const freeDay=t=>[0,6].includes(new Date(day(t)+'T12:00Z').getUTCDay())||p.daysOff?.includes(day(t))
 const windows=hours.filter(x=>x.t>now&&hour(x.t)>=8&&hour(x.t)<=9&&busy&&x.t+8*H<=c.until&&!busy.some(b=>Date.parse(b.start)<x.t+8*H&&Date.parse(b.end)>x.t)&&freeDay(x.t))
 const log=record('Logistics',busy?windows.length+' off-work start times clear of calendar blocks':'Free/busy unknown',busy?'Moderate':'Low',busy?'':'Refresh calendar','Protect 9–5 and allow 8 hours including setup')
 emit('Logistics','Roads','check passages',windows.map(x=>x.t))
 function path(x,reverse){
 let series=hours.filter(y=>y.t>=x.t&&y.t<x.t+8*H)
 return series.length===8&&series.every((y,i)=>y.t===x.t+i*H&&y.route?.length>=9&&y.route.slice(0,9).every((z,j)=>{
 let eta=[0,2,3,3,4,4,4,5,6][j];if(reverse)eta=6-eta
 return i<eta-2||i>eta+2||['snow','rain','visibility','gust','temp'].every(k=>Number.isFinite(z[k]))&&z.snow===0&&z.rain===0&&z.visibility>=5&&z.gust<30&&z.temp>32
 }))
 }
 const out=windows.filter(x=>path(x,false)),back=windows.filter(x=>path(x,true))
 emit('Roads','Coordinator','screened',{out:out.map(x=>x.t),back:back.map(x=>x.t)})
 let days=dates.map((date,i)=>{
 let a=hours.filter(x=>day(x.t)===date),ride=a.filter(x=>hour(x.t)>=9&&hour(x.t)<16),start=ride[0]?.t
 let night=hours.filter(x=>x.t>=start-17*H&&x.t<start),fresh=night.length===17?sum(night,'summit'):null
 let complete=ride.length===7&&ride.every(x=>[x.gust,x.visibility,x.temp,x.rain].every(Number.isFinite))
 let gust=complete?Math.max(...ride.map(x=>x.gust)):null
 let departure=out.filter(x=>day(x.t)<date&&start-x.t<=72*H).at(-1),ret=back.find(x=>day(x.t)>date&&x.t-start<=72*H)
 let weekend=[0,6].includes(new Date(date+'T12:00Z').getUTCDay())
 const fit=freeDay(start||now)&&busy&&start&&!busy.some(b=>Date.parse(b.start)<start+8*H&&Date.parse(b.end)>start)
 let scores={powder:grade(fresh,[1,4,8,12]),quality:complete?Math.max(0,100-25*rideRisk(ride,night)):null,operations:complete?100-grade(gust,[20,30,40,50]):null,terrain:i===0&&m.reliable&&targets.length?25*Math.round(4*open/targets.length):null,crowds:weekend||/12-2[4-9]|12-3|01-0[1-3]/.test(date)?25:75,travel:({Red:0,Orange:25,Yellow:50,Green:100})[risk]??null,confidence:w.reliable&&complete?(i<3?75:50):null}
 let vals=[scores.powder,scores.quality,scores.operations,scores.crowds,scores.confidence]
 let merit=vals.includes(null)?null:Math.round((vals[0]*.4+vals[1]*.25+vals[2]*.2+vals[3]*.05+vals[4]*.1)/5)*5
 scores.overall=merit==null||scores.travel==null?null:Math.min(merit,scores.travel,scores.terrain??50)
 return {date,...Object.fromEntries(['base','mid','summit'].map(k=>[k,sum(a,k)])),fresh,scores,merit,fit:!!fit,departure:fit&&departure&&ret?time(departure.t)+' · tentative':null,returnWindow:fit&&departure&&ret?time(ret.t)+' · tentative':null}
 }).sort((a,b)=>(b.merit??-1)-(a.merit??-1))
 days.forEach((d,i)=>d.rank=d.merit==null?null:i+1)
 for(const d of days){
 const concerns=[!d.fit&&'work or calendar',!d.departure&&'no complete travel pair',d.scores.operations<=50&&'wind exposure',risk!=='Green'&&'road clearance',!m.reliable&&'unknown terrain'].filter(Boolean)
 d.review={for:d.fresh==null?'Overnight accumulation unknown':d.fresh+' in modeled before lifts',against:concerns,failure:d.scores.operations<=50?'Wind holds':'Delayed return',change:'Verify both legs, work release and actual openings',uncertainty:'Storm timing and patrol release',veto:concerns.length>0}
 if(['Red','Gray','Orange'].includes(risk)){d.departure=null;d.returnWindow=null}
 }
 const best=days.find(d=>!d.review.veto&&d.departure&&d.merit>=60&&d.fresh>=p.minSnow)
 emit('Coordinator','Reviewer','proposals',days)
 let objections=[wx,road,mt,log].filter(x=>x.objection)
 for(let x of objections){emit('Reviewer',x.name,'request',x.objection);emit(x.name,'Reviewer','reply',{unresolved:true,evidence:x.evidence})}
 const review=record('Reviewer',best?'For '+best.date+' · '+best.fresh+' in before lifts. Against · return and opening can change.':'No complete high-quality round trip. Failure case · holds or stranded return.','Moderate',objections.map(x=>x.objection).join(' · ')||'Future road status uncertain','Recheck road reports, wind, terrain and return availability')
 let decision=r.blocked?'DO NOT TRAVEL':risk==='Orange'?(p.location==='Truckee'?'STAY IN TAHOE':'DELAY DEPARTURE'):risk==='Gray'?'INSUFFICIENT RELIABLE DATA':best&&!objections.length?'START PLANNING':'MONITOR'
 let reason=(r.blocked?'Closure or traffic hold reported. ':r.restricted?'Controls or hazards reported. ':r.incidents?.length?'CHP has incident entries. See the corridor report. ':hazard?'Possible snow, low visibility, ice or strong gusts along I-80. ':'')+review.objection+'. '+review.recommendation+'. '+(best?'Candidate '+best.date:'No verified round trip')+'.'
 if(feedback.length>=5&&feedback.slice(-5).filter(x=>x.worthwhile===false).length>=3&&decision==='START PLANNING'){decision='MONITOR';reason+=' Recent trips often disappointed. Require further terrain confirmation.'}
 record('Coordinator',reason,objections.length?'Low':'Moderate',review.objection,decision)
 return {now,decision,risk,reason,days,agents,events,busy,snow,onset,storm,active}
}
function rideRisk(a,n){return [a.some(x=>x.temp>34),a.some(x=>x.visibility<2),a.some(x=>x.gust>=30),[...n,...a].some(x=>x.rain>0)].filter(Boolean).length}
