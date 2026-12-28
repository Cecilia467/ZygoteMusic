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

interface WrappedOptions {
  isHome?: boolean
  canPop?: boolean
}

function WrappedComponent(Component: any, { isHome = false, canPop = false }: WrappedOptions = {}) {
  // Keep one component identity for the lifetime of a registered screen.
  // Creating the wrapper inside `inject` would make React unmount and remount
  // the whole screen subtree whenever RNN re-renders the screen host (for
  // example when another screen is pushed over it). Besides losing scroll and
  // list state, that breaks the "covered screens stay mounted" contract.
  const EnhancedComponent = (props: Record<string, any>) => (
    <Provider>
      <ErrorBoundary componentId={props.componentId} isHome={isHome} canPop={canPop}>
        <View style={{ flex: 1 }} onStartShouldSetResponderCapture={handleTouchStart}>
          <Component
            {...props}
          />
        </View>
      </ErrorBoundary>
    </Provider>
  )

  return function inject(props: Record<string, any>) {
    return <EnhancedComponent {...props} />
  }
}

export default () => {
  Navigation.registerComponent(HOME_SCREEN, () => WrappedComponent(Home, { isHome: true }))
  Navigation.registerComponent(PLAY_DETAIL_SCREEN, () => WrappedComponent(PlayDetail, { canPop: true }))
  Navigation.registerComponent(SONGLIST_DETAIL_SCREEN, () => WrappedComponent(SonglistDetail, { canPop: true }))
  Navigation.registerComponent(COMMENT_SCREEN, () => WrappedComponent(Comment, { canPop: true }))
  Navigation.registerComponent(PACT_MODAL, () => WrappedComponent(PactModal))
  Navigation.registerComponent(ALERT_DIALOG, () => WrappedComponent(AlertDialog))

  console.info('All screens have been registered...')
}
