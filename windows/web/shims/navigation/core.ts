/**
 * Framework-agnostic navigation state machine for the web port of Zygote Music.
 *
 * Mirrors the subset of react-native-navigation (RNN v8) that the app relies on:
 *   registerComponent / setRoot / push / pop / popTo / popToRoot / setStackRoot
 *   showModal / dismissModal / dismissAllModals / showOverlay / dismissOverlay
 *   mergeOptions / updateProps / setDefaultOptions / events()
 *
 * This file intentionally has no React / DOM dependencies so it can be unit
 * tested with `node --test` (Node >= 22 strips erasable TypeScript syntax).
 * The React renderer lives in ./runtime.tsx.
 *
 * Notes on RNN semantics that matter to this app:
 *  - A component instance gets its own fresh componentId; it is passed to the
 *    screen as the `componentId` prop and is what screenPopped reports.
 *  - Covered stack screens stay mounted and do NOT receive componentDidDisappear
 *    when a new screen is pushed on top (src/navigation/index.ts relies on this).
 *  - The revealed screen receives componentDidAppear when the screen above it is
 *    popped.
 *  - `componentDidAppear` fires after the enter transition finished (this is what
 *    lets Artwork / SonglistDetail header know the transition has completed).
 */

export type ComponentId = string
export type ComponentName = string

export interface EventSubscription {
  remove(): void
}

export type ScreenKind = 'stack' | 'modal' | 'overlay'
export type ScreenStatus = 'entering' | 'active' | 'exiting'
export type ScreenPhase = 'enter' | 'exit'

export interface AnimationSpec {
  fromTransform?: string
  toTransform?: string
  fromOpacity?: number
  toOpacity?: number
  duration: number
  easing: string
}

export interface ScreenInstance {
  readonly componentId: ComponentId
  readonly componentName: ComponentName
  readonly passProps: Record<string, any>
  readonly options: Record<string, any>
  readonly kind: ScreenKind
  readonly status: ScreenStatus
  /** Enter transition for this screen (null when it should appear instantly). */
  readonly enter: AnimationSpec | null
  /** Exit transition for this screen (null when it should disappear instantly). */
  readonly exit: AnimationSpec | null
}

export interface StackSnapshot {
  readonly id: string
  readonly screens: readonly ScreenInstance[]
}

export interface NavSnapshot {
  readonly version: number
  readonly stacks: readonly StackSnapshot[]
  readonly modals: readonly ScreenInstance[]
  readonly overlays: readonly ScreenInstance[]
}

export interface ComponentEvent {
  componentId: string
  componentName: string
  passProps?: Record<string, any>
  componentType: 'Component'
}

export interface ComponentDidDisappearEvent {
  componentId: string
  componentName: string
  componentType: 'Component'
}

export interface ScreenPoppedEvent {
  componentId: string
}

export interface ModalDismissedEvent {
  componentId: string
  componentName: string
  modalsDismissed: number
}

export interface CommandCompletedEvent {
  commandName: string
  commandId: string
  completionTime: number
}

export interface NavComponentListener {
  componentWillAppear?: (event: ComponentEvent) => void
  componentDidAppear?: (event: ComponentEvent) => void
  componentDidDisappear?: (event: ComponentDidDisappearEvent) => void
  modalDismissed?: (event: ModalDismissedEvent) => void
  screenPopped?: (event: ScreenPoppedEvent) => void
  [key: string]: any
}

export interface NavScheduler {
  setTimeout(fn: () => void, ms: number): any
  clearTimeout(handle: any): void
  now(): number
}

const defaultScheduler: NavScheduler = {
  setTimeout: (fn, ms) => setTimeout(fn, ms) as any,
  clearTimeout: (handle) => { clearTimeout(handle as any) },
  now: () => Date.now(),
}

/** Time to wait after a transition for the CSS transition to actually finish. */
const ENTER_BUFFER_MS = 50
const EXIT_BUFFER_MS = 40
/** Even instant commands emit componentDidAppear after this delay so that
 *  passive React effects (which register the listeners) had time to run. */
const MIN_APPEAR_DELAY_MS = 60
/** Delay before a transition starts after the DOM was committed. */
export const TRANSITION_START_DELAY_MS = 32

export const DEFAULT_ENTER_EASING = 'cubic-bezier(0.25, 0.8, 0.25, 1)'
export const DEFAULT_EXIT_EASING = 'cubic-bezier(0.4, 0, 0.6, 1)'

const IDENTITY_TRANSFORM = 'translate3d(0px, 0px, 0px)'

const PUSH_DEFAULT = {
  fromTransform: 'translate3d(100%, 0px, 0px)',
  toTransform: IDENTITY_TRANSFORM,
  duration: 300,
}
const POP_DEFAULT = {
  fromTransform: IDENTITY_TRANSFORM,
  toTransform: 'translate3d(100%, 0px, 0px)',
  duration: 300,
}
const MODAL_SHOW_DEFAULT = {
  fromTransform: 'translate3d(0px, 100%, 0px)',
  toTransform: IDENTITY_TRANSFORM,
  duration: 300,
}
const MODAL_DISMISS_DEFAULT = {
  fromTransform: IDENTITY_TRANSFORM,
  toTransform: 'translate3d(0px, 100%, 0px)',
  duration: 300,
}

type AnimationFallback = { fromTransform?: string; toTransform?: string; duration: number }

interface TransformSide {
  tx: number
  ty: number
  sx: number
  sy: number
}

function transformString(side: TransformSide): string | undefined {
  // Always emit the same function list (translate3d + optional scale) so CSS
  // can interpolate between the from/to transforms.
  const parts: string[] = [`translate3d(${side.tx}px, ${side.ty}px, 0px)`]
  if (side.sx !== 1 || side.sy !== 1) {
    parts.push(`scale(${side.sx}, ${side.sy})`)
  }
  return parts.join(' ')
}

