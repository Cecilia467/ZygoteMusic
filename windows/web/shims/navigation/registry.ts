/**
 * Component registry for the web navigation runtime.
 *
 * Mirrors Navigation.registerComponent(name, provider) from
 * react-native-navigation. The provider is invoked lazily (once) and the
 * returned component is cached, so a screen never remounts because of a new
 * component identity between renders.
 */

export type ComponentProvider = () => any

interface RegistryEntry {
  name: string
  provider: ComponentProvider
  resolved?: any
  hasResolved: boolean
}

export class ComponentRegistry {
  private readonly entries = new Map<string, RegistryEntry>()

  register(componentName: string | number, provider: ComponentProvider): ComponentProvider {
    const name = String(componentName)
    if (typeof provider !== 'function') {
      throw new Error(`Navigation.registerComponent: provider for "${name}" must be a function`)
    }
    this.entries.set(name, { name, provider, hasResolved: false })
    return provider
  }

  has(componentName: string): boolean {
    return this.entries.has(String(componentName))
  }

  names(): string[] {
    return Array.from(this.entries.keys())
  }

  /**
   * Resolve a registered component. Returns null when the screen name was
   * never registered so the renderer can display a readable fallback.
   */
  resolve(componentName: string): any | null {
    const entry = this.entries.get(String(componentName))
    if (!entry) return null
    if (entry.hasResolved) return entry.resolved
    let component: any
    try {
      component = entry.provider()
    } catch (err) {
      // A class component (or any constructor) cannot be invoked without `new`;
      // RNN's provider contract expects `() => Component`, but tolerate a
      // directly registered component as a fallback.
      component = entry.provider
    }
    if (component && typeof component === 'object' && 'default' in component && component.default) {
      // ES module default export (e.g. `() => import('./Screen')`).
      component = component.default
    }
    if (component == null || (typeof component !== 'function' && !component.$$typeof)) {
      // Provider was itself the component (function/class/forwardRef/memo).
      component = entry.provider
    }
    entry.resolved = component
    entry.hasResolved = true
    return component
  }

  clear(): void {
    this.entries.clear()
  }
}
