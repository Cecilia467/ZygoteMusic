# UWP 布局审计：50 项问题与修复（1.0.0.11）

## 方法与证据

- **真实 UWP（EdgeHTML 18.19045，Debug x64 1.0.0.11）**：在 `1139×732`（桌面宽窗）和 `500×700`（窄窗）下用 `debug-scenario.js` 注入检测脚本，读取 `getBoundingClientRect / scrollWidth / clientWidth / scrollHeight / clientHeight / computedStyle`。证据文件：`windows/web/.artifacts/ui-audit/result-*.json`。
- **EdgeHTML 模拟**：Chromium 159 + 仓库的 legacy 构建 + `edgeSimCss`（去掉 flex gap 并展开 `@supports` 回退）+ `__ZYGOTE_EDGE_SIM__` + 隐藏 `CSSLayerBlockRule`/`ResizeObserver`，在 `393×852`、`360×640`、`320×568` 下运行。桌面 UWP 最小内容宽约 500，所以 320/360 宽度对应 Windows 10 Mobile 目标，属于模拟验证。证据：`windows/web/.artifacts/ui-audit/narrow-audit-*.json`、`edge-audit-*.json`、`history-wraps-*.json`。
- **代码级同模式项**：`MetadataEditModal` 的 5 个 `flex-row flex-wrap gap-2` 容器需要本地媒体文件才能打开，未在真机触发；它们与已验证的 TagGroup/Theme/HotSearch 使用完全相同的 flex-wrap gap 回退，由同一个换行首项去缩进 polyfill 修复，单独列出以便追踪。
- 修复前 `narrow-audit 320×568`：小触控目标 13/11/11/4/7/24 个（基本/播放/桌面歌词/搜索/列表/下载设置），来源弹窗 TIP `clip=1 spill=1`；修复后该视口所有页面 `overflow=0 clipped=0 spill=0 small=0 overlap=0`，所有 `.flex-wrap` 行首 `margin-left=0`。真实 UWP 复测见文末。

## 50 项清单

