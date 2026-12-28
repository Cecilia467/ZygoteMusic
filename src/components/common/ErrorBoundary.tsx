import { Component, type ErrorInfo, type ReactElement, type ReactNode } from 'react'
import { ScrollView, View } from 'react-native'
import { Navigation } from 'react-native-navigation'
import { Text } from '@/components/ui/text'
import { Button } from '@/components/ui/button'

import { log } from '@/utils/log'
import { setNavActiveId } from '@/core/common'

interface Props {
  children: ReactNode
  /** Current RNN component id; required to pop a failed stack screen. */
  componentId?: string
  /** Root Home can switch to Settings; stack pages must pop instead. */
  isHome?: boolean
  /** Only stack pages can be popped. Overlays (licence/alert) just retry. */
  canPop?: boolean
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

  handleGoBack = () => {
    const { componentId, canPop } = this.props
    if (!componentId || !canPop) return
    // Keep the error boundary mounted while the native pop animation runs;
    // clearing the error first would immediately re-render the failed page.
    void Navigation.pop(componentId).catch(() => {})
  }

  render(): ReactElement {
    const { error } = this.state
    if (error == null) return <>{this.props.children}</>
    const { isHome, canPop, componentId } = this.props
    const isStackPage = canPop === true && Boolean(componentId)

    return (
      <View className="flex-1 bg-background">
        <ScrollView overScrollMode="never" bounces={false} contentContainerStyle={styles.content}>
          <Text className="text-lg font-semibold">页面渲染出错</Text>
          <Text variant="muted">
            {isStackPage
              ? '该页面遇到未处理的错误，你可以重试或返回上一页。错误详情已写入应用日志。'
              : isHome
                ? '页面遇到未处理的错误，你可以重试或打开设置。错误详情已写入应用日志。'
                : '该页面遇到未处理的错误，请重试。错误详情已写入应用日志。'}
          </Text>
          <Text selectable className="border border-border p-3 text-xs text-muted-foreground">{error.stack ?? error.message}</Text>
          <View style={styles.actions}>
            <Button onPress={this.handleRetry}>重试</Button>
            {isHome ? <Button variant="outline" onPress={this.handleOpenSettings}>打开菜单</Button> : null}
            {isStackPage ? <Button variant="outline" onPress={this.handleGoBack}>返回上一页</Button> : null}
          </View>
        </ScrollView>
      </View>
    )
  }
}

const styles = {
  content: {
    padding: 24,
    gap: 12,
  },
  actions: {
    flexDirection: 'row' as const,
    gap: 12,
    marginTop: 8,
  },
}
