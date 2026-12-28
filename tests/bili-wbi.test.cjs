const test = require('node:test')
const assert = require('node:assert/strict')
const { loadTs } = require('./flows-a-helpers.cjs')

const KEYS = {
  imgKey: '7cd084941338484aae1ad9425b84077c',
  subKey: '4932caff0ff746eab6f01bf08b70ac45',
}

function loadWbi(fetchJson, refreshBuvidCookie = async() => '') {
  return loadTs('src/utils/musicSdk/bili/wbi.js', {
    'crypto-js/md5': require('crypto-js/md5'),
    './request': { fetchJson, refreshBuvidCookie },
  })
}

test('wbi signature sorts params, keeps wts and appends a 32-char w_rid', () => {
  const wbi = loadWbi(async() => ({}))
  const query = wbi.signWbi({ mid: 777, pn: 1, ps: 30, order: 'pubdate', platform: 'web' }, KEYS, 1702204169000)
  assert.match(query, /^mid=777&order=pubdate&platform=web&pn=1&ps=30&wts=1702204169&w_rid=[0-9a-f]{32}$/)
  const again = wbi.signWbi({ mid: 777, pn: 1, ps: 30, order: 'pubdate', platform: 'web' }, KEYS, 1702204169000)
  assert.equal(query, again)
  assert.notEqual(
    query,
    wbi.signWbi({ mid: 777, pn: 2, ps: 30, order: 'pubdate', platform: 'web' }, KEYS, 1702204169000),
  )
})

test('fetchUpUploads reads the legacy space endpoint with browser cookies and parses uploads', async() => {
  const requests = []
  const wbi = loadWbi(async(url, options) => {
    requests.push({ url, options })
    if (url.includes('/x/space/arc/search?')) {
      return {
        code: 0,
        data: {
          list: {
            vlist: [
              { bvid: 'BVup1', title: 'Upload 1', author: 'UP', mid: 777, aid: 31, length: '01:00' },
            ],
          },
          page: { pn: 1, ps: 2, count: 3 },
        },
      }
    }
    throw new Error('unexpected url ' + url)
  })

  const result = await wbi.fetchUpUploads('777', 1, 2)
  assert.deepEqual(Array.from(result.items, item => item.bvid), ['BVup1'])
  assert.equal(result.total, 3)
  assert.equal(requests.length, 1)
  const space = requests[0]
  assert.match(space.url, /\/x\/space\/arc\/search\?mid=777&pn=1&ps=2&order=pubdate&jsonp=jsonp/)
  assert.equal(space.options.headers.Referer, 'https://space.bilibili.com/777/video')
  assert.equal(space.options.withCookie, true)
  assert.match(space.options.extraCookie, /buvid_fp=[0-9a-f]{32}/)
  assert.match(space.options.extraCookie, /b_lsid=/)
  assert.match(space.options.extraCookie, /_uuid=/)
})

test('fetchUpUploads falls back to a WBI-signed request when the legacy endpoint is blocked', async() => {
  const requests = []
  const wbi = loadWbi(async(url) => {
    requests.push(url)
    if (url.includes('/x/web-interface/nav')) {
      return {
        code: -101,
        data: {
          wbi_img: {
            img_url: `https://i0.hdslb.com/bfs/wbi/${KEYS.imgKey}.png`,
            sub_url: `https://i0.hdslb.com/bfs/wbi/${KEYS.subKey}.png`,
          },
        },
      }
    }
    if (url.includes('/x/space/arc/search?')) return { code: -412, message: 'rate limited' }
    if (url.includes('/x/space/wbi/arc/search?')) {
      return {
        code: 0,
        data: {
          list: { vlist: [{ bvid: 'BVwbi', title: 'WBI upload', author: 'UP', mid: 777, aid: 41, length: '01:00' }] },
          page: { pn: 1, ps: 2, count: 1 },
        },
      }
    }
    throw new Error('unexpected url ' + url)
  })
  const result = await wbi.fetchUpUploads('777', 1, 30)
  assert.deepEqual(Array.from(result.items, item => item.bvid), ['BVwbi'])
  assert.equal(result.total, 1)
  const wbiUrl = requests.find(url => url.includes('/x/space/wbi/arc/search?'))
  assert.ok(wbiUrl, 'WBI endpoint should be attempted after the legacy endpoint fails')
  assert.match(wbiUrl, /mid=777/)
  assert.match(wbiUrl, /wts=\d+/)
  assert.match(wbiUrl, /w_rid=[0-9a-f]{32}/)
})

test('fetchUpUploads fails clearly when both space endpoints reject deterministically', async() => {
  const denied = loadWbi(async(url) => {
    if (url.includes('/x/web-interface/nav')) {
      return {
        code: -101,
        data: {
          wbi_img: {
            img_url: `https://i0.hdslb.com/bfs/wbi/${KEYS.imgKey}.png`,
            sub_url: `https://i0.hdslb.com/bfs/wbi/${KEYS.subKey}.png`,
          },
        },
      }
    }
    return { code: -404, message: 'not found' }
  })
  await assert.rejects(() => denied.fetchUpUploads('777', 1, 30), /not found/)
})
