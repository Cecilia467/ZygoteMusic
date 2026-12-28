import { memo, useState, useMemo, useCallback, useEffect } from 'react'
import { StyleSheet, View } from 'react-native'
import { Icon } from '@/components/ui/icon'
import { createStyle } from '@/utils/tools'
import { useTheme } from '@/store/theme/hook'
import { type Comment } from '../utils'
import { Text } from '@/components/ui/text'
import { scaleSizeW } from '@/utils/pixelRatio'
import { useLayout } from '@/utils/hooks'
import { useI18n } from '@/lang'
import Image from '@/components/common/Image'
import CommentImage from './CommentImage'
import CommentText from './CommentText'
// eslint-disable-next-line @typescript-eslint/no-var-requires
const defaultUser = require('@/resources/images/defaultUser.jpg')

const avatarWidth = scaleSizeW(36)

function CommentAvatar({ avatar }: Pick<Comment, 'avatar'>) {
  const theme = useTheme()
  const [isAvatarError, setIsAvatarError] = useState(false)
  const handleAvatarError = useCallback(() => {
    setIsAvatarError(true)
  }, [])
  useEffect(() => {
    setIsAvatarError(false)
  }, [avatar])
  return (
    <Image
      url={avatar && !isAvatarError ? avatar : defaultUser}
      onError={handleAvatarError}
      style={[stylesRaw.avatar, { borderRadius: theme['r-avatar'] }]} />
  )
}

const CommentFloor = memo(({ comment, isReply = false }: { comment: Comment, isReply?: boolean }) => {
  const theme = useTheme()
  const { onLayout, width } = useLayout()
  const t = useI18n()

  const replyComments = useMemo(() => {
    if (!comment.reply?.length) return null
    return (
      <View className="ml-8 mt-3 gap-3">
        {comment.reply.map(c => (
          <CommentFloor comment={c} isReply key={`${comment.id}_${c.id}`} />
        ))}
      </View>
    )
  }, [comment.id, comment.reply])

  const likedCount = useMemo(() => {
    if (comment.likedCount == null) return null
    return (
      <View style={styles.like}>
        <Icon name="thumbs-up" color={theme['c-font-label']} size={12} />
        <Text style={styles.likedCount} size={12} className="text-muted-foreground/75">{comment.likedCount}</Text>
      </View>
    )
  }, [comment.likedCount, theme])

  return (
    <View>
      <View style={styles.comment}>
        {!isReply && <CommentAvatar avatar={comment.avatar} />}
        <View style={styles.right}>
          <View style={styles.info}>
            <View>
              <Text selectable numberOfLines={1} size={14} className="font-semibold">
                {comment.userName}
              </Text>
              <View style={styles.metaInfo}>
                <Text numberOfLines={1} size={12} className="text-muted-foreground/75">{comment.timeStr}</Text>
                { comment.location ? <Text numberOfLines={1} style={styles.location} size={12} className="text-muted-foreground/75">{t('location', { location: comment.location })}</Text> : null }
              </View>
            </View>
            {likedCount}
          </View>
          <CommentText text={comment.text} />
          {
            comment.images?.length
              ? (
                  <View style={styles.images} onLayout={onLayout}>
                    {
                      comment.images.map((url, index) => <CommentImage key={`${index}_${url}`} url={url} maxWidth={width} />)
                    }
                  </View>
                )
              : null
          }
        </View>
      </View>
      {replyComments}
    </View>
  )
})

const styles = createStyle({
  comment: {
    flexDirection: 'row',
    columnGap: 10,
  },
  right: {
    flex: 1,
  },
  info: {
    flex: 1,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  metaInfo: {
    marginTop: 2,
    flexDirection: 'row',
  },
  location: {
    marginLeft: 10,
  },
  like: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  likedCount: {
    marginLeft: 2,
  },
  images: {
    paddingTop: 5,
    width: '100%',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 4,
  },
})

const stylesRaw = StyleSheet.create({
  avatar: {
    height: avatarWidth,
    width: avatarWidth,
  },
})

export default CommentFloor
