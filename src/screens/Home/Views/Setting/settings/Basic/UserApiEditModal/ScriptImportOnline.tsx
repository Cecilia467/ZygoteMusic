import { useRef, useImperativeHandle, forwardRef, useState } from 'react'
import ConfirmAlert, { type ConfirmAlertType } from '@/components/common/ConfirmAlert'
import { Input, type InputType } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Text } from '@/components/ui/text'
import { toast } from '@/utils/tools'
import { useI18n } from '@/lang'
import { httpFetch } from '@/utils/request'
import { handleImportScript } from './action'

export interface ScriptImportOnlineType {
  show: () => void
}

const GITHUB_MIRROR_HOSTS = ['fastly.jsdelivr.net', 'gcore.jsdelivr.net', 'cdn.jsdelivr.net']

// Community LX sources are usually hosted on GitHub. On networks where
// raw.githubusercontent.com / github.com are blocked (the UWP AppContainer
// cannot use the desktop's local proxy), jsDelivr's GitHub mirrors are often
// reachable. Build mirror URLs for raw/blob links; other hosts are used as-is.
const getGithubMirrorUrls = (url: string): string[] => {
  let match = /^https?:\/\/raw\.githubusercontent\.com\/([^/]+)\/([^/]+)\/([^/]+)\/(.+)$/.exec(url)
  if (!match) match = /^https?:\/\/github\.com\/([^/]+)\/([^/]+)\/(?:raw|blob)\/([^/]+)\/(.+)$/.exec(url)
  if (!match) return []
  const [, user, repo, branch, filePath] = match
  const urls = GITHUB_MIRROR_HOSTS.map(host => `https://${host}/gh/${user}/${repo}@${branch}/${filePath}`)
  // ghproxy.net forwards raw GitHub URLs (it worked from this network in direct tests).
  urls.push(`https://ghproxy.net/${url}`)
  return urls
}

const fetchText = async(url: string, options: any): Promise<string> => httpFetch(url, options).promise.then(resp => resp.body as string)

const fetchScriptText = async(url: string): Promise<string> => {
  const mirrors = getGithubMirrorUrls(url)
  const isGithub = mirrors.length > 0
  try {
    return await fetchText(url, { timeout: isGithub ? 9000 : 15000 })
  } catch (err) {
    // Direct connection failed. In parallel try the Windows system proxy (for LAN
    // proxies / loopback-exempt installs) and, for GitHub links, jsDelivr/ghproxy
    // mirrors. First successful response wins; if all fail, surface the last error.
    const attempts: Array<() => Promise<string>> = [
      async() => fetchText(url, { timeout: 9000, useProxy: true }),
      ...mirrors.map(mirror => async() => fetchText(mirror, { timeout: 9000 })),
    ]
    return new Promise<string>((resolve, reject) => {
      let remaining = attempts.length
      let lastError: any = err
      for (const attempt of attempts) {
        void attempt().then(resolve).catch((attemptError: any) => {
          lastError = attemptError
          remaining--
          if (remaining === 0) reject(lastError)
        })
      }
    })
  }
}


export default forwardRef<ScriptImportOnlineType, {}>((props, ref) => {
  const t = useI18n()
  const alertRef = useRef<ConfirmAlertType>(null)
  const urlInputRef = useRef<InputType>(null)
  const [text, setText] = useState('')
  const [scriptText, setScriptText] = useState('')
  const [visible, setVisible] = useState(false)
  const [btn, setBtn] = useState({ disabled: false, text: t('user_api_btn_import_online_input_confirm') })

  const handleShow = () => {
    alertRef.current?.setVisible(true)
    setBtn({ disabled: false, text: t('user_api_btn_import_online_input_confirm') })
    setText('')
    setScriptText('')
    setTimeout(() => { urlInputRef.current?.focus() }, 300)
  }
  useImperativeHandle(ref, () => ({
    show() {
      if (visible) handleShow()
      else {
        setVisible(true)
        requestAnimationFrame(() => {
          handleShow()
        })
      }
    },
  }))

  const handleImport = async() => {
    const url = text.trim()
    if (!/^https?:\/\//.test(url)) {
      toast(t('input_error'), 'long')
      return
    }
    setBtn({ disabled: true, text: t('user_api_btn_import_online_input_loading') })
    let script: string
    try {
      script = await fetchScriptText(url)
    } catch (err: any) {
      toast(t('user_api_import_failed_tip', { message: err.message }), 'long')
      return
    } finally {
      setBtn({ disabled: false, text: t('user_api_btn_import_online_input_confirm') })
    }
    if (typeof script !== 'string') {
      toast(t('user_api_import_failed_tip', { message: t('user_api_add_failed_tip') }), 'long')
      return
    }
    if (script.length > 9_000_000) {
      toast(t('user_api_import_failed_tip', { message: 'Too large script' }), 'long')
      return
    }
    void handleImportScript(script)

    alertRef.current?.setVisible(false)
  }

  const handlePastedScriptImport = () => {
    const script = String(scriptText ?? '').replace(/^\uFEFF/, '').trimStart()
    if (!script) {
      toast(t('user_api_clipboard_empty'), 'long')
      return
    }
    if (script.length > 9_000_000) {
      toast(t('user_api_import_failed_tip', { message: 'Too large script' }), 'long')
      return
    }
    if (!/^\/\*[\S|\s]+?\*\//.test(script)) {
      toast(t('user_api_import_failed_tip', { message: t('user_api_add_failed_tip') }), 'long')
      return
    }
    void handleImportScript(script)
    alertRef.current?.setVisible(false)
  }

  return (
    visible
      ? <ConfirmAlert
          ref={alertRef}
          title={t('user_api_btn_import_online')}
          onConfirm={handleImport}
          disabledConfirm={btn.disabled}
          confirmText={btn.text}
        >
          <Input
            ref={urlInputRef}
            placeholder={t('user_api_btn_import_online_input_tip')}
            value={text}
            onChangeText={setText}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
          />
          <Text variant="muted" className="mt-3 text-xs">{t('user_api_btn_import_online_paste_tip')}</Text>
          <Input
            multiline
            numberOfLines={5}
            value={scriptText}
            onChangeText={setScriptText}
            autoCapitalize="none"
            autoCorrect={false}
            placeholder={t('user_api_btn_import_online_paste_placeholder')}
            className="mt-2 h-28 text-xs"
          />
          <Button variant="outline" size="compact" className="mt-2 self-start" onPress={handlePastedScriptImport}>
            {t('user_api_btn_import_paste')}
          </Button>
        </ConfirmAlert>
      : null
  )
})
