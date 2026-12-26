// Web/UWP placeholder for the internal `zygote-logbox-data` alias that the
// Android debug build points at React Native's LogBox store. The web shim for
// src/utils/debugger.ts does not import it; this module only keeps the alias
// resolvable for any stray import.
export const observe = () => ({ unsubscribe() {} })
export const setSelectedLog = (_index: number) => {}
export default { observe, setSelectedLog }