/**
 * Convert an RNN animation content block (e.g. push.content.enter) into a CSS
 * transform/opacity transition description.
 *
 * RNN semantics: values missing from `from`/`to` fall back to the "current"
 * value: 0 for translations, 1 for scale/alpha. `duration` falls back to 300.
 */
export function buildAnimationSpec(
  content: any,
  phase: ScreenPhase,
  fallback?: AnimationFallback | null,
): AnimationSpec | null {
  if (content == null) {
    if (!fallback) return null
    return {
      fromTransform: fallback.fromTransform,
      toTransform: fallback.toTransform,
      duration: fallback.duration,
      easing: phase === 'enter' ? DEFAULT_ENTER_EASING : DEFAULT_EXIT_EASING,
    }
  }
  if (typeof content !== 'object') return null

  const tx = content.translationX
  const ty = content.translationY
  const alpha = content.alpha
  const scale = content.scale
  const scaleX = content.scaleX
  const scaleY = content.scaleY
  const hasAny = tx != null || ty != null || alpha != null || scale != null || scaleX != null || scaleY != null
  if (!hasAny) {
    if (!fallback) return null
    return {
      fromTransform: fallback.fromTransform,
      toTransform: fallback.toTransform,
      duration: fallback.duration,
      easing: phase === 'enter' ? DEFAULT_ENTER_EASING : DEFAULT_EXIT_EASING,
    }
  }

  let duration = 0
  const track = (prop: any, fallbackDuration = 300): number => {
    if (prop == null) return 0
    const d = typeof prop.duration === 'number' && prop.duration >= 0 ? prop.duration : fallbackDuration
    if (d > duration) duration = d
    return d
  }
  const num = (value: any, fallbackValue: number): number => {
    return typeof value === 'number' && Number.isFinite(value) ? value : fallbackValue
  }

  const enter = phase === 'enter'
  const from: TransformSide = { tx: 0, ty: 0, sx: 1, sy: 1 }
  const to: TransformSide = { tx: 0, ty: 0, sx: 1, sy: 1 }

  if (tx != null) {
    track(tx)
    from.tx = num(tx.from, 0)
    to.tx = num(tx.to, 0)
  }
  if (ty != null) {
    track(ty)
    from.ty = num(ty.from, 0)
    to.ty = num(ty.to, 0)
  }
  if (scale != null) {
    track(scale)
    from.sx = from.sy = num(scale.from, 1)
    to.sx = to.sy = num(scale.to, 1)
  }
  if (scaleX != null) {
    track(scaleX)
    from.sx = num(scaleX.from, 1)
    to.sx = num(scaleX.to, 1)
  }
  if (scaleY != null) {
    track(scaleY)
    from.sy = num(scaleY.from, 1)
    to.sy = num(scaleY.to, 1)
  }
  if (alpha != null) {
    track(alpha)
  }
  if (duration === 0) duration = 300

  const opacityFrom = alpha != null ? Math.max(0, Math.min(1, num(alpha.from, 1))) : undefined
  const opacityTo = alpha != null ? Math.max(0, Math.min(1, num(alpha.to, 1))) : undefined

  const spec: AnimationSpec = {
    fromTransform: transformString(from),
    toTransform: transformString(to),
    duration,
    easing: enter ? DEFAULT_ENTER_EASING : DEFAULT_EXIT_EASING,
  }
  if (alpha != null) {
    spec.fromOpacity = opacityFrom
    spec.toOpacity = opacityTo
  }
  return spec
}

function animationContent(section: any, phase: ScreenPhase): any {
  if (!section) return undefined
  // RNN layout: animations.push.content.enter ; modal style: animations.showModal.enter
  return section[phase] ?? section.content?.[phase]
}

/** Build the enter animation for a screen from its options. */
export function buildEnterAnimation(kind: ScreenKind, options: Record<string, any> | undefined): AnimationSpec | null {
  const animations = options?.animations
  if (kind === 'stack') {
    const section = animations?.push
    if (section && section.enabled === false) return null
    if (!section) return buildAnimationSpec(undefined, 'enter', PUSH_DEFAULT)
    return buildAnimationSpec(animationContent(section, 'enter'), 'enter', PUSH_DEFAULT)
  }
  if (kind === 'modal') {
    const section = animations?.showModal
    if (section && section.enabled === false) return null
    if (!section) return buildAnimationSpec(undefined, 'enter', MODAL_SHOW_DEFAULT)
    return buildAnimationSpec(animationContent(section, 'enter'), 'enter', MODAL_SHOW_DEFAULT)
  }
  // overlays: PactModal / AlertDialog animate their own content, so the default
  // is no wrapper animation.
  const section = animations?.showOverlay
  if (!section || section.enabled === false) return null
  return buildAnimationSpec(animationContent(section, 'enter'), 'enter')
}

/** Root screens only animate when animations.setRoot is explicitly provided. */
export function buildRootEnterAnimation(options: Record<string, any> | undefined): AnimationSpec | null {
  const section = options?.animations?.setRoot
  if (!section || section.enabled === false) return null
  return buildAnimationSpec(animationContent(section, 'enter'), 'enter')
}

/** Build the exit animation for a screen from its options. */
export function buildExitAnimation(kind: ScreenKind, options: Record<string, any> | undefined): AnimationSpec | null {
  const animations = options?.animations
  if (kind === 'stack') {
    const section = animations?.pop
    if (section && section.enabled === false) return null
    if (!section) return buildAnimationSpec(undefined, 'exit', POP_DEFAULT)
    return buildAnimationSpec(animationContent(section, 'exit'), 'exit', POP_DEFAULT)
  }
  if (kind === 'modal') {
    const section = animations?.dismissModal
    if (section && section.enabled === false) return null
    if (!section) return buildAnimationSpec(undefined, 'exit', MODAL_DISMISS_DEFAULT)
    return buildAnimationSpec(animationContent(section, 'exit'), 'exit', MODAL_DISMISS_DEFAULT)
  }
  const section = animations?.dismissOverlay
  if (!section || section.enabled === false) return null
  return buildAnimationSpec(animationContent(section, 'exit'), 'exit')
}

