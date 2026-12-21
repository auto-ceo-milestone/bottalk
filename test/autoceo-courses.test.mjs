import test from 'node:test'
import assert from 'node:assert/strict'
import { createCourseCatalog, readCourseCover } from '../integrations/autoceo-courses.mjs'

const format = { width: 1200, height: 630 }
const from = '2026-12-12T15:00:00+09:00'
const until = '2026-12-12T15:01:00+09:00'
const base = { title: '워크숍', status: '2기 모집중', registrationOpen: true, opensAt: from, closesAt: until }
const banner = (slug, fields) => ({ ...base, slug, href: '/courses/' + slug, image: '/api/banner-image/' + slug, ...fields })

test('requires confirmed registration and a valid deadline and hides a course at the deadline even with a cached feed', async () => {
  let now = Date.parse(until) - 1
  let requests = 0
  const activeCourses = createCourseCatalog(async url => {
    assert.match(url, /\/api\/banner-catalog$/)
    requests++
    return Response.json({ format, courses: [
      banner('verified'), banner('closed', { registrationOpen: false }), banner('old', { closesAt: from }),
      banner('undated', { closesAt: null }), banner('display-only', { registrationOpen: undefined }),
      banner('future', { opensAt: '2026-12-12T15:00:59.999+09:00', closesAt: '2026-12-13T00:00:00+09:00', registrationOpen: false }),
      banner('scheduled', { opensAt: until, closesAt: '2026-12-12T16:00:00+09:00' }),
      banner('unsafe', { href: 'https://other.example/courses/unsafe' }),
    ] })
  }, () => now)
  const result = await activeCourses()
  assert.deepEqual(result.format, format)
  assert.deepEqual(result.courses.map(course => course.slug), ['verified'])
  assert.equal(result.courses[0].closesAt, Date.parse(until))
  assert.equal(result.courses[0].href, 'https://auto-ceo-milestone.com/courses/verified')
  assert.equal(result.courses[0].image, '/api/banner-image/verified')
  now++
  assert.deepEqual((await activeCourses()).courses, [])
  assert.equal(requests, 1)
})

test('refreshes new recruiting courses and does not fall back to unverified page labels', async () => {
  let now = Date.parse(from)
  let response = Response.json({ format, courses: [] })
  const activeCourses = createCourseCatalog(async () => response, () => now)
  assert.deepEqual((await activeCourses()).courses, [])
  response = Response.json({ format, courses: [banner('new', { closesAt: '2026-12-13T00:00:00+09:00' })] })
  now += 60_000
  assert.equal((await activeCourses()).courses[0].slug, 'new')
  response = new Response('<span class="stt">모집 중</span>', { status: 502 })
  now += 60_000
  assert.deepEqual((await activeCourses()).courses, [])
})

test('reads the official banner artwork using the feed path', async () => {
  const cover = await readCourseCover(banner('verified'), async (url, options) => {
    assert.equal(url, 'https://auto-ceo-milestone.com/api/banner-image/verified')
    assert.equal(options.redirect, 'error')
    return new Response('cover', { headers: { 'content-type': 'image/png' } })
  })
  assert.equal(cover?.bytes.toString(), 'cover')
})

test('retains the original free course guide only when the official feed enables it', async () => {
  let now = Date.parse(from)
  let freeLiveGuide = true
  const activeCourses = createCourseCatalog(async () => Response.json({ format, courses: [], freeLiveGuide }), () => now)
  assert.equal((await activeCourses()).freeLiveGuide, true)
  freeLiveGuide = false
  now += 59_900
  assert.equal((await activeCourses()).freeLiveGuide, undefined)
})

test('공식 광고와 상담 버튼을 함께 갱신하고 만료 또는 비공개인 광고를 제거한다', async()=>{
  let now=Date.parse(from)
  const image='/api/bottalk-banner/'+'a'.repeat(64)
  const promotion={title:'첫 공지',href:'/about',image,closesAt:until}
  const feed={courses:[banner('open')],promotion,consultation:{label:'문의하기',href:'/work-diagnosis'}}
  const get=createCourseCatalog(async()=>Response.json(feed),()=>now)
  assert.equal((await get()).courses[0].title, '첫 공지')
  now+=46000
  promotion.title='새 공지'
  feed.consultation.label='개발 상담'
  assert.equal((await get()).courses[0].title,'새 공지')
  assert.equal((await get()).consultation.label,'개발 상담')
  now+=14000
  assert.equal((await get()).courses.length,0)
  now+=50000
  feed.promotion=null
  assert.equal((await get()).courses.length,0)
})

test('광고와 상담 링크는 오토사장 공개 경로만 사용한다',async()=>{
  for (const href of ['//bad.test','javascript:alert(1)','/a/../admin','/api/foo','/admin']) {
    const get=createCourseCatalog(async()=>Response.json({courses:[],promotion:{title:'x',href,closesAt:until,image:'/api/bottalk-banner/'+'a'.repeat(64)},consultation:{label:'x',href}}),()=>Date.parse(from))
    assert.equal((await get()).courses.length,0)
    assert.equal((await get()).consultation?.label,undefined)
  }
})
