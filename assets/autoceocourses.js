window.startAutoCeoCourses = function startAutoCeoCourses({ request, requestCover }) {
  const refreshInterval = 60_000
  const panel = document.getElementById('autoceo-courses')
  const guide = document.getElementById('autoceo-free-offer')
  const container = panel.closest('.autoceo-panel')
  const bannerToggle = document.getElementById('autoceo-banner-toggle')
  const consult = container.querySelector('.autoceo-actions a')
  const original = { label: consult.firstChild.textContent.trim(), href: consult.href }
  function updateConsultation({ label, href } = original) {
    consult.firstChild.textContent = label + ' '
    consult.href = href
  }
  const preferenceKey = 'bottalk.course-banner-collapsed'
  let collapsed = false
  try { collapsed = localStorage.getItem(preferenceKey) === '1' } catch {}
  function syncBannerVisibility() {
    container.classList.toggle('course-banner-collapsed', collapsed)
    bannerToggle.setAttribute('aria-expanded', String(!collapsed))
    bannerToggle.textContent = collapsed ? '배너 보기' : '배너 숨기기'
    bannerToggle.hidden = panel.hidden && guide.hidden
  }
  bannerToggle.addEventListener('click', () => {
    collapsed = !collapsed
    try { localStorage.setItem(preferenceKey, collapsed ? '1' : '0') } catch {}
    syncBannerVisibility()
  })
  syncBannerVisibility()
  const controls = document.getElementById('autoceo-course-switch')
  const position = document.getElementById('autoceo-course-position')
  const image = document.getElementById('autoceo-course-image')
  const title = document.getElementById('autoceo-course-title')
  const status = document.getElementById('autoceo-course-status')
  const deadline = document.getElementById('autoceo-course-deadline')
  const apply = document.getElementById('autoceo-course-apply')
  const playback = document.getElementById('autoceo-course-play')
  const summary = document.getElementById('autoceo-course-summary')
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
  const key = course => course && `${course.slug}:${course.closesAt}`
  const deadlineFormat = new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  })
  let courses = []
  let selected = 0
  let lastRequested = 0
  let coverRequest
  let coverPath
  let coverSlug
  let coverUrl
  let rotation
  let expiryTimer
  let paused = motion.matches

  function scheduleRotation() {
    window.clearTimeout(rotation)
    if (paused || courses.length < 2 || document.hidden || panel.matches(':hover, :focus-within')) return
    rotation = window.setTimeout(() => move(1, false), 8000)
  }

  function syncPlayback() {
    const label = paused ? '강의 자동 전환 재생' : '강의 자동 전환 일시정지'
    playback.textContent = paused ? '▶' : 'Ⅱ'
    playback.setAttribute('aria-label', label)
    playback.title = label
    scheduleRotation()
  }

  function clearCover() {
    coverRequest?.abort()
    image.hidden = true
    image.removeAttribute('src')
    if (coverUrl) URL.revokeObjectURL(coverUrl)
    coverUrl = undefined
    coverSlug = undefined
  }

  async function loadCover(slug) {
    if (coverSlug !== slug) clearCover()
    else coverRequest?.abort()
    coverSlug = slug
    const controller = new AbortController()
    coverRequest = controller
    const { signal } = controller
    let nextUrl
    try {
      const response = await requestCover(slug, signal)
      if (!response.ok) return
      const blob = await response.blob()
      if (signal.aborted) return
      nextUrl = URL.createObjectURL(blob)
      const decoded = new Image()
      decoded.src = nextUrl
      await decoded.decode()
      if (signal.aborted) return
      if (coverUrl) URL.revokeObjectURL(coverUrl)
      coverUrl = nextUrl
      nextUrl = undefined
      image.src = coverUrl
      image.hidden = false
    } catch {
      // Keep the brand thumbnail visible if the cover is unavailable.
    } finally {
      if (nextUrl) URL.revokeObjectURL(nextUrl)
    }
  }

  function render(announce = false, refreshCover = false) {
    window.clearTimeout(expiryTimer)
    const current = key(courses[selected])
    const now = Date.now()
    courses = courses.filter(course => course.closesAt > now)
    selected = Math.max(0, courses.findIndex(course => key(course) === current))
    const course = courses[selected]
    panel.hidden = !course
    syncBannerVisibility()
    if (!course) {
      clearCover()
      scheduleRotation()
      return
    }
    summary.setAttribute('aria-live', announce ? 'polite' : 'off')
    panel.querySelector('h2').textContent = course.ad ? '오토사장 소식' : '모집 중인 강의'
    apply.firstChild.textContent = course.ad ? '자세히 보기 ' : '신청하기 '
    title.textContent = course.title
    status.textContent = course.status
    deadline.dateTime = new Date(course.closesAt).toISOString()
    deadline.textContent = `${deadlineFormat.format(course.closesAt)} 마감`
    apply.href = course.href
    controls.hidden = courses.length < 2
    position.textContent = `${selected + 1} / ${courses.length}`
    if (requestCover) {
      if (refreshCover || coverSlug !== course.slug) loadCover(course.slug)
    } else if (coverSlug !== course.slug || coverPath !== course.image) {
      clearCover()
      coverSlug = course.slug
      coverPath = course.image
      if (coverPath) {
        image.src = 'https://auto-ceo-milestone.com' + coverPath
        image.hidden = false
      }
    }
    const nextExpiry = Math.min(...courses.map(item => item.closesAt))
    expiryTimer = window.setTimeout(render, Math.min(2_147_483_647, nextExpiry - now))
    scheduleRotation()
  }

  function move(step, announce = true) {
    if (courses.length < 2) return
    selected = (selected + step + courses.length) % courses.length
    render(announce)
  }

  async function refresh() {
    if (document.hidden || !navigator.onLine || Date.now() - lastRequested < refreshInterval - 1000) return
    lastRequested = Date.now()
    try {
      const { courses: updated, format, freeLiveGuide, consultation } = await request()
      updateConsultation(consultation)
      guide.hidden = freeLiveGuide !== true
      if (Number.isInteger(format?.width) && Number.isInteger(format?.height) && format.width > 0 && format.height > 0) {
        panel.style.setProperty('--autoceo-banner-ratio', `${format.width} / ${format.height}`)
      }
      const current = key(courses[selected])
      selected = key(courses[0]) === key(updated[0])
        ? Math.max(0, updated.findIndex(course => key(course) === current)) : 0
      courses = updated
    } catch {
      updateConsultation()
      guide.hidden = true
      courses = []
      selected = 0
    }
    render(false, true)
  }

  document.getElementById('autoceo-course-prev').addEventListener('click', () => move(-1))
  document.getElementById('autoceo-course-next').addEventListener('click', () => move(1))
  playback.addEventListener('click', () => {
    paused = !paused
    syncPlayback()
  })
  motion.addEventListener('change', ({ matches }) => {
    paused = matches
    syncPlayback()
  })
  for (const event of ['pointerenter', 'pointerleave', 'focusin']) panel.addEventListener(event, scheduleRotation)
  panel.addEventListener('focusout', () => window.setTimeout(scheduleRotation, 0))
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) render()
    refresh()
    scheduleRotation()
  })
  window.addEventListener('online', refresh)
  window.setInterval(refresh, refreshInterval)
  syncPlayback()
  refresh()
}
