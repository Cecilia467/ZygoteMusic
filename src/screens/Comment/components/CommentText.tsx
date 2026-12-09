import { memo, useMemo, useState } from 'react'
import { View } from 'react-native'
import { createStyle } from '@/utils/tools'
import { ListText } from '@/components/OnlineList/ListPresentation'
import { Button } from '@/components/ui/button'

const TEXT_LIMIT = 160
const SUB_TEXT_LIMIT = TEXT_LIMIT * 1.2
// const CHAR_RXP = /\n/g

export default memo(({ text }: { text: string }) => {
  const [show, setShow] = useState(false)

  const length = useMemo(() => {
    // text.length + (text.match(CHAR_RXP)?.length ?? 0) * 40
    let count = 0
    let bCount = 0
    let subLength = 0
    for (let i = 0; i < text.length; i++) {
      let char = text.charAt(i)
      if (char == '\n') {
        count += bCount * 24 + 20
        bCount++
      } else {
        count++
        if (char.trim() != '') bCount &&= 0
      }
      if (!subLength && count > TEXT_LIMIT) subLength = i
      if (count >= SUB_TEXT_LIMIT) return subLength
    }
    return 0
  }, [text])

  return (
    length ? (
      <View>
        {
          show ? <ListText selectable style={styles.text}>{text}</ListText>
            : <ListText selectable style={styles.text}>{text.substring(0, length)} <ListText className="text-muted-foreground/70">……</ListText></ListText>
        }
        <Button variant="outline" size="sm" className="mt-3 self-end rounded-none border-border/30 shadow-none" onPress={() => { setShow(!show) }}>
          <ListText className="text-foreground">{show ? global.i18n.t('comment_hide_text') : global.i18n.t('comment_show_text')}</ListText>
        </Button>

      </View>
    ) : <ListText selectable style={styles.text}>{text}</ListText>
  )
})

const styles = createStyle({
  text: {
    marginTop: 5,
    lineHeight: 19,
  },
  toggle: {
    marginTop: 15,
    alignSelf: 'flex-end',
  },
})
