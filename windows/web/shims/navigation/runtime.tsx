/**
 * React renderer + Navigation facade for the web port of Zygote Music.
 *
 * `react-native-navigation` is aliased to ../react-native-navigation.ts which
 * re-exports `Navigation` from this module. The app keeps calling the RNN API
 * (registerComponent / setRoot / push / pop / showOverlay / events ...) and this
 * runtime renders the registered screens as plain React DOM inside a fixed
 * full-viewport container appended to <body>.
 *
 * Design highlights
 *  - Every stack screen stays mounted when covered (like RNN native); only its
 *    pointer-events / aria-hidden state changes. This is what the app expects:
 *    src/navigation/index.ts explicitly notes that covered screens do not get
 *    componentDidDisappear on push.
 *  - Push / pop transitions are CSS transitions on transform + opacity using the
 *    values from the RNN `animations` options (PlayDetail slides up, Songlist /
 *    Comment slide in from the right, modals slide up, overlays fade in-place
 *    because PactModal / AlertDialog animate their own content).
 *  - componentDidAppear is emitted after the transition finished so listeners
 *    registered in React passive effects (Artwork, SonglistDetail Header) are
 *    already attached. This mirrors native RNN timing.
 *  - Back: BackHandler (patched, see back.ts) -> overlays -> modals -> stack pop.
 *    Exposed to the UWP shell as window.__ZYGOTE_NAV__.goBack()/canGoBack().
 */

import * as React from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { BackHandler } from 'react-native'

import {
  NavigationCore,
  NAVIGATION_CONSTANTS,
  TRANSITION_START_DELAY_MS,
  type AnimationSpec,
  type ComponentEvent,
  type ComponentDidDisappearEvent,
  type EventSubscription,
  type ModalDismissedEvent,
  type NavComponentListener,
  type NavSnapshot,
  type ScreenInstance,
  type ScreenKind,
  type ScreenPoppedEvent,
  type StackSnapshot,
} from './core'
import { ComponentRegistry } from './registry'
import { BackDispatcher } from './back'
import { handleEscapeKey, isBackMessage, isTrustedBackMessage } from './back-message.ts'

// -----------------------------------------------------------------------------
// Singletons
// -----------------------------------------------------------------------------

export const registry = new ComponentRegistry()
export const backDispatcher = new BackDispatcher()
export const core = new NavigationCore({ autoCommit: false })

const IDENTITY_TRANSFORM = 'translate3d(0px, 0px, 0px)'

const IS_DEV = (() => {
  try {
    return !!(import.meta as any)?.env?.DEV
  } catch {
    return false
  }
})()

const warn = (...args: any[]) => {
  if (IS_DEV) console.warn('[navigation]', ...args)
}

// -----------------------------------------------------------------------------
// Events registry (Navigation.events())
// -----------------------------------------------------------------------------

const noopSubscription = (): EventSubscription => ({ remove: () => {} })

