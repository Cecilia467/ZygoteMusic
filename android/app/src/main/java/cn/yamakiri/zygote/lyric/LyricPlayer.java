package cn.yamakiri.zygote.lyric;

import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Map.Entry;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public class LyricPlayer {
  final String timeFieldExp = "^(?:\\[[\\d:.]+])+";
  final String timeExp = "\\d{1,3}(:\\d{1,3}){0,2}(?:\\.\\d{1,3})?";
  final String msTimeRxp = "\\[\\d{1,3}(:\\d{1,3}){0,2}\\.\\d{3}]";
//  HashMap tagRegMap;
  Pattern timeFieldPattern;
  Pattern timePattern;
  Pattern msTimePattern;

  String lyric = "";
  ArrayList<String> extendedLyrics = new ArrayList<>();
  List<HashMap> lines = new ArrayList<>();
  HashMap tags = new HashMap();
  volatile boolean isPlay = false;
  float playbackRate = 1;
  int curLineNum = 0;
  int maxLine = 0;
  int offset = 150;
  long performanceTime = 0;
  int startPlayTime = 0;
  // int delay = 0;
  Object tid = null;
  volatile boolean tempPause = false;
  volatile boolean tempPaused = false;

  LyricPlayer() {
//    tagRegMap = new HashMap<String, String>();
//    tagRegMap.put("title", "ti");
//    tagRegMap.put("artist", "ar");
//    tagRegMap.put("album", "al");
//    tagRegMap.put("offset", "offset");
//    tagRegMap.put("by", "by");
//    tags = new HashMap();

    timeFieldPattern = Pattern.compile(timeFieldExp);
    timePattern = Pattern.compile(timeExp);
    msTimePattern = Pattern.compile(msTimeRxp);
  }

  public void setTempPause(boolean isPaused) {
    if (isPaused) {
      tempPause = true;
    } else {
      tempPause = false;
      if (tempPaused) {
        tempPaused = false;
        if (isPlay) refresh();
      }
    }
  }

//  @RequiresApi(api = Build.VERSION_CODES.N)
//  private void initTag() {
//    tagRegMap.forEach((tag, value) -> {
//      Pattern pattern = Pattern.compile("\\[" + value + ":([^\\]]*)]", Pattern.CASE_INSENSITIVE);
//      Matcher matcher = pattern.matcher(lyric);
//
//      tags.put(tag, matcher.group(1));
//    });
//  }

  private void startTimeout(Runnable runnable, long delay) {
    if (tid != null) Utils.clearTimeout(tid);
    tid = Utils.setTimeout(runnable, delay);
  }

  private void stopTimeout() {
    if (tid == null) return;
    Utils.clearTimeout(tid);
    tid = null;
  }

  private long getNow() {
    return System.nanoTime() / 1000000L;
  }

  private int getCurrentTime() {
    long elapsed = getNow() - this.performanceTime;
    double current = elapsed * (double) this.playbackRate + startPlayTime;
    if (current >= Integer.MAX_VALUE) return Integer.MAX_VALUE;
    if (current <= Integer.MIN_VALUE) return Integer.MIN_VALUE;
    return (int) current;
  }

  private void initTag() {
    tags = new HashMap();
    Matcher matcher = Pattern.compile("\\[(ti|ar|al|offset|by):\\s*(\\S+(?:\\s+\\S+)*)\\s*]").matcher(this.lyric);
    while (matcher.find()) {
      String key = matcher.group(1);
      if (key == null) continue;
      String val = matcher.group(2);
      if (val == null) val = "";
      tags.put(key, val);
    }

    String offsetStr = (String) tags.get("offset");
    if (offsetStr == null || offsetStr.equals("")) {
      tags.put("offset", 0);
    } else {
      int offset;
      try {
        offset = Integer.parseInt(offsetStr);
      } catch (Exception err) {
        offset = 0;
      }
      tags.put("offset", offset);
    }
  }


  final String t_rxp_1 = "^0+(\\d+)";
  final String t_rxp_2 = ":0+(\\d+)";
  final String t_rxp_3 = "\\.0+(\\d+)";
  private String formatTimeLabel(String label) {
    return label.replaceAll(t_rxp_1, "$1")
      .replaceAll(t_rxp_2, ":$1");
  }

  private void parseExtendedLyric(HashMap linesMap, String extendedLyric) {
    String[] extendedLyricLines = extendedLyric.split("\r\n|\n|\r");
    for (String translationLine : extendedLyricLines) {
      String line = translationLine.trim();
      if (line.startsWith("\uFEFF")) line = line.substring(1);
      Matcher timeFieldResult = timeFieldPattern.matcher(line);
      if (timeFieldResult.find()) {
        String timeField = timeFieldResult.group();
        String text = line.replaceAll(timeFieldExp, "").trim();
        if (text.length() > 0) {
          Matcher timeMatchResult = timePattern.matcher(timeField);
          while (timeMatchResult.find()) {
            String timeStr = timeMatchResult.group();
            HashMap targetLine = (HashMap) linesMap.get(String.valueOf(parseTimeValue(timeStr)));
            if (targetLine != null) ((ArrayList<String>) targetLine.get("extendedLyrics")).add(text);
          }
        }
      }
    }
  }

  public static String padEnd(String str, int length, char padChar) {
    if (str.length() >= length) {
      return str;
    }
    StringBuilder builder = new StringBuilder(str);
    while (builder.length() < length) builder.append(padChar);
    return builder.toString();
  }

  /**
   * Parse one LRC timestamp to milliseconds. Fractional digits are normalized by
   * their own length (".5" = 500ms, ".34" = 340ms, ".345" = 345ms) instead of a
   * file-wide 3-digit flag, so mixed precision and translation timestamps match.
   */
  private int parseTimeValue(String rawTime) {
    String timeStr = formatTimeLabel(rawTime);
    String[] timeArr = timeStr.split(":");
    String hours;
    String minutes;
    String seconds;
    String milliseconds = "0";
    switch (timeArr.length) {
      case 3:
        hours = timeArr[0];
        minutes = timeArr[1];
        seconds = timeArr[2];
        break;
      case 2:
        hours = "0";
        minutes = timeArr[0];
        seconds = timeArr[1];
        break;
      case 1:
        hours = "0";
        minutes = "0";
        seconds = timeArr[0];
        break;
      default:
        return 0;
    }
    if (seconds.contains(".")) {
      timeArr = seconds.split("\\.");
      seconds = timeArr[0];
      if (timeArr.length > 1) {
        String msStr = timeArr[1];
        if (msStr.length() == 1) msStr += "00";
        else if (msStr.length() == 2) msStr += "0";
        else if (msStr.length() > 3) msStr = msStr.substring(0, 3);
        milliseconds = msStr;
      }
    }
    long total = Long.parseLong(hours) * 60L * 60L * 1000L
      + Long.parseLong(minutes) * 60L * 1000L
      + Long.parseLong(seconds) * 1000L
      + Long.parseLong(milliseconds);
    if (total < 0) return 0;
    if (total > Integer.MAX_VALUE) return Integer.MAX_VALUE;
    return (int) total;
  }

  private void initLines() {
    String[] linesStr = lyric.split("\r\n|\n|\r");
    lines = new ArrayList<>();

    HashMap linesMap = new HashMap<String, HashMap>();
    HashMap timeMap = new HashMap<String, Integer>();

    for (String lineStr : linesStr) {
      String line = lineStr.trim();
      if (line.startsWith("\uFEFF")) line = line.substring(1);
      Matcher timeFieldResult = timeFieldPattern.matcher(line);
      if (timeFieldResult.find()) {
        String timeField = timeFieldResult.group();
        String text = line.replaceAll(timeFieldExp, "").trim();
        Matcher timeMatchResult = timePattern.matcher(timeField);
        while (timeMatchResult.find()) {
          String timeKey = String.valueOf(parseTimeValue(timeMatchResult.group()));
          if (linesMap.containsKey(timeKey)) {
            HashMap existing = (HashMap) linesMap.get(timeKey);
            String existingText = (String) existing.get("text");
            if (existingText == null || existingText.isEmpty()) {
              // NAT-29 保留空文本时间戳行用于间奏清空；如果同一时间戳随后
              // 又出现正文，正文应成为主歌词，而不是被误收进 extendedLyrics。
              existing.put("text", text);
            } else {
              ((ArrayList<String>) existing.get("extendedLyrics")).add(text);
            }
            continue;
          }
          HashMap<String, Object> lineInfo = new HashMap<>();
          int time = Integer.parseInt(timeKey);
          lineInfo.put("time", time);
          lineInfo.put("text", text);
          lineInfo.put("extendedLyrics", new ArrayList<String>(extendedLyrics.size()));
          timeMap.put(timeKey, time);
          linesMap.put(timeKey, lineInfo);
        }
      }
    }

    for (String extendedLyric : extendedLyrics) {
      if (extendedLyric == null) continue;
      if (extendedLyric.startsWith("\uFEFF")) extendedLyric = extendedLyric.substring(1);
      parseExtendedLyric(linesMap, extendedLyric);
    }

    Set<Entry<String, Integer>> set = timeMap.entrySet();
    List<Entry<String, Integer>> list = new ArrayList<Entry<String, Integer>>(set);
    Collections.sort(list, new Comparator<Entry<String, Integer>>() {
      public int compare(Map.Entry<String, Integer> o1,
                         Map.Entry<String, Integer> o2) {
        return o1.getValue().compareTo(o2.getValue());
      }
    });

    // lines = new ArrayList<HashMap>(list.size());
    for (Entry<String, Integer> entry : list) {
      lines.add((HashMap) linesMap.get(entry.getKey()));
    }

    this.maxLine = lines.size() - 1;
  }

  private void  init() {
    if (lyric == null) lyric = "";
    if (lyric.startsWith("\uFEFF")) lyric = lyric.substring(1);
    if (extendedLyrics == null) extendedLyrics = new ArrayList<>();
    initTag();
    initLines();
    onSetLyric(lines);
  }

  public void pause() {
    if (!isPlay) return;
    isPlay = false;
    tempPaused = false;
    stopTimeout();
    if (curLineNum == maxLine) return;
    int curLineNum = this.findCurLineNum(getCurrentTime());
    if (this.curLineNum != curLineNum) {
      this.curLineNum = curLineNum;
      this.onPlay(curLineNum);
    }
  }

  public void play(int curTime) {
    if (this.lines.size() == 0) return;
    pause();
    startPlayback(curTime);
  }

  private void startPlayback(int curTime) {
    isPlay = true;

    Object tagOffset = tags.get("offset");
    long offsetValue = tagOffset instanceof Number ? ((Number) tagOffset).longValue() : 0L;
    performanceTime = getNow() - offsetValue - offset;
    startPlayTime = curTime;

    curLineNum = findCurLineNum(getCurrentTime()) - 1;

    refresh();
  }

  private int findCurLineNum(int curTime, int startIndex) {
    // Log.d("Lyric", "findCurLineNum: " + startIndex);
    if (curTime <= 0) return 0;
    int length = lines.size();
    for (int index = startIndex; index < length; index++) {
      if (curTime < (int) ((HashMap)lines.get(index)).get("time")) return index == 0 ? 0 : index - 1;
    }
    return length - 1;
  }

  private int findCurLineNum(int curTime) {
    return findCurLineNum(curTime, 0);
  }

  private void handleMaxLine() {
    this.onPlay(this.curLineNum);
    this.pause();
  }

  private void refresh() {
    if (tempPaused) tempPaused = false;

    curLineNum++;
    // Log.d("Lyric", "refresh: " + curLineNum);

    if (curLineNum >= maxLine) {
      handleMaxLine();
      return;
    }
    HashMap curLine = lines.get(curLineNum);

    int currentTime = getCurrentTime();
    int driftTime = currentTime - (int)curLine.get("time");
    // Log.d("Lyric", "driftTime: " + driftTime + "  time: " + curLine.get("time") + "  currentTime: " + currentTime);

    if (driftTime >= 0 || curLineNum == 0) {
      HashMap nextLine = lines.get(curLineNum + 1);
      long delayMs = (long)(int)nextLine.get("time") - (long)(int)curLine.get("time") - (long)driftTime;
      double delayValue = delayMs / (double) this.playbackRate;
      int delay = delayValue >= Integer.MAX_VALUE ? Integer.MAX_VALUE : (int)delayValue;
      // Log.d("Lyric", "delay: " + delay + "  driftTime: " + driftTime);
      if (delay > 0) {
        if (isPlay) {
          startTimeout(() -> {
            if (tempPause) {
              tempPaused = true;
              return;
            }
            if (!isPlay) return;
            refresh();
          }, delay);
        }
        onPlay(curLineNum);
      } else {
        int newCurLineNum = this.findCurLineNum(currentTime, curLineNum + 1);
        if (newCurLineNum > curLineNum) curLineNum = newCurLineNum - 1;
        // Log.d("Lyric", "refresh--: " + curLineNum + "  newCurLineNum: " + newCurLineNum);
        refresh();
      }
      return;
    }

    curLineNum = this.findCurLineNum(currentTime, curLineNum) - 1;
    refresh();
  }

  public void setLyric(String lyric, ArrayList<String> extendedLyrics) {
    if (isPlay) pause();
    this.lyric = lyric;
    this.extendedLyrics = extendedLyrics;
    init();
  }

  public void setPlaybackRate(float playbackRate) {
    if (Float.isNaN(playbackRate) || Float.isInfinite(playbackRate) || playbackRate <= 0) {
      throw new IllegalArgumentException("playbackRate must be a finite positive number");
    }
    if (!this.isPlay) {
      this.playbackRate = playbackRate;
      return;
    }
    // Re-base with the OLD rate first, then switch the rate and restart from
    // that same position. Assigning the new rate before reading the old
    // timeline would multiply elapsed wall time by the new rate and jump.
    int currentTime = getCurrentTime();
    pause();
    this.playbackRate = playbackRate;
    if (this.lines.size() == 0) return;
    startPlayback(currentTime);
  }

  public void onPlay(int lineNum) {}

  public void onSetLyric(List lines) {}

}
