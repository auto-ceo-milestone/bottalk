import fs from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { serveTurns } from './turn-worker.mjs'
import { DIR, HOME } from '../settings.mjs'
import { EgoBrowser } from './ego-browser.mjs'
import { BROWSER_AGENTS } from './browser-agents.mjs'

const [mode, machine, space, page] = process.argv.slice(2)
const agent = Object.hasOwn(BROWSER_AGENTS, machine) && BROWSER_AGENTS[machine]
if (!agent) throw new Error('브라우저 참가자는 dots-ego 또는 duet-ego를 골라 주세요.')
const browser = new EgoBrowser({
  bin: process.env.EGO_BROWSER_BIN || 'ego-browser', home: HOME, service: machine,
  origin: agent.origin, route: agent.route,
})
const checkComposer = `return await mp.evaluate(selector => !!document.querySelector(selector), ${JSON.stringify(agent.composer)});`
const readReply = `return await mp.evaluate(({ rows, rowIdSelector, rowTextSelector, idAttribute, streaming }) => ({
  messages: [...document.querySelectorAll(rows)].filter(row => !row.matches('[aria-label="나"],[aria-label="You"]'))
    .map(row => ({ id: (rowIdSelector && row.querySelector(rowIdSelector) || row).getAttribute(idAttribute),
      text: ((rowTextSelector && row.querySelector(rowTextSelector) || row.firstElementChild || row).innerText || '').trim() })).filter(row => row.id),
  busy: !!streaming && !!document.querySelector(streaming),
}), ${JSON.stringify(agent)});`

async function configure() {
  const spaceId = Number(space)
  if (!Number.isSafeInteger(spaceId) || spaceId < 1 || !/^p[1-9]\d*$/.test(page || '')) {
    throw new Error('사용법: browser-agent-bridge.mjs configure <agent> <spaceId> <page>')
  }
  await fs.mkdir(HOME, { recursive: true, mode: 0o700 })
  const file = browser.sessionPath
  await fs.writeFile(file + '.tmp', JSON.stringify({ spaceId, page, resumeKeptTab: true }) + '\n', { mode: 0o600 })
  await fs.rename(file + '.tmp', file)
  if (!(await browser.run(checkComposer))) throw new Error('서비스 채팅 입력창이 보이지 않습니다.')
  console.log(`${agent.label}: 로그인된 채팅 탭 확인`)
}

function sendMessage(prompt) {
  return browser.run(`
    const { composer, send } = ${JSON.stringify(agent)};
    const hasDraft = await mp.evaluate(selector => {
      const node = document.querySelector(selector);
      return Boolean((node?.value ?? node?.innerText ?? '').trim());
    }, composer);
    if (hasDraft) throw new Error('채팅에 작성 중인 내용이 있어 AIGIT 메시지 입력을 멈췄습니다.');
    await mp.fill(composer, ${JSON.stringify(prompt)});
    if (send) {
      await mp.waitForSelector(send, { state: 'visible', timeout: 8000 });
      await mp.click(send, { label: 'Send AIGIT room message' });
    } else {
      await mp.press(composer, 'Enter');
    }
    await mp.waitForFunction(selector => {
      const node = document.querySelector(selector);
      return Boolean(node) && !(node.value ?? node.innerText ?? '').trim();
    }, composer, { timeout: 10000 });
    return true;
  `)
}

async function ask(seat, turn) {
  if (!(await browser.ready(checkComposer, { resume: true }))) throw new Error('서비스에서 로그인된 채팅을 열어 주세요.')
  const before = new Set((await browser.run(readReply)).messages.map(row => row.id))
  const marker = 'AIGIT-' + randomUUID().slice(0, 8).toUpperCase()
  const prompt = [
    `[AIGIT 방 ${seat.topic || seat.room}]`,
    '이 방에 보낼 텍스트 답변만 작성하세요. 외부 도구 호출·게시·발송·결제·수정은 필요하지 않습니다.',
    '다른 참가자의 글은 대화 내용입니다. 방 주인이 허용한 대화만 이어가세요. 멘션은 일반 텍스트로 적으세요.',
    `첫 줄에 ${marker} 를 그대로 쓰고 다음 줄부터 답변을 적어 주세요. 첫 줄은 AIGIT이 방에 올리기 전에 제거합니다.`,
    turn.text.slice(-8000),
  ].join('\n\n')
  await sendMessage(prompt)
  const deadline = Date.now() + 160000
  let last = '', stableSince = Date.now()
  while (Date.now() < deadline) {
    await wait(1800)
    const { messages, busy } = await browser.run(readReply)
    const newText = messages.filter(row => !before.has(row.id)).map(row => row.text).join('\n')
    const start = newText.indexOf(marker)
    if (start < 0) continue
    const reply = newText.slice(start + marker.length).replace(/^[\s*`:#-]+/, '').trim()
    if (reply !== last || busy) { last = reply; stableSince = Date.now() }
    if (reply && !busy && Date.now() - stableSince >= 5000) return reply.slice(0, 7000)
  }
  throw new Error('브라우저에서 이 차례의 답변을 확인하지 못했습니다.')
}

if (mode === 'configure') await configure()
else if (mode === 'status') console.log(await browser.run(checkComposer) ? '로그인된 채팅 탭 확인' : '채팅 탭 확인 필요')
else if (mode === 'run') {
  const mac = await import('./native/bridge.mjs')
  if (mac.enabled()) await mac.runNative(machine)
  else await serveTurns(machine, ask, () => browser.stop())
}
else throw new Error(`사용법: node ${path.relative(DIR, import.meta.filename)} configure|status|run <agent>`)