export function isPlainObject(value: any): boolean {
  return value != null && typeof value === 'object' && !Array.isArray(value)
}

/** Deep merge options; arrays and primitives are replaced (RNN option merging). */
export function deepMerge<T extends Record<string, any>>(base: T | undefined | null, patch: any): T {
  const result: Record<string, any> = {}
  if (isPlainObject(base)) {
    for (const key of Object.keys(base as Record<string, any>)) {
      const value = (base as Record<string, any>)[key]
      result[key] = isPlainObject(value) ? deepMerge(value, {}) : value
    }
  }
  if (isPlainObject(patch)) {
    for (const key of Object.keys(patch)) {
      const value = patch[key]
      if (value === undefined) continue
      if (isPlainObject(value)) {
        result[key] = deepMerge(result[key], value)
      } else {
        result[key] = Array.isArray(value) ? value.slice() : value
      }
    }
  }
  return result as T
}

interface StackState {
  id: string
  screens: ComponentId[]
}

interface InternalCommand {
  commandId: string
  commandName: string
  startedAt: number
}

export interface NavigationCoreOptions {
  scheduler?: NavScheduler
  /**
   * When true (used by unit tests) the core schedules markCommitted() itself
   * after each state change, because no React renderer is attached.
   */
  autoCommit?: boolean
  appearDelayBufferMs?: number
  exitDelayBufferMs?: number
  minAppearDelayMs?: number
}

export interface SetRootLayout {
  root?: any
  [key: string]: any
}

export interface PushLayout {
  component?: {
    name: string
    passProps?: Record<string, any>
    options?: Record<string, any>
    id?: string
  }
  [key: string]: any
}

type AnyListener = (event: any) => void

export class NavigationCore {
  private readonly scheduler: NavScheduler
  private readonly autoCommit: boolean
  private readonly enterBuffer: number
  private readonly exitBuffer: number
  private readonly minAppearDelay: number

  private readonly stacks: StackState[] = []
  private readonly screens = new Map<ComponentId, ScreenInstance>()
  private modals: ComponentId[] = []
  private overlays: ComponentId[] = []
  private defaultOptions: Record<string, any> = {}

  private version = 0
  private lastCommitted = 0
  private snapshot: NavSnapshot = { version: 0, stacks: [], modals: [], overlays: [] }
  private readonly listeners = new Set<() => void>()
  private readonly commitHooks: Array<{ targetVersion: number; fn: () => void }> = []
  private readonly timers = new Set<any>()
  private readonly globalListeners = new Map<string, Map<number, AnyListener>>()
  private readonly componentListeners = new Map<ComponentId, Map<number, NavComponentListener>>()

  private componentSeed = 0
  private stackSeed = 0
  private commandSeed = 0
  private listenerSeed = 0
  private launched = false
  private destroyed = false

  constructor(options: NavigationCoreOptions = {}) {
    this.scheduler = options.scheduler ?? defaultScheduler
    this.autoCommit = options.autoCommit === true
    this.enterBuffer = options.appearDelayBufferMs ?? ENTER_BUFFER_MS
    this.exitBuffer = options.exitDelayBufferMs ?? EXIT_BUFFER_MS
    this.minAppearDelay = options.minAppearDelayMs ?? MIN_APPEAR_DELAY_MS
  }

  // ---------------------------------------------------------------------------
  // Store subscription (for useSyncExternalStore)
  // ---------------------------------------------------------------------------

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  getSnapshot = (): NavSnapshot => this.snapshot

  /** Called by the React renderer after it committed `version` to the DOM. */
  markCommitted(version: number): void {
    if (this.destroyed) return
    if (version <= this.lastCommitted) return
    this.lastCommitted = version
    const due = this.commitHooks.filter((hook) => hook.targetVersion <= version)
    if (due.length) {
      // remove before invoking so hooks may schedule new work safely
      for (const hook of due) {
        const index = this.commitHooks.indexOf(hook)
        if (index >= 0) this.commitHooks.splice(index, 1)
      }
      for (const hook of due) hook.fn()
    }
  }

  /** Release timers / listeners. Mainly for tests and hot reload. */
  destroy(): void {
    this.destroyed = true
    for (const timer of this.timers) this.scheduler.clearTimeout(timer)
    this.timers.clear()
    this.commitHooks.length = 0
    this.listeners.clear()
    this.globalListeners.clear()
    this.componentListeners.clear()
  }

  // ---------------------------------------------------------------------------
  // Introspection helpers (used by back handling / tests)
  // ---------------------------------------------------------------------------

