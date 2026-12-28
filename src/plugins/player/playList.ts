import TrackPlayer from 'react-native-track-player'
import BackgroundTimer from 'react-native-background-timer'
import { defaultUrl } from '@/config'
import settingState from '@/store/setting/state'
import playerState from '@/store/player/state'
import { BILI_USER_AGENT } from '@/utils/musicSdk/bili/headers'


const list: LX.Player.Track[] = []

const defaultUserAgent = 'Mozilla/5.0 (Linux; Android 10; Pixel 3) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/79.0.3945.79 Mobile Safari/537.36'
const httpRxp = /^(https?:\/\/.+|\/.+)/

export const state = {
  isPlaying: false,
  prevDuration: -1,
}

const formatMusicInfo = (musicInfo: LX.Player.PlayMusic) => {
  return 'progress' in musicInfo ? {
    id: musicInfo.id,
    pic: musicInfo.metadata.musicInfo.meta.picUrl,
    name: musicInfo.metadata.musicInfo.name,
    singer: musicInfo.metadata.musicInfo.singer,
    album: musicInfo.metadata.musicInfo.meta.albumName,
  } : {
    id: musicInfo.id,
    pic: musicInfo.meta.picUrl,
    name: musicInfo.name,
    singer: musicInfo.singer,
    album: musicInfo.meta.albumName,
  }
}

const getCurrentFullLyric = (targetId: string | null) => {
  return (settingState.setting['player.isShowBluetoothFullLyric'] && targetId &&
      playerState.musicInfo.id == targetId && playerState.musicInfo.lrc)
    ? playerState.musicInfo.lrc
    : undefined
}

