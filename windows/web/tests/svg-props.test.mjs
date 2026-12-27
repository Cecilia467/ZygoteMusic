// react-native-svg prop translation tests (audit S-26).
//
// Run with:
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test windows/web/tests

import test from 'node:test'
import assert from 'node:assert/strict'

import { toDomSvgProps } from '../shims/ui/svg-props.ts'

test('SVG icons keep data-testid / id / role / aria-hidden from RN props (audit S-26)', () => {
  const dom = toDomSvgProps({
    testID: 'play-btn',
    nativeID: 'icon-play',
    accessible: false,
    accessibilityRole: 'image',
    accessibilityLabel: 'Play',
    strokeWidth: 2,
    fill: 'none',
    stroke: 'currentColor',
  })
  assert.equal(dom['data-testid'], 'play-btn', 'testID -> data-testid')
  assert.equal(dom.id, 'icon-play', 'nativeID -> id')
  assert.equal(dom['aria-hidden'], 'true', 'accessible={false} -> aria-hidden')
  assert.equal(dom.role, 'img', 'accessibilityRole="image" -> role="img"')
  assert.equal(dom['aria-label'], 'Play', 'accessibilityLabel -> aria-label')
  assert.equal(dom.strokeWidth, 2)
  assert.equal(dom.fill, 'none')
  assert.equal(dom.stroke, 'currentColor')
  // No raw RN prop names leak onto the DOM node.
  for (const key of ['testID', 'nativeID', 'accessible', 'accessibilityRole', 'accessibilityLabel']) {
    assert.equal(Object.prototype.hasOwnProperty.call(dom, key), false, key + ' must be translated, not forwarded')
  }
})

test('accessible={true} does not hide the icon; non-image roles map directly', () => {
  const dom = toDomSvgProps({ accessible: true, accessibilityRole: 'button', testID: 'btn' })
  assert.equal(dom['aria-hidden'], undefined)
  assert.equal(dom.role, 'button')
  assert.equal(dom['data-testid'], 'btn')
  // A non-string role is dropped rather than forwarded.
  assert.equal(toDomSvgProps({ accessibilityRole: 42 }).role, undefined)
  // A testID of 0 / empty string is still forwarded (only undefined is skipped).
  assert.equal(toDomSvgProps({ testID: '' })['data-testid'], '')
})

test('genuinely RN-only props are still filtered, events/styles/aliases still translate', () => {
  const onClick = () => {}
  const dom = toDomSvgProps({
    accessibilityState: { disabled: true },
    accessibilityHint: 'hint',
    importantForAccessibility: 'yes',
    accessibilityElementsHidden: true,
    accessibilityIgnoresInvertColors: true,
    onPressIn: () => {},
    onPressOut: () => {},
    onLongPress: () => {},
    delayLongPress: 300,
    hitSlop: 8,
    disabled: true,
    focusable: false,
    children: 'not-an-attribute',
    onPress: onClick,
    style: { opacity: 0.5 },
    pointerEvents: 'none',
    class: 'icon',
    for: 'x',
    xlinkHref: '#a',
    'xlink:href': '#b',
    href: '#c',
    color: 'red',
    viewBox: '0 0 24 24',
    d: 'M0 0',
  })
  for (const key of ['accessibilityState', 'accessibilityHint', 'importantForAccessibility', 'accessibilityElementsHidden', 'accessibilityIgnoresInvertColors', 'onPressIn', 'onPressOut', 'onLongPress', 'delayLongPress', 'hitSlop', 'disabled', 'focusable', 'children', 'onPress', 'pointerEvents']) {
    assert.equal(Object.prototype.hasOwnProperty.call(dom, key), false, key + ' must not be forwarded')
  }
  assert.equal(dom.onClick, onClick, 'onPress -> onClick')
  assert.deepEqual(dom.style, { opacity: 0.5, pointerEvents: 'none' })
  assert.equal(dom.className, 'icon')
  assert.equal(dom.htmlFor, 'x')
  assert.equal(dom.xlinkHref, '#b', 'the later xlink:href alias wins over xlinkHref')
  assert.equal(dom.href, '#c')
  assert.equal(dom.color, 'red')
  assert.equal(dom.viewBox, '0 0 24 24')
  assert.equal(dom.d, 'M0 0')
  // Undefined values are skipped entirely.
  assert.deepEqual(toDomSvgProps({ testID: undefined, d: 'M1 1' }), { d: 'M1 1' })
})
