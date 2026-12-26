/**
 * Public entry for the web navigation runtime.
 *
 * `windows/web/shims/react-native-navigation.ts` re-exports `Navigation` from
 * here. Hosts / tests can also import the renderer (`NavigationView`,
 * `mountNavigation`), the pure state machine (`NavigationCore`) and the
 * debug helpers (`goBack`, `canGoBack`, `getNavigationState`).
 */

export {
  Navigation,
  NavigationView,
  mountNavigation,
  unmountNavigation,
  isNavigationMounted,
  goBack,
  canGoBack,
  getNavigationState,
  core,
  registry,
  backDispatcher,
} from './runtime'

export type { NavigationDebugState, GoBackResult } from './runtime'

export {
  NavigationCore,
  NAVIGATION_CONSTANTS,
  buildAnimationSpec,
  buildEnterAnimation,
  buildRootEnterAnimation,
  buildExitAnimation,
  deepMerge,
  DEFAULT_ENTER_EASING,
  DEFAULT_EXIT_EASING,
  TRANSITION_START_DELAY_MS,
} from './core'

export type {
  AnimationSpec,
  ComponentEvent,
  ComponentId,
  ComponentName,
  ComponentDidDisappearEvent,
  CommandCompletedEvent,
  EventSubscription,
  ModalDismissedEvent,
  NavComponentListener,
  NavScheduler,
  NavSnapshot,
  NavigationCoreOptions,
  ScreenInstance,
  ScreenKind,
  ScreenPhase,
  ScreenPoppedEvent,
  ScreenStatus,
  StackSnapshot,
} from './core'

export { ComponentRegistry } from './registry'
export { BackDispatcher } from './back'