const buildTracks = (musicInfo: LX.Player.PlayMusic, url?: LX.Player.Track['url'], duration?: LX.Player.Track['duration']): LX.Player.Track[] => {
  const mInfo = formatMusicInfo(musicInfo)
  const source = 'progress' in musicInfo ? musicInfo.metadata.musicInfo.source : musicInfo.source
  const isBili = source === 'bili'
  const track = [] as LX.Player.Track[]
  const isShowNotificationImage = settingState.setting['player.isShowNotificationImage']
  const album = mInfo.album || undefined
  const artwork = isShowNotificationImage && mInfo.pic && httpRxp.test(mInfo.pic) ? mInfo.pic : undefined
  const lyric = getCurrentFullLyric(mInfo.id)
  // The real track and its end placeholder must belong to the same load.
  const trackKey = `${mInfo.id}__//${Math.random()}__//`
  if (url) {
    const isHls = typeof url == 'string' && /\.m3u8(?:[?#]|$)/i.test(url)
    const isMuxedMp4 = typeof url == 'string' && /\.mp4(?:[?#]|$)/i.test(url)
    track.push({
      id: `${trackKey}${url}`,
      url,
      title: mInfo.name || 'Unknow',
      artist: mInfo.singer || 'Unknow',
      album,
      artwork,
      userAgent: isBili ? BILI_USER_AGENT : defaultUserAgent,
      headers: isBili
        ? {
            'User-Agent': BILI_USER_AGENT,
            Referer: 'https://www.bilibili.com/',
          }
        : undefined,
      contentType: isBili ? (isHls ? 'application/x-mpegURL' : isMuxedMp4 ? 'video/mp4' : 'audio/mp4') : undefined,
      musicId: mInfo.id,
      lyric,
      duration,
    })
  }
  track.push({
    id: `${trackKey}default`,
    url: defaultUrl,
    title: mInfo.name || 'Unknow',
    artist: mInfo.singer || 'Unknow',
    album,
    artwork,
    musicId: mInfo.id,
    lyric,
    duration: 0,
  })
  return track
}

export const isTempTrack = (trackId: string) => /\/\/default$/.test(trackId)

export const getCurrentTrack = async() => {
  const currentTrackIndex = await TrackPlayer.getCurrentTrack()
  return list[currentTrackIndex]
}

export const updateMetaData = async(musicInfo: LX.Player.MusicInfo, isPlay: boolean, force = false) => {
  // 播放状态以事件传入的 isPlay 为准并同步记录；旧实现比较的是 updateMetaInfo 里异步采样的
  // state.isPlaying，快速暂停→播放时第二次调用会被误判为“状态未变”而跳过，通知栏停在暂停。
  const playStateChanged = isPlay != state.isPlaying
  state.isPlaying = isPlay
  if (!force && !playStateChanged) {
    const [duration, trackInfo] = await Promise.all([TrackPlayer.getDuration(), getCurrentTrack()])
    // 原生当前曲目仍是旧歌（暂停中切歌/占位符）时，不能把旧歌时长当成新歌时长发布
    const matched = !!(trackInfo && musicInfo && trackInfo.musicId === musicInfo.id)
    const nextDuration = matched ? duration : 0
    if (state.prevDuration != nextDuration) {
      state.prevDuration = nextDuration
      if (trackInfo && musicInfo) {
        delayUpdateMusicInfo(musicInfo)
      }
    }
  } else {
    const [duration, trackInfo] = await Promise.all([TrackPlayer.getDuration(), getCurrentTrack()])
    const matched = !!(trackInfo && musicInfo && trackInfo.musicId === musicInfo.id)
    state.prevDuration = matched ? duration : 0
    if (trackInfo && musicInfo) {
      delayUpdateMusicInfo(musicInfo)
    }
  }
}

// 以原生队列为准重新同步本地列表镜像，避免两边不同步导致 isEmpty/isTempId 误判
const syncListFromQueue = async() => {
  const queue = await TrackPlayer.getQueue() as LX.Player.Track[]
  list.splice(0, list.length, ...queue)
}

export const initTrackInfo = async(musicInfo: LX.Player.PlayMusic, mInfo: LX.Player.MusicInfo) => {
  const tracks = buildTracks(musicInfo)
  await TrackPlayer.add(tracks).then(() => list.push(...tracks))
  const queue = await TrackPlayer.getQueue() as LX.Player.Track[]
  const queueIndex = queue.findIndex(t => t.id == tracks[0].id)
  if (queueIndex < 0) {
    await syncListFromQueue()
    throw new Error('track not found in player queue')
  }
  await TrackPlayer.skip(queueIndex)
  global.lx.playerTrackId = tracks[0].id as string
  delayUpdateMusicInfo(mInfo)
}


const handlePlayMusic = async(musicInfo: LX.Player.PlayMusic, url: string, time: number) => {
  const tracks = buildTracks(musicInfo, url)
  const track = tracks[0]
  await TrackPlayer.pause()
  await TrackPlayer.add(tracks).then(() => list.push(...tracks))
  const queue = await TrackPlayer.getQueue() as LX.Player.Track[]
  const trackIndex = queue.findIndex(t => t.id == track.id)
  if (trackIndex < 0) {
    // 原生队列里没有本次加入的 track（队列与镜像不一致），回滚镜像并抛错交给调用方，
    // 避免 TrackPlayer.skip(-1) 触发原生异常后播放状态无人更新。
    list.splice(list.length - tracks.length, tracks.length)
    await syncListFromQueue()
    throw new Error('track not found in player queue')
  }
  await TrackPlayer.skip(trackIndex)
  global.lx.playerTrackId = track.id as string
  if (!isTempTrack(track.id as string)) {
    if (time > 0) await TrackPlayer.seekTo(time)
    await TrackPlayer.play()
  }

  if (queue.length > 2) {
    await TrackPlayer
      .remove(Array(queue.length - 2).fill(null).map((_, i) => i))
      .then(() => list.splice(0, list.length - 2))
      .catch(syncListFromQueue)
  }
}

let playPromise: Promise<void> = Promise.resolve()
let actionId = 0

/**
 * 将音频资源装载进播放器。
 * 返回的 Promise 在该次装载完成（或被更新的装载请求取代）后结算：
 * - 装载成功 resolve；
 * - 装载失败 reject，但内部串行链会吞掉错误继续执行，避免一次失败让后续装载永久卡死。
 */
export const playMusic = async(musicInfo: LX.Player.PlayMusic, url: string, time: number): Promise<void> => {
  const id = ++actionId
  const run = playPromise.then(async() => {
    // 已被更新的装载请求取代，直接结算，调用方无需再等待
    if (id !== actionId) return
    await handlePlayMusic(musicInfo, url, time)
  })
  // 串行队列保持可继续执行：失败只记录，不污染 playPromise
  playPromise = run.catch((err) => {
    console.warn('play music failed', err)
  })
  return run
}

let prevArtwork: string | undefined
let prevArtworkId: string | null = null
const updateMetaInfo = async(mInfo: LX.Player.MusicInfo) => {
  const isShowNotificationImage = settingState.setting['player.isShowNotificationImage']
  const failedArtworkUrl = playerState.loadErrorPicUrl
  if (prevArtworkId !== mInfo.id) {
    // 切歌后不再沿用上一首的封面；否则无封面的新歌会一直显示上一首的图
    prevArtworkId = mInfo.id
    prevArtwork = undefined
  }
  if (failedArtworkUrl && prevArtwork === failedArtworkUrl) prevArtwork = undefined
  // 加载失败的封面地址不能再次发给通知栏/媒体会话（主题动态色 seed 仍保留在 state 中）
  let artwork = isShowNotificationImage
    ? (mInfo.pic && mInfo.pic !== failedArtworkUrl ? mInfo.pic : undefined) ??
      (prevArtwork && prevArtwork !== failedArtworkUrl ? prevArtwork : undefined)
    : undefined
  if (mInfo.pic === failedArtworkUrl) prevArtwork = undefined
  else if (mInfo.pic) prevArtwork = mInfo.pic
  let title: string
  let artist: string
  const lastLyric = settingState.setting['player.isShowBluetoothLyric'] ? playerState.lastLyric : undefined
  if (!lastLyric) {
    title = mInfo.name ?? 'Unknow'
    artist = mInfo.singer ?? 'Unknow'
  } else {
    title = lastLyric
    artist = `${mInfo.name}${mInfo.singer ? ` - ${mInfo.singer}` : ''}`
  }
  await TrackPlayer.updateNowPlayingMetadata({
    title,
    artist,
    album: mInfo.album ?? undefined,
    artwork,
    // prevDuration is -1 until the first duration sample; never publish that sentinel.
    duration: state.prevDuration > 0 ? state.prevDuration : 0,
    lyric: getCurrentFullLyric(mInfo.id),
  }, state.isPlaying)
}


// 解决快速切歌导致的通知栏歌曲信息与当前播放歌曲对不上的问题
const debounceUpdateMetaInfoTools = {
  updateMetaPromise: Promise.resolve(),
  musicInfo: null as LX.Player.MusicInfo | null,
  debounce(fn: (musicInfo: LX.Player.MusicInfo) => void | Promise<void>) {
    let isDelayRun = false
    let timer: number | null = null
    let _musicInfo: LX.Player.MusicInfo | null = null
    return (musicInfo: LX.Player.MusicInfo) => {
      if (timer) {
        BackgroundTimer.clearTimeout(timer)
        timer = null
      }
      if (isDelayRun) {
        _musicInfo = musicInfo
        timer = BackgroundTimer.setTimeout(() => {
          timer = null
          let musicInfo = _musicInfo
          _musicInfo = null
          if (!musicInfo) return
          void fn(musicInfo)
        }, 500)
      } else {
        isDelayRun = true
        void fn(musicInfo)
        BackgroundTimer.setTimeout(() => {
          isDelayRun = false
        }, 500)
      }
    }
  },
  init() {
    return this.debounce(async(musicInfo: LX.Player.MusicInfo) => {
      this.musicInfo = musicInfo
      return this.updateMetaPromise.then(() => {
        if (this.musicInfo?.id === musicInfo.id) {
          // Keep the chain usable after a native metadata failure.
          this.updateMetaPromise = updateMetaInfo(musicInfo).catch((err) => {
            console.warn('update meta info failed', err)
          })
        }
      })
    })
  },
}

export const delayUpdateMusicInfo = debounceUpdateMetaInfoTools.init()
