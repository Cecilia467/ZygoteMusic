import { Component, type ErrorInfo, type ReactElement, type ReactNode } from 'react'
import { Pressable, ScrollView, Text, View } from 'react-native'

import { log } from '@/utils/log'
import { setNavActiveId } from '@/core/common'

interface Props {
  children: ReactNode
}

interface State {
  error: Error | null
}

/**
 * 页面级错误边界。
 *
 * 生产环境下 `utils/errorHandle` 会接管全局异常并且只写日志，任何一个页面在渲染阶段抛错
 * 都会让 React 卸载整棵子树，表现就是“白屏”。这里兜住渲染异常并显示可读的错误信息，
 * 同时保留“重试”入口，避免用户只能看到空白界面。
 *
 * 该组件不依赖主题与 Uniwind 上下文（配色固定为黑白），确保主题初始化失败时也能显示。
 */
export default class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    try {
      log.error(`[RenderError] ${error.stack ?? error.message}\n${info.componentStack ?? ''}`)
    } catch {}
    console.error(error, info.componentStack)
  }

  handleRetry = () => {
    this.setState({ error: null })
  }

  handleOpenSettings = () => {
    setNavActiveId('nav_setting')
    this.setState({ error: null })
  }

  render(): ReactElement {
    const { error } = this.state
    if (error == null) return <>{this.props.children}</>

    return (
      <View style={styles.root}>
        <ScrollView contentContainerStyle={styles.content}>
          <Text style={styles.title}>页面渲染出错</Text>
          <Text style={styles.desc}>该页面遇到未处理的错误，你可以重试或返回上一页。错误详情已写入应用日志。</Text>
          <Text selectable style={styles.stack}>{error.stack ?? error.message}</Text>
          <View style={styles.actions}>
            <Pressable style={({ pressed }) => [styles.btn, styles.btnPrimary, pressed && styles.btnPressed]} onPress={this.handleRetry}>
              <Text style={styles.btnPrimaryText}>重试</Text>
            </Pressable>
            <Pressable style={({ pressed }) => [styles.btn, pressed && styles.btnPressed]} onPress={this.handleOpenSettings}>
              <Text style={styles.btnText}>打开菜单</Text>
            </Pressable>
          </View>
        </ScrollView>
      </View>
    )
  }
}

const styles = {
  root: {
    flex: 1,
    backgroundColor: '#141414',
  },
  content: {
    padding: 24,
    gap: 12,
  },
  title: {
    fontSize: 18,
    fontWeight: '600' as const,
    color: '#f4f4f4',
  },
  desc: {
    fontSize: 14,
    lineHeight: 20,
    color: 'rgba(244, 244, 244, 0.72)',
  },
  stack: {
    fontSize: 12,
    lineHeight: 18,
    color: 'rgba(244, 244, 244, 0.55)',
    borderWidth: 1,
    borderColor: '#363636',
    padding: 12,
  },
  actions: {
    flexDirection: 'row' as const,
    gap: 12,
    marginTop: 8,
  },
  btn: {
    minHeight: 44,
    paddingHorizontal: 20,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    borderWidth: 1,
    borderColor: '#363636',
  },
  btnPrimary: {
    backgroundColor: '#1e1e1e',
  },
  btnPressed: {
    opacity: 0.7,
  },
  btnPrimaryText: {
    fontSize: 14,
    fontWeight: '600' as const,
    color: '#ffffff',
  },
  btnText: {
    fontSize: 14,
    fontWeight: '600' as const,
    color: '#f4f4f4',
  },
}
