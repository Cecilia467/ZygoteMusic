import { memo, useEffect, useMemo, useState } from 'react'
import { View } from 'react-native'
import { readPic } from 'react-native-local-media-metadata'
import { stringMd5 } from 'react-native-quick-md5'
import Image from '@/components/common/Image'
import { getPicUrl } from '@/core/music/online'
import { temporaryDirectoryPath } from '@/utils/fs'
import { scaleSizeH } from '@/utils/pixelRatio'
import { Icon } from '@/components/ui/icon'
import { useCanLoadArtwork } from './ArtworkVisibility'
import { useTheme } from '@/store/theme/hook'

const MAX_ARTWORK_LOOKUPS = 4
const MAX_CACHED_ARTWORK = 512
const RETRY_DELAY = 60_000
const artworkCache = new Map<string, { url: string | null, retryAt: number }>()
const artworkRequests = new Map<string, Promise<string | null>>()
const queuedLookups = new Set<() => Promise<void>>()
let activeLookups = 0

function runNextArtworkLookup() {
  if (activeLookups >= MAX_ARTWORK_LOOKUPS) return
  const lookup = queuedLookups.values().next().value
  if (!lookup) return

  queuedLookups.delete(lookup)
  activeLookups++
  void lookup().finally(() => {
    activeLookups--
    runNextArtworkLookup()
  })
}

async function fetchArtwork(item: LX.Music.MusicInfo) {
  if (item.source !== 'local') return getPicUrl({ musicInfo: item, isRefresh: false, allowToggleSource: false })

  const filePath = item.meta.filePath
  return readPic(filePath, `${temporaryDirectoryPath}/song-row-artwork/${stringMd5(filePath)}`)
}

async function loadArtwork(key: string, item: LX.Music.MusicInfo) {
  const cached = artworkCache.get(key)
  if (cached) {
    artworkCache.delete(key)
    if (cached.retryAt > Date.now()) {
      artworkCache.set(key, cached)
      return cached.url
    }
  }
  const pending = artworkRequests.get(key)
  if (pending) return pending

  const request = fetchArtwork(item).catch(() => null).then(value => {
    const normalized = value?.trim()
    const url = normalized?.length ? normalized : null
    if (artworkCache.size >= MAX_CACHED_ARTWORK) {
      const oldest = artworkCache.keys().next().value
      if (oldest != null) artworkCache.delete(oldest)
    }
    artworkCache.set(key, { url, retryAt: url == null ? Date.now() + RETRY_DELAY : Infinity })
    artworkRequests.delete(key)
    return url
  })
  artworkRequests.set(key, request)
  return request
}

export default memo(function SongRowArtwork({ item, isPlaying, visibilityKey = item.id }: {
  item: LX.Music.MusicInfo
  isPlaying?: boolean
  visibilityKey?: string
}) {
  const key = item.source === 'local' ? `local:${item.meta.filePath}` : `${item.source}:${item.id}`
  const theme = useTheme()
  const primaryUrl = item.meta.picUrl?.trim()
  const alternateUrl = item.meta.toggleMusicInfo?.meta.picUrl?.trim()
  const knownUrl = primaryUrl?.length ? primaryUrl : alternateUrl?.length ? alternateUrl : null
  const artworkKey = JSON.stringify([key, knownUrl])
  const [resolved, setResolved] = useState<{ key: string, url: string }>()
  const savedUrl = resolved?.key === artworkKey ? resolved.url : null
  const canLoad = useCanLoadArtwork(visibilityKey, savedUrl != null)
  const edge = scaleSizeH(34)
  const imageStyle = useMemo(() => ({ width: edge, height: edge, borderRadius: theme['r-artwork'], opacity: isPlaying ? 0.25 : 1 }), [edge, isPlaying, theme])

  useEffect(() => {
    if (!canLoad || savedUrl) return
    if (knownUrl) {
      setResolved({ key: artworkKey, url: knownUrl })
      return
    }
    let current = true
    let retryTimer: ReturnType<typeof setTimeout> | null = null
    const lookup = async() => {
      const url = await loadArtwork(key, item)
      if (!current) return
      if (url) {
        setResolved({ key: artworkKey, url })
        return
      }
      // 解析失败（离线/音源异常）：缓存里虽记录了 retryAt，但没有别的调用方会再次触发。
      // 定时重试一次，避免 OnlineList 行不卸载时占位图永久保留。
      retryTimer = setTimeout(() => {
        retryTimer = null
        if (!current) return
        queuedLookups.add(lookup)
        runNextArtworkLookup()
      }, RETRY_DELAY)
    }
    queuedLookups.add(lookup)
    runNextArtworkLookup()
    return () => {
      current = false
      if (retryTimer != null) clearTimeout(retryTimer)
      queuedLookups.delete(lookup)
    }
  }, [item, key, artworkKey, knownUrl, savedUrl, canLoad])

  const url = savedUrl ?? (canLoad ? knownUrl : null)
  return (
    <View className="ml-3 shrink-0 overflow-hidden" pointerEvents="none" importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      {canLoad || url ? <Image url={url} style={imageStyle} thumbnailSize={edge} /> : <View style={imageStyle} />}
      {isPlaying ? (
        <View className="absolute inset-0 items-center justify-center border" style={{ borderColor: theme['c-primary-border'], borderRadius: theme['r-artwork'] }}>
          <Icon name="play-outline" size={16} color={theme['c-primary-border']} />
        </View>
      ) : null}
    </View>
  )
})
