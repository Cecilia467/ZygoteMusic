const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { loadTs } = require('./flows-a-helpers.cjs')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8')

const biliUtil = () => loadTs('src/utils/musicSdk/bili/util.js', { he: require('he') })

function loadUserSearch(fetchJson) {
  const util = biliUtil()
  return loadTs('src/utils/musicSdk/bili/userSearch.js', {
    './request': { fetchJson, refreshBuvidCookie: async() => '' },
    './util': util,
  }).default
}

test('UP search ranks exact name first, then prefix/includes, then followers', () => {
  const userSearch = loadUserSearch(async() => ({}))
  const items = [
    { mid: '1', name: 'M3R8L3RUN Fan', fans: 100 },
    { mid: '2', name: 'M3R8L3RUN', fans: 10 },
    { mid: '3', name: 'Other UP', fans: 9999 },
    { mid: '4', name: 'M3R8L3RUN Official', fans: 200 },
    { mid: '5', name: 'Best M3R8L3RUN clips', fans: 500 },
  ]
  assert.deepEqual(
    Array.from(userSearch.rankUpResults(items, 'M3R8L3RUN'), item => item.mid),
    ['2', '4', '1', '5', '3'],
  )
})

test('UP search maps profile fields, verification, fans and upload counts', async() => {
  const userSearch = loadUserSearch(async() => ({
    code: 0,
    data: {
      numResults: 3,
      numPages: 2,
      result: [
        {
          mid: 472400884,
          uname: 'M3R8L3RUN',
          usign: 'hello\nworld',
          fans: 3814,
          videos: 624,
          upic: '//i2.hdslb.com/face.jpg',
          level: 6,
          official_verify: { type: 127, desc: '' },
        },
        {
          mid: 486906719,
          uname: 'M3R8L3RUN Official',
          usign: 'official',
          fans: 970824,
          videos: 261700,
          upic: 'http://i2.hdslb.com/face2.jpg',
          level: 6,
          official_verify: { type: 1, desc: '官方账号' },
        },
        {
          mid: 111,
          uname: 'Another UP',
          fans: 9999,
          videos: 10,
          upic: '',
          level: 3,
          official_verify: { type: 127, desc: '' },
        },
      ],
    },
  }))
  const result = await userSearch.search('M3R8L3RUN', 1, 2)
  assert.deepEqual(Array.from(result.list, item => item.mid), ['472400884', '486906719', '111'])
  assert.equal(result.total, 3)
  assert.equal(result.allPage, 2)
  const exact = result.list[0]
  assert.equal(exact.name, 'M3R8L3RUN')
  assert.equal(exact.sign, 'hello world')
  assert.equal(exact.fans, 3814)
  assert.equal(exact.videos, 624)
  assert.equal(exact.face, 'https://i2.hdslb.com/face.jpg')
  assert.equal(exact.verified, false)
  assert.equal(result.list[1].verified, true)
  assert.equal(result.list[1].verifyDesc, '官方账号')
  assert.equal(result.list[1].face, 'https://i2.hdslb.com/face2.jpg')
})

test('UP search retries a 412 response after refreshing the fingerprint', async() => {
  let calls = 0
  let refreshed = 0
  const util = biliUtil()
  const userSearch = loadTs('src/utils/musicSdk/bili/userSearch.js', {
    './request': {
      fetchJson: async() => {
        calls++
        return calls === 1
          ? { code: -412, message: 'rate limited' }
          : { code: 0, data: { numResults: 1, numPages: 1, result: [{ mid: 1, uname: 'UP', fans: 1, videos: 1 }] } }
      },
      refreshBuvidCookie: async() => { refreshed++ },
    },
    './util': util,
  }).default
  const result = await userSearch.search('UP', 1, 20)
  assert.equal(calls, 2)
  assert.equal(refreshed, 1)
  assert.deepEqual(Array.from(result.list, item => item.mid), ['1'])
})