  getVersion(): number { return this.version }
  getTopStack(): StackSnapshot | null {
    const stack = this.stacks[this.stacks.length - 1]
    if (!stack) return null
    return { id: stack.id, screens: stack.screens.map((id) => this.screens.get(id)!).filter(Boolean) }
  }
  getStackScreens(): ScreenInstance[] {
    const stack = this.stacks[0]
    if (!stack) return []
    return stack.screens.map((id) => this.screens.get(id)!).filter(Boolean)
  }
  getTopStackScreen(): ScreenInstance | null {
    for (let i = this.stacks.length - 1; i >= 0; i--) {
      const ids = this.stacks[i].screens
      for (let j = ids.length - 1; j >= 0; j--) {
        const screen = this.screens.get(ids[j])
        if (screen && screen.status !== 'exiting') return screen
      }
    }
    return null
  }
  getModals(): ScreenInstance[] { return this.modals.map((id) => this.screens.get(id)!).filter(Boolean) }
  getOverlays(): ScreenInstance[] { return this.overlays.map((id) => this.screens.get(id)!).filter(Boolean) }
  hasModals(): boolean { return this.modals.length > 0 }
  hasOverlays(): boolean { return this.overlays.length > 0 }
  /** True while any screen is playing its exit transition. */
  hasPendingExit(): boolean {
    for (const screen of this.screens.values()) {
      if (screen.status === 'exiting') return true
    }
    return false
  }
  canPop(): boolean {
    const stack = this.stacks[0]
    return !!stack && stack.screens.length > 1
  }
  getScreen(componentId: string): ScreenInstance | null { return this.screens.get(componentId) ?? null }
  getComponentIds(): string[] {
    const ids: string[] = []
    for (const stack of this.stacks) ids.push(...stack.screens)
    ids.push(...this.modals, ...this.overlays)
    return ids
  }
  getForegroundScreenId(): string | null {
    const overlay = this.overlays[this.overlays.length - 1]
    if (overlay) return overlay
    const modal = this.modals[this.modals.length - 1]
    if (modal) return modal
    return this.getTopStackScreen()?.componentId ?? null
  }

  // ---------------------------------------------------------------------------
  // Event emitter
  // ---------------------------------------------------------------------------

  on(eventName: string, listener: AnyListener): EventSubscription {
    let bucket = this.globalListeners.get(eventName)
    if (!bucket) {
      bucket = new Map()
      this.globalListeners.set(eventName, bucket)
    }
    const key = ++this.listenerSeed
    bucket.set(key, listener)
    return {
      remove: () => {
        const current = this.globalListeners.get(eventName)
        if (!current) return
        current.delete(key)
        if (current.size === 0) this.globalListeners.delete(eventName)
      },
    }
  }

  registerComponentListener(listener: NavComponentListener, componentId: string): EventSubscription {
    if (typeof componentId !== 'string' || !componentId) {
      throw new Error('registerComponentListener expects a componentId as the second argument')
    }
    let bucket = this.componentListeners.get(componentId)
    if (!bucket) {
      bucket = new Map()
      this.componentListeners.set(componentId, bucket)
    }
    const key = ++this.listenerSeed
    bucket.set(key, listener)
    return {
      remove: () => {
        const current = this.componentListeners.get(componentId)
        if (!current) return
        current.delete(key)
        if (current.size === 0) this.componentListeners.delete(componentId)
      },
    }
  }

  private emitGlobal(eventName: string, payload?: any): void {
    const bucket = this.globalListeners.get(eventName)
    if (!bucket) return
    for (const listener of Array.from(bucket.values())) {
      try {
        listener(payload)
      } catch (err) {
        console.error(`[navigation] listener for "${eventName}" threw`, err)
      }
    }
  }

  private emitComponent(eventName: string, payload: any): void {
    const bucket = this.componentListeners.get(payload.componentId)
    if (!bucket) return
    for (const listener of Array.from(bucket.values())) {
      const fn = listener?.[eventName]
      if (typeof fn !== 'function') continue
      try {
        fn.call(listener, payload)
      } catch (err) {
        console.error(`[navigation] component listener "${eventName}" threw`, err)
      }
    }
  }

  private emitAppear(componentId: string): void {
    const screen = this.screens.get(componentId)
    if (!screen) return
    const event: ComponentEvent = {
      componentId,
      componentName: screen.componentName,
      passProps: screen.passProps,
      componentType: 'Component',
    }
    this.emitGlobal('componentDidAppear', event)
    this.emitComponent('componentDidAppear', event)
  }

  private emitDisappear(componentId: string, screenOverride?: ScreenInstance): void {
    const screen = screenOverride ?? this.screens.get(componentId)
    if (!screen) return
    const event: ComponentDidDisappearEvent = {
      componentId,
      componentName: screen.componentName,
      componentType: 'Component',
    }
    this.emitGlobal('componentDidDisappear', event)
    this.emitComponent('componentDidDisappear', event)
  }

  private emitWillAppear(componentId: string): void {
    const screen = this.screens.get(componentId)
    if (!screen) return
    const event: ComponentEvent = {
      componentId,
      componentName: screen.componentName,
      passProps: screen.passProps,
      componentType: 'Component',
    }
    this.emitGlobal('componentWillAppear', event)
    this.emitComponent('componentWillAppear', event)
  }

  private emitScreenPopped(componentId: string): void {
    const event: ScreenPoppedEvent = { componentId }
    this.emitGlobal('screenPopped', event)
    this.emitComponent('screenPopped', event)
  }

  private emitModalDismissed(componentId: string, componentName: string, modalsDismissed: number): void {
    const event: ModalDismissedEvent = { componentId, componentName, modalsDismissed }
    this.emitGlobal('modalDismissed', event)
    this.emitComponent('modalDismissed', event)
  }

  emitAppLaunched(): void {
    if (this.launched) return
    this.launched = true
    this.emitGlobal('appLaunched')
  }

  isAppLaunched(): boolean { return this.launched }

  // ---------------------------------------------------------------------------
  // Internal helpers
  // ---------------------------------------------------------------------------

  private schedule(fn: () => void, ms: number): any {
    if (this.destroyed) return null
    let handle: any
    const wrapped = () => {
      this.timers.delete(handle)
      if (this.destroyed) return
      try {
        fn()
      } catch (err) {
        console.error('[navigation] scheduled work threw', err)
      }
    }
    handle = this.scheduler.setTimeout(wrapped, Math.max(0, ms))
    this.timers.add(handle)
    return handle
  }