const eventsRegistry = {
  registerAppLaunchedListener(callback: () => void): EventSubscription {
    return core.on('appLaunched', callback)
  },
  registerComponentWillAppearListener(callback: (event: ComponentEvent) => void): EventSubscription {
    return core.on('componentWillAppear', callback)
  },
  registerComponentDidAppearListener(callback: (event: ComponentEvent) => void): EventSubscription {
    return core.on('componentDidAppear', callback)
  },
  registerComponentDidDisappearListener(callback: (event: ComponentDidDisappearEvent) => void): EventSubscription {
    return core.on('componentDidDisappear', callback)
  },
  registerCommandCompletedListener(callback: (event: any) => void): EventSubscription {
    return core.on('commandCompleted', callback)
  },
  registerCommandListener(callback: (name: string, params: any) => void): EventSubscription {
    return core.on('command', (event: { name: string; params: any }) => { callback(event.name, event.params) })
  },
  registerScreenPoppedListener(callback: (event: ScreenPoppedEvent) => void): EventSubscription {
    return core.on('screenPopped', callback)
  },
  registerModalDismissedListener(callback: (event: ModalDismissedEvent) => void): EventSubscription {
    return core.on('modalDismissed', callback)
  },
  registerModalAttemptedToDismissListener(callback: (event: { componentId: string }) => void): EventSubscription {
    return core.on('modalAttemptedToDismiss', callback)
  },
  registerComponentListener(listener: NavComponentListener, componentId: string): EventSubscription {
    return core.registerComponentListener(listener, componentId)
  },
  bindComponent(component: any, componentId?: string): EventSubscription {
    const id = componentId || component?.props?.componentId
    if (typeof id !== 'string') {
      throw new Error('bindComponent expects a component with a componentId in props or a componentId as the second argument')
    }
    return core.registerComponentListener(component, id)
  },
  registerBottomTabSelectedListener: (_cb: any): EventSubscription => noopSubscription(),
  registerBottomTabPressedListener: (_cb: any): EventSubscription => noopSubscription(),
  registerBottomTabLongPressedListener: (_cb: any): EventSubscription => noopSubscription(),
  registerNavigationButtonPressedListener: (_cb: any): EventSubscription => noopSubscription(),
  registerSearchBarUpdatedListener: (_cb: any): EventSubscription => noopSubscription(),
  registerSearchBarCancelPressedListener: (_cb: any): EventSubscription => noopSubscription(),
  registerPreviewCompletedListener: (_cb: any): EventSubscription => noopSubscription(),
}

// -----------------------------------------------------------------------------
// Navigation facade (the object imported as `{ Navigation }` from
// 'react-native-navigation' by the app)
// -----------------------------------------------------------------------------

const toPromise = <T,>(value: T | Promise<T>): Promise<T> => Promise.resolve(value)

export const Navigation = {
  registerComponent(componentName: string | number, provider: () => any, _concreteProvider?: any) {
    return registry.register(componentName, provider)
  },
  registerComponentWithRedux(componentName: string | number, provider: () => any) {
    return registry.register(componentName, provider)
  },

  setRoot(layout: any): Promise<string> {
    ensureMounted()
    return core.setRoot(layout)
  },
  setDefaultOptions(options: Record<string, any>): void {
    core.setDefaultOptions(options ?? {})
  },
  mergeOptions(componentId: string, options: Record<string, any>): void {
    core.mergeOptions(componentId, options)
  },
  updateProps(componentId: string, props: Record<string, any>, callback?: () => void): Promise<void> {
    return core.updateProps(componentId, props, callback)
  },

  push(componentId: string, layout: any): Promise<string> {
    return core.push(componentId, layout)
  },
  pop(componentId: string, mergeOptions?: Record<string, any>): Promise<string> {
    return core.pop(componentId, mergeOptions)
  },
  popTo(componentId: string, mergeOptions?: Record<string, any>): Promise<string> {
    return core.popTo(componentId, mergeOptions)
  },
  popToRoot(componentId: string, mergeOptions?: Record<string, any>): Promise<string> {
    return core.popToRoot(componentId, mergeOptions)
  },
  setStackRoot(componentId: string, layout: any): Promise<string> {
    return core.setStackRoot(componentId, layout)
  },

  showModal(layout: any): Promise<string> {
    ensureMounted()
    return core.showModal(layout)
  },
  dismissModal(componentId: string, mergeOptions?: Record<string, any>): Promise<string> {
    return core.dismissModal(componentId, mergeOptions)
  },
  dismissAllModals(mergeOptions?: Record<string, any>): Promise<string> {
    return core.dismissAllModals(mergeOptions)
  },

  showOverlay(layout: any): Promise<string> {
    ensureMounted()
    return core.showOverlay(layout)
  },
  dismissOverlay(componentId: string): Promise<string> {
    return core.dismissOverlay(componentId)
  },
  dismissAllOverlays(): Promise<string> {
    return core.dismissAllOverlays()
  },

  events(): typeof eventsRegistry {
    return eventsRegistry
  },

  constants(): Promise<typeof NAVIGATION_CONSTANTS> {
    return Promise.resolve({ ...NAVIGATION_CONSTANTS })
  },
  constantsSync(): typeof NAVIGATION_CONSTANTS {
    return { ...NAVIGATION_CONSTANTS }
  },
  getLaunchArgs(): Promise<Record<string, any>> {
    return Promise.resolve({})
  },
  setLinking(_config: any): void {},
  handleDeepLink(_url: string): void {},
  setLinkingReady(_ready: boolean): void {},
  setLazyComponentRegistrator(_fn: any): void {},
  addOptionProcessor(_path: string, _processor: any): EventSubscription {
    return noopSubscription()
  },
  addLayoutProcessor(_processor: any): EventSubscription {
    return noopSubscription()
  },
  TouchablePreview: {},
  store: {},
}

