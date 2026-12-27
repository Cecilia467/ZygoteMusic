import { httpFetch } from '@/utils/request'

export interface FallbackMusicUrl {
  url: string
  type: LX.Quality
}

/**
 * Resolve a playable URL directly from the public provider endpoint when the
 * configured user source cannot return one (its upstream API is down / blocked
 * / not reachable from this network). Currently supports Kuwo (kw) songs via the
 * public anti.s resolver; other sources return null so the normal source
 * toggling / error flow is unchanged.
 */
export const getFallbackMusicUrl = async(
  musicInfo: LX.Music.MusicInfoOnline,
  quality: LX.Quality,
): Promise<FallbackMusicUrl | null> => {
  if (musicInfo.source !== 'kw') return null
  const rawId = String((musicInfo as any).songmid ?? musicInfo.meta?.songId ?? '').trim()
  if (!rawId) return null
  const rid = /^MUSIC_/i.test(rawId) ? rawId : `MUSIC_${rawId}`
  // Prefer the requested quality, then fall back to a lower one the endpoint accepts.
  const attempts: Array<{ format: string, br?: string, type: LX.Quality }> = quality === 'flac' || quality === 'flac24bit'
    ? [{ format: 'flac', type: quality }, { format: 'mp3', br: '320kmp3', type: '320k' }, { format: 'mp3', type: '128k' }]
    : quality === '320k'
      ? [{ format: 'mp3', br: '320kmp3', type: '320k' }, { format: 'mp3', type: '128k' }]
      : [{ format: 'mp3', type: '128k' }]
  for (const attempt of attempts) {
    const url = `http://antiserver.kuwo.cn/anti.s?type=convert_url3&rid=${encodeURIComponent(rid)}&format=${attempt.format}${attempt.br ? `&br=${attempt.br}` : ''}&response=url`
    try {
      const res = await httpFetch(url, { method: 'get', timeout: 8000 }).promise
      let body: any = res?.body
      if (typeof body === 'string') {
        try { body = JSON.parse(body) } catch {}
      }
      const target = typeof body === 'string' ? body.trim() : body?.url
      if (typeof target === 'string' && /^https?:\/\//i.test(target)) {
        // Kuwo's CDN serves the same audio over plain HTTP. Prefer HTTP for the
        // UWP WebView: outbound HTTPS from the AppContainer stalls after the
        // first TLS handshake on the target machine (S-03), while HTTP plays.
        const url = target.replace(/^https:\/\/([^/]*\.kuwo\.cn\/)/i, 'http://$1')
        return { url, type: attempt.type }
      }
    } catch (err: any) {
      console.log('fallback music url failed:', err?.message ?? err)
    }
  }
  return null
}