test('selecting a UP pins its mid so duplicate names still open the chosen account', async() => {
  const realUtil = biliUtil()
  const upCalls = []
  let searchCalls = 0
  const musicSearch = loadTs('src/utils/musicSdk/bili/musicSearch.js', {
    './request': {
      fetchJson: async() => {
        searchCalls++
        return {
          code: 0,
          data: {
            numResults: 1,
            numPages: 1,
            result: [{ bvid: 'BVother', title: 'Other video', author: 'Other UP', mid: 111, duration: '00:30' }],
          },
        }
      },
      refreshBuvidCookie: async() => '',
    },
    './musicInfo': { getView: async() => ({}) },
    './wbi': {
      fetchUpUploads: async(mid, page, size) => {
        upCalls.push({ mid, page, size })
        return {
          items: [{ bvid: 'BVpinned', title: 'Pinned UP video', author: 'M3R8L3RUN', mid: 777, aid: 31, length: '01:00', description: '' }],
          total: 1,
        }
      },
    },
    './util': realUtil,
  }).default

  musicSearch.setPinnedUp('777', 'M3R8L3RUN', { exclusive: true, videos: 1 })
  const result = await musicSearch.search('M3R8L3RUN', 1, 30)
  assert.deepEqual(Array.from(result.list, item => item.songmid), ['BVpinned'])
  assert.equal(result.allPage, 1)
  assert.equal(result.total, 1)
  assert.deepEqual(upCalls[0], { mid: '777', page: 1, size: 30 })

  const second = await musicSearch.search('M3R8L3RUN', 2, 30)
  assert.deepEqual(Array.from(second.list), [], 'paging past the pinned UP returns no mixed results')
  assert.equal(second.allPage, 1)
  assert.equal(second.total, 1)
  assert.equal(searchCalls, 1, 'paging past the pinned UP must not fall back to keyword search')
  assert.equal(upCalls.length, 1, 'no upload request beyond the creator total')

  assert.equal(musicSearch.clearPinnedUp(), true, 'clearing reports that a pinned UP scope was active')
  assert.equal(musicSearch.clearPinnedUp(), false, 'a second clear has no pin left to drop')
  const fresh = await musicSearch.search('M3R8L3RUN', 1, 30)
  assert.deepEqual(Array.from(fresh.list, item => item.songmid), ['BVother'], 'clearing the pin restores normal search')
  assert.equal(searchCalls, 2)
})

test('exclusive pinned UP pubdate fallback filters by mid and never mixes same-name accounts or normal results', async() => {
  const realUtil = biliUtil()
  let normalSearchCalls = 0
  const pubdatePages = []
  const musicSearch = loadTs('src/utils/musicSdk/bili/musicSearch.js', {
    './request': {
      fetchJson: async url => {
        if (url.includes('order=pubdate')) {
          const page = Number(new URL(url).searchParams.get('page'))
          pubdatePages.push(page)
          return {
            code: 0,
            data: {
              numResults: 10,
              numPages: 5,
              pagesize: 2,
              result: page === 1
                ? [
                  { bvid: 'BVown1', title: 'Own upload', author: 'M3R8L3RUN', mid: 777, duration: '01:00' },
                  { bvid: 'BVnamesake', title: 'Same name other mid', author: 'M3R8L3RUN', mid: 888, duration: '02:00' },
                ]
                : [
                  { bvid: 'BVother', title: 'Other upload', author: 'Other', mid: 111, duration: '00:30' },
                  { bvid: 'BVnamesake2', title: 'Same name other mid 2', author: 'M3R8L3RUN', mid: 888, duration: '00:40' },
                ],
            },
          }
        }
        normalSearchCalls++
        return {
          code: 0,
          data: {
            numResults: 2,
            numPages: 1,
            pagesize: 2,
            result: [
              { bvid: 'BVmixed', title: 'Mixed result', author: 'Other', mid: 111, duration: '00:30' },
              { bvid: 'BVown0', title: 'Own in normal', author: 'M3R8L3RUN', mid: 777, duration: '00:20' },
            ],
          },
        }
      },
      refreshBuvidCookie: async() => '',
    },
    './musicInfo': {
      getView: async bvid => ({ bvid, cid: 1, aid: 2, title: bvid, desc: '', pic: '', duration: 20, owner: { name: 'M3R8L3RUN' } }),
    },
    './wbi': { fetchUpUploads: async() => { throw new Error('space blocked') } },
    './util': realUtil,
  }).default

  musicSearch.setPinnedUp('777', 'M3R8L3RUN', { exclusive: true, videos: 5 })
  const first = await musicSearch.search('M3R8L3RUN', 1, 2)
  assert.deepEqual(Array.from(first.list, item => item.songmid), ['BVown1'], 'the same-name account with another mid is filtered out')
  assert.equal(first.total, 5)
  assert.equal(first.allPage, 3)

  const second = await musicSearch.search('M3R8L3RUN', 2, 2)
  assert.deepEqual(Array.from(second.list), [], 'a page with no uploads of the pinned mid ends the list')
  assert.equal(second.allPage, 2)
  assert.equal(normalSearchCalls, 1, 'no normal keyword-search fallback')
  assert.deepEqual(pubdatePages, [1, 2])
  musicSearch.clearPinnedUp()
})