void toPromise

// -----------------------------------------------------------------------------
// Back handling
// -----------------------------------------------------------------------------

let backPatched = false

function patchBackHandler(): void {
  if (backPatched) return
  const target: any = BackHandler
  if (!target || typeof target !== 'object') {
    warn('react-native BackHandler is not an object; hardware back handlers from src will not work')
    return
  }
  try {
    target.addEventListener = (eventName: string, handler: () => boolean) => {
      if (eventName !== 'hardwareBackPress') return { remove: () => {} }
      return backDispatcher.add(typeof handler === 'function' ? handler : () => false)
    }
    target.removeEventListener = (_eventName: string, _handler: any) => {}
    target.exitApp = () => {
      try {
        if (typeof (window as any).__ZYGOTE_EXIT__ === 'function') {
          ;(window as any).__ZYGOTE_EXIT__()
          return
        }
        window.dispatchEvent(new CustomEvent('zygote:exit'))
        const webview = (window as any).chrome?.webview
        if (webview && typeof webview.postMessage === 'function') {
          webview.postMessage(JSON.stringify({ type: 'exit' }))
        }
      } catch (err) {
        warn('exitApp failed', err)
      }
    }
    backPatched = true
  } catch (err) {
    warn('failed to patch BackHandler', err)
  }
}

export interface GoBackResult {
  handled: boolean
  action: 'backHandler' | 'overlay' | 'modal' | 'pop' | 'pending' | 'none'
}

/** Internal: returns which layer consumed the back press. */
async function goBackInternal(options?: { skipBackHandler?: boolean }): Promise<GoBackResult> {
  // 1. BackHandler listeners (AlertDialog closes itself, Home goes to parent page)
  if (!options?.skipBackHandler && backDispatcher.dispatch()) return { handled: true, action: 'backHandler' }
  // 2. Overlays that did not consume the press themselves (e.g. the licence
  //    agreement overlay) keep the app on screen; back does not silently
  //    dismiss them, matching RNN's separate overlay window behaviour.
  if (core.hasOverlays()) return { handled: true, action: 'overlay' }
  // Ignore repeat presses while an exit transition is still running.
  if (core.hasPendingExit()) return { handled: true, action: 'pending' }
  // 3. Modals behave like Android dialogs: back dismisses the top modal.
  if (core.hasModals()) {
    await core.dismissTopModal()
    return { handled: true, action: 'modal' }
  }
  // 4. Pop the top stack screen, if any.
  if (core.canPop()) {
    await core.popTop()
    return { handled: true, action: 'pop' }
  }
  return { handled: false, action: 'none' }
}

/**
 * Hardware/browser back. Returns true when the app consumed the press, false
 * when the shell should exit/suspend (the app is on the root page).
 */
export async function goBack(): Promise<boolean> {
  const result = await goBackInternal()
  return result.handled
}

