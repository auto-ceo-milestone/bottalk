import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {openApprovals} from '../approvals.mjs'
import {openSelfChatPush} from '../self-chat-push.mjs'
test('승인 요청은 등록 기기에만 알리고 재시작 후에도 주인만 한 번 처리',async t=>{
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'approval-'))
  t.after(()=>fs.rmSync(home,{recursive:true,force:true}))
  let n=0,clock=0
  const bad=s=>Error(s), endpoint='https://fcm.googleapis.com/fcm/send/abcde012345xyz'
  const push=openSelfChatPush({home,bad,serveUrl:()=> 'https://sample.ts.net/',request:async(url,o)=>{
    n++;assert.equal(url,endpoint);assert.equal(o.body,undefined);assert.equal(o.headers.Urgency,'high')
    return new Response(null,{status:201})
  }})
  push.route('GET',[],{})
  push.route('POST',['subscribe'],{endpoint})
  const make=()=>openApprovals({home,bad,push,now:()=>clock})
  const route=make(),ask={method:'POST',action:'request',owner:true,local:true,body:{text:'테스트'}}
  await assert.rejects(route({...ask,local:false}))
  const x=await route(ask)
  assert.equal(x.accepted,1)
  await assert.rejects(route(ask))
  assert.equal(n,1)
  const probe={method:'POST',action:'probe',body:{endpoint}}
  assert.deepEqual(await route(probe),{ids:[x.id]})
  await assert.rejects(route({...probe,body:{endpoint:'미등록'}}))
  const decide={method:'POST',action:x.id,body:{decision:'approved'}}
  await assert.rejects(route(decide))
  const after=make()
  assert.equal((await after({...decide,owner:true})).state,'approved')
  await assert.rejects(after({...decide,owner:true}))
  const y=await after(ask)
  clock=1800001
  await assert.rejects(after({...decide,owner:true,action:y.id}))
})

test('서비스 워커는 비공개 알림 표시를 확인하고 누르면 승인함을 연다',async()=>{
  const vm=await import('node:vm')
  const handlers={},receipt=[],notifications=[],windows=[]
  const self={
    addEventListener:(type,fn)=>{handlers[type]=fn},
    registration:{
      pushManager:{getSubscription:async()=>({endpoint:'test'})},
      showNotification:async(title,data)=>notifications.push({title,data})
    },
    clients:{matchAll:async()=>[],openWindow:async url=>windows.push(url)}
  }
  vm.runInNewContext(fs.readFileSync(new URL('../sw.js',import.meta.url),'utf8'),{
    self,importScripts(){},navigator:{language:'ko'},AbortSignal,
    selfChatOutbox:{list:async()=>[],flush:async()=>{}},
    fetch:async(url,init)=>{receipt.push([url,JSON.parse(init.body)]);return Response.json({ids:['example']})}
  })
  let task
  const waitUntil=p=>{task=p}
  handlers.push({waitUntil})
  await task
  assert.equal(notifications[0].title,'봇톡 · 승인 요청')
  assert.equal(notifications[0].data.silent,undefined)
  assert.equal(receipt[1][0],'/api/approvals/shown')
  assert.deepEqual(receipt[1][1].ids,['example'])
  handlers.notificationclick({notification:{tag:'bottalk-approval',close(){}},waitUntil})
  await task
  assert.deepEqual(windows,['/?approvals=1'])
})
