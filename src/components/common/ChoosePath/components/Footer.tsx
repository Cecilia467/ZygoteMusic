import { memo } from 'react'
import { View } from 'react-native'
import ButtonPrimary from '@/components/common/ButtonPrimary'
import { useTheme } from '@/store/theme/hook'
import { useI18n } from '@/lang'
import { createStyle } from '@/utils/tools'

export default memo(({ onConfirm, onHide, dirOnly }: {
  onConfirm: () => void
  onHide: () => void
  dirOnly: boolean
}) => {
  const t = useI18n()
  const theme = useTheme()

  return (
    <View style={{ ...styles.footer, borderTopColor: theme['c-border-background'], backgroundColor: theme['c-content-background'] }}>
      <ButtonPrimary variant="outline" style={styles.footerBtn} onPress={onHide}>{t('cancel')}</ButtonPrimary>
      {dirOnly
        ? <ButtonPrimary variant="primary" style={styles.footerBtn} onPress={onConfirm}>{t('confirm')}</ButtonPrimary>
        : null
      }
    </View>
  )
})

const styles = createStyle({
  footer: {
    flexGrow: 0,
    flexShrink: 0,
    flexDirection: 'row',
    borderTopWidth: 1,
    padding: 8,
    gap: 8,
  },
  footerBtn: {
    flex: 1,
    marginRight: 0,
  },
})