/** Advisory only: goBack()'s boolean result is authoritative. */
export function canGoBack(): boolean {
  // Only navigation layers count. `backDispatcher.size() > 0` used to make this
  // always true (Home registers a BackHandler on mount, even on the root page
  // where it returns false), which also made Escape always preventDefault
  // (audit S-24). BackHandler listeners are consulted by goBack()/Escape
  // directly; the advisory value must not claim there is a page to go back to.
  return core.hasOverlays() || core.hasModals() || core.canPop() || core.hasPendingExit()
}

// -----------------------------------------------------------------------------
// DOM integration: history sentinel, Escape key, UWP message bridge
// -----------------------------------------------------------------------------

let domInstalled = false
let sentinelPushed = false
let handlingPopState = false

function pushSentinel(): boolean {
  try {
    window.history.pushState({ __zygoteNavSentinel: true }, '', window.location.href)
    sentinelPushed = true
    return true
  } catch {
    try {
      window.history.pushState({ __zygoteNavSentinel: true }, '')
      sentinelPushed = true
      return true
    } catch (err) {
      // e.g. file:// or restricted WebView origin: browser back integration is
      // simply unavailable, UWP shell still calls goBack() directly.
      warn('history.pushState unavailable; browser back sentinel disabled', err)
      return false
    }
  }
}

async function handlePopState(): Promise<void> {
  if (!sentinelPushed || handlingPopState) return
  handlingPopState = true
  try {
    const result = await goBackInternal()
    if (result.handled) {
      // Re-arm the sentinel so the next browser back is captured again.
      pushSentinel()
    } else {
      sentinelPushed = false
    }
  } finally {
    handlingPopState = false
  }
}

function onKeyDown(event: KeyboardEvent): void {
  // Escape closes an open drawer / AlertDialog / sub-page (BackHandler
  // listeners, e.g. Home's parent-page handler) or the top overlay/modal/screen.
  // On the root page nothing consumes it, so the event is left un-prevented for
  // the host WebView (audit S-24). See back-message.ts.
  handleEscapeKey(event, {
    dispatchBackHandler: () => backDispatcher.dispatch(),
    hasNavLayer: () => canGoBack(),
    goBackWithoutDispatch: () => { void goBackInternal({ skipBackHandler: true }) },
  })
}

function onMessage(event: MessageEvent): void {
  // Reject messages from iframes / other windows before looking at the payload
  // (audit S-18). UWP drives back through __ZYGOTE_NAV__.goBack() directly.
  if (!isTrustedBackMessage(event, window)) return
  if (!isBackMessage(event.data)) return
  void goBack()
}

function installDomIntegrations(): void {
  if (domInstalled || typeof window === 'undefined') return
  domInstalled = true
  patchBackHandler()
  window.addEventListener('keydown', onKeyDown)
  window.addEventListener('popstate', () => { void handlePopState() })
  window.addEventListener('message', onMessage)
  if (pushSentinel()) {
    // If the page is restored from the back/forward cache the sentinel may be
    // gone; re-arm it when we become visible again.
    window.addEventListener('pageshow', (event: PageTransitionEvent) => {
      if (event.persisted && !sentinelPushed) pushSentinel()
    })
  }
}

// -----------------------------------------------------------------------------
// Screen rendering
// -----------------------------------------------------------------------------

const ROOT_STYLE: React.CSSProperties = {
  position: 'absolute',
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
  display: 'flex',
  flexDirection: 'column',
  overflow: 'hidden',
}

const LAYER_STYLE: React.CSSProperties = {
  position: 'absolute',
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
  display: 'flex',
  flexDirection: 'column',
  overflow: 'hidden',
}

interface ScreenHostProps {
  screen: ScreenInstance
  layer: ScreenKind
  zIndex: number
  interactive: boolean
  covered: boolean
}