  private commitSnapshot(): void {
    this.version++
    const stacks: StackSnapshot[] = this.stacks.map((stack) => ({
      id: stack.id,
      screens: stack.screens.map((id) => this.screens.get(id)!).filter(Boolean),
    }))
    const modals = this.modals.map((id) => this.screens.get(id)!).filter(Boolean)
    const overlays = this.overlays.map((id) => this.screens.get(id)!).filter(Boolean)
    this.snapshot = { version: this.version, stacks, modals, overlays }
    if (this.autoCommit) {
      const version = this.version
      this.schedule(() => { this.markCommitted(version) }, 0)
    }
    for (const listener of Array.from(this.listeners)) {
      try {
        listener()
      } catch (err) {
        console.error('[navigation] store listener threw', err)
      }
    }
  }

  private afterCommit(targetVersion: number, fn: () => void): void {
    if (this.destroyed) return
    this.commitHooks.push({ targetVersion, fn })
  }

  private nextComponentId(): string {
    return `Component${++this.componentSeed}`
  }

  private nextStackId(): string {
    return `Stack${++this.stackSeed}`
  }

  private beginCommand(commandName: string): InternalCommand {
    const commandId = `${commandName}${++this.commandSeed}`
    const command: InternalCommand = { commandId, commandName, startedAt: this.scheduler.now() }
    this.emitGlobal('command', { name: commandName, params: {} })
    return command
  }

  private finishCommand(command: InternalCommand, result?: any): void {
    const event: CommandCompletedEvent = {
      commandName: command.commandName,
      commandId: command.commandId,
      completionTime: Math.max(0, Math.round(this.scheduler.now() - command.startedAt)),
    }
    this.emitGlobal('commandCompleted', event)
    // RNN does not emit the result through commandCompleted; it is only for
    // command bookkeeping. The result is returned through the promise.
    void result
  }

  private createScreen(
    component: { name: string; passProps?: Record<string, any>; options?: Record<string, any> },
    kind: ScreenKind,
    isRoot = false,
  ): ScreenInstance {
    const options = deepMerge(this.defaultOptions, component.options ?? {})
    // Root screens do not slide in: RNN only animates setRoot when
    // animations.setRoot is explicitly configured (the app does not).
    const enter = isRoot ? buildRootEnterAnimation(options) : buildEnterAnimation(kind, options)
    return {
      componentId: this.nextComponentId(),
      componentName: component.name,
      passProps: component.passProps ? { ...component.passProps } : {},
      options,
      kind,
      status: enter ? 'entering' : 'active',
      enter,
      exit: null,
    }
  }

  private replaceScreen(screen: ScreenInstance): void {
    this.screens.set(screen.componentId, screen)
  }

  private finalizeEnter(componentId: string, onDone?: () => void): void {
    const screen = this.screens.get(componentId)
    if (!screen) {
      onDone?.()
      return
    }
    if (screen.status === 'entering') {
      this.replaceScreen({ ...screen, status: 'active' })
      this.commitSnapshot()
    }
    // A screen that started exiting while its enter timer was still pending
    // (push then immediate pop) must not emit componentDidAppear during the
    // exit animation (audit S-17). The command still completes.
    if (screen.status !== 'exiting') this.emitAppear(componentId)
    onDone?.()
  }

  /**
   * Shared implementation for commands that add a screen to a stack / modal /
   * overlay list. Returns the new screen's componentId through `resolve`.
   */
  private addScreen(
    commandName: string,
    kind: ScreenKind,
    component: { name: string; passProps?: Record<string, any>; options?: Record<string, any> },
    insert: (componentId: ComponentId) => void,
    resolve: (value: string) => void,
  ): void {
    const command = this.beginCommand(commandName)
    const screen = this.createScreen(component, kind)
    this.replaceScreen(screen)
    insert(screen.componentId)
    this.commitSnapshot()
    const targetVersion = this.version
    this.afterCommit(targetVersion, () => {
      this.emitWillAppear(screen.componentId)
      const duration = screen.enter?.duration ?? 0
      const delay = duration > 0 ? duration + this.enterBuffer : this.minAppearDelay
      this.schedule(() => {
        this.finalizeEnter(screen.componentId, () => {
          this.finishCommand(command)
          resolve(screen.componentId)
        })
      }, delay)
    })
  }

  // ---------------------------------------------------------------------------
  // Layout parsing
  // ---------------------------------------------------------------------------

  private parseStackLayout(layout: any): { id: string; screens: ScreenInstance[] } {
    const stack = layout?.stack ?? layout
    const id = typeof stack?.id === 'string' ? stack.id : this.nextStackId()
    const children: any[] = Array.isArray(stack?.children) ? stack.children : []
    const screens: ScreenInstance[] = []
    for (const child of children) {
      if (child?.component?.name) {
        screens.push(this.createScreen(child.component, 'stack', true))
      } else if (child?.stack) {
        // Nested stacks are not used by the app; flatten their children.
        const nested = this.parseStackLayout(child)
        screens.push(...nested.screens)
      }
    }
    return { id, screens }
  }

  private findStackByComponentId(componentId: string): { stack: StackState; index: number } | null {
    for (const stack of this.stacks) {
      const index = stack.screens.indexOf(componentId)
      if (index >= 0) return { stack, index }
    }
    return null
  }

  private clearAllState(): { popped: ComponentId[] } {
    const popped: ComponentId[] = []
    for (const stack of this.stacks) popped.push(...stack.screens)
    popped.push(...this.modals, ...this.overlays)
    this.stacks.length = 0
    this.modals = []
    this.overlays = []
    this.screens.clear()
    return { popped }
  }

  // ---------------------------------------------------------------------------
  // Commands: root
  // ---------------------------------------------------------------------------

