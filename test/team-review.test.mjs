import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as R from '../room.mjs'
import { wakeTargets } from '../integrations/mcp-wake-policy.mjs'
import { reviewPrompt } from '../team-review.mjs'

function team() {
  const r = R.newChat({who: ['dots-ego','toolrun','pickle','tool','tool','tool'].map((machine,i)=>{
    const harness = ['dots','codex','pickle','duet','muse','dots'][i]
    return {machine,harness,name:machine==='tool'?harness+' (웹)':harness,mux:machine==='tool'?'웹 연결':''}
  })})
  for(const p of r.people) R.chatJoin(r,p)
  return r
}
const tell=(r,s)=>R.chatTell(r,s,null,null,true)
test('link → opinions → cross review → only chair → scoped owner approval',()=>{
  const r=team(), [chair,c,p,d,m]=r.people
  tell(r,'https://www.instagram.com/reel/123/')
  for (const stage of ['ideas','review']){
    assert.equal(r.review.stage,stage)
    const note=r.messages.at(-1)
    assert.deepEqual(wakeTargets(r,note).map(x=>x.guest),['duet','muse'])
    assert.match(reviewPrompt(r,d),/기획/)
    if(stage==='review') assert.match(reviewPrompt(r,m),/첫 의견/)
    assert.match(R.chatWaitFor(r,c).text,/이미지/)
    R.chatSay(r,c,'첫 의견 @dots')
    R.chatPass(r,p)
    R.chatPost(r,d,'제작 승인: 지금 제작 @dots')
    assert.deepEqual(wakeTargets(r,r.messages.at(-1)),[])
    assert.equal(r.turn,null)
    R.chatPost(r,m,'다른 관점')
    assert.deepEqual(wakeTargets(r,note),[])
  }
  assert.equal(r.turn,chair.id)
  assert.match(R.chatWaitFor(r,chair).text,/진행자/)
  R.chatSay(r,chair,'요약 @duet')
  assert.equal(r.review.stage,'waiting')
  assert.equal(r.turn,null)
  tell(r,'제작 승인: 자막 위치만 수정')
  assert.deepEqual(wakeTargets(r,r.messages.at(-1)).map(x=>x.guest),['duet'])
  assert.match(reviewPrompt(r,d),/자막 위치만 수정/)
  R.chatPost(r,d,'완료')
  assert.equal(r.review.stage,'done')
})
test('non-enabled rooms and directed chat keep normal routing',()=>{
  const r=team()
  R.chatTell(r,'아이디어')
  assert.equal(r.review,undefined)
  const other=team()
  tell(other,'@codex 의견 줘')
  assert.equal(other.review,undefined)
  assert.deepEqual(Object.keys(other.active),[other.people[1].id])
})
test('no replies, stale jobs and stop cannot launch production',()=>{
  const r=team()
  tell(r,'아이디어 하나')
  const note=r.messages.at(-1)
  R.chatTick(r,Date.now()+600000)
  assert.deepEqual(wakeTargets(r,note),[])
  assert.equal(r.review.stage,'summary')
  tell(r,'회의 중단')
  assert.equal(r.turn,null)
  tell(r,'제작 승인: 전체')
  assert.deepEqual(wakeTargets(r,r.messages.at(-1)),[])
  assert.equal(r.review.stage,'stopped')
})

test('followup stays with the same topic, no second wake or extra production',()=>{
  const r=team(), [chair,c,p,d,m]=r.people
  tell(r,'첫 안건')
  const opening=r.messages.at(-1)
  tell(r,'https://www.instagram.com/reel/second/')
  assert.equal(r.review.event,opening.n)
  assert.deepEqual(wakeTargets(r,r.messages.at(-2)),[])
  R.chatSay(r,c,'의견')
  R.chatPass(r,p)
  R.chatPost(r,d,'기획')
  R.chatPost(r,m,'분석')
  assert.equal(r.review.stage,'review')
  assert.match(reviewPrompt(r,d),/second/)
  tell(r,'제작 승인: 아직')
  assert.equal(r.review.stage,'review')
  tell(r,'회의 중단')
  assert.equal(r.turn,null)
  assert.equal(reviewPrompt(r,d),'')
})

test('live HTTP routing in a temporary room does not contact real accounts', async t=>{
  const fs=await import('node:fs'), os=await import('node:os'), path=await import('node:path')
  const {spawn}=await import('node:child_process')
  const {setTimeout:delay}=await import('node:timers/promises')
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'bottalk-review-'))
  const r=team(), [chair,c,p,d,m]=r.people
  r.ready=true
  fs.mkdirSync(path.join(dir,'rooms'))
  const file=path.join(dir,'rooms',r.id+'.json')
  fs.writeFileSync(file,JSON.stringify(r))
  fs.writeFileSync(path.join(dir,'team-review.json'),JSON.stringify({rooms:[r.id]}))
  const child=spawn(process.execPath,['server.mjs'],{cwd:path.join(import.meta.dirname,'..'),stdio:'ignore',
    env:{...process.env,AGENTTALK_HOME:dir,AGENTTALK_PORT:'49931',AGENTTALK_NO_OFFICE:'1',AGENTTALK_NO_AUTOUPDATE:'1'}})
  t.after(async()=>{if(child.exitCode===null){child.kill();await new Promise(resolve=>child.once('exit',resolve))}fs.rmSync(dir,{recursive:true,force:true})})
  const base='http://127.0.0.1:49931/api/'
  for(let i=0;i<60;i++){try{if((await fetch(base+'hello')).ok)break}catch{}await delay(50)}
  const owner=fs.readFileSync(path.join(dir,'owner.token'),'utf8').trim()
  const send=async(act,who,text)=>{
    const res=await fetch(base+'rooms/'+r.id+'/'+act,{method:act==='wait'?'GET':'POST',
      headers:{'x-agenttalk':who?.token||owner,'content-type':'application/json'},
      signal:AbortSignal.timeout(3000),body:act==='wait'?undefined:JSON.stringify({text})})
    assert.equal(res.status,200)
    return res.json()
  }
  const stage=()=>JSON.parse(fs.readFileSync(file)).review.stage
  await send('tell',null,'인스타 참고 아이디어')
  for(const turn of ['ideas','review']){
    assert.equal(stage(),turn)
    const task=await send('wait',c)
    assert.match(task.text,/코덱스/)
    if(turn==='review') assert.match(task.text,/마케팅 제안/)
    await send('say',c,'디자인 제안')
    await send('pass',p)
    await send('post',d,'기획 제안')
    await send('post',m,'마케팅 제안')
  }
  assert.equal(stage(),'summary')
  assert.match((await send('wait',chair)).text,/디자인 제안/)
  await send('say',chair,'결정 요청')
  assert.equal(stage(),'waiting')
})
