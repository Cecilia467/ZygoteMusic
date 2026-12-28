import { Navigation } from 'react-native-navigation'

import {
  HOME_SCREEN,
  PLAY_DETAIL_SCREEN,
  SONGLIST_DETAIL_SCREEN,
  COMMENT_SCREEN,
} from './screenNames'

import { getThemePageColor, resolveThemeStyle } from '@/theme'
import { NAV_SHEAR_NATIVE_IDS } from '@/config/constant'
import { windowSizeTools } from '@/utils/windowSizeTools'
import { type ListInfoItem } from '@/store/songlist/state'
import settingState from '@/store/setting/state'
import commonState from '@/store/common/state'

const getComponentBackgroundColor = () => {
  const setting = settingState.setting
  const themeSwitching = setting['theme.switch'] ?? true
  const style = resolveThemeStyle(setting['theme.style'], themeSwitching)
  return getThemePageColor(style, themeSwitching && setting['theme.dynamicColor'] ? commonState.themeSeed : null, setting['theme.dynamicColorSource'])
}

// 防止快速连点/同一帧多次触发 push 出重复页面。RNN 的 push 是异步命令，
// 仅靠 requestAnimationFrame 无法阻止第二次点击；重复页面还会覆盖
// componentIds 的映射，导致 pop 后底层同类型页面无法再 push 子页面。
const pendingPushes = new Set<string>()
const pushOnce = (key: string, build: () => Promise<unknown>) => {
  if (pendingPushes.has(key)) return
  pendingPushes.add(key)
  requestAnimationFrame(() => {
    let command: Promise<unknown>
    try {
      command = build()
    } catch (err) {
      pendingPushes.delete(key)
      console.warn(`Navigation.push(${key}) failed`, err)
      return
    }
    const failed = command.catch((err: any) => {
      console.warn(`Navigation.push(${key}) failed`, err)
    })
    // RNN 可能在命令被接受后立即 resolve；保留一个覆盖入场动画的最小锁定
    // 时间，避免动画期间第二次点击再次 push 同一页面。
    const minHold = new Promise<void>(resolve => { setTimeout(resolve, 350) })
    void Promise.all([failed, minHold]).finally(() => {
      pendingPushes.delete(key)
    })
  })
}

export async function pushHomeScreen() {
  return Navigation.setRoot({
    root: {
      stack: {
        children: [{
          component: {
            name: HOME_SCREEN,
            options: {
              topBar: {
                visible: false,
                height: 0,
                drawBehind: false,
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
              layout: {
                componentBackgroundColor: getComponentBackgroundColor(),
              },
            },
          },
        }],
      },
    },
  })
}
export function pushPlayDetailScreen(componentId: string, skipAnimation = false) {
  pushOnce('playDetail', async() => Navigation.push(componentId, {
    component: {
      name: PLAY_DETAIL_SCREEN,
      options: {
        topBar: {
          visible: false,
          height: 0,
          drawBehind: false,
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
        layout: {
          // 下滑跟手时让页面下方露出上一页（RNN 栈保留上一页视图，见 patch-rnn-android.js）；
          // PageContent 自己仍绘制不透明页面底色。
          componentBackgroundColor: 'transparent',
        },
        animations: {
          push: skipAnimation ? { enabled: false } : {
            waitForRender: true,
            content: {
              enter: { translationY: { from: windowSizeTools.getSize().height, to: 0, duration: 300 } },
            },
          },
          pop: {
            content: {
              exit: { translationY: { from: 0, to: windowSizeTools.getSize().height, duration: 300 } },
            },
          },
        },
      },
    },
  }))
}
export function pushSonglistDetailScreen(componentId: string, info: ListInfoItem) {
  pushOnce('songlistDetail', async() => Navigation.push(componentId, {
    component: {
      name: SONGLIST_DETAIL_SCREEN,
      passProps: {
        info,
      },
      options: {
        topBar: {
          visible: false,
          height: 0,
          drawBehind: false,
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
        layout: {
          componentBackgroundColor: getComponentBackgroundColor(),
        },
        animations: {
          push: {
            content: {
              translationX: {
                from: windowSizeTools.getSize().width,
                to: 0,
                duration: 300,
              },
            },
            elementTransitions: [
              {
                id: NAV_SHEAR_NATIVE_IDS.songlistDetail_title,
                alpha: {
                  from: 0, // We don't declare 'to' value as that is the element's current alpha value, here we're essentially animating from 0 to 1
                  duration: 300,
                },
                translationX: {
                  from: 16, // Animate translationX from 16dp to 0dp
                  duration: 300,
                },
              },
            ],
          },
          pop: {
            content: {
              translationX: {
                from: 0,
                to: windowSizeTools.getSize().width,
                duration: 300,
              },
            },
            elementTransitions: [
              {
                id: NAV_SHEAR_NATIVE_IDS.songlistDetail_title,
                alpha: {
                  to: 0, // We don't declare 'to' value as that is the element's current alpha value, here we're essentially animating from 0 to 1
                  duration: 300,
                },
                translationX: {
                  to: 16, // Animate translationX from 16dp to 0dp
                  duration: 300,
                },
              },
            ],
          },
        },
      },
    },
  }))
}
export function pushCommentScreen(componentId: string) {
  pushOnce('comment', async() => Navigation.push(componentId, {
    component: {
      name: COMMENT_SCREEN,
      options: {
        topBar: {
          visible: false,
          height: 0,
          drawBehind: false,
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
        layout: {
          componentBackgroundColor: getComponentBackgroundColor(),
        },
        animations: {
          push: {
            content: {
              translationX: {
                from: windowSizeTools.getSize().width,
                to: 0,
                duration: 300,
              },
            },
          },
          pop: {
            content: {
              translationX: {
                from: 0,
                to: windowSizeTools.getSize().width,
                duration: 300,
              },
            },
          },
        },
      },
    },
  }))
}
