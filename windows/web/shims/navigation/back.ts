/**
 * Hardware/browser back dispatch for the web port.
 *
 * react-native-web 0.22 ships a BackHandler that is a no-op (it logs
 * "BackHandler is not supported on web"). The app relies on BackHandler in two
 * places:
 *   - src/utils/hooks/useBackHandler.ts  (Home: back navigates to the parent page)
 *   - src/navigation/components/AlertDialog.tsx (back closes the alert dialog)
 *
 * The navigation runtime patches the BackHandler object exported by
 * `react-native` with this dispatcher so those existing call sites keep
 * working, and routes the UWP shell's back request through the same registry.
 */

export interface BackSubscription {
  remove(): void
}

export class BackDispatcher {
  private seed = 0
  private readonly handlers: Array<{ id: number; fn: () => boolean }> = []

  add(handler: () => boolean): BackSubscription {
    const id = ++this.seed
    this.handlers.push({ id, fn: handler })
    let active = true
    return {
      remove: () => {
        if (!active) return
        active = false
        const index = this.handlers.findIndex((entry) => entry.id === id)
        if (index >= 0) this.handlers.splice(index, 1)
      },
    }
  }

  /** Number of currently registered back handlers. */
  size(): number {
    return this.handlers.length
  }

  /**
   * Give the most recently registered handler the first chance to consume the
   * back press (LIFO, like Android's OnBackPressedDispatcher). Returns true when
   * a handler consumed it.
   */
  dispatch(): boolean {
    const snapshot = this.handlers.slice().reverse()
    for (const entry of snapshot) {
      // A handler may have removed itself during an earlier handler call.
      if (!this.handlers.some((item) => item.id === entry.id)) continue
      try {
        if (entry.fn()) return true
      } catch (err) {
        console.error('[navigation] BackHandler listener threw', err)
      }
    }
    return false
  }

  clear(): void {
    this.handlers.length = 0
  }
}
