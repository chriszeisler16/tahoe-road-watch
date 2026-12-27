import test from 'node:test'
import assert from 'node:assert/strict'
import {parseReport,parseFeed,combine,chp} from './roads.mjs'
import {snow,terrain} from './mountain.mjs'
const now=new Date('2026-12-27T21:45:00Z')
const report=(east,west='No traffic restrictions are reported')=>parseReport('latest reported as of Sunday, December 27th, 2026 at 01:42 PM<h3>I 80</h3>[IN THE NORTHERN CALIFORNIA AREA & SIERRA NEVADA]<p>**For Eastbound Traffic: '+east+'</p><p>**For Westbound Traffic: '+west+'</p></main>',now)
const pts={East:[{status:'R-0'}],West:[{status:'R-0'}]}
test('A jackknifed truck closure persists even without point data',()=>{
  const r=combine(report('Road closed at Colfax due to a jackknifed truck'),null)
  assert.ok(r.blocked)
  assert.equal(r.West.status,'Unknown / incomplete')
  assert.equal(r.reliable,false)
})
test('A missing closure does not confirm reopening',()=>{
  const r=combine(report('No traffic restrictions are reported'),pts)
  assert.match(r.East.status,/unconfirmed/)
  assert.equal(combine(report('Unrecognized highway advisory wording'.replace('advisory','report')),pts).reliable,false)
})
test('Report and feed can independently impose a hold and chains',()=>{
  const r=combine(report('Traffic is being held at Gold Run'),{...pts,West:[{place:'Donner',status:'R-2'}]})
  assert.equal(r.East.status,'Traffic held')
  assert.deepEqual(r.West.details,['Donner · R-2'])
  assert.ok(r.restricted&&r.blocked)
})
test('Incomplete or stale points cannot clear a restriction',()=>{
  assert.throws(()=>parseFeed({data:[]},now),/Incomplete/)
  const cc={location:{route:'I-80'},recordTimestamp:{recordDate:'2026-12-27',recordTime:'12:30:00'}}
  assert.throws(()=>parseFeed({data:Array(20).fill({cc})},now),/Stale/)
})
test('CHP reports separate interstate hazards from other roads',()=>{
  assert.deepEqual(chp('Traffic for Truckee<a href="?id=1">I80 E collision</a><a href="?id=2">SR89 collision</a>'),['I80 E collision'])
})
test('Snow reports distinguish zero from missing and stale data',()=>{
  const read=(v,t=+now)=>snow('FR.snowReportData = '+JSON.stringify({LastUpdatedText:'Updated December 27, 2026 at 6:56 AM PST',TwentyFourHourSnowfall:{Inches:v}})+';',{retrieved:t})
  assert.equal(read('0').snow24,0)
  assert.throws(()=>read(''),/Missing/)
  assert.throws(()=>read('4',+now+86400000),/Stale/)
})
test('Stale terrain is not open terrain',()=>{
  assert.throws(()=>terrain('FR.TerrainStatusFeed = {"Date":"2026-12-26T16:30:00-08:00"};',{retrieved:+now}),/Stale/)
})
test('Only explicit opening language with clear points can confirm opening',()=>{
  const r=report('I-80 has reopened to all traffic')
  assert.equal(combine(r,pts).East.status,'Confirmed open')
  assert.notEqual(combine(r,pts).West.status,'Confirmed open')
  assert.ok(combine(r,{...pts,East:[{status:'RC',place:'Colfax'}]}).blocked)
  assert.notEqual(combine(report('I-80 is open to escorted vehicles only'),pts).East.status,'Confirmed open')
})
