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
  const musicSearch = loadTs('src/utils/musicSdk/bili/musicSearch.js', {
    './request': {
      fetchJson: async() => ({
        code: 0,
        data: {
          numResults: 1,
          numPages: 1,
          result: [{ bvid: 'BVother', title: 'Other video', author: 'Other UP', mid: 111, duration: '00:30' }],
        },
      }),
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

  musicSearch.setPinnedUp('777', 'M3R8L3RUN')
  const result = await musicSearch.search('M3R8L3RUN', 1, 30)
  assert.deepEqual(Array.from(result.list, item => item.songmid), ['BVpinned'])
  assert.deepEqual(upCalls[0], { mid: '777', page: 1, size: 30 })
  musicSearch.clearPinnedUp()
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
  assert.match(page, /up: \['bili'\]/)
  assert.match(page, /type === 'up' \? 'bili' : searchInfo\.current\.source/)
  assert.match(page, /type === 'up'[\s\S]*?source === 'bili'[\s\S]*?searchType: 'up'/)
  assert.match(page, /source === 'bili' && type === 'songlist'\) return \{ source: 'bili', searchType: 'music' \}/)
  assert.match(page, /setPinnedUp\?\.\(up\.mid, up\.name\)/)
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