function MissingScreen({ screen }: { screen: ScreenInstance }) {
  return (
    <div
      data-zygote-nav-missing={screen.componentName}
      style={{
        flexGrow: 1,
        flexShrink: 1,
        flexBasis: '0%',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '24px',
        color: '#b00020',
        background: '#ffffff',
        fontFamily: 'Segoe UI, sans-serif',
        fontSize: '14px',
        textAlign: 'center',
      }}
    >
      <div style={{ fontWeight: 600, marginBottom: '8px' }}>Screen not registered</div>
      <div>{screen.componentName}</div>
      <div style={{ marginTop: '8px', color: '#666' }}>componentId: {screen.componentId}</div>
    </div>
  )
}

/**
 * One mounted screen. The React element returned by the registered provider is
 * created once (via registry cache) and kept as the same component type, so
 * pushes / pops above it never remount it.
 */
function ScreenHost({ screen, layer, zIndex, interactive, covered }: ScreenHostProps) {
  const Component = React.useMemo(() => registry.resolve(screen.componentName), [screen.componentName])
  const enter: AnimationSpec | null = screen.enter
  const exit: AnimationSpec | null = screen.exit
  const [phase, setPhase] = React.useState<'from' | 'active'>(() => (
    screen.status === 'entering' && enter ? 'from' : 'active'
  ))
  const elRef = React.useRef<HTMLDivElement | null>(null)
  const startedRef = React.useRef(false)

  // Kick off the enter transition: force a style flush with the "from" style,
  // then flip to "active" so the CSS transition runs. The timeout is a fallback
  // for WebViews where requestAnimationFrame is throttled/suspended.
  React.useEffect(() => {
    if (phase !== 'from') return
    const el = elRef.current
    if (el) {
      // reading offsetWidth flushes layout so the browser knows the start state
      void el.offsetWidth
    }
    let cancelled = false
    let raf1 = 0
    let raf2 = 0
    let timer: any = 0
    const start = () => {
      if (cancelled || startedRef.current) return
      startedRef.current = true
      setPhase('active')
    }
    raf1 = requestAnimationFrame(() => { raf2 = requestAnimationFrame(start) })
    timer = setTimeout(start, TRANSITION_START_DELAY_MS + 24)
    return () => {
      cancelled = true
      cancelAnimationFrame(raf1)
      cancelAnimationFrame(raf2)
      clearTimeout(timer)
    }
  }, [phase])

  const effectivePhase: 'from' | 'active' | 'exit' = screen.status === 'exiting' ? 'exit' : phase
  const restingOpacity = enter?.toOpacity ?? 1
  let transform = IDENTITY_TRANSFORM
  let opacity = restingOpacity
  let transition = 'none'

  if (effectivePhase === 'from' && enter) {
    transform = enter.fromTransform ?? IDENTITY_TRANSFORM
    opacity = enter.fromOpacity ?? 1
  } else if (effectivePhase === 'exit' && exit) {
    transform = exit.toTransform ?? IDENTITY_TRANSFORM
    opacity = exit.toOpacity ?? restingOpacity
    transition = `transform ${exit.duration}ms ${exit.easing}, opacity ${exit.duration}ms ${exit.easing}`
  } else if (effectivePhase === 'active' && enter) {
    transform = enter.toTransform ?? IDENTITY_TRANSFORM
    opacity = enter.toOpacity ?? 1
    transition = `transform ${enter.duration}ms ${enter.easing}, opacity ${enter.duration}ms ${enter.easing}`
  }

  const background = screen.options?.layout?.componentBackgroundColor
    ?? (layer === 'stack' ? '#ffffff' : 'transparent')

  const style: React.CSSProperties = {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    display: 'flex',
    flexDirection: 'column',
    overflow: 'hidden',
    zIndex,
    background,
    transform,
    WebkitTransform: transform,
    opacity,
    transition,
    WebkitTransition: transition,
    pointerEvents: interactive ? 'auto' : 'none',
    // Keep covered screens attached & laid out (RNN behaviour), but hint the
    // compositor and hide them from assistive tech.
    willChange: 'transform, opacity',
    touchAction: 'auto',
  }

  const props: Record<string, any> = { ...screen.passProps, componentId: screen.componentId }

  return (
    <div
      ref={elRef}
      data-zygote-screen={screen.componentName}
      data-zygote-component-id={screen.componentId}
      data-zygote-layer={layer}
      data-zygote-status={screen.status}
      data-zygote-phase={effectivePhase}
      aria-hidden={covered || !interactive ? true : undefined}
      style={style}
    >
      {Component ? <Component {...props} /> : <MissingScreen screen={screen} />}
    </div>
  )
}

