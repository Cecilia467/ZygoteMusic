import { useEffect, useState, useRef, forwardRef, useImperativeHandle } from 'react'
import { View, ScrollView } from 'react-native'

import { createStyle } from '@/utils/tools'
import TagGroup, { type TagGroupProps } from './TagGroup'
import { useI18n } from '@/lang'
import { type TagInfo, type Source } from '@/store/songlist/state'
import { getTags } from '@/core/songlist'
import { Text } from '@/components/ui/text'
import { Button } from '@/components/ui/button'

export interface ListProps {
  onTagChange: TagGroupProps['onTagChange']
}

export interface ListType {
  loadTag: (source: Source, activeId: string) => void
}

const getPlaceholderList = (source: Source, t: (key: 'songlist_tag_default') => string): TagInfo['tags'] => [
  { name: '', list: [{ name: t('songlist_tag_default'), id: '', parent_id: '', parent_name: '', source }] },
]

export default forwardRef<ListType, ListProps>(({ onTagChange }, ref) => {
  const [activeId, setActiveId] = useState('')
  const [list, setList] = useState<TagInfo['tags']>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(false)
  const t = useI18n()

  const isUnmountedRef = useRef(false)
  const requestSeqRef = useRef(0)
  const currentSourceRef = useRef<Source | ''>('')
  const loadedSourceRef = useRef<Source | ''>('')
  const loadingRef = useRef(false)

  useEffect(() => {
    isUnmountedRef.current = false
    return () => {
      isUnmountedRef.current = true
    }
  }, [])

  const loadTag = (source: Source, id: string) => {
    if (id != activeId) setActiveId(id)

    // 已加载过该来源且没有新的来源切换：只更新选中标签，不重复请求。
    if (source === currentSourceRef.current) {
      if (loadedSourceRef.current === source || loadingRef.current) return
    } else {
      currentSourceRef.current = source
      loadedSourceRef.current = ''
    }

    const seq = ++requestSeqRef.current
    loadingRef.current = true
    setError(false)
    setLoading(true)
    setList(getPlaceholderList(source, t))
    void getTags(source).then(tagInfo => {
      if (isUnmountedRef.current || seq !== requestSeqRef.current) return
      loadedSourceRef.current = source
      loadingRef.current = false
      setLoading(false)
      setList([
        { name: '', list: [{ name: t('songlist_tag_default'), id: '', parent_id: '', parent_name: '', source }] },
        { name: t('songlist_tag_hot'), list: [...tagInfo.hotTag] },
        ...tagInfo.tags,
      ].filter(group => group.list.length))
    }).catch(() => {
      if (isUnmountedRef.current || seq !== requestSeqRef.current) return
      // 失败时允许同一来源重试；旧来源的迟到响应由请求序号丢弃。
      loadedSourceRef.current = ''
      loadingRef.current = false
      setLoading(false)
      setError(true)
    })
  }

  useImperativeHandle(ref, () => ({
    loadTag,
  }))

  const handleRetry = () => {
    const source = currentSourceRef.current
    if (source) loadTag(source, activeId)
  }

  return (
    <ScrollView overScrollMode="never" bounces={false} style={{ flexShrink: 1, flexGrow: 0 }} keyboardShouldPersistTaps={'always'}>
      <View style={styles.tagContainer} onStartShouldSetResponder={() => true}>
        {
          list.map((type, index) => (
            <TagGroup
              key={index}
              name={type.name}
              list={type.list}
              activeId={activeId}
              onTagChange={onTagChange}
            />
          ))
        }
        {
          loading
            ? (
                <View style={styles.blankView}>
                  <Text>{t('list_loading')}</Text>
                </View>
              )
            : null
        }
        {
          !loading && error
            ? (
                <View style={styles.blankView}>
                  <Button variant="outline" size="compact" onPress={handleRetry}>{t('list_error')}</Button>
                </View>
              )
            : null
        }
      </View>
    </ScrollView>
  )
})


const styles = createStyle({
  tagContainer: {
    paddingTop: 12,
    paddingLeft: 8,
    paddingRight: 8,
  },
  blankView: {
    paddingTop: '15%',
    paddingBottom: '15%',
    alignItems: 'center',
    justifyContent: 'center',
  },
})
