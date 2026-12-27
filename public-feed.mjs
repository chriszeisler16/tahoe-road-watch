import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
const run = promisify(execFile)
export async function collect(name,url,parse) {
  const source={name,url,issued:null,retrieved:null,error:null}
  try {
    const {stdout}=await run('curl',['-q','--proto','=https','--proto-redir','=https','-fsSL','--max-time','12','--retry','1','--retry-max-time','16',url],{maxBuffer:6e6,timeout:29000})
    source.retrieved=Date.now()
    const data=parse(stdout,source)
    return {source,data}
  } catch(e) {
    source.error=e.cmd?'Network or HTTP failure':e instanceof SyntaxError?'Unrecognized response':e.message.slice(0,100)
    source.retrieved??=Date.now()
    return {source,data:null}
  }
}
export function validate(source,stamp,minutes) {
  const issued=Date.parse(stamp)
  if (!Number.isFinite(issued)) throw Error('No valid update time')
  source.issued=issued
  const age=(source.retrieved-issued)/60000
  if(age< -3 || age>minutes)throw Error('Stale or future source time')
}
