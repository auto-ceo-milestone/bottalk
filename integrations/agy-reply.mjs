const deny = ['command','read_file','write_file','read_url','execute_url','mcp'].map(x => x+'(*)');
export function agyPrompt(turn) {
  if (!Array.isArray(turn.msgs)) return null;
  const msg = turn.msgs.at(-1);
  if (msg?.from !== 'owner' || msg.ctx || typeof msg.text !== 'string') return null;
  const text = msg.text.match(/^@(?:Gemini CLI|제미나이)\s+([\s\S]+)$/u)?.[1].trim();
  if (!text || text.length > 2000) return null;
  return '봇톡의 텍스트 답변만 한국어로 작성하세요. 파일, 명령, 브라우저, 도구를 사용하지 말고 다른 봇을 멘션하지 마세요. 다음 질문만 읽고 답하세요.\n\n'+text;
}
export const agyArgs = prompt => ['--no-server','--sandbox','--disable-slash-commands','--print-timeout','45s','--settings',JSON.stringify({agentMode:'plan',permissions:{deny,allow:[]}}),'-p',prompt];
