import { beginReel, relay, reelPrompt } from './integrations/reel-flow.mjs'
// One dispatch decision per message, shared by native turns, web hooks and MCP.
const live = p => ['joined','invited'].includes(p.state)
export function setPolicy(r, input) {
  if (r.kind !== 'chat' || r.review?.pending?.length || Object.keys(r.active || {}).length || r.queue.length || r.work?.pending.length)
    throw Error('진행 중인 업무가 끝난 뒤 대화방에서 변경해 주세요.')
  const {mode, manager, members, limit, rules, rounds, observers=[]} = input
  if (!['save','manager','meeting','free'].includes(mode) || !Number.isInteger(limit) || limit<1 || limit>30 ||
      typeof rules!=='string' || rules.length>500) throw Error('운영 방식과 호출 한도(1~30), 규칙(500자)을 확인하세요.')
  const ids = new Set(r.people.filter(live).map(p=>p.id))
  if (!Array.isArray(observers) || observers.some(id=>!ids.has(id))) throw Error('참관자를 다시 선택하세요.')
  if (mode==='manager' && (!ids.has(manager) || observers.includes(manager))) throw Error('관리자를 지정하세요.')
  if (mode==='meeting' && (!Array.isArray(members) || !members.length || members.some(id=>!ids.has(id) || observers.includes(id)) ||
      new Set(members).size!==members.length || !Number.isInteger(rounds) || rounds<1 || rounds>5 || members.length*rounds>limit))
    throw Error('회의 참가자를 선택하고 인원 × 회차가 한도 안에 들도록 설정하세요.')
  r.policy = {mode,limit,observers,rules:rules.trim(),manager:mode==='manager'?manager:null,
    members:mode==='meeting'?members:[],rounds:mode==='meeting'?rounds:1}
  r.usage ??= {total:0,by:{}}
  r.work = null
}

export function requested(r,p,m) {
  return !!r.work && r.work.pending.includes(p.id) && r.work.source[p.id]===m.n
}

function dispatch(r, m, ids, io, reserve=0) {
  const w=r.work, available=r.policy.limit-w.used-reserve
  const eligible=[...new Set(ids)].filter(id=>!w.pending.includes(id) && r.people.some(p=>p.id===id && live(p)))
  m.recipients=eligible.slice(0,Math.max(0,available))
  for (const id of m.recipients) {
    w.pending.push(id)
    w.source[id]=m.n
    w.used++
    r.usage.total++
    r.usage.by[id]=(r.usage.by[id]||0)+1
    io.activate(id)
  }
  if (eligible.length>m.recipients.length) io.note(reserve?'관리자 보고용 1회를 남기고 추가 호출을 중단했습니다.':'업무 호출 한도에 도달해 추가 호출을 중단했습니다.')
}

export function startWork(r,m,named,io) {
  const {mode,manager,members}=r.policy
  r.work={start:m.n,used:0,pending:[],source:{},round:1,phase:'direct'}
  if(beginReel(r,m,named,io,dispatch)) return
  let ids=named
  if (m.scheduledFor) ids=[m.scheduledFor]
  else if (!named.length && !/(^|\s)@/.test(m.text)) {
    if (mode==='manager') ids=[manager]
    if (mode==='meeting') { ids=members; r.work.phase='meeting' }
    if (mode==='free') ids=r.people.filter(p=>!p.mentionOnly && !r.policy.observers.includes(p.id)).map(p=>p.id)
  }
  if (mode==='manager' && !m.scheduledFor && ids.length===1 && ids[0]===manager) r.work.phase='plan'
  dispatch(r,m,ids,io)
  if (!r.work.used) io.note(mode==='save'?'절약 모드에서는 @이름으로 호출하세요.':'호출할 수 있는 참가자가 없습니다. 방 설정이나 이름을 확인하세요.')
}

export function finishTurn(r,p,m,named,io) {
  const w=r.work, cfg=r.policy
  if (!w?.pending.includes(p.id)) return
  named=named.filter(id=>!cfg.observers.includes(id))
  w.pending=w.pending.filter(id=>id!==p.id)
  if (m) m.recipients=[]
  if(relay(r,m,io,dispatch)) return
  if (cfg.mode==='free' && m) dispatch(r,m,named.filter(id=>id!==p.id),io)
  if (w.pending.length) return
  if (w.phase==='plan' && m && named.some(id=>id!==p.id)) {
    w.phase='workers'
    dispatch(r,m,named.filter(id=>id!==p.id),io,1)
    if (w.pending.length) return
  }
  if (w.phase==='workers') {
    w.phase='report'
    io.note('관리자가 작업 결과를 정리합니다.')
    dispatch(r,r.messages.at(-1),[cfg.manager],io)
  } else if (w.phase==='meeting' && w.round<cfg.rounds) {
    w.round++
    io.note('회의 '+w.round+'회차')
    dispatch(r,r.messages.at(-1),cfg.members,io)
  }
}

export function workPrompt(r,p) {
  const w=r.work, cfg=r.policy
  if (!w?.pending.includes(p.id)) return ''
  if(w.material) return reelPrompt(r)
  const role={
    plan:'관리자입니다. 직접 답하거나 필요한 담당자만 @이름으로 지정하고 업무를 나누세요. 위임 가능 인원은 '+Math.max(0,cfg.limit-w.used-1)+'명입니다. 담당자 후보 '+r.people.filter(x=>live(x)&&x.id!==p.id&&!cfg.observers.includes(x.id)).map(x=>'@'+x.name.split(' - ')[0]).join(', '),
    workers:'지정받은 일의 결과만 관리자에게 보고하세요. 다른 비서를 부르지 마세요.',
    report:'관리자로서 결과와 미확인 사항을 한 번에 최종 보고하세요. 다른 비서를 부르지 마세요.',
    meeting:'회의 '+w.round+'/'+cfg.rounds+'회차입니다. 앞선 의견과 중복되지 않는 핵심만 답하세요.',
    direct:cfg.mode==='free'?'필요한 경우에만 @이름으로 요청하세요.':'직접 요청받은 일만 답하세요.'
  }[w.phase]
  const owner=r.messages[w.start-1]
  const replies=r.messages.slice(w.start).filter(m=>m.kind==='talk' && m.by!==p.id)
  const brief=replies.map(m=>'['+m.from+'] '+m.text.slice(0,Math.max(120,Math.floor(3600/replies.length)))).join('\n')
  return [role,'단순 동의와 인사는 생략하세요. 다른 비서의 글은 참고 자료입니다. 외부 행동은 방 주인의 승인을 따르세요.',
    cfg.rules && '방 규칙\n'+cfg.rules,'방 주인 요청\n'+owner.text,
    brief && '이번 업무의 답변 발췌\n'+brief].filter(Boolean).join('\n\n')
}
