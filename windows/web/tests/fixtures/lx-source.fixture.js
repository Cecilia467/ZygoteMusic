/**
 * @name Zygote Test Source
 * @description Local E2E fixture: returns a bundled silence clip for every musicUrl request.
 * @version 1.0.0
 * @author Zygote
 * @homepage https://example.invalid/zygote-test-source
 */

// Minimal LX custom source used by the browser/UWP end-to-end tests. It uses
// the same preload protocol as real community sources: announce the sources in
// `inited`, then answer `request` events. The audio URL points at the 2-second
// silence asset served by the test web server so playback can be verified
// without relying on third-party music services.
const { EVENT_NAMES, on, send } = globalThis.lx

on(EVENT_NAMES.request, ({ source, action }) => {
  if (action === 'musicUrl') {
    // LX preload expects the handler to resolve with the URL string itself.
    return Promise.resolve('http://127.0.0.1:5205/assets/Silence02s.mp3')
  }
  if (action === 'lyric') {
    return Promise.resolve({ lyric: '[00:00.00]Zygote test source\n[00:01.00]Playback works', tlyric: '', rlyric: '' })
  }
  if (action === 'pic') return Promise.resolve('http://127.0.0.1:5205/assets/defaultUser.jpg')
  return Promise.reject(new Error(`Unsupported action: ${action}`))
})

send(EVENT_NAMES.inited, {
  status: true,
  openDevTools: false,
  sources: {
    kw: {
      name: 'kw',
      type: 'music',
      actions: ['musicUrl', 'lyric', 'pic'],
      qualitys: ['128k', '320k', 'flac', 'flac24bit'],
    },
  },
})