  setRoot(layout: SetRootLayout): Promise<string> {
    if (this.destroyed) return Promise.reject(new Error('Navigation runtime has been destroyed'))
    const command = this.beginCommand('setRoot')
    const root = (layout as any)?.root ?? layout
    // Keep the old screen instances so disappear events can still describe them
    // after the state map was cleared.
    const oldScreens = new Map(this.screens)
    const old = this.clearAllState()

    let rootComponentId = ''
    if (root?.stack) {
      const parsed = this.parseStackLayout(root.stack)
      const stack: StackState = { id: parsed.id, screens: [] }
      for (const screen of parsed.screens) {
        this.replaceScreen(screen)
        stack.screens.push(screen.componentId)
      }
      this.stacks.push(stack)
      rootComponentId = stack.screens[stack.screens.length - 1] ?? ''
    } else if (root?.component?.name) {
      const screen = this.createScreen(root.component, 'stack', true)
      this.replaceScreen(screen)
      this.stacks.push({ id: this.nextStackId(), screens: [screen.componentId] })
      rootComponentId = screen.componentId
    } else if (root?.bottomTabs) {
      // Best effort: flatten the first stack found in bottomTabs children.
      const children: any[] = Array.isArray(root.bottomTabs.children) ? root.bottomTabs.children : []
      for (const child of children) {
        if (child?.stack) {
          const parsed = this.parseStackLayout(child.stack)
          const stack: StackState = { id: parsed.id, screens: [] }
          // (parseStackLayout marks its children as root screens)
          for (const screen of parsed.screens) {
            this.replaceScreen(screen)
            stack.screens.push(screen.componentId)
          }
          this.stacks.push(stack)
          if (!rootComponentId && stack.screens.length) rootComponentId = stack.screens[stack.screens.length - 1]
        }
      }
    } else {
      console.warn('[navigation] setRoot: unsupported root layout', root)
    }

    this.commitSnapshot()
    const targetVersion = this.version
    return new Promise<string>((resolve) => {
      this.afterCommit(targetVersion, () => {
        // Old screens are gone; notify listeners so state (componentIds) is cleaned.
        for (const id of old.popped) {
          const oldScreen = oldScreens.get(id)
          this.emitScreenPopped(id)
          this.emitDisappear(id, oldScreen)
          this.componentListeners.delete(id)
        }
        const top = this.getTopStackScreen()
        if (!top) {
          this.finishCommand(command)
          resolve(rootComponentId)
          return
        }
        this.emitWillAppear(top.componentId)
        const delay = top.enter ? top.enter.duration + this.enterBuffer : this.minAppearDelay
        this.schedule(() => {
          this.finalizeEnter(top.componentId, () => {
            this.finishCommand(command)
            resolve(rootComponentId || top.componentId)
          })
        }, delay)
      })
    })
  }

  // ---------------------------------------------------------------------------
  // Commands: stack
  // ---------------------------------------------------------------------------

  push(componentId: string, layout: PushLayout): Promise<string> {
    if (this.destroyed) return Promise.reject(new Error('Navigation runtime has been destroyed'))
    const component = layout?.component
    if (!component?.name) return Promise.reject(new Error('Navigation.push: layout.component.name is required'))
    const found = this.findStackByComponentId(componentId)
    if (!found) {
      return Promise.reject(new Error(`Navigation.push: component ${componentId} was not found in any stack`))
    }
    return new Promise<string>((resolve, reject) => {
      try {
        const { stack } = found
        this.addScreen('push', 'stack', component, (id) => { stack.screens.push(id) }, resolve)
      } catch (err) {
        reject(err)
      }
    })
  }

  pop(componentId: string, _mergeOptions?: Record<string, any>): Promise<string> {
    if (this.destroyed) return Promise.resolve(componentId)
    // Tolerate repeated pops while an exit transition is in flight: the screen
    // is still in the model but already exiting (e.g. double tapping back).
    const existing = this.screens.get(componentId)
    if (existing?.status === 'exiting') return Promise.resolve(componentId)
    if (existing && existing.kind === 'overlay') return this.dismissOverlay(componentId)
    if (existing && existing.kind === 'modal') return this.dismissModal(componentId)
    const found = this.findStackByComponentId(componentId)
    if (!found) {
      console.warn(`[navigation] pop: component ${componentId} not found; ignoring`)
      return Promise.resolve(componentId)
    }
    return this.popFromIndex(found.stack, found.index, 'pop')
  }

  popTo(componentId: string, _mergeOptions?: Record<string, any>): Promise<string> {
    if (this.destroyed) return Promise.resolve(componentId)
    const found = this.findStackByComponentId(componentId)
    if (!found) {
      console.warn(`[navigation] popTo: component ${componentId} not found; ignoring`)
      return Promise.resolve(componentId)
    }
    const { stack, index } = found
    if (index === stack.screens.length - 1) return Promise.resolve(componentId)
    return this.popFromIndex(stack, index + 1, 'popTo')
  }

  popToRoot(componentId: string, _mergeOptions?: Record<string, any>): Promise<string> {
    if (this.destroyed) return Promise.resolve(componentId)
    const found = this.findStackByComponentId(componentId)
    if (!found) {
      console.warn(`[navigation] popToRoot: component ${componentId} not found; ignoring`)
      return Promise.resolve(componentId)
    }
    const { stack } = found
    if (stack.screens.length <= 1) return Promise.resolve(componentId)
    return this.popFromIndex(stack, 1, 'popToRoot')
  }

  /**
   * Pop the top stack screen (used by hardware/browser back). Resolves to the
   * revealed componentId, or null when there was nothing to pop.
   */
  popTop(): Promise<string | null> {
    const stack = this.stacks[0]
    if (!stack || stack.screens.length <= 1) return Promise.resolve(null)
    return this.popFromIndex(stack, stack.screens.length - 1, 'pop')
  }

