import { useState } from 'react'
import { View } from 'react-native'

import { Slider } from '@/components/ui/slider'
import SubTitle from '../../components/SubTitle'
import { Text } from '@/components/ui/text'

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
      <View className="flex-row items-center gap-2">
        <Text className="min-w-[30px] shrink-0 text-center tabular-nums">{previewValue ?? value}</Text>
        <Slider
          style={{ maxWidth: 300 }}
          accessibilityLabel={title}
          value={value}
          minimumValue={minimumValue}
          maximumValue={maximumValue}
          step={step}
          onSlidingStart={setPreviewValue}
          onValueChange={setPreviewValue}
          onSlidingComplete={(nextValue: number) => { void handleSlidingComplete(nextValue) }}
        />
      </View>
    </SubTitle>
  )
}
