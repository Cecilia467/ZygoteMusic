// Web replacement for src/utils/debugger.ts. The original module hooks into
// React Native's Fusebox/LogBox and DevMenu native modules, none of which exist
// in the browser or UWP WebView. Keep the same exports so settings screens and
// src/app.ts can import it unchanged.

export const isMetroBundle = () => false

export const runDebugAction = (_action: 'menu' | 'inspector' | 'reload' | 'devtools') => false

export const openDebugger = (_issue?: unknown) => false

export default { isMetroBundle, runDebugAction, openDebugger }
