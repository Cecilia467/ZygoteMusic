/**
 * Alias target for `react-native-navigation` in the web port of Zygote Music.
 *
 * src/navigation/** imports `{ Navigation }` from 'react-native-navigation' and
 * uses the RNN v8 API. This module re-exports the browser implementation from
 * ./navigation/runtime.tsx, which mirrors the RNN semantics the app relies on.
 *
 * The runtime auto-mounts its React root on the first Navigation.setRoot(), so
 * the app entry (src/app.ts) does not need any web-specific changes.
 *
 * Extra exports beyond RNN's own surface are available for the host / tests:
 *   NavigationView, mountNavigation, goBack, canGoBack, getNavigationState, ...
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
} from './navigation/runtime'

export type { NavigationDebugState, GoBackResult } from './navigation/runtime'

export { Navigation as default } from './navigation/runtime'
