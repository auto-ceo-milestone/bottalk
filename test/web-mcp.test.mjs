import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { PRESETS } from '../webguest.mjs'

const html = readFileSync(new URL('../ui-chat.html',import.meta.url),'utf8')
const helper = html.slice(html.indexOf('function guestMcpUrl('),html.indexOf('function webSec('))
test('손님별 MCP 주소는 웹 연결을 켰을 때만 표시한다',()=>{
  const get = runInNewContext(helper+';guestMcpUrl')
  for (const id of ['muse','duet','dots','grok']) {
    assert.ok(PRESETS[id])
    for (const url of ['https://guest.example/','https://guest.example']) {
      assert.equal(get(id,{on:true,url}),'https://guest.example/mcp')
      assert.equal(get(id,{on:false,url}),'')
    }
    assert.equal(get(id,{on:true}),'')
  }
  assert.equal(get('pickle',{on:true,url:'https://guest.example/'}),'')
})

test('학생용 ZIP 링크와 실행 파일이 일치하고 대화 화면 스크립트를 읽을 수 있다',()=>{
  const url='https://github.com/auto-ceo-milestone/bottalk/archive/refs/heads/main.zip'
  assert.ok(html.includes("right.href='"+url+"'"))
  assert.ok(readFileSync(new URL('../README.md',import.meta.url),'utf8').includes(']('+url+')'))
  for(const file of ['.bottalk-release','bottalk.mjs','server.mjs','guestmcp.mjs','settings.mjs']){
    assert.doesNotThrow(()=>readFileSync(new URL('../'+file,import.meta.url)))
  }
  for(const match of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) new Function(match[1])
})