| # | 位置 | 问题与证据 | 修复 |
| --- | --- | --- | --- |
| 1 | 首页 · 热门搜索 | 393px 下热门词条排成 17 行；第 2 行起首个词条 `x=27` 而首行 `x=21`（多 6px 左边距） | EdgeHTML gap 回退增加 `.zygote-gap-line-start`，polyfill 按实际行首打标并清零左边距；复测全部行首 `x=21, ml=0` |
| 2 | 首页 · 搜索历史 | 注入 12 条历史后排成 3 行；修复前第 2/3 行首词条同样多 6px | 同上；复测 3 行行首均 `x=21, ml=0` |
| 3 | 歌单 · 标签选择器「热门」 | 320px 下 2 行；第 2 行首「怀旧」`x=15` vs 首行 `x=7`（+8px） | 同上；复测所有行首 `x=7, ml=0` |
| 4 | 歌单 · 标签选择器「专区」 | 320px 下 6 行，第 2 行起行首均多 8px | 同上 |
| 5 | 歌单 · 标签选择器「主题」 | 320px 下 4 行，行首缩进 8px | 同上 |
| 6 | 歌单 · 标签选择器「心情」 | 320px 下 2 行，第 2 行首「甜蜜」多 8px | 同上 |
| 7 | 歌单 · 标签选择器「场景」 | 320px 下 4 行，行首缩进 8px | 同上 |
| 8 | 歌单 · 标签选择器「曲风流派」 | 320px 下 5 行，行首缩进 8px | 同上 |
| 9 | 歌单 · 标签选择器「语言」 | 320px 下 2 行，第 2 行首「日语」多 8px | 同上 |
| 10 | 设置 · 桌面歌词 · 主题色 | 真实 UWP 500×700：9 个色块排成 6+3；第 2 行首「Pink」`x=41` vs 首行 `x=33`（+8px） | 同上；真实 UWP 复测「Pink」`x=33, ml=0` |
| 11 | 设置 · 其他 · 缓存按钮 | 393/320 模拟：两枚缓存按钮换行后第二行首「清理歌词缓存」多 8px | 同上；复测行首 `x=33, ml=0` |
| 12 | 歌曲详情编辑 · 封面标题行 | `flex-row flex-wrap gap-2` 换行后行首多 8px（代码级同模式） | 同上 |
| 13 | 歌曲详情编辑 · 封面操作按钮行 | 同上（`PicItem` 第二行） | 同上 |
| 14 | 歌曲详情编辑 · 解析文件名按钮行 | 同上（`ParseName`） | 同上 |
| 15 | 歌曲详情编辑 · 输入项标题行 | 同上（`InputItem` 第一行） | 同上 |
| 16 | 歌曲详情编辑 · 输入项操作按钮行 | 同上（`InputItem` 第二行） | 同上 |
| 17 | 自定义源管理 · TIP 行 | TIP 作为 flex item 换到第二行且带 8px 行首缩进（UWP 500/640/800 与模拟均复现） | TIP 改为独立块级 Text，不再参与 `flex-wrap`；UWP 复测 `wraps=[]` |
| 18 | 自定义源管理 · TIP 文本 | 真实 UWP 500/640/800：TIP 文本宽 1077px，父行仅 432/558/702px，文本溢出并贴到屏幕右侧；模拟 320/360/393 同样 `clip=1 spill=1` | 同上；UWP 复测 `clip=0 spill=0 hclip=0`，文本在 432px 内换行 |
| 19 | 歌单详情 · SQ/Hi-Res Badge | 真实 UWP：`SQ` Badge 高 13px、`scrollHeight=14px`，上下各裁切约 1px | Badge Text 加 `leading-4`；复测 `h=16, scrollHeight=16, clientHeight=16` |
| 20 | 榜单 · 左侧分类（中文） | 真实 UWP 1139×732 中文态：「YouTube音乐排行榜」文本 159px、容器 147px，被省略号截断 | `LeftBar` `maxWidth` 180→200，分类项 `px-4`→`px-3`；复测文本区 175px、`scrollWidth=175` 完整显示 |
| 21 | 播放栏 · 歌词/状态行 | 320px：固定时间文本占位后状态行仅 68px，歌词/艺人信息被省略号截断 | 宽度 <360px 时隐藏播放栏时间文本（详情页仍显示）；复测 `clip=0`，状态行获得完整宽度 |
| 22 | 播放栏 · 标题按钮 | 真实 UWP 所有尺寸：标题按钮高 20px，低于 24px 最小触控目标 | 加 `min-h-8`；真实 UWP 复测 `886×32` |
| 23 | 播放栏 · 进度条 | 真实 UWP 所有尺寸：进度条可点击高度仅 12px | `h-6 -my-1.5`：布局高度仍 12px，热区 24px；真实 UWP 复测 `886×24` |
| 24 | 设置 · 基本设置 · 复选框 | 320px：11 个复选框按钮高 23px（<24px），含「通透模式」「使用系统分享」「语言」等 | `CheckBox` 加 `min-h-9`（36px）；真实 UWP 500 复测 36px，320 模拟 `small=0` |
| 25 | 设置 · 播放设置 · 复选框 | 320px：9 个复选框按钮高 23px | 同上；320 模拟 `small=0` |
| 26 | 设置 · 桌面歌词 · 复选框 | 320px：9 个复选框按钮高 23px | 同上 |
| 27 | 设置 · 搜索设置 · 复选框 | 320px：2 个复选框按钮高 23px | 同上 |
| 28 | 设置 · 列表设置 · 复选框 | 320px：4 个复选框按钮高 23px | 同上 |
| 29 | 设置 · 下载设置 · 复选框 | 320px：18 个复选框按钮高 23px | 同上 |
| 30 | 搜索历史卡片 · 清除按钮 | 按钮 `h-8` 仅 32px 高，低于 44px 触控建议 | 改为 `h-11 w-11`（44px） |
| 31 | 搜索输入框 · 清除按钮 | 按钮 `size-9` 36×36，小于 40px 输入框高度 | 改为 `size-10`（40×40），与输入框同高 |
| 32 | 设置项 · 帮助按钮 | `size-8` 32×32，低于 36px 触控目标 | 改为 `size-9`（36×36），并与标签右对齐 |
| 33 | 许可协议弹窗 · 底部按钮 | legacy/真实测量按钮高约 34px（`size="compact"`） | 两个按钮加 `min-h-11`（44px） |
| 34 | 通用菜单项 | 320px：`scaleSizeH(44)=37px`，菜单行低于 44px | `Math.max(44, scaleSizeH(44))`，320 下保持 44px |
| 35 | 榜单左侧分类行 | 320px：分类行高 37px（`scaleSizeH(44)`） | 同上，行高下限 44px |
| 36 | 播放栏 · 封面按钮 | 320px：封面按钮 39×39（`scaleSizeH(46)`） | `Math.max(44, scaleSizeH(46))`，下限 44px |
| 37 | 设置 · 基本设置 · 帮助图标对齐 | 真实 UWP 500：通透模式帮助图标 `x=168`，状态栏帮助图标 `x=243`，随标签长度漂移 | `CheckBoxItem` 传 `fullWidth`，CheckBox 外层 `w-full`，帮助按钮 `ml-auto`；真实 UWP 复测两个帮助图标都在 `x=431` |
| 38 | 设置 · 播放设置 · 帮助图标对齐 | 帮助图标 `x=276`，未贴右 | 同上 |
| 39 | 设置 · 下载设置 · 帮助图标对齐 | 帮助图标 `x=364`，未贴右 | 同上 |
| 40 | 设置列表页 | 真实 UWP 1139：9 个分组按钮横跨整个 1139px，无最大宽度 | `DestinationList` 内容容器 `maxWidth:760, width:'100%', alignSelf:'center'` |
| 41 | 设置 · 基本设置 | 真实 UWP 1139：标签在 x=33，开关在 x≈1100，中间大片空白 | 设置内容容器最大宽 760 居中；真实 UWP 复测复选框 `x=222` |
| 42 | 设置 · 播放设置 | 同上 | 同上 |
| 43 | 设置 · 桌面歌词 | 同上 | 同上 |
| 44 | 设置 · 搜索设置 | 同上 | 同上 |
| 45 | 设置 · 列表设置 | 同上 | 同上 |
| 46 | 设置 · 下载设置 | 同上 | 同上 |
| 47 | 设置 · 音源设置 | 同上 | 同上 |
| 48 | 设置 · 备份与恢复 | 同上 | 同上 |
| 49 | 设置 · 其他 | 同上 | 同上 |
| 50 | 关于页 | 真实 UWP 1139：信息行/链接横跨全宽 | About ScrollView 内容容器 `maxWidth:760` 居中 |

