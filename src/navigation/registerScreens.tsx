import '../../global.css'

import { Navigation } from 'react-native-navigation'
import { View, type GestureResponderEvent } from 'react-native'

import {
  Home,
  PlayDetail,
  SonglistDetail,
  Comment,
} from '@/screens'
import { Provider } from '@/store/Provider'
import { setLastPressPoint } from '@/utils/pressPoint'
import ErrorBoundary from '@/components/common/ErrorBoundary'

import {
  HOME_SCREEN,
  PLAY_DETAIL_SCREEN,
  SONGLIST_DETAIL_SCREEN,
  COMMENT_SCREEN,
  PACT_MODAL,
  ALERT_DIALOG,
} from './screenNames'
import PactModal from './components/PactModal'
import AlertDialog from './components/AlertDialog'

// 记录每次触摸的起点，供弹窗动画以触发位置作为缩放中心
const handleTouchStart = (e: GestureResponderEvent) => {
  const { pageX, pageY } = e.nativeEvent
  setLastPressPoint(pageX, pageY)
  return false
}

function WrappedComponent(Component: any) {
  return function inject(props: Record<string, any>) {
    const EnhancedComponent = () => (
      <Provider>
        <ErrorBoundary>
          <View style={{ flex: 1 }} onStartShouldSetResponderCapture={handleTouchStart}>
            <Component
              {...props}
            />
          </View>
        </ErrorBoundary>
      </Provider>
    )

    return <EnhancedComponent />
  }
}

export default () => {
  Navigation.registerComponent(HOME_SCREEN, () => WrappedComponent(Home))
  Navigation.registerComponent(PLAY_DETAIL_SCREEN, () => WrappedComponent(PlayDetail))
  Navigation.registerComponent(SONGLIST_DETAIL_SCREEN, () => WrappedComponent(SonglistDetail))
  Navigation.registerComponent(COMMENT_SCREEN, () => WrappedComponent(Comment))
  Navigation.registerComponent(PACT_MODAL, () => WrappedComponent(PactModal))
  Navigation.registerComponent(ALERT_DIALOG, () => WrappedComponent(AlertDialog))

  console.info('All screens have been registered...')
}
