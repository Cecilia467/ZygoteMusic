import { forwardRef, useImperativeHandle, useRef, useState } from 'react'
import { ScrollView, TouchableOpacity, View } from 'react-native'

import Dialog, { type DialogType } from '@/components/common/Dialog'
import Text from '@/components/common/Text'
import { Icon } from '@/components/common/Icon'
import { useI18n } from '@/lang'
import { useTheme } from '@/store/theme/hook'
import { createStyle } from '@/utils/tools'
import { BorderRadius } from '@/theme'
import { createDownloadTasks, getAvailableQualitys } from '@/core/download'

export interface DownloadQualityModalType {
  show: (list: LX.Music.MusicInfoOnline[], listId?: string) => void
}

const getQualitys = (list: LX.Music.MusicInfoOnline[]): LX.Music.MusicQualityType[] => {
  if (list.length == 1) return getAvailableQualitys(list[0])
  const qualityMap = new Map<LX.Quality, LX.Music.MusicQualityType>()
  for (const musicInfo of list) {
    for (const quality of getAvailableQualitys(musicInfo)) {
      if (!qualityMap.has(quality.type)) qualityMap.set(quality.type, quality)
    }
  }
  return Array.from(qualityMap.values())
}

export default forwardRef<DownloadQualityModalType, {}>((props, ref) => {
  const t = useI18n()
  const theme = useTheme()
  const dialogRef = useRef<DialogType>(null)
  const [musicList, setMusicList] = useState<LX.Music.MusicInfoOnline[]>([])
  const [qualitys, setQualitys] = useState<LX.Music.MusicQualityType[]>([])
  const [listId, setListId] = useState<string | undefined>()

  useImperativeHandle(ref, () => ({
    show(list, listId) {
      setMusicList(list)
      setQualitys(getQualitys(list))
      setListId(listId)
      requestAnimationFrame(() => {
        dialogRef.current?.setVisible(true)
      })
    },
  }))

  const handleSelect = (quality: LX.Quality) => {
    dialogRef.current?.setVisible(false)
    if (!musicList.length) return
    void createDownloadTasks(musicList, quality, listId)
  }

  const getQualityTitle = (quality: LX.Quality) => {
    switch (quality) {
      case 'flac24bit':
      case 'flac':
      case 'ape':
      case 'wav':
        return t('download_quality_lossless')
      case '320k':
        return t('download_quality_high_quality')
      default:
        return t('download_quality_normal')
    }
  }

  const getQualityDesc = (quality: LX.Quality) => {
    return quality == 'flac24bit' ? 'FLAC Hires' : quality.toUpperCase()
  }

  const isMultiple = musicList.length > 1

  return (
    <Dialog ref={dialogRef} title={isMultiple ? t('download_quality_multiple_title') : t('download_quality_title')} onHide={() => { setMusicList([]) }}>
      {
        musicList.length
          ? (
              <View style={styles.container}>
                <Text style={styles.info} numberOfLines={2} size={12} color={theme['c-font-label']}>
                  {
                    isMultiple
                      ? t('download_quality_multiple_tip', { num: musicList.length })
                      : `${musicList[0].name}${musicList[0].singer ? ` - ${musicList[0].singer}` : ''}`
                  }
                </Text>
                <ScrollView style={styles.list} keyboardShouldPersistTaps={'always'}>
                  <View onStartShouldSetResponder={() => true}>
                    {
                      qualitys.length
                        ? qualitys.map(quality => (
                          <TouchableOpacity
                            key={quality.type}
                            style={{ ...styles.item, borderBottomColor: theme['c-border-background'] }}
                            activeOpacity={0.3}
                            onPress={() => { handleSelect(quality.type) }}
                          >
                            <View style={styles.itemInfo}>
                              <Text size={14} numberOfLines={1}>{getQualityTitle(quality.type)}</Text>
                              <Text style={styles.itemDesc} size={12} color={theme['c-font-label']} numberOfLines={1}>{getQualityDesc(quality.type)}</Text>
                            </View>
                            {
                              !isMultiple && quality.size
                                ? <Text size={12} color={theme['c-font-label']} numberOfLines={1}>{quality.size}</Text>
                                : <Icon name="chevron-right" color={theme['c-font-label']} size={16} />
                            }
                          </TouchableOpacity>
                        ))
                        : <Text style={styles.empty} size={13} color={theme['c-font-label']}>{t('download_quality_unavailable')}</Text>
                    }
                  </View>
                </ScrollView>
              </View>
            )
          : null
      }
    </Dialog>
  )
})

const styles = createStyle({
  container: {
    paddingBottom: 8,
  },
  info: {
    textAlign: 'center',
    paddingHorizontal: 8,
    paddingTop: 12,
    paddingBottom: 8,
  },
  list: {
    flexGrow: 0,
    maxHeight: 300,
  },
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 11,
    borderBottomWidth: 1,
    borderRadius: BorderRadius.normal,
  },
  itemInfo: {
    flexGrow: 1,
    flexShrink: 1,
    paddingRight: 10,
  },
  itemDesc: {
    paddingTop: 2,
  },
  empty: {
    textAlign: 'center',
    paddingTop: 20,
    paddingBottom: 20,
  },
})
