import { chatAdd, isChat } from '../room.mjs'

export function attachMusePair(room) {
  if (!isChat(room) || room.archived || room.status === 'done') throw new Error('열려 있는 대화방이 필요합니다.')
  const people = room.people.filter(p => p.state !== 'left')
  const existing = people.filter(p => p.machine === 'tool' && p.mux === '웹 연결' && p.harness === 'muse')
  const native = people.filter(p => p.machine === 'muse')
  if (existing.length !== 1 || native.length > 1) throw new Error('기존 뮤즈 자리를 하나로 확인할 수 없습니다.')
  const auto = existing[0], currentLocal = native[0]
  if (people.some(p => p !== auto && p !== currentLocal && ['웹뮤즈','로컬뮤즈'].includes(p.name.split(' - ')[0]))) throw new Error('같은 이름의 참가자가 있습니다.')
  if (!currentLocal && people.length >= 12) throw new Error('방 참가자 한도를 초과합니다.')
  auto.name = '웹뮤즈'
  const localMuse = currentLocal || chatAdd(room, {name:'로컬뮤즈', machine:'muse', harness:'muse', mux:'뮤즈'})
  if (!localMuse) throw new Error('로컬뮤즈 자리를 만들지 못했습니다.')
  localMuse.name = '로컬뮤즈'
  localMuse.mentionOnly = true
  return {auto, localMuse}
}
