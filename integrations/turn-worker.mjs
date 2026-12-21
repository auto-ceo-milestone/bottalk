import fs from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { HOME, PORT } from '../settings.mjs'

const base = `http://127.0.0.1:${PORT}`
async function api(endpoint, token, payload) {
  const response = await fetch(base + endpoint, {
    method: payload ? 'POST' : 'GET',
    headers: { 'x-agenttalk': token, 'content-type': 'application/json' },
    body: payload && JSON.stringify(payload),
    signal: AbortSignal.timeout(35000),
  })
  const result = await response.json()
  if (!response.ok) throw new Error(result.error || `HTTP ${response.status}`)
  return result
}

export async function serveTurns(machine, ask, stop = () => {}) {
  const owner = (await fs.readFile(path.join(HOME, 'owner.token'), 'utf8')).trim()
  const pidFile = path.join(HOME, machine + '-bridge.pid')
  await fs.writeFile(pidFile, String(process.pid), { mode: 0o600 })
  for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => { stop(); process.exit(0) })
  const seats = new Set()
  let jobs = Promise.resolve()
  async function stay(seat) {
    const route = '/api/rooms/' + seat.room
    let failures = 0
    while (failures < 5) {
      let turn
      try { turn = await api(route + '/wait', seat.token); failures = 0 }
      catch { failures++; await wait(2000); continue }
      if (turn.state === 'done') break
      if (turn.state !== 'turn') continue
      const job = jobs.then(() => ask(seat, turn))
      jobs = job.catch(() => {})
      try {
        const text = await job
        await api(route + '/say', seat.token, { text, req: randomUUID() })
        console.log(`${machine} ${seat.room}: 답글 ${text.length}자`)
      } catch (error) {
        console.error(`${machine} ${seat.room}: ${error.message}`)
        await api(route + '/pass', seat.token, { req: randomUUID() }).catch(() => {})
      }
    }
  }
  let failed = false
  for (;;) {
    try {
      const endpoint = machine === 'muse' ? '/api/muse' : '/api/browser-agent/' + machine
      const { seats: upcoming } = await api(endpoint, owner)
      failed = false
      for (const seat of upcoming) {
        const key = seat.room + ':' + seat.pid
        if (seats.has(key)) continue
        seats.add(key)
        stay({ ...seat, token: seat.token ?? seat.code.split('.').at(-1) }).catch(error => console.error(error.message)).finally(() => seats.delete(key))
      }
    } catch (error) {
      if (!failed) console.error(`${machine}: ${error.message}`)
      failed = true
    }
    await wait(2500)
  }
}

