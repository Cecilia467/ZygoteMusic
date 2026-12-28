import { httpFetch } from '@/utils/request'

export interface FallbackMusicUrl {
  url: string
  type: LX.Quality
}

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'

const parseBody = (body: any): any => {
  if (typeof body !== 'string') return body
  try {
    return JSON.parse(body)
  } catch {
    return body
  }
}

const requestJson = async(url: string, headers: Record<string, string> = {}): Promise<any> => {
  const res = await httpFetch(url, {
    method: 'get',
    // QQ's anonymous vkey endpoint regularly takes ~9 s from some networks;
    // the fallback runs only after the configured source already failed.
    timeout: 13000,
    headers: { 'User-Agent': USER_AGENT, ...headers },
  }).promise
  return parseBody(res?.body)
}

const isHttpUrl = (value: any): value is string => typeof value === 'string' && /^https?:\/\//i.test(value)

const normalizeQuality = (value: any): LX.Quality => {
  const type = String(value ?? '').toLowerCase()
  if (type === 'flac24bit') return 'flac24bit'
  if (type === 'flac' || type === 'wav' || type === 'ape') return 'flac'
  if (type === '320k' || type === 'hq' || type === '320') return '320k'
  return '128k'
}

/**
 * Kuwo public resolver. Prefer the requested quality, then fall back to a lower
 * one the endpoint accepts.
 */
const resolveKw = async(musicInfo: LX.Music.MusicInfoOnline, quality: LX.Quality): Promise<FallbackMusicUrl | null> => {
  const rawId = String((musicInfo as any).songmid ?? musicInfo.meta?.songId ?? '').trim()
  if (!rawId) return null
  const rid = /^MUSIC_/i.test(rawId) ? rawId : `MUSIC_${rawId}`
  const attempts: Array<{ format: string, br?: string, type: LX.Quality }> = quality === 'flac' || quality === 'flac24bit'
    // `format=flac` only yields a standard lossless stream; never report it as
    // flac24bit (that made callers cache/label a normal flac as hi-res).
    ? [{ format: 'flac', type: 'flac' }, { format: 'mp3', br: '320kmp3', type: '320k' }, { format: 'mp3', type: '128k' }]
    : quality === '320k'
      ? [{ format: 'mp3', br: '320kmp3', type: '320k' }, { format: 'mp3', type: '128k' }]
      : [{ format: 'mp3', type: '128k' }]
  for (const attempt of attempts) {
    const url = `http://antiserver.kuwo.cn/anti.s?type=convert_url3&rid=${encodeURIComponent(rid)}&format=${attempt.format}${attempt.br ? `&br=${attempt.br}` : ''}&response=url`
    try {
      const body = await requestJson(url)
      const target = typeof body === 'string' ? body.trim() : body?.url
      if (isHttpUrl(target)) {
        // Kuwo's CDN serves the same audio over plain HTTP. Prefer HTTP for the
        // UWP WebView: outbound HTTPS from the AppContainer stalls after the
        // first TLS handshake on the target machine (S-03), while HTTP plays.
        return { url: target.replace(/^https:\/\/([^/]*\.kuwo\.cn\/)/i, 'http://$1'), type: attempt.type }
      }
    } catch (err: any) {
      console.log('fallback kw music url failed:', err?.message ?? err)
    }
  }
  return null
}

/**
 * NetEase public player-url endpoint. It needs the legacy PC cookie/Referer
 * (without them it answers code -110) and only exposes what the anonymous
 * account is allowed to stream; unavailable songs return code 404 / empty URL.
 */
const resolveWy = async(musicInfo: LX.Music.MusicInfoOnline, quality: LX.Quality): Promise<FallbackMusicUrl | null> => {
  const id = String((musicInfo as any).songmid ?? musicInfo.meta?.songId ?? '').trim()
  if (!id) return null
  const levels = quality === 'flac' || quality === 'flac24bit'
    ? [999000, 320000, 128000]
    : quality === '320k' ? [320000, 128000] : [128000]
  const headers = {
    Referer: 'https://music.163.com/',
    Cookie: 'os=pc; appver=2.9.7',
  }
  for (const br of levels) {
    try {
      const body = await requestJson(`http://music.163.com/api/song/enhance/player/url?ids=[${encodeURIComponent(id)}]&br=${br}`, headers)
      const item = Array.isArray(body?.data) ? body.data[0] : null
      if (!item || item.code !== 200 || !isHttpUrl(item.url)) continue
      const actual = normalizeQuality(item.type === 'flac' || Number(item.br) >= 999000 ? 'flac' : Number(item.br) >= 320000 ? '320k' : '128k')
      return { url: item.url, type: actual }
    } catch (err: any) {
      console.log('fallback wy music url failed:', err?.message ?? err)
    }
  }
  return null
}

