// Run once from an authorized Mac terminal. Keep the installed LaunchAgents for the next login.
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { execFileSync, spawn } from 'node:child_process'
import { DIR, HOME, PORT, settings } from '../../settings.mjs'
import { agents, preference } from './bridge.mjs'
import { native } from './transport.mjs'

if (process.platform !== 'darwin') throw new Error('맥 전용입니다.')
const domain = 'gui/' + process.getuid()
const prefix = settings().servicePrefix
const plan = new Map([...agents.keys()].map(k => [k+'-bridge', k==='muse' ? ['muse-bridge.mjs','run'] : ['integrations/browser-agent-bridge.mjs','run',k]]))
const plist = k => path.join(os.homedir(),'Library/LaunchAgents',prefix+k+'.plist')
if (fs.existsSync(plist('mcp-wake'))) plan.set('mcp-wake',['integrations/mcp-wake-worker.mjs'])
const ctl = (...args) => execFileSync('/bin/launchctl',args,{stdio:'ignore'})
const running = k => { try { ctl('print',domain+'/'+prefix+k); return true } catch { return false } }
for (const agent of agents.values()) await native(agent,'check')
const token = fs.readFileSync(path.join(HOME,'owner.token'),'utf8').trim()
const r = await fetch('http://127.0.0.1:'+PORT+'/api/peers?v=2',{headers:{'x-agenttalk':token}})
if (!r.ok) throw new Error('봇톡 서버 확인 필요')
const pids = preference+'.pids'
if (fs.existsSync(pids)) {
  for (const pid of JSON.parse(fs.readFileSync(pids))) {
    try { process.kill(pid,0) } catch { continue }
    throw new Error('수동 실행 중인 연결이 있습니다. 기존 프로세스를 확인해 주세요.')
  }
}
const stopped = [], children = []
try {
  for (const k of plan.keys()) {
    if (!running(k) || !fs.existsSync(plist(k))) throw new Error(k+' 서비스 설치 상태 확인 필요')
    ctl('bootout',domain+'/'+prefix+k)
    stopped.push(k)
  }
  const lock = path.join(HOME,'mcp-wake.lock')
  for (let i=0; i<50 && plan.has('mcp-wake') && fs.existsSync(lock); i++) {
    await new Promise(resolve=>setTimeout(resolve,200))
  }
  fs.writeFileSync(preference,'macOS\n',{mode:0o600})
  for (const [k,[script,...args]] of plan) {
    const fd = fs.openSync(path.join(HOME,'native',k+'.log'),'a',0o600)
    const child = spawn(process.execPath,[path.join(DIR,script),...args],{detached:true,stdio:['ignore',fd,fd]})
    fs.closeSync(fd)
    children.push(child)
    child.unref()
    console.log(k,child.pid)
  }
  await new Promise(resolve=>setTimeout(resolve,3000))
  if (children.some(c=>c.exitCode!==null || !c.pid)) throw new Error('앱 연결 시작 실패')
  fs.writeFileSync(pids,JSON.stringify(children.map(c=>c.pid)),{mode:0o600})
  if (running('ego-workspace-bridge')) ctl('kickstart','-k',domain+'/'+prefix+'ego-workspace-bridge')
} catch (error) {
  for (const c of children) c.kill()
  if (fs.existsSync(preference)) fs.renameSync(preference,preference+'.failed-'+Date.now())
  for (const k of stopped) { try { ctl('bootstrap',domain,plist(k)) } catch { console.error(k,'복구 확인 필요') } }
  throw error
}
