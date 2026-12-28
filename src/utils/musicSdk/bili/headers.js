// Bilibili's media CDNs reject the short Android UA used by the player with
// HTTP 403 on some mirrors. Browser UA + bilibili.com Referer works for both
// playback and downloads.
export const BILI_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'

export const BILI_REQUEST_HEADERS = {
  'User-Agent': BILI_USER_AGENT,
  Referer: 'https://www.bilibili.com/',
}
