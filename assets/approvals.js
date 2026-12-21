window.setupApprovals = function (api) {
  const dialog = document.getElementById('approval-dialog')
  const list = document.getElementById('approval-list')
  const open = document.getElementById('approval-open')
  const labels = {approved:'승인 완료', rejected:'거절', expired:'만료'}
  let generation = 0
  let timer

  function el(tag, text, cls) {
    const node = document.createElement(tag)
    node.textContent = text
    if (cls) node.className = cls
    return node
  }

  function stamp(at) {
    const date = new Date(at)
    const today = new Date()
    const day = today.toDateString() === date.toDateString() ? '오늘'
      : (today.getFullYear() === date.getFullYear() ? '' : date.getFullYear()+'. ') + (date.getMonth()+1)+'월 '+date.getDate()+'일'
    return day+' '+date.toLocaleTimeString('ko-KR',{hour:'2-digit',minute:'2-digit',hour12:false})
  }

  function historyRow(x) {
    const row = el('details','','approval-record')
    const head = el('summary','')
    const title = x.text.split(/\s+·\s+|\n/,1)[0].trim() || '요청 내용'
    head.append(el('span',labels[x.state],'approval-state '+x.state),
      el('span',title,'approval-title'),el('time',stamp(x.at)))
    row.append(head,el('p',x.text))
    return row
  }

  function pendingRow(x) {
    const row = el('article','','approval-request')
    const actions = el('div','','approval-actions')
    row.append(el('small',stamp(x.expires)+'까지 승인 가능'),el('p',x.text),actions)
    for (const [decision,title] of [['rejected','거절'],['approved','승인']]) {
      const button = el('button',title,'btn '+decision)
      button.onclick = async () => {
        for (const b of actions.children) b.disabled = true
        try {
          await api('approvals/'+x.id,{decision})
          if (dialog.open) await show(labels[decision])
        } catch (e) {
          const retry = el('button','다시 확인','btn')
          retry.onclick = () => show()
          actions.replaceChildren(el('span',e.message),retry)
        }
      }
      actions.append(button)
    }
    return row
  }

  async function show(result='') {
    const version = ++generation
    clearTimeout(timer)
    if (!dialog.open) dialog.showModal()
    list.textContent = '요청을 확인하고 있습니다.'
    try {
      const {items} = await api('approvals')
      if (version !== generation || !dialog.open) return
      const pending = items.filter(x=>x.state==='pending')
      const past = items.filter(x=>x.state!=='pending')
      list.replaceChildren()
      if (result) list.append(el('div',result,'approval-result'))
      if (pending.length) {
        list.append(...pending.map(pendingRow))
        const earliest = Math.min(...pending.map(x=>x.expires))
        timer = setTimeout(()=>{ if (dialog.open) show() },Math.max(5000,earliest-Date.now()+200))
      } else {
        list.append(document.getElementById('approval-clear').content.cloneNode(true))
      }
      if (past.length) {
        const history = el('details','','approval-history')
        const head = el('summary','지난 요청')
        head.append(el('span',String(past.length)))
        history.append(head,...past.map(historyRow))
        list.append(history)
      }
      list.scrollTop = 0
    } catch {
      if (version===generation) list.textContent='맥 연결과 봇톡 로그인을 확인한 뒤 다시 열어 주세요.'
    }
  }
  dialog.addEventListener('close',()=>{ clearTimeout(timer); generation++ })
  open.onclick=()=>show()
  navigator.serviceWorker?.addEventListener('message',e=>{if(e.data?.type==='approval-open') show()})
  if (new URLSearchParams(location.search).has('approvals')) show()
}
