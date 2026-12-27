import {collect,validate} from './public-feed.mjs'
const root='https://www.northstarcalifornia.com/the-mountain/mountain-conditions/'
function data(html,key) {
  const line=html.split('FR.'+key+' = ').at(-1).split('\n')[0].trim().replace(/;$/,'')
  return JSON.parse(line)
}
export function terrain(html,source) {
  const t=data(html,'TerrainStatusFeed')
  validate(source,t.Date,90)
  if(t.ResortId!==12||!t.IsSuccessful||!t.Lifts?.length)throw Error('Incomplete resort report')
  const lifts=t.Lifts.map(l=>({name:l.Name,status:l.Status,area:l.Mountain,opens:l.OpenTime,closes:l.CloseTime}))
  const areas=t.GroomingAreas.filter(a=>a.Trails.length).map(a=>({name:a.Name,open:a.Trails.filter(r=>r.IsOpen===true).length,total:a.Trails.length}))
  const trails=t.GroomingAreas.flatMap(a=>a.Trails)
  if(!trails.length||trails.some(r=>typeof r.IsOpen!=='boolean')||lifts.some(l=>!l.name||!l.status))throw Error('Incomplete trail or lift data')
  return {lifts,areas,coverage:Math.round(100*trails.filter(r=>r.IsOpen).length/trails.length)}
}
export function snow(html,source) {
  const s=data(html,'snowReportData')
  validate(source,s.LastUpdatedText.replace(/^Updated /,'').replace(' at ',' '),26*60)
  const inches=v=>/^\d+(\.\d+)?$/.test(v?.Inches)?Number(v.Inches):null
  const snow24=inches(s.TwentyFourHourSnowfall)
  if(snow24===null)throw Error('Missing snow total')
  return {snow24,overnight:inches(s.OvernightSnowfall),baseDepth:inches(s.BaseDepth),conditions:s.OverallSnowConditions}
}
export async function mountain() {
  const [l,s]=await Promise.all([collect('Northstar terrain',root+'terrain-and-lift-status.aspx',terrain),collect('Northstar snow',root+'snow-and-weather-report.aspx',snow)])
  return {lifts:[],areas:[],coverage:null,snow24:null,...l.data,...s.data,sources:[l.source,s.source],reliable:!!(l.data&&s.data)}
}
