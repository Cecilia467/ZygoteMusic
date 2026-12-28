import { fetchJson, fetchText, refreshBuvidCookie } from './request'
import { getView } from './musicInfo'
import { normalizeMediaUrl } from './util'
import { parseM3u8, selectM3u8Audio, resolveUrl } from './m3u8'

const backupUrlsOf = (item) => {
  const list = []
  const push = (value) => {
    const url = normalizeMediaUrl(value)
    if (url && !list.includes(url)) list.push(url)
  }
  for (const value of [item?.backupUrl, item?.backup_url]) {
    if (Array.isArray(value)) value.forEach(push)
    else push(value)
  }
  return list
}

const audioFrom = (value, list) => {
  if (!value) return
  for (const item of Array.isArray(value) ? value : [value]) {
    // Bilibili usually returns several CDN mirrors. Keep the primary URL first
    // and expose the backups so callers can retry when a mirror answers 403.
    const urls = []
    const primary = normalizeMediaUrl(item?.baseUrl ?? item?.base_url ?? '')
    if (primary) urls.push(primary)
    for (const backup of backupUrlsOf(item)) {
      if (!urls.includes(backup)) urls.push(backup)
    }
    if (!urls.length) continue
    list.push({
      url: urls[0],
      backupUrls: urls.slice(1),
      id: item.id,
      bandwidth: Number(item.bandwidth) || 0,
      codecs: item.codecs ?? '',
      mimeType: item.mimeType ?? item.mime_type ?? '',
    })
  }
}

/**
 * Pick the best audio-only DASH track. Standard AAC (`dash.audio`) is preferred
 * for maximum device compatibility; Dolby/FLAC are only fallbacks when no AAC
 * track is present. Video tracks are never considered.
 */
export const pickDashAudio = (data) => {
  const dash = data?.dash
  if (!dash) return null
  const standard = []
  audioFrom(dash.audio, standard)
  if (standard.length) {
    standard.sort((a, b) => b.bandwidth - a.bandwidth)
    return standard[0]
  }
  const extra = []
  audioFrom(dash.dolby?.audio, extra)
  audioFrom(dash.flac?.audio, extra)
  if (!extra.length) return null
  extra.sort((a, b) => b.bandwidth - a.bandwidth)
  return extra[0]
}

export const resolveM3u8Audio = async(url, depth = 0) => {
  if (depth > 3) throw new Error('bilibili m3u8 playlist is too deep')
  const text = await fetchText(url)
  const playlist = parseM3u8(typeof text === 'string' ? text : '', url)
  if (!playlist.isMaster) {
    if (!playlist.segments.length) throw new Error('bilibili m3u8 has no audio segments')
    return { url, audioOnly: true, segments: playlist.segments, map: playlist.map, format: 'hls' }
  }
  const choice = selectM3u8Audio({ ...playlist, url })
  if (!choice?.url) throw new Error('bilibili m3u8 has no audio variant')
  if (!choice.audioOnly) {
    // Muxed variants contain video. Keep it only as a last-resort playback URL;
    // downloads reject non-audio-only streams before writing a file.
    return { url: choice.url, audioOnly: false, format: 'hls' }
  }
  const media = await resolveM3u8Audio(resolveUrl(url, choice.url), depth + 1)
  return media
}

