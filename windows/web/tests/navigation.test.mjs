/**
 * Unit tests for the web navigation runtime's pure parts.
 *
 *   node --test windows/web/tests/navigation*.test.mjs
 *
 * Node >= 22.6 strips TypeScript types natively, so the test imports the .ts
 * state machine directly (no build step, no jsdom).
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  NavigationCore,
  NAVIGATION_CONSTANTS,
  buildAnimationSpec,
  buildEnterAnimation,
  buildRootEnterAnimation,
  buildExitAnimation,
  deepMerge,
  DEFAULT_ENTER_EASING,
  DEFAULT_EXIT_EASING,
} from '../shims/navigation/core.ts'
import { BackDispatcher } from '../shims/navigation/back.ts'
import { ComponentRegistry } from '../shims/navigation/registry.ts'
import { handleEscapeKey, isBackMessage, isTrustedBackMessage } from '../shims/navigation/back-message.ts'

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const HOME_OPTIONS = {
  topBar: { visible: false, height: 0, drawBehind: false },
  statusBar: { drawBehind: true, visible: true, style: 'light', backgroundColor: 'transparent' },
  layout: { componentBackgroundColor: '#101010' },
}

const PLAY_DETAIL_OPTIONS = {
  topBar: { visible: false, height: 0, drawBehind: false },
  layout: { componentBackgroundColor: '#101010' },
  animations: {
    push: {
      waitForRender: true,
      content: { enter: { translationY: { from: 800, to: 0, duration: 8 } } },
    },
    pop: {
      content: { exit: { translationY: { from: 0, to: 800, duration: 8 } } },
    },
  },
}

const SONGLIST_OPTIONS = {
  layout: { componentBackgroundColor: '#101010' },
  animations: {
    push: {
      content: { enter: { translationX: { from: 400, to: 0, duration: 8 } } },
      elementTransitions: [{ id: 'songlistDetail_title', alpha: { from: 0, duration: 8 } }],
    },
    pop: {
      content: { exit: { translationX: { from: 0, to: 400, duration: 8 } } },
    },
  },
}

const COMMENT_OPTIONS = {
  layout: { componentBackgroundColor: '#101010' },
  animations: {
    push: { content: { enter: { translationX: { from: 400, to: 0, duration: 8 } } } },
    pop: { content: { exit: { translationX: { from: 0, to: 400, duration: 8 } } } },
  },
}

const INSTANT_MODAL_OPTIONS = {
  layout: { componentBackgroundColor: '#202020' },
  animations: { showModal: { enabled: false }, dismissModal: { enabled: false } },
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function createCore(extra = {}) {
  return new NavigationCore({
    autoCommit: true,
    appearDelayBufferMs: 5,
    exitDelayBufferMs: 5,
    minAppearDelayMs: 5,
    ...extra,
  })
}

function track(core) {
  const events = {
    appear: [],
    appearEvents: [],
    disappear: [],
    popped: [],
    willAppear: [],
    completed: [],
    commands: [],
    modalDismissed: [],
    command: [],
  }
  core.on('componentDidAppear', (e) => { events.appear.push(e.componentId); events.appearEvents.push(e) })
  core.on('componentDidDisappear', (e) => events.disappear.push(e.componentId))
  core.on('componentWillAppear', (e) => events.willAppear.push(e.componentId))
  core.on('screenPopped', (e) => events.popped.push(e.componentId))
  core.on('commandCompleted', (e) => events.completed.push(e))
  core.on('command', (e) => events.commands.push(e))
  core.on('modalDismissed', (e) => events.modalDismissed.push(e))
  return events
}

async function rootWithHome(core) {
  const id = await core.setRoot({
    root: { stack: { children: [{ component: { name: 'Home', options: HOME_OPTIONS } }] } },
  })
  return id
}

function ids(snapshot) {
  return snapshot.stacks.flatMap((stack) => stack.screens.map((screen) => screen.componentId))
}

// ---------------------------------------------------------------------------
// Pure option / animation helpers
// ---------------------------------------------------------------------------

test('deepMerge merges nested option objects, replaces arrays, ignores undefined and does not mutate inputs', () => {
  const base = { a: { b: 1, c: [1, 2] }, d: 1, nested: { keep: true } }
  const patch = { a: { b: 2, c: [3] }, d: undefined, e: 3, nested: null }
  const merged = deepMerge(base, patch)
  assert.deepEqual(merged, { a: { b: 2, c: [3] }, d: 1, e: 3, nested: null })
  assert.deepEqual(base, { a: { b: 1, c: [1, 2] }, d: 1, nested: { keep: true } })
  assert.notEqual(merged.a, base.a)
})

test('buildAnimationSpec translates RNN enter/exit content into CSS transform + opacity', () => {
  const enter = buildAnimationSpec({ translationY: { from: 800, to: 0, duration: 300 } }, 'enter')
  assert.equal(enter.fromTransform, 'translate3d(0px, 800px, 0px)')
  assert.equal(enter.toTransform, 'translate3d(0px, 0px, 0px)')
  assert.equal(enter.duration, 300)
  assert.equal(enter.easing, DEFAULT_ENTER_EASING)
  assert.equal(enter.fromOpacity, undefined)

  const exit = buildAnimationSpec({ translationY: { from: 0, to: 800, duration: 300 } }, 'exit')
  assert.equal(exit.fromTransform, 'translate3d(0px, 0px, 0px)')
  assert.equal(exit.toTransform, 'translate3d(0px, 800px, 0px)')
  assert.equal(exit.easing, DEFAULT_EXIT_EASING)

  // RNN defaults: `from`/`to` omitted -> current value (0 for translation).
  const enterFromOnly = buildAnimationSpec({ translationX: { from: 400, duration: 250 } }, 'enter')
  assert.equal(enterFromOnly.fromTransform, 'translate3d(400px, 0px, 0px)')
  assert.equal(enterFromOnly.toTransform, 'translate3d(0px, 0px, 0px)')
  assert.equal(enterFromOnly.duration, 250)

  const exitToOnly = buildAnimationSpec({ translationX: { to: 400, duration: 200 } }, 'exit')
  assert.equal(exitToOnly.fromTransform, 'translate3d(0px, 0px, 0px)')
  assert.equal(exitToOnly.toTransform, 'translate3d(400px, 0px, 0px)')
  assert.equal(exitToOnly.duration, 200)

  // Alpha-only animation.
  const alpha = buildAnimationSpec({ alpha: { from: 0, duration: 120 } }, 'enter')
  assert.equal(alpha.fromOpacity, 0)
  assert.equal(alpha.toOpacity, 1)
  assert.equal(alpha.duration, 120)
  assert.equal(alpha.fromTransform, 'translate3d(0px, 0px, 0px)')

  // Scale + translation stay in the same function list for CSS interpolation.
  const scale = buildAnimationSpec({ translationX: { from: 100, duration: 100 }, scale: { from: 0.9, duration: 100 } }, 'enter')
  assert.equal(scale.fromTransform, 'translate3d(100px, 0px, 0px) scale(0.9, 0.9)')
  assert.equal(scale.toTransform, 'translate3d(0px, 0px, 0px)')
  assert.equal(scale.duration, 100)

  // Empty content falls back to the provided default (or none).
  assert.equal(buildAnimationSpec(undefined, 'enter'), null)
  assert.equal(buildAnimationSpec({}, 'enter'), null)
  assert.equal(buildAnimationSpec(undefined, 'enter', { fromTransform: 'a', toTransform: 'b', duration: 10 }).fromTransform, 'a')
})

test('buildEnterAnimation / buildExitAnimation mirror the options used by src/navigation/navigation.ts', () => {
  // Root screens never slide in by default (Home must appear immediately).
  assert.equal(buildRootEnterAnimation(HOME_OPTIONS), null)
  assert.equal(buildRootEnterAnimation({ animations: { setRoot: { enabled: false } } }), null)
  assert.ok(buildRootEnterAnimation({ animations: { setRoot: { enter: { alpha: { from: 0, duration: 100 } } } } }))

  // Default push slides in from the right; default pop slides out to the right.
  const pushDefault = buildEnterAnimation('stack', {})
  assert.equal(pushDefault.fromTransform, 'translate3d(100%, 0px, 0px)')
  assert.equal(pushDefault.toTransform, 'translate3d(0px, 0px, 0px)')
  assert.equal(pushDefault.duration, 300)
  const popDefault = buildExitAnimation('stack', {})
  assert.equal(popDefault.fromTransform, 'translate3d(0px, 0px, 0px)')
  assert.equal(popDefault.toTransform, 'translate3d(100%, 0px, 0px)')

  // PlayDetail: slide up from the bottom.
  const playEnter = buildEnterAnimation('stack', PLAY_DETAIL_OPTIONS)
  assert.equal(playEnter.fromTransform, 'translate3d(0px, 800px, 0px)')
  assert.equal(playEnter.toTransform, 'translate3d(0px, 0px, 0px)')
  assert.equal(playEnter.duration, 8)
  const playExit = buildExitAnimation('stack', PLAY_DETAIL_OPTIONS)
  assert.equal(playExit.fromTransform, 'translate3d(0px, 0px, 0px)')
  assert.equal(playExit.toTransform, 'translate3d(0px, 800px, 0px)')

  // SonglistDetail / Comment: slide in from the right.
  const songlistEnter = buildEnterAnimation('stack', SONGLIST_OPTIONS)
  assert.equal(songlistEnter.fromTransform, 'translate3d(400px, 0px, 0px)')
  assert.equal(songlistEnter.toTransform, 'translate3d(0px, 0px, 0px)')
  const songlistExit = buildExitAnimation('stack', SONGLIST_OPTIONS)
  assert.equal(songlistExit.toTransform, 'translate3d(400px, 0px, 0px)')

  // push: { enabled: false } (startup push of PlayDetail) -> instant.
  assert.equal(buildEnterAnimation('stack', { animations: { push: { enabled: false } } }), null)
  assert.equal(buildExitAnimation('stack', { animations: { pop: { enabled: false } } }), null)

  // Overlays animate themselves (PactModal / AlertDialog): no wrapper animation.
  assert.equal(buildEnterAnimation('overlay', { layout: { componentBackgroundColor: 'transparent' } }), null)
  assert.equal(buildExitAnimation('overlay', {}), null)

  // Modals: slide up / down by default.
  const modalEnter = buildEnterAnimation('modal', {})
  assert.equal(modalEnter.fromTransform, 'translate3d(0px, 100%, 0px)')
  assert.equal(modalEnter.toTransform, 'translate3d(0px, 0px, 0px)')
  const modalExit = buildExitAnimation('modal', {})
  assert.equal(modalExit.toTransform, 'translate3d(0px, 100%, 0px)')
  assert.equal(buildEnterAnimation('modal', INSTANT_MODAL_OPTIONS), null)
  assert.equal(buildExitAnimation('modal', INSTANT_MODAL_OPTIONS), null)
})

// ---------------------------------------------------------------------------
// setRoot / push / pop
// ---------------------------------------------------------------------------

test('setRoot mounts HOME_SCREEN immediately (no enter animation) and emits appear + commandCompleted', async () => {
  const core = createCore()
  const events = track(core)
  const promise = core.setRoot({
    root: { stack: { children: [{ component: { name: 'lxm.HomeScreen', options: HOME_OPTIONS } }] } },
  })
  const snap = core.getSnapshot()
  assert.equal(snap.version, 1)
  assert.equal(snap.stacks.length, 1)
  assert.equal(snap.stacks[0].screens.length, 1)
  const home = snap.stacks[0].screens[0]
  assert.equal(home.componentName, 'lxm.HomeScreen')
  assert.equal(home.componentId, 'Component1')
  assert.equal(home.status, 'active')
  assert.equal(home.enter, null)
  assert.equal(home.kind, 'stack')
  assert.equal(home.options.layout.componentBackgroundColor, '#101010')

  const resolved = await promise
  assert.equal(resolved, 'Component1')
  assert.deepEqual(events.appear, ['Component1'])
  assert.equal(events.appearEvents[0].componentName, 'lxm.HomeScreen')
  assert.equal(events.appearEvents[0].componentType, 'Component')
  assert.equal(events.completed.at(-1).commandName, 'setRoot')
  assert.ok(events.commands.some((c) => c.name === 'setRoot'))
  core.destroy()
})

test('push keeps the covered screen mounted, does not emit disappear for it, and appears the new screen after the transition', async () => {
  const core = createCore()
  const events = track(core)
  const homeId = await rootWithHome(core)
  const homeBefore = core.getSnapshot().stacks[0].screens[0]

  const pushPromise = core.push(homeId, {
    component: { name: 'lxm.PlayDetailScreen', passProps: { origin: 'playerbar' }, options: PLAY_DETAIL_OPTIONS },
  })

  // Synchronously after push: both screens are in the stack, the new one is
  // entering, and the covered Home screen is still there and still 'active'.
  const during = core.getSnapshot()
  assert.equal(during.stacks[0].screens.length, 2)
  const [homeDuring, playDuring] = during.stacks[0].screens
  assert.equal(homeDuring.componentId, homeId)
  assert.equal(homeDuring, homeBefore, 'covered screen instance is kept')
  assert.equal(homeDuring.status, 'active')
  assert.equal(playDuring.componentName, 'lxm.PlayDetailScreen')
  assert.equal(playDuring.componentId, 'Component2')
  assert.equal(playDuring.status, 'entering')
  assert.equal(playDuring.passProps.origin, 'playerbar')
  assert.equal(playDuring.enter.fromTransform, 'translate3d(0px, 800px, 0px)')
  assert.equal(playDuring.enter.toTransform, 'translate3d(0px, 0px, 0px)')
  assert.equal(playDuring.enter.duration, 8)
  assert.deepEqual(events.disappear, [], 'covered stack screens must not receive componentDidDisappear on push')
  assert.deepEqual(events.appear, [homeId], 'new screen has not appeared before the transition finished')

  const pushedId = await pushPromise
  assert.equal(pushedId, 'Component2')
  const after = core.getSnapshot()
  assert.equal(after.stacks[0].screens.length, 2)
  assert.equal(after.stacks[0].screens[1].status, 'active')
  assert.deepEqual(events.appear, [homeId, 'Component2'])
  assert.deepEqual(events.willAppear, [homeId, 'Component2'])
  assert.equal(events.completed.at(-1).commandName, 'push')
  assert.deepEqual(events.disappear, [])

  // The covered Home screen is still first in the stack; the new screen is the foreground.
  assert.equal(core.getForegroundScreenId(), 'Component2')
  assert.equal(core.getTopStackScreen().componentId, 'Component2')
  assert.equal(core.canPop(), true)
  core.destroy()
})

test('pop animates the top screen out, removes it only after the transition, fires screenPopped + disappear, and appears the revealed screen', async () => {
  const core = createCore()
  const events = track(core)
  const homeId = await rootWithHome(core)
  const playId = await core.push(homeId, { component: { name: 'lxm.PlayDetailScreen', options: PLAY_DETAIL_OPTIONS } })
  events.appear.length = 0
  events.disappear.length = 0
  events.popped.length = 0
  events.completed.length = 0

  const popPromise = core.pop(playId)
  const during = core.getSnapshot()
  assert.equal(during.stacks[0].screens.length, 2, 'exiting screen stays attached during the pop transition')
  assert.equal(during.stacks[0].screens[1].status, 'exiting')
  assert.equal(during.stacks[0].screens[1].exit.fromTransform, 'translate3d(0px, 0px, 0px)')
  assert.equal(during.stacks[0].screens[1].exit.toTransform, 'translate3d(0px, 800px, 0px)')
  assert.equal(during.stacks[0].screens[1].exit.duration, 8)
  assert.deepEqual(events.popped, [], 'screenPopped fires after the exit transition')
  assert.deepEqual(events.disappear, [])

  const result = await popPromise
  assert.equal(result, homeId, 'pop resolves with the revealed screen')
  const after = core.getSnapshot()
  assert.equal(after.stacks[0].screens.length, 1)
  assert.equal(after.stacks[0].screens[0].componentId, homeId)
  assert.deepEqual(events.popped, [playId])
  assert.deepEqual(events.disappear, [playId])
  assert.deepEqual(events.appear, [homeId], 'revealed screen receives componentDidAppear')
  assert.equal(events.completed.at(-1).commandName, 'pop')
  assert.equal(core.getForegroundScreenId(), homeId)
  assert.equal(core.canPop(), false)
  core.destroy()
})

test('double pop while the exit transition is running only removes the screen once', async () => {
  const core = createCore()
  const events = track(core)
  const homeId = await rootWithHome(core)
  const playId = await core.push(homeId, { component: { name: 'PlayDetail', options: PLAY_DETAIL_OPTIONS } })
  events.popped.length = 0
  events.appear.length = 0

  const first = core.pop(playId)
  const second = core.pop(playId)
  const third = core.pop(playId)
  assert.equal(await first, homeId)
  assert.equal(await second, playId)
  assert.equal(await third, playId)
  await sleep(30)
  assert.equal(core.getSnapshot().stacks[0].screens.length, 1)
  assert.deepEqual(events.popped, [playId], 'screenPopped emitted exactly once')
  assert.deepEqual(events.appear, [homeId], 'revealed screen appeared exactly once')
  core.destroy()
})

test('popToRoot pops every screen above the root (top-down screenPopped) and popTo stops at the target', async () => {
  const core = createCore()
  const events = track(core)
  const homeId = await rootWithHome(core)
  const songlistId = await core.push(homeId, { component: { name: 'SonglistDetail', options: SONGLIST_OPTIONS } })
  const commentId = await core.push(songlistId, { component: { name: 'Comment', options: COMMENT_OPTIONS } })
  assert.deepEqual(ids(core.getSnapshot()), [homeId, songlistId, commentId])
  events.popped.length = 0
  events.appear.length = 0
  events.disappear.length = 0

  const result = await core.popToRoot(commentId)
  assert.equal(result, homeId)
  assert.deepEqual(ids(core.getSnapshot()), [homeId])
  assert.deepEqual(events.popped, [commentId, songlistId], 'screenPopped is emitted top-down for each removed screen')
  assert.deepEqual(events.disappear, [commentId, songlistId])
  assert.deepEqual(events.appear, [homeId])
  assert.equal(events.completed.at(-1).commandName, 'popToRoot')

  // popToRoot on the root is a no-op.
  events.popped.length = 0
  assert.equal(await core.popToRoot(homeId), homeId)
  assert.deepEqual(events.popped, [])
  assert.deepEqual(ids(core.getSnapshot()), [homeId])

  // popTo keeps the target and removes everything above it.
  const a = await core.push(homeId, { component: { name: 'A', options: SONGLIST_OPTIONS } })
  const b = await core.push(a, { component: { name: 'B', options: COMMENT_OPTIONS } })
  const c = await core.push(b, { component: { name: 'C', options: COMMENT_OPTIONS } })
  events.popped.length = 0
  events.appear.length = 0
  const popToResult = await core.popTo(b)
  assert.equal(popToResult, b)
  assert.deepEqual(ids(core.getSnapshot()), [homeId, a, b])
  assert.deepEqual(events.popped, [c])
  assert.deepEqual(events.appear, [b])
  // popTo on the current top is a no-op.
  assert.equal(await core.popTo(b), b)
  assert.deepEqual(ids(core.getSnapshot()), [homeId, a, b])
  core.destroy()
})

test('popToRoot animates the top screen with its own pop animation', async () => {
  const core = createCore()
  const homeId = await rootWithHome(core)
  const songlistId = await core.push(homeId, { component: { name: 'SonglistDetail', options: SONGLIST_OPTIONS } })
  const commentId = await core.push(songlistId, { component: { name: 'Comment', options: COMMENT_OPTIONS } })
  const promise = core.popToRoot(commentId)
  const during = core.getSnapshot()
  assert.equal(during.stacks[0].screens.length, 3)
  assert.equal(during.stacks[0].screens[2].status, 'exiting')
  assert.equal(during.stacks[0].screens[2].exit.toTransform, 'translate3d(400px, 0px, 0px)')
  await promise
  assert.deepEqual(ids(core.getSnapshot()), [homeId])
  core.destroy()
})

// ---------------------------------------------------------------------------
// Component listeners
// ---------------------------------------------------------------------------

test('registerComponentListener receives per-component appear / disappear / screenPopped events', async () => {
  const core = createCore()
  const homeId = await rootWithHome(core)
  const homeCalls = []
  const homeSub = core.registerComponentListener({
    componentDidAppear: (e) => homeCalls.push(['appear', e.componentId, e.componentName]),
    componentDidDisappear: (e) => homeCalls.push(['disappear', e.componentId]),
    screenPopped: (e) => homeCalls.push(['popped', e.componentId]),
  }, homeId)

  const playId = await core.push(homeId, { component: { name: 'PlayDetail', options: PLAY_DETAIL_OPTIONS } })
  const playCalls = []
  const playSub = core.registerComponentListener({
    componentDidAppear: (e) => playCalls.push(['appear', e.componentId]),
    componentDidDisappear: (e) => playCalls.push(['disappear', e.componentId]),
    screenPopped: (e) => playCalls.push(['popped', e.componentId]),
  }, playId)

  await core.pop(playId)
  assert.deepEqual(playCalls, [['disappear', playId], ['popped', playId]])
  assert.deepEqual(homeCalls, [['appear', homeId, 'Home']], 'Home listener is invoked when PlayDetail is popped and Home is revealed again')
  assert.equal(homeCalls[0][0], 'appear')

  // Listeners for the popped component are cleaned up with it.
  playSub.remove()
  homeSub.remove()
  assert.equal(core.getSnapshot().stacks[0].screens.length, 1)
  core.destroy()
})

test('registerComponentListener validates componentId', () => {
  const core = createCore()
  assert.throws(() => core.registerComponentListener({}, ''), /componentId/)
  assert.throws(() => core.registerComponentListener({}, undefined), /componentId/)
  core.destroy()
})

// ---------------------------------------------------------------------------
// Overlays (PactModal / AlertDialog)
// ---------------------------------------------------------------------------

test('showOverlay / dismissOverlay: overlay stacks above screens, appears after mount, dismiss reveals foreground', async () => {
  const core = createCore()
  const events = track(core)
  const homeId = await rootWithHome(core)
  const playId = await core.push(homeId, { component: { name: 'PlayDetail', options: PLAY_DETAIL_OPTIONS } })
  events.appear.length = 0
  events.disappear.length = 0

  const overlayOptions = {
    layout: { componentBackgroundColor: 'transparent' },
    overlay: { interceptTouchOutside: true },
    statusBar: { drawBehind: true, visible: true, style: 'light', backgroundColor: 'transparent' },
  }
  const overlayPromise = core.showOverlay({
    component: { name: 'lxm.PactModal', options: overlayOptions },
  })
  const during = core.getSnapshot()
  assert.equal(during.overlays.length, 1)
  const overlay = during.overlays[0]
  assert.equal(overlay.componentName, 'lxm.PactModal')
  assert.equal(overlay.kind, 'overlay')
  assert.equal(overlay.status, 'active', 'overlays have no wrapper animation by default')
  assert.equal(overlay.enter, null)
  assert.equal(overlay.options.layout.componentBackgroundColor, 'transparent')
  assert.equal(during.stacks[0].screens.length, 2, 'overlay does not touch the stack')
  assert.equal(core.getForegroundScreenId(), overlay.componentId, 'overlay becomes the foreground screen')

  const overlayId = await overlayPromise
  assert.equal(overlayId, overlay.componentId)
  assert.deepEqual(events.appear, [overlayId])
  assert.equal(events.completed.at(-1).commandName, 'showOverlay')

  // Dismiss: overlay disappears, underlying top stack screen appears again.
  const dismissPromise = core.dismissOverlay(overlayId)
  assert.equal(core.getSnapshot().overlays.length, 1, 'overlay stays attached during dismissal')
  assert.equal(core.getSnapshot().overlays[0].status, 'exiting')
  await dismissPromise
  assert.equal(core.getSnapshot().overlays.length, 0)
  assert.deepEqual(events.disappear, [overlayId])
  assert.deepEqual(events.appear, [overlayId, playId], 'foreground reverts to the top stack screen')
  assert.equal(core.getForegroundScreenId(), playId)
  assert.equal(events.completed.at(-1).commandName, 'dismissOverlay')

  // Dismissing an overlay that is already gone is an idempotent no-op.
  assert.equal(await core.dismissOverlay(overlayId), overlayId)
  assert.equal(await core.dismissOverlay('does-not-exist'), 'does-not-exist')
  core.destroy()
})

test('multiple overlays stack in order; dismissing a lower one dismisses those above it', async () => {
  const core = createCore()
  const homeId = await rootWithHome(core)
  const first = await core.showOverlay({ component: { name: 'OverlayA' } })
  const second = await core.showOverlay({ component: { name: 'OverlayB' } })
  assert.deepEqual(core.getSnapshot().overlays.map((s) => s.componentId), [first, second])
  assert.equal(core.getForegroundScreenId(), second)
  const events = track(core)
  await core.dismissOverlay(first)
  assert.equal(core.getSnapshot().overlays.length, 0)
  assert.deepEqual(events.disappear.sort(), [first, second].sort())
  assert.equal(core.getForegroundScreenId(), homeId)
  core.destroy()
})

test('overlay with an explicit animation reports enter/exit specs and keeps the screen mounted during exit', async () => {
  const core = createCore()
  const homeId = await rootWithHome(core)
  const options = {
    animations: {
      showOverlay: { enter: { alpha: { from: 0, duration: 8 } } },
      dismissOverlay: { exit: { alpha: { to: 0, duration: 8 } } },
    },
  }
  const overlayPromise = core.showOverlay({ component: { name: 'FadeOverlay', options } })
  const during = core.getSnapshot()
  assert.equal(during.overlays[0].status, 'entering')
  assert.equal(during.overlays[0].enter.fromOpacity, 0)
  assert.equal(during.overlays[0].enter.toOpacity, 1)
  const id = await overlayPromise
  assert.equal(core.getSnapshot().overlays[0].status, 'active')
  const dismiss = core.dismissOverlay(id)
  const exiting = core.getSnapshot().overlays[0]
  assert.equal(exiting.status, 'exiting')
  assert.equal(exiting.exit.toOpacity, 0)
  await dismiss
  assert.equal(core.getSnapshot().overlays.length, 0)
  assert.equal(core.getForegroundScreenId(), homeId)
  core.destroy()
})

// ---------------------------------------------------------------------------
// Modals (implemented for RNN parity; not used by the current app screens)
// ---------------------------------------------------------------------------

test('showModal / dismissModal emit modalDismissed and restore the foreground screen', async () => {
  const core = createCore()
  const events = track(core)
  const homeId = await rootWithHome(core)
  events.appear.length = 0

  const m1 = await core.showModal({ component: { name: 'ModalA', passProps: { a: 1 }, options: INSTANT_MODAL_OPTIONS } })
  assert.equal(core.getSnapshot().modals.length, 1)
  assert.equal(core.getSnapshot().modals[0].kind, 'modal')
  assert.equal(core.getSnapshot().modals[0].passProps.a, 1)
  assert.equal(core.getForegroundScreenId(), m1)
  assert.deepEqual(events.appear, [m1])

  const m2 = await core.showModal({ component: { name: 'ModalB', options: INSTANT_MODAL_OPTIONS } })
  assert.deepEqual(core.getSnapshot().modals.map((s) => s.componentId), [m1, m2])
  assert.equal(core.getForegroundScreenId(), m2)

  const dismissPromise = core.dismissModal(m1)
  await dismissPromise
  assert.equal(core.getSnapshot().modals.length, 0)
  // Both modals were dismissed; top-down modalDismissed events with the count.
  assert.deepEqual(events.modalDismissed.map((e) => e.componentId), [m2, m1])
  assert.deepEqual(events.modalDismissed.map((e) => e.modalsDismissed), [2, 2])
  assert.equal(events.modalDismissed[0].componentName, 'ModalB')
  assert.equal(events.completed.at(-1).commandName, 'dismissModal')
  assert.equal(core.getForegroundScreenId(), homeId)
  assert.equal(events.appear.at(-1), homeId, 'underlying screen appears again after the last modal is dismissed')
  core.destroy()
})

test('dismissAllModals and dismissTopModal', async () => {
  const core = createCore()
  const events = track(core)
  const homeId = await rootWithHome(core)
  const m1 = await core.showModal({ component: { name: 'ModalA', options: INSTANT_MODAL_OPTIONS } })
  const m2 = await core.showModal({ component: { name: 'ModalB', options: INSTANT_MODAL_OPTIONS } })

  // dismissTopModal only dismisses the top modal; the one below becomes foreground.
  events.appear.length = 0
  assert.equal(await core.dismissTopModal(), m2)
  assert.deepEqual(core.getSnapshot().modals.map((s) => s.componentId), [m1])
  assert.deepEqual(events.modalDismissed.map((e) => [e.componentId, e.modalsDismissed]), [[m2, 1]])
  assert.deepEqual(events.appear, [m1])
  assert.equal(core.getForegroundScreenId(), m1)

  const m3 = await core.showModal({ component: { name: 'ModalC', options: INSTANT_MODAL_OPTIONS } })
  assert.deepEqual(core.getSnapshot().modals.map((s) => s.componentId), [m1, m3])
  events.modalDismissed.length = 0
  const result = await core.dismissAllModals()
  // Resolves with the top-most dismissed modal's componentId (not used by src).
  assert.equal(result, m3)
  assert.equal(core.getSnapshot().modals.length, 0)
  assert.deepEqual(events.modalDismissed.map((e) => [e.componentId, e.modalsDismissed]), [[m3, 2], [m1, 2]])
  assert.equal(core.getForegroundScreenId(), homeId)
  assert.equal(await core.dismissAllModals(), '')
  assert.equal(await core.dismissTopModal(), null)
  core.destroy()
})

test('showModal slides up / dismissModal slides down by default', async () => {
  const core = createCore({ appearDelayBufferMs: 0, exitDelayBufferMs: 0 })
  const homeId = await rootWithHome(core)
  const options = { animations: { showModal: { enter: { translationY: { from: 600, to: 0, duration: 5 } } }, dismissModal: { exit: { translationY: { from: 0, to: 600, duration: 5 } } } } }
  const modalPromise = core.showModal({ component: { name: 'ModalA', options } })
  const during = core.getSnapshot()
  assert.equal(during.modals[0].status, 'entering')
  assert.equal(during.modals[0].enter.fromTransform, 'translate3d(0px, 600px, 0px)')
  const modalId = await modalPromise
  assert.equal(core.getSnapshot().modals[0].status, 'active')
  const dismiss = core.dismissModal(modalId)
  const exiting = core.getSnapshot().modals[0]
  assert.equal(exiting.status, 'exiting')
  assert.equal(exiting.exit.toTransform, 'translate3d(0px, 600px, 0px)')
  await dismiss
  assert.equal(core.getSnapshot().modals.length, 0)
  assert.equal(core.getForegroundScreenId(), homeId)
  core.destroy()
})

// ---------------------------------------------------------------------------
// Options / props / defaults
// ---------------------------------------------------------------------------

test('setDefaultOptions applies to new screens; screen options override defaults; mergeOptions updates a mounted screen', async () => {
  const core = createCore()
  core.setDefaultOptions({
    layout: { componentBackgroundColor: '#000000' },
    topBar: { visible: false },
    statusBar: { visible: true, style: 'light' },
  })
  const homeId = await rootWithHome(core)
  const snapHome = core.getSnapshot().stacks[0].screens[0]
  assert.equal(snapHome.options.layout.componentBackgroundColor, '#101010', 'screen option wins over default')
  assert.equal(snapHome.options.topBar.visible, false)
  assert.equal(snapHome.options.topBar.height, 0)

  const playId = await core.push(homeId, { component: { name: 'PlayDetail', options: { layout: { componentBackgroundColor: '#111111' } } } })
  let play = core.getSnapshot().stacks[0].screens[1]
  assert.equal(play.options.layout.componentBackgroundColor, '#111111')
  assert.equal(play.options.topBar.visible, false, 'default option inherited')

  core.mergeOptions(playId, { layout: { componentBackgroundColor: '#222222' }, statusBar: { style: 'dark' } })
  play = core.getSnapshot().stacks[0].screens[1]
  assert.equal(play.options.layout.componentBackgroundColor, '#222222')
  assert.equal(play.options.statusBar.style, 'dark')
  assert.equal(play.options.statusBar.visible, true, 'existing nested options are kept')
  assert.equal(core.getSnapshot().stacks[0].screens.length, 2, 'mergeOptions does not remount or reorder screens')

  // Unknown component: warn + ignore, no throw.
  core.mergeOptions('missing-id', { layout: { componentBackgroundColor: '#fff' } })
  core.destroy()
})

test('updateProps merges passProps in place, invokes the callback after commit and completes the command', async () => {
  const core = createCore()
  const events = track(core)
  const homeId = await rootWithHome(core)
  const playId = await core.push(homeId, { component: { name: 'PlayDetail', passProps: { a: 1, keep: true } } })
  let callbackCalled = false
  const promise = core.updateProps(playId, { a: 2, b: 3 }, () => { callbackCalled = true })
  const during = core.getSnapshot().stacks[0].screens[1]
  assert.deepEqual(during.passProps, { a: 2, keep: true, b: 3 })
  assert.equal(callbackCalled, false, 'callback runs after the renderer committed')
  await promise
  assert.equal(callbackCalled, true)
  assert.equal(events.completed.at(-1).commandName, 'updateProps')
  core.destroy()
})

// ---------------------------------------------------------------------------
// setRoot replacement / invalid commands
// ---------------------------------------------------------------------------

test('a second setRoot replaces the previous tree and reports the old screens as popped', async () => {
  const core = createCore()
  const events = track(core)
  const homeId = await rootWithHome(core)
  const playId = await core.push(homeId, { component: { name: 'PlayDetail', options: PLAY_DETAIL_OPTIONS } })
  events.popped.length = 0
  events.appear.length = 0

  const newHomeId = await core.setRoot({
    root: { stack: { children: [{ component: { name: 'Home', options: HOME_OPTIONS } }] } },
  })
  assert.notEqual(newHomeId, homeId)
  assert.equal(newHomeId, 'Component3')
  const snap = core.getSnapshot()
  assert.equal(snap.stacks.length, 1)
  assert.deepEqual(ids(snap), [newHomeId])
  assert.deepEqual(events.popped.sort(), [homeId, playId].sort())
  assert.deepEqual(events.appear, [newHomeId])
  core.destroy()
})

test('invalid commands fail gracefully (push rejects; pop/popTo/popToRoot warn and resolve)', async () => {
  const core = createCore()
  const homeId = await rootWithHome(core)
  await assert.rejects(() => core.push('no-such-component', { component: { name: 'X' } }), /not found in any stack/)
  await assert.rejects(() => core.push(homeId, {}), /component\.name is required/)
  await assert.rejects(() => core.showOverlay({}), /component\.name is required/)
  await assert.rejects(() => core.showModal({}), /component\.name is required/)
  assert.equal(await core.pop('no-such-component'), 'no-such-component')
  assert.equal(await core.popTo('no-such-component'), 'no-such-component')
  assert.equal(await core.popToRoot('no-such-component'), 'no-such-component')
  assert.equal(await core.dismissModal('no-such-modal'), 'no-such-modal')
  assert.equal(await core.dismissOverlay('no-such-overlay'), 'no-such-overlay')
  assert.deepEqual(ids(core.getSnapshot()), [homeId])
  assert.equal(await core.popTop(), null, 'nothing to pop on the root screen')
  core.destroy()
})

test('pop on an overlay/modal componentId routes to dismissOverlay/dismissModal', async () => {
  const core = createCore()
  const homeId = await rootWithHome(core)
  const overlayId = await core.showOverlay({ component: { name: 'AlertDialog' } })
  const popResult = await core.pop(overlayId)
  assert.equal(popResult, overlayId)
  assert.equal(core.getSnapshot().overlays.length, 0)
  assert.equal(core.getSnapshot().stacks[0].screens[0].componentId, homeId)
  core.destroy()
})

// ---------------------------------------------------------------------------
// appLaunched / constants
// ---------------------------------------------------------------------------

test('appLaunched is emitted once; listeners registered afterwards can still observe launched state', () => {
  const core = createCore()
  let calls = 0
  core.on('appLaunched', () => { calls++ })
  core.emitAppLaunched()
  core.emitAppLaunched()
  assert.equal(calls, 1)
  assert.equal(core.isAppLaunched(), true)
  core.destroy()
})

test('navigation constants expose the RNN shape', () => {
  assert.deepEqual(Object.keys(NAVIGATION_CONSTANTS).sort(), ['backButtonId', 'bottomTabsHeight', 'statusBarHeight', 'topBarHeight'])
  assert.equal(typeof NAVIGATION_CONSTANTS.statusBarHeight, 'number')
})

// ---------------------------------------------------------------------------
// BackDispatcher (BackHandler patch + UWP goBack ordering)
// ---------------------------------------------------------------------------

test('BackDispatcher dispatches LIFO and stops at the first handler that returns true', () => {
  const dispatcher = new BackDispatcher()
  const calls = []
  const home = dispatcher.add(() => { calls.push('home'); return false })
  const alert = dispatcher.add(() => { calls.push('alert'); return true })
  assert.equal(dispatcher.size(), 2)
  assert.equal(dispatcher.dispatch(), true)
  assert.deepEqual(calls, ['alert'], 'Home handler is not called when the alert consumes back')

  alert.remove()
  alert.remove() // idempotent
  calls.length = 0
  assert.equal(dispatcher.size(), 1)
  assert.equal(dispatcher.dispatch(), false)
  assert.deepEqual(calls, ['home'])

  home.remove()
  assert.equal(dispatcher.size(), 0)
  assert.equal(dispatcher.dispatch(), false)
})

test('BackDispatcher treats a throwing handler as not handled and continues with older handlers', () => {
  const dispatcher = new BackDispatcher()
  const originalError = console.error
  console.error = () => {}
  try {
    const calls = []
    dispatcher.add(() => { calls.push('home'); return false })
    dispatcher.add(() => { calls.push('broken'); throw new Error('boom') })
    assert.equal(dispatcher.dispatch(), false)
    assert.deepEqual(calls, ['broken', 'home'])
  } finally {
    console.error = originalError
  }
})

test('BackDispatcher handles AlertDialog-over-PlayDetail then PlayDetail pop then Home parent navigation', async () => {
  // Simulates the real ordering with Home's handler registered first and the
  // AlertDialog handler registered later (when the overlay mounts).
  const core = createCore()
  const dispatcher = new BackDispatcher()
  let navActiveId = 'home-root'
  const homeHandler = () => {
    // Mirrors src/screens/Home/index.tsx handleBack: only acts when Home is the
    // only registered component and there is a parent page to go to.
    const count = core.getComponentIds().length
    if (count !== 1) return false
    if (navActiveId === 'home-root') return false
    navActiveId = 'home-root'
    return true
  }
  dispatcher.add(homeHandler)
  const homeId = await rootWithHome(core)
  const playId = await core.push(homeId, { component: { name: 'PlayDetail', options: PLAY_DETAIL_OPTIONS } })
  const commentId = await core.push(playId, { component: { name: 'Comment', options: COMMENT_OPTIONS } })

  // 1. Back with Comment on top: Home handler declines (stack has 3 components).
  assert.equal(dispatcher.dispatch(), false)
  assert.equal(core.getSnapshot().stacks[0].screens.length, 3)

  // 2. An AlertDialog overlay appears and registers its own BackHandler.
  const alertId = await core.showOverlay({ component: { name: 'AlertDialog', passProps: { token: 't1' } } })
  let alertClosed = false
  const alertSub = dispatcher.add(() => { alertClosed = true; void core.dismissOverlay(alertId); return true })
  assert.equal(dispatcher.dispatch(), true)
  assert.equal(alertClosed, true)
  await sleep(40)
  assert.equal(core.getSnapshot().overlays.length, 0)
  alertSub.remove()

  // 3. Back on Comment: no overlay, Home declines -> caller pops Comment.
  assert.equal(dispatcher.dispatch(), false)
  await core.popTop()
  assert.deepEqual(ids(core.getSnapshot()), [homeId, playId])

  // 4. Back on PlayDetail: Home declines -> caller pops PlayDetail.
  assert.equal(dispatcher.dispatch(), false)
  await core.popTop()
  assert.deepEqual(ids(core.getSnapshot()), [homeId])

  // 5. Back on Home root page: Home declines, nothing to pop -> shell exits.
  assert.equal(dispatcher.dispatch(), false)
  assert.equal(core.canPop(), false)
  assert.equal(navActiveId, 'home-root')
  core.destroy()
})

// ---------------------------------------------------------------------------
// ComponentRegistry
// ---------------------------------------------------------------------------

test('ComponentRegistry resolves providers lazily and caches the component identity', () => {
  const registry = new ComponentRegistry()
  let calls = 0
  const Home = () => null
  registry.register('lxm.HomeScreen', () => { calls++; return Home })
  assert.equal(registry.has('lxm.HomeScreen'), true)
  assert.equal(registry.has('nope'), false)
  assert.equal(registry.resolve('lxm.HomeScreen'), Home)
  assert.equal(registry.resolve('lxm.HomeScreen'), Home)
  assert.equal(calls, 1, 'provider invoked only once')
  assert.equal(registry.resolve('nope'), null)
  assert.deepEqual(registry.names(), ['lxm.HomeScreen'])
})

test('ComponentRegistry tolerates module objects, class components and directly registered components', () => {
  const registry = new ComponentRegistry()
  const Comp = () => null
  registry.register('Module', () => ({ default: Comp }))
  assert.equal(registry.resolve('Module'), Comp)

  class ClassComp { render() { return null } }
  registry.register('Class', ClassComp)
  assert.equal(registry.resolve('Class'), ClassComp)

  registry.register('Direct', Comp)
  assert.equal(registry.resolve('Direct'), Comp)

  registry.clear()
  assert.equal(registry.resolve('Direct'), null)
})

test('ComponentRegistry rejects non-function providers', () => {
  const registry = new ComponentRegistry()
  assert.throws(() => registry.register('Bad', null), /must be a function/)
})

// ---------------------------------------------------------------------------
// Transition races (audit S-17)
// ---------------------------------------------------------------------------

test('push then immediate pop: the exiting screen never emits componentDidAppear (audit S-17)', async () => {
  const core = createCore()
  const events = track(core)
  try {
    const homeId = await rootWithHome(core)
    // Push a screen, then immediately pop it while its enter animation/timer is
    // still pending.
    const pushPromise = core.push(homeId, { component: { name: 'PlayDetail', options: PLAY_DETAIL_OPTIONS } })
    const popPromise = core.popTop()
    const pushedId = await pushPromise
    const revealed = await popPromise
    await sleep(40)
    assert.equal(revealed, homeId, 'pop resolves the revealed screen')
    assert.equal(events.appear.filter((id) => id === pushedId).length, 0, 'the exiting screen must not emit appear')
    assert.equal(events.appear.filter((id) => id === homeId).length, 2, 'Home appears again when revealed')
    assert.ok(events.popped.includes(pushedId), 'the screen was popped')
    assert.deepEqual(ids(core.getSnapshot()), [homeId])
    assert.equal(core.getSnapshot().stacks[0].screens.length, 1)
  } finally {
    core.destroy()
  }
})

test('a screen pushed while a pop exit animation is running survives the pop timer (audit S-17)', async () => {
  const SLOW_POP_OPTIONS = {
    layout: { componentBackgroundColor: '#101010' },
    animations: {
      push: { content: { enter: { translationX: { from: 400, to: 0, duration: 8 } } } },
      pop: { content: { exit: { translationX: { from: 0, to: 400, duration: 60 } } } },
    },
  }
  const core = createCore()
  const events = track(core)
  try {
    const homeId = await rootWithHome(core)
    const aId = await core.push(homeId, { component: { name: 'PlayDetail', options: SLOW_POP_OPTIONS } })
    await sleep(20)
    // Start popping A (60ms exit animation)...
    const popPromise = core.popTop()
    await sleep(15)
    // ...then push B from another entry point while A is still animating out.
    const pushBPromise = core.push(homeId, { component: { name: 'Comment', options: COMMENT_OPTIONS } })
    const bId = await pushBPromise
    const popResult = await popPromise
    await sleep(60)
    assert.equal(popResult, bId, 'pop resolves the screen now on top')
    // B must still be on the stack (the old timer spliced from the top and removed it).
    assert.deepEqual(ids(core.getSnapshot()), [homeId, bId])
    assert.equal(events.popped.filter((id) => id === aId).length, 1, 'A was popped exactly once')
    assert.equal(events.popped.includes(bId), false, 'B was not removed by the pending pop timer')
    assert.equal(events.appear.filter((id) => id === bId).length, 1, 'B emits appear once (its own enter)')
    assert.equal(events.appear.filter((id) => id === aId).length, 1, 'A appeared once when it was pushed, not again on exit')
    // B is a normal active screen afterwards.
    const bScreen = core.getSnapshot().stacks[0].screens.find((s) => s.componentId === bId)
    assert.equal(bScreen.status, 'active')
    // Popping B afterwards works normally.
    assert.equal(await core.popTop(), homeId)
    await sleep(20)
    assert.deepEqual(ids(core.getSnapshot()), [homeId])
  } finally {
    core.destroy()
  }
})

// ---------------------------------------------------------------------------
// Back message trust + Escape handling (audit S-18 / S-24)
// ---------------------------------------------------------------------------

test('back messages from iframes / other windows / foreign origins are rejected (audit S-18)', () => {
  const win = { location: { origin: 'ms-appx-web://microsoft.example' } }
  // Same-window message: accepted (real app origin or opaque "null" origin).
  assert.equal(isTrustedBackMessage({ source: win, origin: 'ms-appx-web://microsoft.example' }, win), true)
  assert.equal(isTrustedBackMessage({ source: win, origin: 'null' }, win), true)
  assert.equal(isTrustedBackMessage({ source: win, origin: '' }, win), true)
  // An iframe's contentWindow is a different object even for same-origin frames.
  assert.equal(isTrustedBackMessage({ source: {}, origin: 'ms-appx-web://microsoft.example' }, win), false)
  assert.equal(isTrustedBackMessage({ source: null, origin: 'ms-appx-web://microsoft.example' }, win), false)
  assert.equal(isTrustedBackMessage({ source: undefined, origin: 'ms-appx-web://microsoft.example' }, win), false)
  // Same source object but a foreign origin is still rejected.
  assert.equal(isTrustedBackMessage({ source: win, origin: 'https://evil.example' }, win), false)
  assert.equal(isTrustedBackMessage(null, win), false)
  assert.equal(isTrustedBackMessage({ source: win, origin: 'null' }, null), false)
  // Only the documented back payload shapes are recognised.
  for (const data of ['back', 'zygote:back', 'goBack', { type: 'back' }, { type: 'zygote:back' }, { type: 'zygote:nav', action: 'back' }, { type: 'zygote:nav', action: 'goBack' }]) {
    assert.equal(isBackMessage(data), true, JSON.stringify(data))
  }
  for (const data of [null, undefined, '', 'other', { type: 'other' }, { type: 'zygote:nav', action: 'push' }, 42]) {
    assert.equal(isBackMessage(data), false, JSON.stringify(data))
  }
})

test('Escape: BackHandler listeners get first refusal; the root page leaves Escape un-prevented (audit S-24)', () => {
  const key = (extra = {}) => ({
    key: 'Escape',
    keyCode: 27,
    defaultPrevented: false,
    prevented: 0,
    preventDefault() { this.prevented++ },
    ...extra,
  })
  const state = { dispatched: 0, goBacks: 0, handlerResult: false, layer: false }
  const ctx = () => ({
    dispatchBackHandler: () => { state.dispatched++; return state.handlerResult },
    hasNavLayer: () => state.layer,
    goBackWithoutDispatch: () => { state.goBacks++ },
  })
  const reset = () => { state.dispatched = 0; state.goBacks = 0 }

  // 1) Root page: Home's listener is registered but declines, no nav layer.
  //    Escape must NOT be preventDefault-ed and goBack is not called.
  let event = key()
  assert.equal(handleEscapeKey(event, ctx()), false)
  assert.equal(event.prevented, 0, 'root Escape reaches the host WebView')
  assert.equal(state.dispatched, 1)
  assert.equal(state.goBacks, 0)

  // 2) Drawer open / Home sub-page: a BackHandler listener consumes the press.
  //    preventDefault happens; the listener ran exactly once and no pop is issued.
  reset()
  state.handlerResult = true
  event = key()
  assert.equal(handleEscapeKey(event, ctx()), true)
  assert.equal(event.prevented, 1)
  assert.equal(state.dispatched, 1)
  assert.equal(state.goBacks, 0)

  // 3) Modal / overlay / stack pop: listeners decline, the nav layer handles it.
  //    preventDefault + goBack WITHOUT dispatching BackHandler listeners again.
  reset()
  state.handlerResult = false
  state.layer = true
  event = key()
  assert.equal(handleEscapeKey(event, ctx()), true)
  assert.equal(event.prevented, 1)
  assert.equal(state.dispatched, 1, 'listeners are dispatched at most once per key press')
  assert.equal(state.goBacks, 1)

  // 4) Legacy keyCode-only events (EdgeHTML "Esc") are recognised.
  reset()
  state.layer = false
  event = key({ key: 'Esc', keyCode: 27 })
  assert.equal(handleEscapeKey(event, ctx()), false)
  assert.equal(event.prevented, 0)

  // 5) Other keys and already-prevented events are ignored completely.
  reset()
  event = key({ key: 'Enter', keyCode: 13 })
  assert.equal(handleEscapeKey(event, ctx()), false)
  assert.equal(state.dispatched, 0)
  assert.equal(event.prevented, 0)
  event = key({ defaultPrevented: true })
  assert.equal(handleEscapeKey(event, ctx()), false)
  assert.equal(event.prevented, 0)
  assert.equal(state.dispatched, 0)
})
