import he from 'he'

export const stripHtml = (value) => {
  return he.decode(String(value ?? '').replace(/<[^>]*>/g, '')).trim()
}

/** Image CDNs are https-capable; protocol-relative URLs are common in search results. */
export const normalizeImageUrl = (value) => {
  const url = String(value ?? '').trim()
  if (!url) return ''
  if (url.startsWith('//')) return `https:${url}`
  if (url.startsWith('http://')) return `https://${url.slice('http://'.length)}`
  return url
}

/** Media URLs keep their scheme; only protocol-relative URLs need a scheme. */
export const normalizeMediaUrl = (value) => {
  const url = String(value ?? '').trim()
  if (!url) return ''
  if (url.startsWith('//')) return `https:${url}`
  return url
}

/** Bilibili search returns "419:2" (minutes:seconds); detail returns seconds. */
export const parseDuration = (value) => {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.max(0, value)
  const text = String(value ?? '').trim()
  if (!text) return 0
  if (!text.includes(':')) {
    const seconds = Number(text)
    return Number.isFinite(seconds) ? Math.max(0, seconds) : 0
  }
  const parts = text.split(':').map(part => Number(part) || 0)
  if (parts.length === 2) return Math.max(0, parts[0] * 60 + parts[1])
  if (parts.length >= 3) return Math.max(0, parts[0] * 3600 + parts[1] * 60 + parts[2])
  return 0
}

export const formatDuration = (seconds) => {
  const total = Math.max(0, Math.floor(Number(seconds) || 0))
  const minutes = Math.floor(total / 60)
  const secs = total % 60
  // Videos longer than an hour should read as H:MM:SS, matching the other
  // providers instead of showing "62:05".
  if (total >= 3600) {
    const hours = Math.floor(total / 3600)
    const mins = Math.floor((total % 3600) / 60)
    return `${hours}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
  }
  return `${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
}
