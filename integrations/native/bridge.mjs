import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'
import path from 'node:path'
import { HOME } from '../../settings.mjs'
import { serveTurns } from '../turn-worker.mjs'
import { askNative, native } from './transport.mjs'

export const agents = new Map([['muse','muse'],['duet-ego','duet'],['dots-ego','dots']])
export const preference = path.join(HOME, 'native', 'enabled')
export const enabled = () => process.platform === 'darwin' && existsSync(preference)

export async function runNative(machine) {
  const agent = agents.get(machine)
  if (!agent) throw new Error('지원하지 않는 비서')
  const bundle = { muse:'com.meta.endo', duet:'com.anthropic.aibo.macOS', dots:'com.openai.codex' }[agent]
  let opened = false
  let prepared = false
  let lastError
  for (;;) {
    try {
      await native(agent,'running')
      // A running ChatGPT may be in use. Defer selecting the Dot until a request arrives.
      if (agent === 'dots' && !opened) break
      const action = prepared ? 'check' : 'prepare'
      prepared = true
      await native(agent,action)
      break
    }
    catch (error) {
      if (error.message === '앱 실행 필요' && !opened) {
        try {
          execFileSync('/usr/bin/open',['-g','-b',bundle],{timeout:8000})
          opened = true
          await wait(3500)
          continue
        } catch (launchError) { console.error(agent,launchError.message) }
      }
      if (lastError !== error.message) console.error(agent, error.message)
      lastError = error.message
      await wait(10000)
    }
  }
  console.log(agent,'맥 앱 연결 확인')
  await serveTurns(machine,(seat,turn)=>askNative(agent,seat,turn))
}