## 验证汇总

- 根测试 `node --test tests`：**236/236**。
- Windows web 测试 `npm run web:test`：**306/306**（新增 legacy CSS 行首规则断言）。
- `npx tsc --noEmit`、`npm run lint`、`npm run web:typecheck` 通过。
- EdgeHTML 模拟 `legacy-browser.mjs`：**61/61**，modern/legacy/edgesim parity diff 0。
- 320×568 EdgeHTML 模拟修复后：全部页面 `overflow=0 clipped=0 spill=0 small=0 overlap=0`；热词/历史/标签/主题/缓存行首 `ml=0`。
- 真实 UWP（EdgeHTML 18.19045，1.0.0.11 Debug x64）修复后：
  - 来源弹窗 TIP：`clip=0 spill=0 hclip=0 wraps=[]`；
  - 桌面歌词主题换行首项 `Pink x=33 ml=0`；
  - 基本设置复选框高 36px、帮助按钮 x=431（右对齐）；
  - 宽屏设置内容 `x=222`（760px 居中）；
  - 播放栏标题按钮 886×32、进度条 886×24；
  - 歌单详情 Badge `h=16 / scrollHeight=16` 不再裁切。
- 局限：未在 Windows 10 Mobile 真机运行；320/360 宽度由 EdgeHTML 模拟验证，真实 UWP 验证覆盖 1139×732 与 500×700。`MetadataEditModal` 五行容器为代码级同模式修复。