test('exclusive pinned UP space paging ends without falling back to normal search', async() => {
  const realUtil = biliUtil()
  let normalSearchCalls = 0
  const upCalls = []
  const musicSearch = loadTs('src/utils/musicSdk/bili/musicSearch.js', {
    './request': {
      fetchJson: async() => {
        normalSearchCalls++
        return {
          code: 0,
          data: {
            numResults: 2,
            numPages: 1,
            pagesize: 2,
            result: [
              { bvid: 'BVother', title: 'Other video', author: 'Other UP', mid: 111, duration: '00:30' },
              { bvid: 'BVexact', title: 'Exact video', author: 'M3R8L3RUN', mid: 777, duration: '00:20' },
            ],
          },
        }
      },
      refreshBuvidCookie: async() => '',
    },
    './musicInfo': { getView: async() => ({}) },
    './wbi': {
      fetchUpUploads: async(mid, page, size) => {
        upCalls.push({ mid, page, size })
        return {
          items: page === 1
            ? [
              { bvid: 'BVup1', title: 'UP upload 1', author: 'M3R8L3RUN', mid: 777, aid: 31, length: '01:00', description: '' },
              { bvid: 'BVup2', title: 'UP upload 2', author: 'M3R8L3RUN', mid: 777, aid: 32, length: '02:00', description: '' },
            ]
            : [],
          total: 5,
        }
      },
    },
    './util': realUtil,
  }).default

  musicSearch.setPinnedUp('777', 'M3R8L3RUN', { exclusive: true, videos: 5 })
  const first = await musicSearch.search('M3R8L3RUN', 1, 2)
  assert.deepEqual(Array.from(first.list, item => item.songmid), ['BVup1', 'BVup2'])
  assert.equal(first.allPage, 3)
  assert.equal(first.total, 5)

  const second = await musicSearch.search('M3R8L3RUN', 2, 2)
  assert.deepEqual(Array.from(second.list), [], 'an early empty upload page ends the list')
  assert.equal(second.allPage, 2)
  assert.equal(second.total, 5)
  assert.equal(normalSearchCalls, 1, 'no normal keyword-search fallback')
  assert.equal(upCalls.length, 2)
  musicSearch.clearPinnedUp()
})

test('exclusive pinned UP with no uploads ends cleanly without keyword fallback', async() => {
  const realUtil = biliUtil()
  let normalSearchCalls = 0
  const musicSearch = loadTs('src/utils/musicSdk/bili/musicSearch.js', {
    './request': {
      fetchJson: async() => {
        normalSearchCalls++
        return {
          code: 0,
          data: {
            numResults: 1,
            numPages: 1,
            pagesize: 30,
            result: [{ bvid: 'BVother', title: 'Other video', author: 'Other UP', mid: 111, duration: '00:30' }],
          },
        }
      },
      refreshBuvidCookie: async() => '',
    },
    './musicInfo': { getView: async() => ({}) },
    './wbi': { fetchUpUploads: async() => ({ items: [], total: 0 }) },
    './util': realUtil,
  }).default

  musicSearch.setPinnedUp('777', 'M3R8L3RUN', { exclusive: true, videos: 0 })
  const result = await musicSearch.search('M3R8L3RUN', 1, 30)
  assert.deepEqual(Array.from(result.list), [])
  assert.equal(result.allPage, 1)
  assert.equal(result.total, 0)
  assert.equal(normalSearchCalls, 1, 'the successful empty upload response ends the list')
  musicSearch.clearPinnedUp()
})

