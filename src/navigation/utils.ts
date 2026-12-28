import { Navigation } from 'react-native-navigation'
import {
  PACT_MODAL,
} from './screenNames'

const reportCommandError = (command: string, err: any) => {
  console.warn(`Navigation.${command} failed`, err)
}

const pendingPops = new Set<string>()
const popOnce = async(compId: string, command: 'pop' | 'popToRoot' | 'popTo') => {
  // 手势可能在同一页面连续触发两次；第二次 pop 要么报错要么把更底层页面弹掉。
  if (pendingPops.has(compId)) return
  pendingPops.add(compId)
  try {
    await Navigation[command](compId)
  } catch (err) {
    reportCommandError(command, err)
  } finally {
    pendingPops.delete(compId)
  }
}

export const dismissOverlay = async(compId: string) => {
  try {
    await Navigation.dismissOverlay(compId)
  } catch (err) {
    reportCommandError('dismissOverlay', err)
  }
}

export const pop = async(compId: string) => popOnce(compId, 'pop')
export const popToRoot = async(compId: string) => popOnce(compId, 'popToRoot')
export const popTo = async(compId: string) => popOnce(compId, 'popTo')

export const showPactModal = () => {
  void Navigation.showOverlay({
    component: {
      name: PACT_MODAL,
      options: {
        layout: {
          componentBackgroundColor: 'transparent',
        },
        overlay: {
          interceptTouchOutside: true,
        },
        statusBar: {
          drawBehind: true,
          visible: true,
          style: 'light',
          backgroundColor: 'transparent',
        },
        navigationBar: {
          drawBehind: true,
          backgroundColor: 'transparent',
        },
      },
    },
  }).catch((err: any) => {
    reportCommandError('showOverlay', err)
  })
}
