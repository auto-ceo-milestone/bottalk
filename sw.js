// Cache the app shell. API requests always go to the server, including background note uploads.
importScripts('/assets/selfchatoutbox.js', '/assets/selfchatmedia.js')

const C = 'aigit-v26'
const shell = ['/', '/assets/aigit.svg', '/assets/bottalk.css', '/assets/selfchatoutbox.js', '/assets/selfchatpush.js', '/assets/selfchatmedia.js', '/assets/selfchatcomposer.js', '/assets/selfchatpreview.js', '/assets/selfchat.js', '/assets/bottalkiconsmall.png?v=2', '/assets/autoceologo.svg', '/assets/autoceofreelive.png', '/assets/autoceocourses.js', '/assets/roomscheduler.js', '/assets/roompolicy.js', '/assets/approvals.js', '/assets/chatscroll.js']
self.addEventListener('install', event => {
  event.waitUntil(caches.open(C).then(cache => cache.addAll(shell)).then(() => self.skipWaiting()))
})
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('aigit-') && key !== C).map(key => caches.delete(key)))).then(() => self.clients.claim()).then(()=>approvalSignal('ready').catch(()=>{})))
})

self.addEventListener('fetch', event => {
  const url = new URL(event.request.url)
  if (event.request.method !== 'GET' || url.origin !== location.origin) return
  const key = url.pathname === '/' ? '/' : url.pathname + url.search // Do not cache the login key.
  if (key !== '/' && !key.startsWith('/assets/')) return
  event.respondWith((async () => {
    const cache = await caches.open(C)
    const cached = await cache.match(key)
    try {
      const response = await fetch(event.request, {
        cache: 'no-cache',
        signal: cached ? AbortSignal.timeout(key === '/' ? 8000 : 4000) : undefined,
      })
      if (!response.ok) return cached || response
      await cache.put(key, response.clone()).catch(() => {})
      return response
    } catch (error) {
      if (cached) return cached
      throw error
    }
  })())
})

async function syncNotes() {
  let count = 0
  try {
    await selfChatOutbox.flush(await selfChatOutbox.list(), (note, owner) => selfChatMedia.submit(note, async (route, body) => {
      const response = await fetch('/api/' + route, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-agenttalk': owner },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(7000),
      })
      if (!response.ok) throw new Error('BotTalk did not accept the note')
      return response.json()
    }), () => { count++ })
    return count
  } finally {
    const clients = await self.clients.matchAll({ type: 'window' })
    for (const client of clients) client.postMessage({ type: selfChatOutbox.syncTag })
  }
}

self.addEventListener('sync', event => {
  if (event.tag === selfChatOutbox.syncTag) event.waitUntil(syncNotes())
})

async function approvalSignal(action,ids,service='approvals') {
  const subscription=await self.registration.pushManager?.getSubscription()
  if (!subscription) return []
  const response=await fetch('/api/'+service+'/'+action,{
    method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({endpoint:subscription.endpoint,ids}),redirect:'error',signal:AbortSignal.timeout(5000)
  })
  return response.ok ? (await response.json()).ids : []
}
self.addEventListener('push', event => {
  event.waitUntil((async () => {
    const ko = navigator.language?.startsWith('ko')
    const ids=await approvalSignal('probe').catch(()=>[])
    if(ids.length){
      await self.registration.showNotification('봇톡 · 승인 요청',{
        body:'확인할 작업이 있습니다. 눌러서 내용을 검토해 주세요.',
        icon:'/assets/bottalkiconsmall.png?v=2',tag:'bottalk-approval',renotify:true
      })
      await approvalSignal('shown',ids).catch(()=>{})
    }
    const bird=await approvalSignal('probe',null,'bird-health').catch(()=>[])
    if(bird.some(id=>/^(test|offline)-/.test(id))) {
      await self.registration.showNotification('봇톡 · 버드 연결',{
        body:bird[0].startsWith('test-')?'장애 알림 테스트입니다.':'버드 연결을 확인해 주세요. 맥에서 앱 로그인과 네트워크를 확인하세요.',
        icon:'/assets/bottalkiconsmall.png?v=2',tag:'bottalk-bird',renotify:true
      })
      await approvalSignal('shown',bird,'bird-health').catch(()=>{})
    }
    if(ids.length || bird.length) { await syncNotes().catch(()=>{}); return }
    let body
    try {
      const count = await syncNotes()
      body = count
        ? (ko ? '메모 ' + count + '개를 동기화했어요.' : 'Synced ' + count + ' notes.')
        : (ko ? '동기화할 메모가 없어요.' : 'No notes are waiting to sync.')
    } catch {
      body = ko ? '메모가 기기에 저장되어 있어요. 연결되면 다시 동기화해요.' : 'Notes are saved on this device and will sync when the Mac is reachable.'
      await self.registration.sync?.register(selfChatOutbox.syncTag).catch(() => {})
    }
    await self.registration.showNotification(ko ? '봇톡' : 'BotTalk', {
      body, icon: '/assets/bottalkiconsmall.png?v=2', tag: 'bottalk-note-sync', silent: true,
    })
  })())
})

self.addEventListener('notificationclick', event => {
  if (event.notification.tag==='bottalk-approval') {
    event.notification.close()
    event.waitUntil((async()=>{
      const [client]=await self.clients.matchAll({type:'window'})
      if(!client) return self.clients.openWindow('/?approvals=1')
      await client.focus()
      client.postMessage({type:'approval-open'})
    })())
    return
  }
  if (event.notification.tag !== 'bottalk-note-sync') return
  event.notification.close()
  event.waitUntil((async () => {
    const clients = await self.clients.matchAll({ type: 'window' })
    if (clients.length) await clients[0].focus()
    else await self.clients.openWindow('/')
  })())
})
