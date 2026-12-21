const SITE = 'https://auto-ceo-milestone.com'
const BANNER_FEED_URL = SITE + '/api/banner-catalog'
// Refresh before the browser's next one-minute poll, including upstream request time.
const CACHE_MS = 45_000
const MAX_FEED_BYTES = 1_000_000
const MAX_IMAGE_BYTES = 8 * 1024 * 1024
const DEFAULT_FORMAT = { width: 1200, height: 630 }
const EMPTY_CATALOG = { format: DEFAULT_FORMAT, courses: [] }
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp'])
const zonedTime = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/

async function readBytes(fetchPage, url, limit, accept) {
  const response = await fetchPage(url, { redirect: 'error', signal: AbortSignal.timeout(6000) })
  const type = response.headers.get('content-type')?.split(';')[0].trim()
  if (!response.ok || !response.body || !accept(type)) throw new Error('Course content unavailable')
  const chunks = []
  let size = 0
  for await (const chunk of response.body) {
    size += chunk.byteLength
    if (size > limit) throw new Error('Course content too large')
    chunks.push(chunk)
  }
  return { type, bytes: Buffer.concat(chunks) }
}

function verifiedCourse(course, now) {
  if (course?.registrationOpen !== true || !/^[a-z0-9-]+$/.test(course.slug ?? '')
    || typeof course.title !== 'string' || !course.title.trim()
    || !zonedTime.test(course.closesAt ?? '')) return null
  const closesAt = Date.parse(course.closesAt)
  if (!(closesAt > now)) return null
  if (course.opensAt != null) {
    if (!zonedTime.test(course.opensAt) || !(Date.parse(course.opensAt) <= now)) return null
  }
  const href = '/courses/' + course.slug
  if (course.href !== href) return null
  const image = typeof course.image === 'string' &&
    /^\/(?:courses|og|api\/banner-image)\/[a-z0-9/_-]+(?:\.(?:png|webp|jpe?g))?$/i.test(course.image)
    ? course.image : null
  const status = typeof course.status === 'string' && /모집\s*중$/.test(course.status)
    ? course.status : '모집 중'
  return { slug: course.slug, title: course.title.trim(), status, closesAt, href: SITE + href, image }
}

function publicPath(path) {
  return typeof path === 'string' && path.length <= 200 &&
    /^\/(?:(?:[a-z0-9_-]+\/)*[a-z0-9_-]+\/?)?$/i.test(path) &&
    !/^\/(?:admin|api|auth|login|logout)(?:\/|$)/i.test(path)
}

export function normalizeCatalog({ format, courses, freeLiveGuide, promotion, consultation }, time = Date.now()) {
  if (!Array.isArray(courses)) throw new Error('Invalid course catalog')
  const dimensions = Number.isInteger(format?.width) && format.width > 0
    && Number.isInteger(format?.height) && format.height > 0
    ? { width: format.width, height: format.height } : DEFAULT_FORMAT
  const bySlug = new Map()
  for (const entry of courses) {
    const course = verifiedCourse(entry, time)
    if (course && (!bySlug.has(course.slug) || bySlug.get(course.slug).closesAt < course.closesAt)) {
      bySlug.set(course.slug, course)
    }
  }
  const result = { format: dimensions, courses: [...bySlug.values()].sort((a, b) => a.closesAt - b.closesAt) }
  if (freeLiveGuide === true) result.freeLiveGuide = true
  if (publicPath(consultation?.href) && typeof consultation.label === 'string'
    && consultation.label.trim() && consultation.label.length <= 18) {
    result.consultation = { href: SITE + consultation.href, label: consultation.label.trim() }
  }
  if (publicPath(promotion?.href) && typeof promotion.title === 'string' && promotion.title.trim()
    && promotion.title.length <= 60 && typeof promotion.image === 'string'
    && /^\/api\/bottalk-banner\/[a-f0-9]{64}$/.test(promotion.image)
    && zonedTime.test(promotion.closesAt) && Date.parse(promotion.closesAt) > time) {
    result.courses.unshift({
      slug: 'ad-' + promotion.image.split('/').pop(), status: '광고', ad: true,
      title: promotion.title.trim(), href: SITE + promotion.href,
      image: promotion.image, closesAt: Date.parse(promotion.closesAt),
    })
  }
  return result
}

export async function readCourseCover(course, fetchPage = fetch) {
  if (!course.image) return null
  try {
    const { type, bytes } = await readBytes(fetchPage, SITE + course.image, MAX_IMAGE_BYTES, value => IMAGE_TYPES.has(value))
    return { type, bytes }
  } catch {
    return null
  }
}

export function createCourseCatalog(fetchPage = fetch, now = Date.now) {
  let current = EMPTY_CATALOG
  let expires = 0
  let pending
  const unexpired = () => ({ ...current, courses: current.courses.filter(course => course.closesAt > now()) })

  return async function activeCourses() {
    if (now() < expires) return unexpired()
    if (!pending) {
      pending = (async () => {
        try {
          const { bytes } = await readBytes(fetchPage, BANNER_FEED_URL, MAX_FEED_BYTES, type => type === 'application/json')
          current = normalizeCatalog(JSON.parse(bytes.toString('utf8')), now())
        } catch {
          current = EMPTY_CATALOG
        } finally {
          expires = now() + CACHE_MS
          pending = undefined
        }
      })()
    }
    await pending
    return unexpired()
  }
}
