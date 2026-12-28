const timeFieldExp = /^(?:\[[\d:.]+\])+/g
const timeLabelExp = /\[([^\]]+)\]/g

const parseTimeLabel = (label: string): number | null => {
  // LRC timestamps may omit the fractional part (`[mm:ss]`) and use 1-4
  // fraction digits. Extra digits are truncated to milliseconds instead of
  // being split into a bogus extra timestamp (e.g. `[00:01.1234]` used to
  // yield both 1.123s and 4s).
  const match = /^(\d{1,3})(?::(\d{1,3}))?(?::(\d{1,3}))?(?:\.(\d{1,4}))?$/.exec(label.trim())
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

const extractTimeLabels = (timeField: string): Array<{ label: string, ms: number }> => {
  const labels: Array<{ label: string, ms: number }> = []
  timeLabelExp.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = timeLabelExp.exec(timeField)) != null) {
    const ms = parseTimeLabel(match[1])
    if (ms != null) labels.push({ label: match[1], ms })
  }
  return labels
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
    const times = extractTimeLabels(timeField)
    if (!times.length) continue

    const newTimes = times.filter(({ ms }) => lrcTimeLabels.has(ms))
    if (newTimes.length != times.length) {
      if (!newTimes.length) continue
      line = `${newTimes.map(({ label }) => `[${label}]`).join('')}${text}`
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
        for (const { ms } of extractTimeLabels(timeField)) linesSet.add(ms)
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