test('exclusive pinned UP reports an error instead of mixed results when uploads are unavailable', async() => {
  const realUtil = biliUtil()
  let normalSearchCalls = 0
  let pubdateCalls = 0
  const musicSearch = loadTs('src/utils/musicSdk/bili/musicSearch.js', {
    './request': {
      fetchJson: async url => {
        if (url.includes('order=pubdate')) {
          pubdateCalls++
          return { code: 0, data: { numResults: 0, numPages: 0, pagesize: 30, result: [] } }
        }
        normalSearchCalls++
        return {
          code: 0,
          data: {
            numResults: 2,
            numPages: 1,
            pagesize: 30,
            result: [
              { bvid: 'BVmixed', title: 'Mixed result', author: 'Other UP', mid: 111, duration: '00:30' },
              { bvid: 'BVown', title: 'Own result', author: 'M3R8L3RUN', mid: 777, duration: '00:20' },
            ],
          },
        }
      },
      refreshBuvidCookie: async() => '',
    },
    './musicInfo': { getView: async() => ({}) },
    './wbi': { fetchUpUploads: async() => { throw new Error('space blocked') } },
    './util': realUtil,
  }).default

  musicSearch.setPinnedUp('777', 'M3R8L3RUN', { exclusive: true, videos: 2 })
  await assert.rejects(musicSearch.search('M3R8L3RUN', 1, 30), /space blocked/)
  assert.equal(normalSearchCalls, 1)
  assert.equal(pubdateCalls, 1)
  musicSearch.clearPinnedUp()
})

test('clearing a pinned UP drops its pagination session so later manual search pages stay normal', async() => {
  const realUtil = biliUtil()
  const upCalls = []
  const searchPages = []
  const musicSearch = loadTs('src/utils/musicSdk/bili/musicSearch.js', {
    './request': {
      fetchJson: async url => {
        const page = Number(new URL(url).searchParams.get('page'))
        searchPages.push(page)
        return {
          code: 0,
          data: {
            numResults: 4,
            numPages: 2,
            pagesize: 2,
            result: page === 1
              ? [
                { bvid: 'BVnormal1', title: 'Normal page 1a', author: 'Other UP', mid: 111, duration: '00:30' },
                { bvid: 'BVnormal2', title: 'Normal page 1b', author: 'Another UP', mid: 112, duration: '00:40' },
              ]
              : [
                { bvid: 'BVnormal3', title: 'Normal page 2a', author: 'Third UP', mid: 113, duration: '00:50' },
                { bvid: 'BVnormal4', title: 'Normal page 2b', author: 'Fourth UP', mid: 114, duration: '01:00' },
              ],
          },
        }
      },
      refreshBuvidCookie: async() => '',
    },
    './musicInfo': {
      getView: async bvid => ({ bvid, cid: 1, aid: 2, title: bvid, desc: '', pic: '', duration: 20, owner: { name: 'Other UP' } }),
    },
    './wbi': {
      fetchUpUploads: async(mid, page, size) => {
        upCalls.push({ mid, page, size })
        return {
          items: page === 1
            ? [
              { bvid: 'BVup1', title: 'UP upload 1', author: 'M3R8L3RUN', mid: 777, aid: 31, length: '01:00', description: '' },
              { bvid: 'BVup2', title: 'UP upload 2', author: 'M3R8L3RUN', mid: 777, aid: 32, length: '02:00', description: '' },
            ]
            : [],
          total: 10,
        }
      },
    },
    './util': realUtil,
  }).default

  musicSearch.setPinnedUp('777', 'M3R8L3RUN', { exclusive: true, videos: 10 })
  const pinned = await musicSearch.search('M3R8L3RUN', 1, 2)
  assert.deepEqual(Array.from(pinned.list, item => item.songmid), ['BVup1', 'BVup2'])
  assert.equal(upCalls.length, 1)

  assert.equal(musicSearch.clearPinnedUp(), true)
  const normalFirst = await musicSearch.search('M3R8L3RUN', 1, 2)
  assert.deepEqual(Array.from(normalFirst.list, item => item.songmid), ['BVnormal1', 'BVnormal2'])
  const normalSecond = await musicSearch.search('M3R8L3RUN', 2, 2)
  assert.deepEqual(Array.from(normalSecond.list, item => item.songmid), ['BVnormal3', 'BVnormal4'], 'page 2 comes from normal search, not the stale UP session')
  assert.equal(upCalls.length, 1, 'normal pagination never requests UP uploads')
  assert.deepEqual(searchPages, [1, 1, 2])
})

