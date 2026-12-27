const fs = require('node:fs')
const path = require('node:path')

const root = path.dirname(require.resolve('react-native-navigation/package.json'))
const source = path.join(root, 'android/src/main/java/com/reactnativenavigation')
const patches = {
  'react/NavigationTurboModule.kt': [
    ['getStatusBarHeight(currentActivity)', 'getStatusBarHeight(getCurrentActivity())'],
    ['val activity = currentActivity\n', 'val activity = getCurrentActivity()\n'],
    ['return currentActivity as', 'return getCurrentActivity() as'],
  ],
  'react/modal/ModalViewManager.kt': [
    ['themedContext?.currentActivity?.let', 'getThemedContext()?.currentActivity?.let'],
  ],
  'utils/Context.kt': [
    ['(applicationContext as ReactApplication).reactNativeHost.useDeveloperSupport', '(applicationContext as ReactApplication).reactHost?.devSupportManager?.devSupportEnabled == true'],
  ],
  'views/element/TransitionAnimatorCreator.kt': [
    ['import com.facebook.react.uimanager.ViewGroupManager\n', ''],
    ['.sortedBy { getZIndex(it.view) }', '.sortedWith(compareBy({ it.view.z }, { it.view.getTag(R.id.original_index_in_parent) as Int }))'],
    ['            sortBy { getZIndex(it.view) }\n', ''],
    ['            view.setTag(R.id.original_z_index, getZIndex(view))\n', ''],
    ['    private fun getZIndex(view: View) = ViewGroupManager.getViewZIndex(view)\n            ?: ViewTags.get(view, R.id.original_z_index)\n            ?: 0\n\n', ''],
  ],
  'views/element/animators/ReactImageMatrixAnimator.kt': [
    ['hierarchy.actualImageScaleType = InterpolatingScaleType(', 'hierarchy.setActualImageScaleType(InterpolatingScaleType('],
    ['PointF(to.width / 2f, to.height / 2f)\n            )\n', 'PointF(to.width / 2f, to.height / 2f)\n            ))\n'],
  ],
  'viewcontrollers/stack/StackController.java': [
    [
      '        if (!peek().equals(toRemove)) getView().removeView(toRemove.getView());\n',
      '        // Keep the previous screen attached beneath the top screen so transparent\n' +
      '        // screens (the player) reveal the real previous page while dragging.\n' +
      '        // Popped screens are still detached by ViewController.destroy().\n',
    ],
  ],
}

const { version } = require(path.join(root, 'package.json'))
if (version !== '8.9.0') throw new Error(`Review Android navigation patches for RNN ${version}`)

for (const [name, replacements] of Object.entries(patches)) {
  const filename = path.join(source, name)
  const original = fs.readFileSync(filename, 'utf8')
  let updated = original.replace(/\r\n/g, '\n')
  for (const [before, after] of replacements) {
    if (updated.includes(before)) updated = updated.replace(before, after)
    else if (after && !updated.includes(after)) throw new Error(`Navigation patch context changed in ${name}`)
  }
  if (updated !== original) fs.writeFileSync(filename, updated)
}
