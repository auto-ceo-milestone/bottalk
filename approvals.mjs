import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'

// A local caller can wait for one decision. The phone cannot provide executable code.
export function openApprovals({home,push,bad,now=Date.now}) {
  const file=path.join(home,'approvals.json')
  let rows=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):[]
  function commit(next){
    fs.writeFileSync(file+'.tmp',JSON.stringify(next),{mode:0o600})
    fs.renameSync(file+'.tmp',file)
    rows=next
  }
  const pending=x=>x.state==='pending' && x.expires>now()
  const view=x=>x.state==='pending' && !pending(x)?{...x,state:'expired'}:x
  function change(id,patch){
    const next=rows.map(x=>x.id===id?{...x,...patch}:x)
    commit(next)
    return next.find(x=>x.id===id)
  }
  return async function route({method,action,body,owner,local,phone}) {
    if (method==='POST' && ['probe','shown','ready'].includes(action)) {
      if (!push.registered(body.endpoint)) throw bad('등록되지 않은 기기입니다.',403)
      const items=rows.filter(pending)
      if (action==='shown') {
        for(const x of items) if(body.ids?.includes(x.id) && !x.shown) change(x.id,{shown:now(),mobile:phone})
      }
      if (action==='ready') push.ready=true
      return {ids:items.map(x=>x.id)}
    }
    if (!owner) throw bad('방 주인만 확인할 수 있습니다.',403)
    if (method==='GET' && !action) return {items:rows.slice(-40).reverse().map(view),ready:!!push.ready}
    if (method==='POST' && action==='request' && local) {
      const text=typeof body.text==='string'?body.text.trim():''
      if (!text || text.length>1000) throw bad('승인할 작업을 1~1000자로 입력하세요.')
      if (rows.some(x=>pending(x)&&x.text===text)) throw bad('같은 승인 요청이 대기 중입니다.',409)
      if (rows.filter(pending).length>=10) throw bad('승인 대기 한도를 초과했습니다.',409)
      const entry={id:randomUUID(),text,at:now(),expires:now()+30*60_000,state:'pending'}
      commit([...rows.filter(x=>x.at>now()-30*86400_000),entry])
      const accepted=await push.notifyApproval()
      return change(entry.id,{accepted})
    }
    const item=rows.find(x=>x.id===action)
    if (!item) throw bad('없는 요청입니다.',404)
    if (method==='GET') return view(item)
    if (method!=='POST'|| !['approved','rejected'].includes(body.decision)) throw bad('잘못된 선택입니다.')
    if (!pending(item)) throw bad('이미 처리됐거나 만료된 요청입니다.',409)
    return change(item.id,{state:body.decision,decided:now(),fromPhone:phone})
  }
}
