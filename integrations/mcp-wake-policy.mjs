// Decide which MCP guests should be woken for a room message. This module has
// no I/O so the same routing rules can be tested without starting any agents.
import { requested } from '../room-policy.mjs'
import { called } from '../room.mjs'

export function wakeTargets(room, message, guests = ['muse', 'duet']) {
  if (!room || room.archived || room.status === 'done' || !message) return []
  if (room.policy) return room.people.filter(p=>p.state==='joined' && p.machine==='tool' && p.mux==='웹 연결' &&
    guests.includes(p.harness) && requested(room,p,message)).map(p=>({guest:p.harness,participant:p.id}))
  if (message.scheduledFor) guests=guests.filter(g=>room.people.some(p=>p.id===message.scheduledFor && p.harness===g && p.machine==='tool'))
  if (message.teamEvent) {
    if (room.review?.event !== message.n) return []
    return room.people.filter(p=>room.review.pending.includes(p.id) && p.state==='joined' &&
      p.machine==='tool' && p.mux==='웹 연결' && guests.includes(p.harness))
      .map(p=>({guest:p.harness, participant:p.id}))
  }
  if (message.kind === 'note') return []
  // Agent-to-agent mentions must not produce an unbounded conversation.
  if (message.kind !== 'owner') {
    const messages = room.messages || []
    const end = messages.findIndex(m => m.n === message.n)
    if (end < 0) return []
    let hops = 0
    for (let i = end; i >= 0 && messages[i].kind !== 'owner'; i--) if (messages[i].kind === 'talk') hops++
    if (hops > 6) return []
  }
  const members = (room.people || []).filter(p => p.mux === '웹 연결' && p.machine === 'tool' && p.state !== 'left' && guests.includes(p.harness))
  const named = called(room, message.text || '')
  return members.filter(p => p.id !== message.by && (named.includes(p.id) || (message.kind === 'owner' && named.length === 0)))
    .map(p => ({ guest: p.harness, participant: p.id }))
}

export function wakeKey(room, message, guest) {
  if (!room?.id || !Number.isSafeInteger(message?.n) || !guest) throw new Error('Invalid wake identity')
  return `${room.id}:${message.n}:${guest}`
}
