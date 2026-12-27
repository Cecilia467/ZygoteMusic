import useWindowSize from './useWindowSize'
import { isWideLayout } from '../layoutMode'

/** True on tablets / desktop windows where the wide layout is active. */
export default () => {
  const windowSize = useWindowSize()

  return isWideLayout(windowSize.width, windowSize.height)
}
