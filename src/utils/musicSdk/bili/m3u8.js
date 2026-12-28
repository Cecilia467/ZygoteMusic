/**
 * Minimal HLS playlist parser used for Bilibili audio streams.
 * It understands master playlists, media playlists, EXT-X-MEDIA audio renditions
 * and EXT-X-MAP init segments; it intentionally does not attempt to decrypt.
 */
export const resolveUrl = (baseUrl, uri) => {
  const value = String(uri ?? '').trim()
  if (!value) return ''
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) return value
  const base = String(baseUrl ?? '')
  const origin = /^([a-z][a-z0-9+.-]*:\/\/[^/?#]+)/i.exec(base)?.[1] ?? ''
  if (value.startsWith('//')) {
    const scheme = /^([a-z][a-z0-9+.-]*:)/i.exec(base)?.[1] ?? 'https:'
    return scheme + value
  }
  // Query-only / fragment-only references keep the base path instead of
  // resolving against the containing directory (`?token=...` must stay on
  // master.m3u8, not become `/a/?token=...`).
  if (value.startsWith('?')) return base.split('#')[0].split('?')[0] + value
  if (value.startsWith('#')) return base.split('#')[0] + value
  const baseNoQuery = base.split(/[?#]/)[0]
  const basePath = origin ? baseNoQuery.slice(origin.length) : baseNoQuery
  // Work on the path part only: when the base URL has no path (e.g.
  // `https://cdn.example`) `lastIndexOf('/')` would point inside the scheme
  // and resolve the relative URL to `https://a.m3u8`.
  let pathPart
  if (value.startsWith('/')) {
    pathPart = value
  } else {
    const slashIndex = basePath.lastIndexOf('/')
    const dir = slashIndex >= 0 ? basePath.slice(0, slashIndex + 1) : '/'
    pathPart = dir + value.replace(/^\.\//, '')
  }
  // Normalize `.` / `..` path segments so signed CDN URLs with `../` still
  // point at the real resource.
  const segments = []
  for (const segment of pathPart.split('/')) {
    if (segment === '.') continue
    if (segment === '..') {
      if (segments.length > 1) segments.pop()
      continue
    }
    segments.push(segment)
  }
  let normalized = segments.join('/')
  if (!normalized.startsWith('/')) normalized = `/${normalized}`
  return origin + normalized
}

const parseAttributes = (text) => {
  const attrs = {}
  const re = /([A-Z0-9-]+)=("[^"]*"|[^,]*)/gi
  let match
  while ((match = re.exec(text))) {
    const key = match[1].toUpperCase()
    let value = match[2]
    if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1)
    attrs[key] = value
  }
  return attrs
}

export const parseM3u8 = (text, baseUrl = '') => {
  const lines = String(text ?? '').split(/\r?\n/).map(line => line.trim()).filter(Boolean)
  const variants = []
  const media = []
  const segments = []
  let map = ''
  let pendingVariant = null
  for (const line of lines) {
    if (line.startsWith('#EXT-X-STREAM-INF:')) {
      pendingVariant = parseAttributes(line.slice('#EXT-X-STREAM-INF:'.length))
      continue
    }
    if (line.startsWith('#EXT-X-MEDIA:')) {
      const attrs = parseAttributes(line.slice('#EXT-X-MEDIA:'.length))
      media.push({
        type: attrs.TYPE ?? '',
        groupId: attrs['GROUP-ID'] ?? '',
        name: attrs.NAME ?? '',
        default: attrs.DEFAULT === 'YES',
        url: attrs.URI ? resolveUrl(baseUrl, attrs.URI) : '',
      })
      continue
    }
    if (line.startsWith('#EXT-X-MAP:')) {
      const attrs = parseAttributes(line.slice('#EXT-X-MAP:'.length))
      if (attrs.URI) map = resolveUrl(baseUrl, attrs.URI)
      continue
    }
    if (line.startsWith('#')) continue
    if (pendingVariant) {
      variants.push({
        url: resolveUrl(baseUrl, line),
        bandwidth: Number(pendingVariant.BANDWIDTH) || 0,
        resolution: pendingVariant.RESOLUTION ?? '',
        audioGroup: pendingVariant.AUDIO ?? '',
        codecs: pendingVariant.CODECS ?? '',
      })
      pendingVariant = null
    } else {
      segments.push(resolveUrl(baseUrl, line))
    }
  }
  const isMaster = variants.length > 0 || media.length > 0
  return { isMaster, variants, media, segments, map }
}

/**
 * Pick an audio-only rendition. Returns null when the playlist has no playable
 * variant. `audioOnly` is false when only muxed video+audio variants exist.
 */
export const selectM3u8Audio = (playlist) => {
  if (!playlist) return null
  if (playlist.isMaster) {
    const audioMedia = playlist.media.filter(item => item.type.toUpperCase() === 'AUDIO' && item.url)
    if (audioMedia.length) {
      // Prefer the audio rendition belonging to the AUDIO group referenced by
      // the best variant; picking the first/default media blindly can select a
      // different language/group than the one the playlist is for.
      const group = [...playlist.variants]
        .sort((a, b) => b.bandwidth - a.bandwidth)
        .find(item => item.audioGroup)?.audioGroup ?? ''
      const grouped = group ? audioMedia.filter(item => item.groupId === group) : []
      const candidates = grouped.length ? grouped : audioMedia
      const preferred = candidates.find(item => item.default) ?? candidates[0]
      return { url: preferred.url, audioOnly: true, via: 'media' }
    }
    const audioOnlyVariants = playlist.variants.filter(item => !item.resolution)
    if (audioOnlyVariants.length) {
      const best = [...audioOnlyVariants].sort((a, b) => b.bandwidth - a.bandwidth)[0]
      return { url: best.url, audioOnly: true, via: 'variant' }
    }
    const variants = [...playlist.variants].sort((a, b) => a.bandwidth - b.bandwidth)
    if (variants.length) return { url: variants[0].url, audioOnly: false, via: 'muxed' }
    return null
  }
  return { url: playlist.url ?? '', audioOnly: true, via: 'media' }
}
