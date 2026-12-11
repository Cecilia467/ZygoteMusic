import { useState } from 'react'
import { View } from 'react-native'

import Slider from '../../components/Slider'
import SubTitle from '../../components/SubTitle'
import Text from '@/components/common/Text'
import { createStyle } from '@/utils/tools'

interface SliderSettingProps {
  title: string
  value: number
  minimumValue: number
  maximumValue: number
  step: number
  onCommit: (value: number) => Promise<void>
}

export default function SliderSetting({ title, value, minimumValue, maximumValue, step, onCommit }: SliderSettingProps) {
  const [previewValue, setPreviewValue] = useState<number | null>(null)

  const handleSlidingComplete = async(nextValue: number) => {
    try {
      if (nextValue !== value) await onCommit(nextValue)
    } catch (error) {
      console.warn('Desktop lyric slider update failed', error)
    } finally {
      setPreviewValue(null)
    }
  }

  return (
    <SubTitle title={title}>
      <View style={styles.row}>
        <Text style={styles.value}>{previewValue ?? value}</Text>
        <Slider
          value={value}
          minimumValue={minimumValue}
          maximumValue={maximumValue}
          step={step}
          onSlidingStart={setPreviewValue}
          onValueChange={setPreviewValue}
          onSlidingComplete={nextValue => { void handleSlidingComplete(nextValue) }}
        />
      </View>
    </SubTitle>
  )
}

const styles = createStyle({
  row: {
    alignSelf: 'stretch',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  value: {
    flexShrink: 0,
    minWidth: 30,
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
})