export const resolveBiliAudio = async(songInfo, type, { forDownload = false } = {}) => {
  // Use `||` so an empty `bvid` falls back to a valid `songmid` (legacy/imported
  // Bilibili tracks can carry `bvid: ''`).
  const bvid = String(songInfo?.bvid || songInfo?.songmid || '').trim()
  if (!bvid) throw new Error('bilibili bvid missing')
  // Search results and saved tracks already carry cid/aid. Only ask the view
  // endpoint when something is missing, so a rate-limited view API does not
  // block playback of a track whose cid/aid are already known.
  let cid = songInfo?.cid ? String(songInfo.cid) : ''
  let aid = songInfo?.aid ? String(songInfo.aid) : ''
  if (!cid || !aid) {
    try {
      const view = await getView(bvid)
      cid = cid || (view?.cid ? String(view.cid) : '')
      aid = aid || (view?.aid ? String(view.aid) : '')
    } catch (err) {
      if (!cid) throw err
    }
  }
  if (!cid) throw new Error('bilibili cid missing')
  const baseParams = [
    `bvid=${encodeURIComponent(bvid)}`,
    `cid=${encodeURIComponent(cid)}`,
    `aid=${encodeURIComponent(aid ?? '')}`,
    'fnver=0',
    'fourk=1',
    'high_quality=1',
  ]
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
  const requestPlayUrl = async(fnval) => {
    const params = [...baseParams, `fnval=${fnval}`, `platform=${fnval === '0' ? 'html5' : 'pc'}`]
    let lastErr = null
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const body = await fetchJson(`https://api.bilibili.com/x/player/playurl?${params.join('&')}`)
        if (body?.code === -412 && attempt < 2) {
          await refreshBuvidCookie().catch(() => {})
          await wait(500 * (attempt + 1))
          continue
        }
        return body
      } catch (err) {
        lastErr = err
        if (attempt < 2) {
          await refreshBuvidCookie().catch(() => {})
          await wait(500 * (attempt + 1))
        }
      }
    }
    throw lastErr ?? new Error('bilibili playurl failed')
  }
  let muxedUrl = ''
  let lastError = null
  // Some videos reject the feature-rich fnval set, some only expose an MP4
  // fallback. Try progressively simpler requests before giving up.
  for (const fnval of ['4048', '16', '0']) {
    let body
    try {
      body = await requestPlayUrl(fnval)
    } catch (err) {
      lastError = err
      continue
    }
    if (body?.code !== 0 || !body.data) {
      lastError = new Error(body?.message || 'bilibili playurl failed')
      continue
    }
    const audio = pickDashAudio(body.data)
    if (audio) {
      return {
        url: audio.url,
        backupUrls: audio.backupUrls ?? [],
        type: '128k',
        format: 'dash',
        audioOnly: true,
        id: audio.id,
        bandwidth: audio.bandwidth,
        codecs: audio.codecs,
      }
    }
    const durl = Array.isArray(body.data.durl) ? body.data.durl : []
    const urls = []
    for (const item of durl) {
      const primary = normalizeMediaUrl(item?.url ?? '')
      if (primary) urls.push(primary)
      for (const backup of backupUrlsOf(item)) {
        if (!urls.includes(backup)) urls.push(backup)
      }
    }
    // Some endpoints return an HLS playlist instead of DASH. Resolve it to the
    // audio rendition; never select a video stream when downloading.
    const m3u8 = urls.find(url => /\.m3u8(?:[?#]|$)/i.test(url))
    if (m3u8) {
      try {
        const resolved = await resolveM3u8Audio(m3u8)
        if (resolved.audioOnly) {
          // An audio-only HLS result is a playlist, not a media file. It can be
          // played, but downloading it would only save the .m3u8 text.
          if (forDownload) {
            lastError = new Error('bilibili HLS audio-only stream is a playlist, not a downloadable file')
            continue
          }
          return { ...resolved, type: '128k' }
        }
        if (!muxedUrl) muxedUrl = resolved.url
        continue
      } catch (err) {
        lastError = err
      }
    }
    if (urls.length && !muxedUrl) muxedUrl = urls.find(url => !/\.m3u8(?:[?#]|$)/i.test(url)) ?? urls[0]
  }
  if (forDownload) throw new Error('bilibili video has no audio-only stream')
  if (muxedUrl) return { url: muxedUrl, backupUrls: [], type: '128k', format: 'mp4', audioOnly: false }
  throw lastError ?? new Error('bilibili video has no playable audio stream')
}