/**
 * QQ Music vkey endpoint. The anonymous endpoint only returns the format the
 * account is allowed to stream: asking for a high-quality `filename` yields an
 * empty purl (or retcode 104009) for login/VIP-only quality, so try the
 * requested quality first and fall back to the server-chosen C400 .m4a.
 */
const resolveTx = async(musicInfo: LX.Music.MusicInfoOnline, quality: LX.Quality): Promise<FallbackMusicUrl | null> => {
  const mid = String((musicInfo as any).songmid ?? '').trim()
  if (!mid) return null
  const mediaMid = String((musicInfo as any).strMediaMid ?? mid).trim() || mid
  const attempts: Array<{ filename?: string, type?: LX.Quality }> = quality === 'flac' || quality === 'flac24bit' || quality === 'wav' || quality === 'ape'
    ? [{ filename: `F000${mediaMid}.flac`, type: 'flac' }, { filename: `M800${mediaMid}.mp3`, type: '320k' }, {}]
    : quality === '320k'
      ? [{ filename: `M800${mediaMid}.mp3`, type: '320k' }, {}]
      : [{}]
  for (const attempt of attempts) {
    const param: Record<string, any> = {
      guid: '10000',
      songmid: [mid],
      songtype: [0],
      uin: '0',
      loginflag: 1,
      platform: '20',
    }
    if (attempt.filename) param.filename = [attempt.filename]
    const data = JSON.stringify({
      req_0: {
        module: 'vkey.GetVkeyServer',
        method: 'CgiGetVkey',
        param,
      },
      comm: { uin: '0', format: 'json', ct: 24, cv: 0 },
    })
    try {
      const body = await requestJson(`http://u.y.qq.com/cgi-bin/musicu.fcg?format=json&data=${encodeURIComponent(data)}`, {
        Referer: 'https://y.qq.com/',
      })
      const info = body?.req_0?.data?.midurlinfo?.[0]
      const sip = body?.req_0?.data?.sip?.[0]
      const purl = info?.purl
      if (typeof purl !== 'string' || !purl) continue
      const base = typeof sip === 'string' && sip ? sip : 'http://ws.stream.qqmusic.qq.com/'
      const url = base + purl
      const file = String(info?.filename ?? purl).toLowerCase()
      const type: LX.Quality = attempt.type ?? (
        file.includes('.flac') || file.startsWith('f000')
          ? 'flac'
          : file.startsWith('m800')
            ? '320k'
            : '128k'
      )
      if (isHttpUrl(url)) return { url, type }
    } catch (err: any) {
      console.log('fallback tx music url failed:', err?.message ?? err)
    }
  }
  return null
}

/**
 * Kugou mobile play-info endpoint. Free songs return a `url`; paid/VIP songs
 * return an empty `url` with an error message, in which case we give up.
 */
const resolveKg = async(musicInfo: LX.Music.MusicInfoOnline, quality: LX.Quality): Promise<FallbackMusicUrl | null> => {
  const info = musicInfo as any
  const hash = String(info._types?.[quality]?.hash ?? info.hash ?? info.meta?.hash ?? '').trim()
  if (!hash) return null
  try {
    const body = await requestJson(`http://m.kugou.com/app/i/getSongInfo.php?cmd=playInfo&hash=${encodeURIComponent(hash)}`)
    const target = body?.url
    if (!isHttpUrl(target)) return null
    const url = target.replace(/^https:\/\/([^/]*\.kugou\.com\/)/i, 'http://$1')
    const actual = normalizeQuality(body?.extName === 'flac' ? 'flac' : Number(body?.bitRate) >= 320000 ? '320k' : '128k')
    return { url, type: actual }
  } catch (err: any) {
    console.log('fallback kg music url failed:', err?.message ?? err)
    return null
  }
}

/**
 * Resolve a playable URL directly from public provider endpoints when the
 * configured user source cannot return one (its upstream API is down / blocked
 * / not reachable from this network). Supported: Kuwo, NetEase, QQ Music and
 * Kugou. Migu has no public unauthenticated resolver here, so it returns null
 * and the normal source toggling / error flow is unchanged.
 */
export const getFallbackMusicUrl = async(
  musicInfo: LX.Music.MusicInfoOnline,
  quality: LX.Quality,
): Promise<FallbackMusicUrl | null> => {
  try {
    switch (musicInfo.source) {
      case 'kw': return await resolveKw(musicInfo, quality)
      case 'wy': return await resolveWy(musicInfo, quality)
      case 'tx': return await resolveTx(musicInfo, quality)
      case 'kg': return await resolveKg(musicInfo, quality)
      default: return null
    }
  } catch (err: any) {
    console.log('fallback music url failed:', err?.message ?? err)
    return null
  }
}
