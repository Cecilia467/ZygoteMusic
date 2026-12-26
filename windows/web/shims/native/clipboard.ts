// Clipboard shim for @react-native-clipboard/clipboard.
// UWP: native Windows clipboard via bridge. Browser: navigator.clipboard with a
// textarea/execCommand fallback for non-secure contexts and older EdgeHTML.
import { bridge } from '@web/bridge'

const fallbackCopy = (text: string): boolean => {
  try {
    const area = document.createElement('textarea')
    area.value = text
    area.setAttribute('readonly', 'readonly')
    area.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;'
    document.body.appendChild(area)
    area.select()
    area.setSelectionRange(0, text.length)
    const ok = document.execCommand && document.execCommand('copy')
    document.body.removeChild(area)
    return !!ok
  } catch {
    return false
  }
}

const Clipboard = {
  async setString(text: string): Promise<void> {
    const value = String(text ?? '')
    if (bridge.available) {
      try {
        await bridge.clipboard.setText(value)
        return
      } catch {}
    }
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(value)
        return
      }
    } catch {}
    fallbackCopy(value)
  },
  async getString(): Promise<string> {
    if (bridge.available) {
      try { return await bridge.clipboard.getText() } catch {}
    }
    try {
      if (navigator.clipboard && navigator.clipboard.readText) return await navigator.clipboard.readText()
    } catch {}
    return ''
  },
  async setStrings(_strings: string[]): Promise<void> {},
  async getStrings(): Promise<string[]> { return [] },
  async hasString(): Promise<boolean> { return true },
  async hasURL(): Promise<boolean> { return false },
  async hasImage(): Promise<boolean> { return false },
  async hasWebURL(): Promise<boolean> { return false },
  addListener() {},
  removeAllListeners() {},
}

export default Clipboard