  private popFromIndex(stack: StackState, fromIndex: number, commandName: string): Promise<string> {
    // If the top is still entering, finish that first (it will be removed
    // immediately after the exit animation).
    const topId = stack.screens[stack.screens.length - 1]
    const topScreen = this.screens.get(topId)
    if (!topScreen) return Promise.resolve(stack.screens[stack.screens.length - 2] ?? '')
    // Snapshot the ids this pop is going to remove. Screens pushed after the
    // pop started (while the exit animation is running) are NOT in this set
    // and must survive the pending pop timer (audit S-17).
    const removeIds = stack.screens.slice(Math.max(0, fromIndex))
    const removeSet = new Set(removeIds)
    // The screen this pop is expected to reveal (if it is still on top when the
    // timer fires). A screen pushed meanwhile handles its own appear event.
    const expectedRevealed = fromIndex > 0 ? stack.screens[fromIndex - 1] : null
    const exitSpec = buildExitAnimation('stack', topScreen.options)
    const command = this.beginCommand(commandName)
    const exiting = { ...topScreen, status: 'exiting' as ScreenStatus, exit: exitSpec }
    this.replaceScreen(exiting)
    this.commitSnapshot()
    const targetVersion = this.version
    const duration = exitSpec?.duration ?? 0
    const delay = duration > 0 ? duration + this.exitBuffer : 0
    return new Promise<string>((resolve) => {
      this.afterCommit(targetVersion, () => {
        this.schedule(() => {
          // Only remove the screens that were on the stack when the pop was
          // requested; a screen pushed meanwhile stays on top.
          const removed = stack.screens.filter(id => removeSet.has(id))
          stack.screens = stack.screens.filter(id => !removeSet.has(id))
          // Notify top-down, like native does when multiple screens are popped.
          for (let i = removeIds.length - 1; i >= 0; i--) {
            const id = removeIds[i]
            if (removed.indexOf(id) < 0) continue
            const screen = this.screens.get(id)
            if (screen) this.emitDisappear(id, screen)
            this.emitScreenPopped(id)
            this.screens.delete(id)
            this.componentListeners.delete(id)
          }
          this.commitSnapshot()
          const revealed = stack.screens[stack.screens.length - 1]
          if (revealed && revealed === expectedRevealed) this.emitAppear(revealed)
          this.finishCommand(command)
          resolve(revealed ?? topId)
        }, delay)
      })
    })
  }

  setStackRoot(componentId: string, layout: any): Promise<string> {
    if (this.destroyed) return Promise.reject(new Error('Navigation runtime has been destroyed'))
    const found = this.findStackByComponentId(componentId)
    if (!found) return Promise.reject(new Error(`Navigation.setStackRoot: component ${componentId} not found`))
    const children: any[] = Array.isArray(layout) ? layout : [layout]
    const command = this.beginCommand('setStackRoot')
    const { stack } = found
    const oldIds = stack.screens.slice()
    const oldScreens = new Map<ComponentId, ScreenInstance>()
    for (const id of oldIds) {
      const screen = this.screens.get(id)
      if (screen) oldScreens.set(id, screen)
    }
    const newScreens: ScreenInstance[] = []
    for (const child of children) {
      const comp = child?.component ?? child?.stack?.children?.[0]?.component
      if (comp?.name) newScreens.push(this.createScreen(comp, 'stack'))
    }
    if (!newScreens.length) return Promise.reject(new Error('Navigation.setStackRoot: no component in layout'))
    for (const id of oldIds) {
      this.screens.delete(id)
      this.componentListeners.delete(id)
    }
    stack.screens = []
    for (const screen of newScreens) {
      this.replaceScreen(screen)
      stack.screens.push(screen.componentId)
    }
    this.commitSnapshot()
    const targetVersion = this.version
    return new Promise<string>((resolve) => {
      this.afterCommit(targetVersion, () => {
        for (let i = oldIds.length - 1; i >= 0; i--) {
          this.emitScreenPopped(oldIds[i])
          this.emitDisappear(oldIds[i], oldScreens.get(oldIds[i]))
        }
        const top = newScreens[newScreens.length - 1]
        this.emitWillAppear(top.componentId)
        const delay = top.enter ? top.enter.duration + this.enterBuffer : this.minAppearDelay
        this.schedule(() => {
          this.finalizeEnter(top.componentId, () => {
            this.finishCommand(command)
            resolve(top.componentId)
          })
        }, delay)
      })
    })
  }

  // ---------------------------------------------------------------------------
  // Commands: overlays
  // ---------------------------------------------------------------------------

  showOverlay(layout: PushLayout): Promise<string> {
    if (this.destroyed) return Promise.reject(new Error('Navigation runtime has been destroyed'))
    const component = layout?.component
    if (!component?.name) return Promise.reject(new Error('Navigation.showOverlay: layout.component.name is required'))
    return new Promise<string>((resolve, reject) => {
      try {
        this.addScreen('showOverlay', 'overlay', component, (id) => { this.overlays.push(id) }, resolve)
      } catch (err) {
        reject(err)
      }
    })
  }

  dismissOverlay(componentId: string): Promise<string> {
    if (this.destroyed) return Promise.resolve(componentId)
    const index = this.overlays.indexOf(componentId)
    if (index < 0) {
      // Idempotent: dismissing an overlay that is already gone is a no-op.
      return Promise.resolve(componentId)
    }
    const topId = this.overlays[this.overlays.length - 1]
    const topScreen = this.screens.get(topId)!
    const exitSpec = buildExitAnimation('overlay', topScreen.options)
    const command = this.beginCommand('dismissOverlay')
    const exiting = { ...topScreen, status: 'exiting' as ScreenStatus, exit: exitSpec }
    this.replaceScreen(exiting)
    this.commitSnapshot()
    const targetVersion = this.version
    const duration = exitSpec?.duration ?? 0
    const delay = duration > 0 ? duration + this.exitBuffer : 0
    return new Promise<string>((resolve) => {
      this.afterCommit(targetVersion, () => {
        this.schedule(() => {
          // Dismiss the overlay and any overlays above it.
          const start = Math.min(index, this.overlays.indexOf(componentId) >= 0 ? this.overlays.indexOf(componentId) : this.overlays.length)
          const removed = this.overlays.splice(start >= 0 ? start : 0)
          for (let i = removed.length - 1; i >= 0; i--) {
            const id = removed[i]
            const screen = this.screens.get(id)
            if (screen) this.emitDisappear(id, screen)
            this.screens.delete(id)
            this.componentListeners.delete(id)
          }
          this.commitSnapshot()
          const next = this.getForegroundScreenId()
          if (next) this.emitAppear(next)
          this.finishCommand(command)
          resolve(componentId)
        }, delay)
      })
    })
  }

