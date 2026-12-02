# 需求：图片化列表统一重构（临时文档，做完即删）

规范来源：`docs/tile-ui-proposal.zh-CN.md`（阶段 0 转正为 `docs/tile-ui.zh-CN.md`，此后以转正文档为准）。用户已定：D1 多选勾在左上；D2 名称条按「能否自证」混合（媒体书签只放一个主名）；D3 当前态 = 强调色内嵌环 + 不缩放 + 主动跳转时一次内光，缩略图栏暂不加当前页标记；D4 悬停按钮先每格各一份（本轮不做单例层，B5 不做）。书签面板 4 列改 3 列按文档建议执行（G3）。
用户要求：重构过程中保住现有性能优化；规范文档要正式化、长期维护；2.3.0 之前存档不必兼容，可大胆重构，旧类名在本轮结束时清掉。

## 性能红线（每组都要遵守，交付报告里逐条回答）

1. 虚拟化不动：书架自写窗口、`vgrid`、缩略图栏 / 全屏缩略图的窗口化与「只为可见范围建节点」原样保留；不为统一而改成全量渲染。
2. 状态变化只改 1–2 个格子的类，不遍历全部格子；悬停（hot）经列表根上的事件委托（`pointerover` / `focusin`，不用 `pointermove`，不读布局），每个列表一份监听，不给每格挂监听。
3. 滚动 / 惯性中不更新 hot、不播一次性动画；停下后按最后的指针位置核对一次。
4. 格子上不用 `backdrop-filter`，不对 `filter` 做过渡，不在虚拟容器上用 `:has()`，不对每格用 ResizeObserver / container query；档位由列表在本来就要重算列宽的地方调 `tierOf` 切一次根的 `data-tier`。
5. 每格常驻节点数有上限（lite ≤ 6、full ≤ 12，含伪元素以外的子元素）；角标、悬停层按需创建；不在 `marks/listview.mjs` 的「内容签名 / 只改前后两格」路径上引入全量重建；删除、改名等单项操作只更新受影响的格子（已加载的图、滚动位置、焦点不动）。
6. 现有的图片缓存、懒加载、`IntersectionObserver`（`shelf/card.mjs`、`marks/snap.mjs`）、`covercache`、缩略图 LRU、`ctx.frames` 队列、`thumbs.mjs` 的 Worker 路径一律保留；不得为了上伪元素或槽位而让图片重新解码、重新创建 `img`。
7. 不在手势进行中给 `html` / `body` 加减类；只给具体的格子或列表根加减类。
8. 动画只动 transform / opacity / box-shadow，受影响的格子才动画；`prefers-reduced-motion` 下全部关闭（全局规则已覆盖，要有测试）。
9. 量化：每组跑相关的 `tests/*.browser.mjs`（含 `marklists`、`virtual`、`virtualflow` 这类断言节点数 / 窗口化的）。压力测试（`tests/stress/`）由统筹在改前后各跑一次，子代理不要跑（同一时间只跑一份，会互相干扰）。

## 阶段与分组

### 阶段 0（两组并行，合并后才开阶段 1）

