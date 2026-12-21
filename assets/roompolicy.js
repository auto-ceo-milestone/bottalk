window.openRoomPolicy = function (room, api, refresh) {
  const dialog=document.getElementById('room-policy-dialog')
  const form=dialog.querySelector('.schedule-form'), fields=form.elements
  const find=id=>dialog.querySelector('#policy-'+id)
  const config=room.policy, work=room.work
  fields.mode.value=config?.mode || 'save'
  fields.limit.value=config?.limit ?? 6
  fields.rounds.value=config?.rounds ?? 1
  fields.rules.value=config?.rules || ''
  fields.manager.replaceChildren(new Option('관리자 선택',''))
  find('members').replaceChildren()
  find('observers').replaceChildren()
  find('usage').replaceChildren()
  for (const p of room.people) {
    const count=room.usage?.by[p.id] || 0
    const active=['joined','invited'].includes(p.state)
    if (active || count) {
      const row=document.createElement('span')
      row.textContent=p.name+' · '+count+'회'
      find('usage').append(row)
    }
    if (!active) continue
    fields.manager.add(new Option(p.name,p.id))
    const label=document.createElement('label'), check=document.createElement('input')
    check.type='checkbox'; check.name='members'; check.value=p.id
    check.checked=config?.members.includes(p.id) || false
    label.append(check,p.name)
    find('members').append(label)
    const observer=label.cloneNode(true)
    observer.firstChild.name='observers'
    observer.firstChild.checked=config?.observers?.includes(p.id) || false
    find('observers').append(observer)
  }
  fields.manager.value=config?.manager || ''
  const busy=Boolean(work?.pending.length)
  find('stop').hidden=!busy
  find('save').disabled=busy
  find('total').textContent=config ? '누적 '+room.usage.total+'회 · 최근 업무 '+(work?.used||0)+' / '+config.limit+'회'+(busy?' · 응답 대기 '+work.pending.length+'명':'') : '현재 기본 동작 · 저장한 시점부터 호출 횟수를 집계합니다.'
  function update(){
    const mode=fields.mode.value
    find('manager').hidden=mode!=='manager'
    find('meeting').hidden=mode!=='meeting'
    find('hint').textContent={
      save:'@이름으로 지목한 비서만 답합니다. 일반 글은 기록만 합니다.',
      manager:'관리자가 업무를 나누고 결과를 모아 보고합니다. 한 명에게 위임하려면 최소 3회가 필요합니다.',
      meeting:'선택한 비서가 회차마다 한 번씩 답합니다. 직접 지목하면 해당 비서만 한 번 답합니다.',
      free:'일반 글에는 모든 일반 참가자가 답하고 비서끼리도 한도 안에서 호출할 수 있습니다.'
    }[mode]
  }
  fields.mode.onchange=update
  update()
  find('error').textContent=''
  const send=async body=>{
    const button=body.stop?find('stop'):find('save')
    button.disabled=true
    try { await api('rooms/'+room.id+'/policy',body); dialog.close(); await refresh() }
    catch(e){ find('error').textContent=e.message }
    finally { button.disabled=false }
  }
  find('stop').onclick=()=>send({stop:true,start:work.start})
  form.onsubmit=e=>{
    e.preventDefault()
    if (busy) return
    send({mode:fields.mode.value,manager:fields.manager.value,limit:Number(fields.limit.value),
      observers:new FormData(form).getAll('observers'),members:new FormData(form).getAll('members'),rounds:Number(fields.rounds.value),rules:fields.rules.value})
  }
  dialog.showModal()
}