/**
 * The navigation root. Reads the core snapshot through useSyncExternalStore and
 * reports DOM commits back to the core so appear events / promises resolve only
 * after the screens are actually in the document.
 */
export function NavigationView() {
  const snapshot: NavSnapshot = React.useSyncExternalStore(core.subscribe, core.getSnapshot, core.getSnapshot)

  React.useLayoutEffect(() => {
    core.markCommitted(snapshot.version)
  }, [snapshot.version])

  const hasModal = snapshot.modals.length > 0
  const hasOverlay = snapshot.overlays.length > 0
  const stackBlocked = hasModal || hasOverlay

  return (
    <div data-zygote-nav-view="true" style={ROOT_STYLE}>
      {snapshot.stacks.map((stack: StackSnapshot, stackIndex: number) => {
        const lastIndex = stack.screens.length - 1
        return (
          <div
            key={stack.id}
            data-zygote-layer="stack"
            data-zygote-stack-id={stack.id}
            style={{ ...LAYER_STYLE, zIndex: 1 + stackIndex }}
          >
            {stack.screens.map((screen, index) => {
              const isTop = index === lastIndex
              return (
                <ScreenHost
                  key={screen.componentId}
                  screen={screen}
                  layer="stack"
                  zIndex={index + 1}
                  interactive={isTop && !stackBlocked}
                  covered={!isTop || stackBlocked}
                />
              )
            })}
          </div>
        )
      })}

      {snapshot.modals.length > 0 && (
        <div data-zygote-layer="modals" style={{ ...LAYER_STYLE, zIndex: 1000 }}>
          {snapshot.modals.map((screen, index) => {
            const isTop = index === snapshot.modals.length - 1
            return (
              <ScreenHost
                key={screen.componentId}
                screen={screen}
                layer="modal"
                zIndex={index + 1}
                interactive={isTop && !hasOverlay}
                covered={!isTop || hasOverlay}
              />
            )
          })}
        </div>
      )}

      {snapshot.overlays.length > 0 && (
        <div data-zygote-layer="overlays" style={{ ...LAYER_STYLE, zIndex: 2000 }}>
          {snapshot.overlays.map((screen, index) => {
            const isTop = index === snapshot.overlays.length - 1
            return (
              <ScreenHost
                key={screen.componentId}
                screen={screen}
                layer="overlay"
                zIndex={index + 1}
                interactive={isTop}
                covered={!isTop}
              />
            )
          })}
        </div>
      )}
    </div>
  )
}

// -----------------------------------------------------------------------------
// Mounting
// -----------------------------------------------------------------------------

const CONTAINER_ID = 'zygote-nav-root'

let mounted = false
let reactRoot: Root | null = null
let containerEl: HTMLElement | null = null

function resolveContainer(container?: HTMLElement | string | null): HTMLElement {
  if (typeof container === 'string') {
    const found = document.querySelector(container) as HTMLElement | null
    if (!found) throw new Error(`mountNavigation: container "${container}" was not found`)
    return found
  }
  if (container) return container
  let el = document.getElementById(CONTAINER_ID)
  if (!el) {
    el = document.createElement('div')
    el.id = CONTAINER_ID
    el.setAttribute('data-zygote-nav-container', 'true')
    ;(document.body || document.documentElement).appendChild(el)
  }
  return el
}

