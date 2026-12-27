import test from 'node:test'
import assert from 'node:assert/strict'
import {weather,points} from './weather.mjs'
const now=Date.parse('2026-11-01T00:00:00Z')
function fixture({stale=false,conflict=false,gap=false}={}){
 const samples=Array(360).fill(0)
 return async url=>url.includes('open-meteo')?points.map(([,latitude,longitude])=>({
   latitude,longitude,hourly_units:{snowfall:'inch',visibility:'ft',temperature_2m:'°F',wind_gusts_10m:'mp/h',freezing_level_height:'ft'},
   hourly:{time:samples.map((_,i)=>now/1000+i*3600),snowfall:samples.map((_,i)=>i===1?(gap?null:1):0),
   temperature_2m:samples,precipitation:samples,wind_speed_10m:samples,wind_gusts_10m:samples,rain:samples,showers:samples,visibility:samples,freezing_level_height:samples}
 })): {properties:{updateTime:new Date(now-(stale?86400000:0)).toISOString(),snowLevel:{uom:'wmoUnit:m',values:[{validTime:new Date(now).toISOString()+'/P3D',value:1500}]},
 snowfallAmount:{uom:'wmoUnit:mm',values:[{validTime:new Date(now).toISOString()+'/PT6H',value:conflict?254:25.4}]}}}
}
test('Accumulation is indexed to start of interval. NWS totals retain their native duration across DST.',async()=>{
 const w=await weather(fixture(),now)
 assert.equal(w.hours.length,336)
 assert.equal(w.hours[0].summit,1)
 assert.equal(w.hours[1].summit,0)
 assert.equal(w.reliable,true)
 assert.deepEqual(w.periods,[{from:now,hours:6,inches:1,blend:1}])
})
test('Stale NOAA data and missing precipitation do not count as favorable',async()=>{
 const w=await weather(fixture({stale:true}),now)
 assert.equal(w.reliable,false)
 assert.equal(w.hours[0].level,null)
 const gap=await weather(fixture({gap:true}),now)
 assert.equal(gap.hours[0].summit,null)
 assert.equal(gap.reliable,false)
})
test('Conflicting snowfall is flagged and failed feeds are isolated',async()=>{
 const w=await weather(fixture({conflict:true}),now)
 assert.equal(w.disagreement,true)
 assert.equal(w.reliable,false)
 const fail=await weather(async()=>{throw Error('blocked')},now)
 assert.equal(fail.reliable,false)
 assert.equal(fail.hours.length,0)
 assert.ok(fail.sources.every(s=>s.error))
})
