import {test} from 'node:test'
import assert from 'node:assert/strict'
import {deliveryCursor} from '../guestmcp.mjs'

test('닷츠에게 직접 보낸 글은 알림을 받은 뒤에도 한 번 읽을 수 있다',()=>{
  const messages=['previous','question','later']
  const c=deliveryCursor(1,2,true)
  assert.deepEqual(messages.slice(c,2),['question'])
  assert.deepEqual(messages.slice(deliveryCursor(2,2,true)),['later'])
  assert.equal(deliveryCursor(undefined,1,true),0)
})
test('늦은 알림 응답은 이미 읽은 글을 다시 열거나 나중 글을 지우지 않는다',()=>{
  assert.equal(deliveryCursor(4,2,true),4)
  assert.equal(deliveryCursor(1,2,false),2)
})