**P0-code：共用件**（拥有以下文件，阶段 1 的各组只用、不改；需要改的在报告里提出）
- 新增 `src/core/tilespec.mjs`、`src/ui/tilekit.mjs`、`src/ui/tilekit.css`、`tests/core/tilespec.test.mjs`、`tests/tilecheck.mjs`（通用断言：槽位象限、状态样式一致、几何不变、reduced-motion、节点预算；各列表的一致性测试调它）、`tests/tiles.browser.mjs`（对 tilekit 自身：合成一个带全部槽位 / 状态的临时页面验证 token、几何、组合、动画、hot 委托与滚动抑制）。
- 接口至少含：`tierOf`（迟滞）、槽位计划、名称条文本规则、`tileRoot`、`slot`、`chip`、`nameBar`、`tickCheck`、`warnMark`、`progressBar`、`hotTracker(列表根, {tile 选择器, 钉住, 滚动抑制})`、`setCur(格, 开, {flash})`、`setPicked`、`setBad / setLoad`、`setTier(列表根, 宽度)`；CSS 含全部 token、槽位几何、状态层、动画、三档变量、reduced-motion。接口要小而稳，文档注释写清用法与「不做什么」。
- 同时负责三个被多组共用、需要先槽位化的现有件，**保持旧导出可用**（阶段 1 各组再迁用法）：`src/media/art.mjs` / `art.css`（类型角标、名称条、`mediaTile` 的外观）、`src/ui/virtmark.mjs` / `virtmark.css`（虚拟书标识 BR 形态；`bookName(el, 文字, 是否虚拟书, {icon:false})`）、`src/reader/fold.mjs` / `fold.css` 里 `.fold-tile` 的格子部分（折叠行 `.fold-row` 不动）。以及 `index.html` 的 `<link>`、`sw.js` 的 `shell`（`node tests/sync-shell.mjs`）。
- 测试：这三个件的现有测试断言（`audiocard`、`virtmark`、`fold`、`filecard`、`mediathumbs` 里涉及的）由本组负责更新。

**P0-docs：规范转正**（只改文档，不碰 src / tests）
- 把 `docs/tile-ui-proposal.zh-CN.md` 转成正式长期文档 `docs/tile-ui.zh-CN.md`：只留规范性内容（原则、槽位表、档位、名称条、状态通道与数值、组合表、多选、当前态、颜色、对比度、动画、组件与性能策略、各列表接入表（列表 → 文件 → 根类名 → 档位）、测试约定、维护规则：改规则必须同时改本文档、`tilespec.mjs`、`tests/tiles*.browser.mjs`）；去掉盘点、迁移批次、备选与待决定、自查这些过程内容；写成「应该怎样」的正向陈述；D1–D4 按上面已定的写成结论。测试布局以本文为准：`tests/tilecheck.mjs` 提供通用断言，`tests/tiles.browser.mjs` 测共用件，各列表一份 `tests/tiles.<列表>.browser.mjs` 调它（不都挤在一个文件里）。本轮不做单例按钮层：写成「每格各一份，位置 / 尺寸 / 顺序 / 图标统一；是否改单例层由压力对比决定」。
- 按提案第 8.1 / 8.2 节改 `docs/dev-guidelines.zh-CN.md`（新增「图片化列表」小节，指向转正文档，只放要点；改掉冲突条文；第 7 节文件清单加新文件；第 8 节测试加一句；第 9 节 getBoundingClientRect 条改写）；`AGENTS.md` 加一行指向 `docs/tile-ui.zh-CN.md`（改任何图片化列表前先读）；`docs/agent-workflow.zh-CN.md` 不动。
- 开发约定里 `tests/core/guidelines.test.mjs` 若检查文档与文件清单同步，一并保持通过。

### 阶段 1（四组并行，基于阶段 0 合并后的提交）

