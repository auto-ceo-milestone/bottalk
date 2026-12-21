import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { HOME } from '../settings.mjs'

const script = fileURLToPath(new URL('./bird.py', import.meta.url))
const uncertain = '전송 여부나 답변을 확인하지 못했습니다. 다시 보내기 전에 버드 앱을 확인하세요.'
const errors = {
  login_required: '버드 앱에서 로그인해 주세요.',
  adb_unicode_input_required: '연결한 휴대폰에서 ADB Keyboard를 선택해 주세요.',
  quota_exhausted: '사용 한도에 도달했습니다.',
  uncertain, device_error: uncertain,
}

export function birdPrompt(turn) {
  const last = turn.msgs?.at(-1)
  if (last?.from !== 'owner' || !last.text?.trim()) return null
  return '봇톡에서 온 질문입니다. 외부 작업을 실행하지 말고 대화로만 답해주세요.\n' + last.text.slice(0, 12000)
}

export function askBird(python, prompt, room, event) {
  const hash = s=>createHash('sha256').update(s).digest('hex')
  const id = room && event ? hash(room+'/'+event).slice(0,32) : randomUUID()
  if(room) prompt = '[방 '+hash(room).slice(0,8)+'] 이전 대화와 다른 방 내용은 사용하지 마세요. 답변 맨 끝에 #'+id.slice(0,10)+' 를 붙이세요.\n'+prompt
  return new Promise(resolve => {
    const child = execFile(python, ['-IB', script, 'ask'], {
      timeout: 160000, env: { ...process.env, AGENTTALK_HOME: HOME, PATH: process.env.PATH + ':/opt/homebrew/bin:/usr/local/bin' },
    }, (err, stdout) => {
      if (err) return resolve({ error: uncertain })
      try {
        const { code, text } = JSON.parse(stdout)
        if (code === 'completed' && text?.trim()) return resolve({ text: text.trim().replaceAll('@', '＠') })
        resolve({ error: errors[code] || '연결된 기기에서 버드 대화창을 열고 입력 상태를 확인해 주세요.' })
      } catch { resolve({ error: uncertain }) }
    })
    child.stdin.on('error', () => {})
    child.stdin.end(JSON.stringify({ id, prompt }))
  })
}
