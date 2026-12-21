import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {ensureRuntime,download} from '../windows-runtime.mjs'

function fixture(t,status=0,installed=false) {
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'bottalk-win-'))
  t.after(()=>fs.rmSync(home,{recursive:true,force:true}))
  const calls=[], logs=[]
  function check(cmd='open',extra={}) {
    ensureRuntime(cmd,home,{
      platform:'win32',arch:'x64',root:'C:\\Windows',
      exists:file=>file.endsWith('.dll') ? installed : fs.existsSync(file),
      log:s=>logs.push(s),run:(shell,args)=>{
        calls.push(args.at(-1))
        if(status===0) installed=true
        return {status}
      },...extra
    })
  }
  return {check,calls,logs}
}

test('Windows x64 first launch installs once and verifies the publisher before elevation',t=>{
  const {check,calls,logs}=fixture(t)
  check(); check(); check('setup')
  assert.equal(calls.length,1)
  assert.ok(calls[0].includes(download))
  assert.match(calls[0],/Get-AuthenticodeSignature[\s\S]*Microsoft Corporation[\s\S]*Start-Process/)
  assert.match(calls[0],/\/norestart/)
  assert.match(logs.at(-1),/설치를 확인/)
})
test('skip installed runtime, other platforms and unrelated commands',t=>{
  const {check,calls}=fixture(t)
  check('open',{platform:'darwin'}); check('open',{arch:'arm64'}); check('status')
  check('setup',{exists:()=>true})
  assert.equal(calls.length,0)
})
for(const [status,pattern] of [[10,/서명/],[1602,/취소/],[1223,/취소/],[3010,/재시작/],[1,/실패/],[null,/PowerShell/]]) {
  test('runtime result '+status+' avoids repeat prompts and allows explicit retry',t=>{
    const {check,calls,logs}=fixture(t,status)
    check()
    assert.match(logs.at(-1),pattern)
    check()
    assert.equal(calls.length,1)
    check('setup')
    assert.equal(calls.length,2)
  })
}