test('Bilibili search type selector switches between Song/Playlist and Song/UP', () => {
  const selector = loadTs('src/screens/Home/Views/Search/SearchTypeSelector.tsx', {
    react: { useMemo: fn => fn() },
    'react/jsx-runtime': require('react/jsx-runtime'),
    '@/components/common/DorpDownMenu': { __esModule: true, default: props => props },
    '@/components/common/DropdownLabel': { __esModule: true, default: props => props },
    '@/lang': { useI18n: () => key => key },
  }).default

  const other = selector({ type: 'music', source: 'kw', onTypeChange() {} }).props
  assert.deepEqual(Array.from(other.menus, menu => menu.label), ['search_type_music', 'search_type_songlist'])
  assert.equal(other.activeId, 'music')

  const bili = selector({ type: 'music', source: 'bili', onTypeChange() {} }).props
  assert.deepEqual(Array.from(bili.menus, menu => menu.label), ['search_type_music', 'search_type_up'])
  assert.equal(bili.activeId, 'music')

  const biliUp = selector({ type: 'up', source: 'bili', onTypeChange() {} }).props
  assert.equal(biliUp.activeId, 'up')
  assert.equal(biliUp.children.props.label, 'search_type_up')

  const stale = selector({ type: 'songlist', source: 'bili', onTypeChange() {} }).props
  assert.equal(stale.activeId, 'music', 'Bilibili never exposes the playlist tab')
})

test('search page normalizes Bili UP tab, source changes and opens the selected UP', () => {
  const page = read('src/screens/Home/Views/Search/index.tsx')
  assert.match(page, /import \{ clearListInfo \} from '@\/core\/search\/music'/)
  assert.match(page, /up: \['bili'\]/)
  assert.match(page, /type === 'up' \? 'bili' : searchInfo\.current\.source/)
  assert.match(page, /type === 'up'[\s\S]*?source === 'bili'[\s\S]*?searchType: 'up'/)
  assert.match(page, /source === 'bili' && type === 'songlist'\) return \{ source: 'bili', searchType: 'music' \}/)
  assert.match(page, /clearListInfo\('bili'\)[\s\S]{0,200}setPinnedUp\?\.\(up\.mid, up\.name, \{ exclusive: true, videos: up\.videos \}\)/)
  assert.match(page, /const clearPinnedUp = \(\) => \{[\s\S]*?clearPinnedUp\?\.\(\)[\s\S]*?clearListInfo\('bili'\)/)
  assert.ok((page.match(/clearPinnedUp\(\)/g) ?? []).length >= 4, 'manual search/type/source/toggle changes clear the pinned UP and its cache')
  assert.match(page, /source=\{searchSource\}/)
  assert.match(page, /<List ref=\{listRef\} onSearch=\{handleSearch\} onOpenUp=\{handleOpenUp\} \/>/)

  const list = read('src/screens/Home/Views/Search/List.tsx')
  assert.match(list, /listType === 'up'/)
  assert.match(list, /<UpList ref=\{upListRef\} onOpenUp=\{onOpenUp\} \/>/)

  const labels = {
    'src/lang/zh-cn.json': ['UP主', '{fans} 粉丝 · {videos} 投稿'],
    'src/lang/zh-tw.json': ['UP主', '{fans} 粉絲 · {videos} 投稿'],
    'src/lang/en-us.json': ['UP', '{fans} followers · {videos} videos'],
  }
  for (const [file, [typeLabel, statsLabel]] of Object.entries(labels)) {
    const source = read(file)
    assert.match(source, new RegExp(`"search_type_up": "${typeLabel}"`))
    assert.match(source, new RegExp(`"search_up_stats": "${statsLabel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`))
  }
})
