// Forecast valid times denote hour START. Accumulation fields come from the following hour boundary.
// Open-Meteo (CC BY 4.0, https://open-meteo.com/), NOAA NWS digital forecast grids.
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {writeFile} from 'node:fs/promises'
import {pathToFileURL} from 'node:url'
const run=promisify(execFile), H=3600000
export const points=[
 ['San Francisco',37.759,-122.415,20],['Sacramento',38.61,-121.49,9],
 ['Auburn',38.9,-121.07,370],['Colfax',39.10,-120.95,740],
 ['Blue Canyon',39.276,-120.71,1430],['Emigrant Gap',39.30,-120.67,1585],
 ['Kingvale',39.32,-120.43,1870],['Donner Summit',39.34,-120.34,2200],
 ['Truckee',39.327,-120.183,1775],['Northstar',39.275,-120.121,1929],
 ['Lake Tahoe',39.17,-120.14,1900],['Northstar mid',39.26,-120.131,2225],
 ['Northstar summit',39.24,-120.14,2624]]
const list=n=>points.map(p=>p[n]).join(',')
const base='https://api.open-meteo.com/v1/forecast?'
const blend=base+'latitude='+list(1)+'&longitude='+list(2)+'&elevation='+list(3)+
 '&forecast_days=15&hourly=snowfall,precipitation,rain,showers,temperature_2m,wind_speed_10m,wind_gusts_10m,freezing_level_height,visibility&timeformat=unixtime&temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch'
const grids={'Northstar summit':'REV/31,95','Northstar mid':'REV/32,96','Northstar':'REV/32,97','Donner Summit':'STO/87,94','Blue Canyon':'STO/74,94'}
const num=(x,scale=1)=>Number.isFinite(x)?x*scale:null
export function intervals(field,unit){
 const map=new Map()
 if(field?.uom!==unit) return map
 for(const {validTime,value} of field.values){
  const [start,duration]=validTime.split('/'), m=/^P(?:(\d+)D)?(?:T(?:(\d+)H)?)?$/.exec(duration)
  if(!m || !Number.isFinite(value)) continue
  const length=24*Number(m[1]||0)+Number(m[2]||0)
  for(let i=0;i<Math.min(length,384);i++) map.set(Date.parse(start)+i*H,{value,length,start})
 }
 return map
}
async function fetchJson(url){
 const {stdout}=await run('curl',['-q','-fsS','--max-time','16','--retry','1','--retry-delay','2','-A','TahoeRoadWatch/2.0 (github.com/chriszeisler16/tahoe-road-watch)',url],{maxBuffer:8e6,timeout:37000})
 return JSON.parse(stdout)
}
export async function weather(get=fetchJson,now=Date.now()){
 const sources=[],nws={},hours=[]
 async function load(name,url,parse){
  const s={name,url,issued:null,retrieved:null,error:null}
  sources.push(s)
  try {const json=await get(url);parse(json,s)}
  catch(e){s.error=e.reason||'Unavailable or unexpected response'}
  finally{s.retrieved=new Date().toISOString()}
 }
 const check=(test,reason)=>{if(!test) throw {reason}}
 let locations
 await Promise.all([load('Open-Meteo · blended forecast',blend,(a,s)=>{
   check(a.length===points.length && a.every((p,i)=>p.hourly_units?.snowfall==='inch' && p.hourly_units?.visibility==='ft' && p.hourly_units?.temperature_2m==='°F' && p.hourly_units?.wind_gusts_10m==='mp/h' && p.hourly_units?.freezing_level_height==='ft' && p.hourly?.time?.length>=336 && p.hourly.time.every((x,j)=>x===a[0].hourly.time[0]+j*3600) && Math.abs(p.latitude-points[i][1])<.2 && Math.abs(p.longitude-points[i][2])<.2),'Incomplete forecast or changed units')
   const age=now-a[0].hourly.time[0]*1000
   check(age>=0&&age<24*H,'Forecast start date out of range')
   s.note='Blend issue time unavailable. Values are forecast, not observations.'
   locations=a
 }),...Object.entries(grids).map(([name,id])=>load('NWS '+name,'https://api.weather.gov/gridpoints/'+id,({properties:p},s)=>{
  s.issued=p.updateTime
  s.elevationFt=num(p.elevation?.value,3.28084)
  const age=now-Date.parse(p.updateTime)
  check(age>=-300000&&age<=12*H,'Stale NWS forecast')
  const level=intervals(p.snowLevel,'wmoUnit:m'),snow=intervals(p.snowfallAmount,'wmoUnit:mm')
  check(snow.has(Math.floor(now/H)*H),'Missing current NWS snowfall period')
  nws[name]={level,snow}
 }))])
 if(!locations)return {hours,sources,reliable:false}
 for(const [i,time] of locations[0].hourly.time.entries()){
  const t=time*1000
  if(t+H<=now||t>=Math.floor(now/H)*H+336*H||i+1>=locations[0].hourly.time.length) continue
  const route=locations.map(({hourly:h},j)=>{
   const name=points[j][0], grid=nws[name], period=grid?.snow.get(t)
   return {name,snow:num(h.snowfall[i+1]),rain:Number.isFinite(h.rain[i+1])&&Number.isFinite(h.showers[i+1])?h.rain[i+1]+h.showers[i+1]:null,
    gust:num(h.wind_gusts_10m[i+1]),temp:num(h.temperature_2m[i]),visibility:num(h.visibility[i],1/5280),
    level:num(grid?.level.get(t)?.value,3.28084),nwsPeriod:period?{from:Date.parse(period.start),hours:period.length,inches:period.value/25.4}:null}
  })
  const {snow:summit,gust,temp,rain,visibility,level,nwsPeriod}=route[12],h=locations[12].hourly
  hours.push({t,base:route[9].snow,mid:route[11].snow,summit,wind:num(h.wind_speed_10m[i]),gust,level,temp,rain,visibility,
   freezing:num(h.freezing_level_height[i]),liquid:num(h.precipitation[i+1]),nwsPeriod,route:route.slice(0,11)})
 }
 // Compare only complete NOAA periods. Never distribute a multi-hour total into hourly observations.
 const periods=hours.slice(0,72).filter(h=>h.nwsPeriod?.from===h.t).map((h,i)=>{
  const p=h.nwsPeriod, rows=hours.filter(x=>x.t>=p.from&&x.t<p.from+p.hours*H)
  if(rows.length!==p.hours||rows.some(x=>x.summit===null))return null
  return {...p,blend:rows.reduce((sum,x)=>sum+x.summit,0)}
 }).filter(Boolean)
 const disagreement=periods.some(p=>Math.abs(p.inches-p.blend)>=3)
 const reliable=hours.length>=72&&hours.slice(0,72).every(h=>[h.base,h.mid,h.summit,h.wind,h.level,...h.route.flatMap(p=>[p.snow,p.gust,p.temp,p.rain,p.visibility])].every(Number.isFinite))&&sources.every(s=>!s.error)&&periods.length>0&&!disagreement
 return {hours,sources,reliable,periods,disagreement}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const w=await weather()
 await writeFile('weather.json',JSON.stringify(w))
 console.log(w.hours.length,w.reliable,w.sources.map(s=>[s.name,s.error,s.issued]),w.periods.slice(0,2))
}