  dismissAllOverlays(): Promise<string> {
    if (this.destroyed) return Promise.resolve('')
    if (!this.overlays.length) return Promise.resolve('')
    return this.dismissOverlay(this.overlays[0])
  }

  // ---------------------------------------------------------------------------
  // Commands: modals
  // ---------------------------------------------------------------------------

  showModal(layout: any): Promise<string> {
    if (this.destroyed) return Promise.reject(new Error('Navigation runtime has been destroyed'))
    let component = layout?.component
    if (!component && layout?.stack?.children) {
      const children: any[] = layout.stack.children
      for (let i = children.length - 1; i >= 0; i--) {
        if (children[i]?.component?.name) {
          component = children[i].component
          break
        }
      }
    }
    if (!component?.name) return Promise.reject(new Error('Navigation.showModal: layout.component.name is required'))
    return new Promise<string>((resolve, reject) => {
      try {
        this.addScreen('showModal', 'modal', component, (id) => { this.modals.push(id) }, resolve)
      } catch (err) {
        reject(err)
      }
    })
  }

  dismissModal(componentId: string, _mergeOptions?: Record<string, any>): Promise<string> {
    if (this.destroyed) return Promise.resolve(componentId)
    let index = this.modals.indexOf(componentId)
    if (index < 0) {
      // Allow dismissing by the componentId of a screen hosted inside the modal.
      for (let i = 0; i < this.modals.length; i++) {
        const modal = this.screens.get(this.modals[i])
        if (modal && modal.componentId === componentId) { index = i; break }
      }
    }
    if (index < 0) {
      console.warn(`[navigation] dismissModal: modal ${componentId} not found; ignoring`)
      return Promise.resolve(componentId)
    }
    return this.dismissModalsFrom(index, 'dismissModal')
  }

  dismissAllModals(_mergeOptions?: Record<string, any>): Promise<string> {
    if (this.destroyed) return Promise.resolve('')
    if (!this.modals.length) return Promise.resolve('')
    return this.dismissModalsFrom(0, 'dismissAllModals')
  }

  /** Used by hardware back: dismiss the topmost modal. Resolves null when none. */
  dismissTopModal(): Promise<string | null> {
    if (!this.modals.length) return Promise.resolve(null)
    return this.dismissModalsFrom(this.modals.length - 1, 'dismissModal')
  }

  private dismissModalsFrom(index: number, commandName: string): Promise<string> {
    const topId = this.modals[this.modals.length - 1]
    const topScreen = this.screens.get(topId)!
    const exitSpec = buildExitAnimation('modal', topScreen.options)
    const command = this.beginCommand(commandName)
    const exiting = { ...topScreen, status: 'exiting' as ScreenStatus, exit: exitSpec }
    this.replaceScreen(exiting)
    this.commitSnapshot()
    const targetVersion = this.version
    const duration = exitSpec?.duration ?? 0
    const delay = duration > 0 ? duration + this.exitBuffer : 0
    return new Promise<string>((resolve) => {
      this.afterCommit(targetVersion, () => {
        this.schedule(() => {
          const removed = this.modals.splice(index)
          const modalsDismissed = removed.length
          for (let i = removed.length - 1; i >= 0; i--) {
            const id = removed[i]
            const screen = this.screens.get(id)
            if (screen) this.emitDisappear(id, screen)
            this.emitModalDismissed(id, screen?.componentName ?? '', modalsDismissed)
            this.screens.delete(id)
            this.componentListeners.delete(id)
          }
          this.commitSnapshot()
          const next = this.getForegroundScreenId()
          if (next) this.emitAppear(next)
          this.finishCommand(command)
          resolve(topId)
        }, delay)
      })
    })
  }

  // ---------------------------------------------------------------------------
  // Commands: options / props
  // ---------------------------------------------------------------------------

  setDefaultOptions(options: Record<string, any>): void {
    this.defaultOptions = deepMerge(this.defaultOptions, options ?? {})
  }

  mergeOptions(componentId: string, options: Record<string, any>): void {
    const screen = this.screens.get(componentId)
    if (!screen) {
      console.warn(`[navigation] mergeOptions: component ${componentId} is not mounted; ignoring`)
      return
    }
    if (screen.status === 'exiting') {
      // Keep the exit animation that was already chosen.
      this.replaceScreen({ ...screen, options: deepMerge(screen.options, options ?? {}) })
    } else {
      this.replaceScreen({ ...screen, options: deepMerge(screen.options, options ?? {}) })
    }
    this.emitGlobal('command', { name: 'mergeOptions', params: { componentId, options } })
    this.commitSnapshot()
  }

  updateProps(componentId: string, props: Record<string, any>, callback?: () => void): Promise<void> {
    const screen = this.screens.get(componentId)
    if (!screen) {
      callback?.()
      return Promise.resolve()
    }
    const command = this.beginCommand('updateProps')
    this.replaceScreen({ ...screen, passProps: { ...screen.passProps, ...(props ?? {}) } })
    this.commitSnapshot()
    const targetVersion = this.version
    return new Promise<void>((resolve) => {
      this.afterCommit(targetVersion, () => {
        try {
          callback?.()
        } finally {
          this.finishCommand(command)
          resolve()
        }
      })
    })
  }
}

export const NAVIGATION_CONSTANTS = {
  statusBarHeight: 0,
  backButtonId: 'back',
  topBarHeight: 0,
  bottomTabsHeight: 0,
}