| 组 | 拥有的文件 | 要做 | 优先看的测试（另用 `tests/check.mjs` 与 grep 兜底） |
|---|---|---|---|
| G1 全屏缩略图 | `reader/overview.mjs`、`overview-pages.mjs`、`overview-pick.mjs`、`overview-sheet.mjs`、`overview.css` 中 `.ov-item` 相关部分、`ui/middle.mjs` 若涉及 | B1：槽位化、hot/cur/pick/bad/load 四通道、勾到左上、不缩放、视频格 BR 与页码冲突消除、虚拟书格上的「在原书中显示」按钮进 TR 按钮组、前置标记 el、虚拟书拖动排序不受影响、hot 委托与键盘导航保持 | overview、overviewpick、mediathumbs、fold、virtualflow、readingfocus、marksoverview（缩略图部分）、virtmark |
| G2 书架 | `shelf/card.mjs`、`shelf.css`、`actions.mjs`、`select.mjs`、`layout.mjs` 里与格子外观 / 档位有关的部分、`bookpeek` 接入 | B2：槽位 + 状态层；去掉上抬、「在读」胶囊；勾到左上；书签数 / 评分进 BL、虚拟书 / 类型进 BR、进度条 pg；L 档悬停名称条两行（书名 + 页数·进度），标签与评分明细走 `ctx.bookPeek`；五个悬停按钮进 TR（上限 5，窄卡片按档位收进「⋯」）；过期 / 缺卷进 bad | shelf、shelfui、shelfselect、shelfmarks（书架部分）、rating、virtmark、add、shelforder、shelfsort、coversweep、thumbkeep、zones（若引用） |
| G3 书签格 | `marks/tile.mjs`、`listview.mjs`、`bookmarks.css`、`dock.mjs`、`panel.mjs`、`rename.mjs`、`names.mjs`、`pagemarks.mjs` 之外的书签格部分、`reader/overview-marks.mjs`、`overview.css` 中 `.ov-mark / .ov-sec` 相关部分、`shelf/cover.mjs` 与 `cover.css`（设置封面 `.cp-item`） | B3：名称条 + BR 胶囊（三层压成两层，默认名「书签N」不显示）、状态通道（取消缩小 .88 与双环）、改名 / 删除按钮进 TR、书签面板 4 列改 3 列、全屏书签补上 cur（最近书签）、折叠块 cur/hot | marktiles、marknames、marksfollow、marklists、markfolds、markcross、marksoverview（书签部分）、shelfmarks（书签栏部分）、bookmarks、mediamarks、filecard、audiocard、pbf、readinglist |
| G4 缩略图栏与保险区 | `reader/view.mjs`、`view.css`、`pagemarks.mjs`（缩略图栏角标 / 刻线 / 前置标记）、`zones.mjs`、`overview.mjs` 里缩略图栏的详情框接入 | B4：缩略图栏页节点作为格子根（不再包一层）、hot / bad / load / 槽位（BL 书签数、BR 媒体胶囊、媒体名称条、异常标记、前置标记横线）；`:empty` 判加载改 `.is-load`；窗口化与页高计算不变；保险区封面 cur 环 + hot 白环 + BR 虚拟书图标（取代缩小 .86） | thumbload、thumbkeep、zones、stripwindow、single、readingfocus、mediathumbs、filecard（缩略图栏部分）、audiocard、fold、virtualflow、markfolds（缩略图栏部分） |

共同规则：
- 约定归属：`tilekit.*`、`tilespec.mjs`、`art.*`、`virtmark.*`、`fold` 的格子部分属于 P0-code；G1–G4 只用不改，发现缺口在报告里「待统筹」列出，必要时在自己文件内做薄封装。`index.html` / `sw.js` 的清单、README、开发约定、`docs/tile-ui.zh-CN.md`：各组不改（统筹收尾统一同步）；只在报告里写明「文档需要同步的点」（数值若为观感调整而变，写出新旧值）。
- 每组新增一份 `tests/tiles.<列表>.browser.mjs`（调 `tilecheck`，夹具现场生成），覆盖该列表的槽位象限、cur / hot / pick（及适用的 bad / load）样式与组合、几何不变、节点预算；原有测试里断言旧样式值（缩小 0.88 / 0.93、旧角标位置、双环、旧类名）的更新为新规格，已不存在的功能断言直接删，只保主路径，不反复重跑。
- 旧类名：阶段 1 保留旧类名与新类名叠加，不删旧样式里别组还在用的部分；本组独占的旧样式在本组内直接清掉。
- 视觉要求：当前态必须比现状醒目（复杂小图上也能一眼找到）；多选与当前、悬停同时出现时任何组合都不糊成粗框；用 `MV_SHOTS=<目录>` 截图自查，把截图路径写进报告。

### 阶段 2（统筹）
合并（每合并一个跑 `tests/check.mjs`）→ 全量（后台）→ 失败清单 + 接线派收尾组 → `--failed` 复查 → 全量 → 压力测试改后对比（库 5000 本、单本 5000 页）→ 观感截图自查 → 文档同步（转正文档里观感调整的数值、README 行为描述、sw.js shell）→ 删本文档与提案文档 → 补丁版本号 +1 → 提交（不 push）。