function styleContainer(el: HTMLElement): void {
  const style = el.style as any
  style.position = 'fixed'
  style.top = '0px'
  style.right = '0px'
  style.bottom = '0px'
  style.left = '0px'
  style.width = '100%'
  style.height = '100%'
  style.overflow = 'hidden'
  style.zIndex = '1'
  style.background = 'transparent'
  style.touchAction = 'auto'
  // EdgeHTML 15: make sure the root fills the WebView even if the host page
  // uses a non-standard box model.
  style.margin = '0'
  style.padding = '0'
  style.border = '0'
}

/**
 * Mount the navigation React root. Called automatically on the first
 * Navigation.setRoot(); the host page only needs to import '@/app'. A host that
 * wants to control the mount point can call this with a container element or
 * selector before the app boots.
 */
export function mountNavigation(container?: HTMLElement | string | null): HTMLElement {
  if (mounted && containerEl) return containerEl
  if (typeof document === 'undefined') throw new Error('mountNavigation requires a DOM environment')
  const el = resolveContainer(container)
  if (el.id === CONTAINER_ID || !container) styleContainer(el)
  containerEl = el
  mounted = true
  installDomIntegrations()
  reactRoot = createRoot(el)
  reactRoot.render(<NavigationView />)
  return el
}

function ensureMounted(): void {
  if (mounted || typeof document === 'undefined') return
  try {
    mountNavigation()
  } catch (err) {
    console.error('[navigation] auto-mount failed', err)
  }
}

/** Unmount the navigation root (hot reload / tests). */
export function unmountNavigation(): void {
  if (reactRoot) {
    try { reactRoot.unmount() } catch (err) { warn('unmount failed', err) }
  }
  reactRoot = null
  mounted = false
}

export function isNavigationMounted(): boolean {
  return mounted
}

// -----------------------------------------------------------------------------
// Debug / UWP bridge surface
// -----------------------------------------------------------------------------

export interface NavigationDebugState {
  version: number
  mounted: boolean
  launched: boolean
  stacks: Array<{ id: string; screens: Array<{ componentId: string; componentName: string; status: string; kind: string }> }>
  modals: Array<{ componentId: string; componentName: string; status: string }>
  overlays: Array<{ componentId: string; componentName: string; status: string }>
  foreground: string | null
  backHandlers: number
}

function describe(screen: ScreenInstance) {
  return { componentId: screen.componentId, componentName: screen.componentName, status: screen.status, kind: screen.kind }
}

export function getNavigationState(): NavigationDebugState {
  const snapshot = core.getSnapshot()
  return {
    version: snapshot.version,
    mounted,
    launched: core.isAppLaunched(),
    stacks: snapshot.stacks.map((stack) => ({ id: stack.id, screens: stack.screens.map(describe) })),
    modals: snapshot.modals.map(describe),
    overlays: snapshot.overlays.map(describe),
    foreground: core.getForegroundScreenId(),
    backHandlers: backDispatcher.size(),
  }
}

const navBridge = {
  goBack,
  canGoBack,
  getState: getNavigationState,
  isMounted: isNavigationMounted,
  mount: mountNavigation,
  core,
  registry,
}

if (typeof window !== 'undefined') {
  ;(window as any).__ZYGOTE_NAV__ = navBridge
}

// -----------------------------------------------------------------------------
// appLaunched: RNN emits it when the native app finished launching. The app
// registers its listener synchronously while app.ts is evaluated; emit on the
// next macrotask so that listener is already attached. Late listeners still get
// notified through src/navigation/regLaunchedEvent.ts' `launched` flag.
// -----------------------------------------------------------------------------

if (typeof setTimeout === 'function') {
  setTimeout(() => {
    try {
      core.emitAppLaunched()
    } catch (err) {
      console.error('[navigation] appLaunched emit failed', err)
    }
  }, 0)
}
