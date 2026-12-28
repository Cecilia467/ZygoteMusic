const timeFieldExp = /^(?:\[[\d:.]+\])+/g
// LRC timestamps may omit the fractional part (`[mm:ss]`) and use 1-3 fraction
// digits. Parse every label into milliseconds so `[00:02.5]` and `[00:02.50]`
// (and labels with/without milliseconds) compare equal.
const timeExp = /\d{1,3}(?::\d{1,3}){0,2}(?:\.\d{1,3})?/g

const parseTimeLabel = (label: string): number | null => {
  const match = /^(\d{1,3})(?::(\d{1,3}))?(?::(\d{1,3}))?(?:\.(\d{1,3}))?$/.exec(label)
  if (!match) return null
  const groups = [match[1], match[2], match[3]]
    .filter((value): value is string => value != null)
    .map(value => parseInt(value, 10))
  // 1 group: seconds; 2 groups: mm:ss; 3 groups: hh:mm:ss
  let seconds = 0
  for (const value of groups) seconds = seconds * 60 + value
  const fraction = match[4] ? parseInt(match[4].padEnd(3, '0').slice(0, 3), 10) : 0
  return seconds * 1000 + fraction
}

const filterExtendedLyricLabel = (lrcTimeLabels: Set<number>, extendedLyric: string) => {
  const extendedLines = extendedLyric.split(/\r\n|\n|\r/)
  const lines: string[] = []
  for (let i = 0; i < extendedLines.length; i++) {
    let line = extendedLines[i].trim()
    // 全局正则会保留 lastIndex；上一行若是纯时间行会提前 continue，必须先归零
    timeFieldExp.lastIndex = 0
    let result = timeFieldExp.exec(line)
    if (!result) continue

    const timeField = result[0]
    const text = line.replace(timeFieldExp, '').trim()
    if (!text) continue
    let times = timeField.match(timeExp)
    if (times == null) continue

    const newTimes = times.filter((time) => {
      const timeMs = parseTimeLabel(time)
      return timeMs != null && lrcTimeLabels.has(timeMs)
    })
    if (newTimes.length != times.length) {
      if (!newTimes.length) continue
      line = `[${newTimes.join('][')}]${text}`
    }
    lines.push(line)
  }

  return lines.join('\n')
}

const parseLrcTimeLabel = (lrc: string) => {
  const lines = lrc.split(/\r\n|\n|\r/)
  const linesSet = new Set<number>()
  const length = lines.length
  for (let i = 0; i < length; i++) {
    const line = lines[i].trim()
    // 同上：纯时间行（没有歌词文本）continue 后不能让 lastIndex 影响下一行
    timeFieldExp.lastIndex = 0
    let result = timeFieldExp.exec(line)
    if (result) {
      const timeField = result[0]
      const text = line.replace(timeFieldExp, '').trim()
      if (text) {
        const times = timeField.match(timeExp)
        if (times == null) continue
        for (const time of times) {
          const timeMs = parseTimeLabel(time)
          if (timeMs != null) linesSet.add(timeMs)
        }
      }
    }
  }

  return linesSet
}

export const buildLyrics = (lrcData: LX.Music.LyricInfo, downloadTlrc: boolean, downloadRlrc: boolean) => {
  if (!lrcData.tlyric && !lrcData.rlyric) return lrcData.lyric

  const lrcTimeLabels = parseLrcTimeLabel(lrcData.lyric)

  let lrc = lrcData.lyric
  if (downloadTlrc && lrcData.tlyric) {
    lrc = lrc.trim() + `\n\n${filterExtendedLyricLabel(lrcTimeLabels, lrcData.tlyric)}\n`
  }
  if (downloadRlrc && lrcData.rlyric) {
    lrc = lrc.trim() + `\n\n${filterExtendedLyricLabel(lrcTimeLabels, lrcData.rlyric)}\n`
  }
  return lrc
}
