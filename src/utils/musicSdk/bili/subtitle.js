const languageOrder = (locale) => {
  const normalized = String(locale ?? '').toLowerCase().replace('-', '_')
  if (normalized.startsWith('zh_tw') || normalized.startsWith('zh_hk') || normalized.startsWith('zh_hant')) {
    return ['zh-hant', 'zh-tw', 'zh-hk', 'zh-hans', 'zh-cn', 'zh', 'en-us', 'en']
  }
  if (normalized.startsWith('zh')) {
    return ['zh-hans', 'zh-cn', 'zh', 'zh-hant', 'zh-tw', 'zh-hk', 'en-us', 'en']
  }
  if (normalized.startsWith('en')) return ['en-us', 'en', 'zh-hans', 'zh-cn', 'zh']
  return ['zh-hans', 'zh-cn', 'zh', 'en-us', 'en']
}

/**
 * Bilibili marks AI-generated subtitles with type=1 or ai_type/ai_status != 0.
 * Some AI tracks also carry an `ai-` language prefix or an AI label. All of them
 * must be excluded; only human/CC tracks may be shown in the lyric pane.
 */
export const isAiSubtitle = (item) => {
  if (!item || typeof item !== 'object') return true
  if (Number(item.type ?? 0) !== 0) return true
  if (Number(item.ai_type ?? 0) !== 0) return true
  if (Number(item.ai_status ?? 0) !== 0) return true
  const lan = String(item.lan ?? '').toLowerCase()
  const label = String(item.lan_doc ?? '')
  if (/^ai(?:[-_]|$)/.test(lan)) return true
  if (/ai字幕|ai\s*subtitle|自动生成|机器翻译|智能生成/i.test(label)) return true
  return false
}

const subtitleUrl = (item) => {
  const url = String(item?.subtitle_url ?? '').trim()
  if (!url) return ''
  return url.startsWith('//') ? `https:${url}` : url
}

export const selectSubtitle = (subtitles, locale = 'zh_cn') => {
  if (!Array.isArray(subtitles)) return null
  const candidates = subtitles.filter(item => !isAiSubtitle(item) && subtitleUrl(item))
  if (!candidates.length) return null
  const order = languageOrder(locale)
  for (const wanted of order) {
    const exact = candidates.find(item => String(item.lan ?? '').toLowerCase() === wanted)
    if (exact) return exact
  }
  for (const wanted of order) {
    const prefix = candidates.find(item => String(item.lan ?? '').toLowerCase().startsWith(wanted))
    if (prefix) return prefix
  }
  return candidates[0]
}

export const formatLrcTime = (seconds) => {
  const totalHundredths = Math.round(Math.max(0, Number(seconds) || 0) * 100)
  const minutes = Math.floor(totalHundredths / 6000)
  const secs = Math.floor((totalHundredths % 6000) / 100)
  const hundredths = totalHundredths % 100
  return `${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(hundredths).padStart(2, '0')}`
}

/** Convert Bilibili's subtitle JSON body into LRC for the existing lyric engine. */
export const subtitleToLrc = (data) => {
  const body = Array.isArray(data?.body) ? data.body : (Array.isArray(data) ? data : [])
  const lines = []
  for (const cue of body) {
    if (!cue || typeof cue !== 'object') continue
    const from = Number(cue.from)
    if (!Number.isFinite(from) || from < 0) continue
    const content = String(cue.content ?? '').replace(/\r?\n/g, ' ').replace(/\s+/g, ' ').trim()
    if (!content) continue
    lines.push(`[${formatLrcTime(from)}]${content}`)
  }
  return lines.join('\n')
}
