import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export function birdMonitor(home,push,bad) {
  let failures=0, current, checking=false, last='unknown'
  async function alert(type) {
    const event={id:type+'-'+randomUUID(),at:Date.now(),shown:new Set()}
    current=event
    event.accepted=await push.notifyApproval('bottalk-bird')
    return {accepted:event.accepted}
  }
  function check() {
    if(checking || !existsSync(home+'/bird/emulator.json')) return
    checking=true
    execFile('python3',['-IB',fileURLToPath(new URL('./bird.py',import.meta.url)),'status'],{
      timeout:45000,env:{...process.env,AGENTTALK_HOME:home,PATH:process.env.PATH+':/opt/homebrew/bin:/usr/local/bin'}
    },(err,out)=>{
      checking=false
      let code='unavailable'
      try { if(!err) code=JSON.parse(out).code } catch {}
      if(code==='device_provider_busy') return
      last=code
      if(code==='ready') {
        failures=0
        if(current?.id.startsWith('offline-')) current=null
      } else if(++failures>=2 && (!current || Date.now()-current.at>=1800000)) {
        alert('offline').catch(()=>{})
      }
    })
  }
  if(existsSync(home+'/bird/emulator.json')) {
    setTimeout(check,15000).unref()
    setInterval(check,180000).unref()
  }
  return async (action,body,owner)=>{
    if(owner && action==='test') return alert('test')
    if(owner && action==='status') return {last,failures,shown:current?.shown.size||0,accepted:current?.accepted}
    if(!['probe','shown'].includes(action)||!push.registered(body.endpoint)) throw bad('권한 없음',403)
    if(!current || Date.now()-current.at>=1800000) return {ids:[]}
    if(action==='shown' && body.ids?.[0]===current.id) current.shown.add(body.endpoint)
    return {ids:current.shown.has(body.endpoint)?[]:[current.id]}
  }
}
