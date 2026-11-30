# 2.2.16 重构计划（过程文档，做完即删）

目标：提升整体代码质量，让今后的维护升级更顺畅。项目尚未推给真实用户，**存档可以不兼容**，为旧版本保留的兼容代码一律可删；行为（用户看到的功能）与外观保持不变，除非条目里写明。
审计报告（每组的依据，条目编号指它）在 `C:\Users\76077\AppData\Local\Temp\claude\f553ebfa2425a5f7\b44cec9d-6a1e-455a-8672-553582c0295e\scratchpad\audit-*.md`，各组读自己的那份。审计写于第一批之前：第一批已做完的条目（死代码、旧存档兼容、共用小工具替换、同目录内的合并）不要重做，动手前先核对现状。

## 通用规则（所有组）

- 先读 `docs/agent-workflow.zh-CN.md` 的「子代理须知」和 `docs/dev-guidelines.zh-CN.md`（第 0 节红线：只用测试自己生成的临时数据）。
- **只改自己名下的文件**。需要别组文件里的一处小改动（加一个 `export`、改一个 import 路径或调用点）可以做，限于最小改动，并在报告里逐条列出；更大的跨组改动不做，写进报告留给统筹。
- 公共文件：`sw.js` 的 `shell`、`index.html` 的 `<link>` 与 sprite、开发约定第 7 节的文件清单，只增删自己文件对应的行（新增、移动、删除 `src/` 下的文件后三处都要同步，核心测试会检查）；README 本轮不改。
- **文案不改写、key 不改名、图标不换**（下一批统一做）；只删除因为你删代码而没人用的 key。
- 共用小工具（自己名下文件里的同类重复一律换成它们）：
  - `src/core/async.mjs`：`withTimeout(promise, ms)`、`idle(timeout, fallback)`；
  - `src/ui/dom.mjs`：`make('button')` 默认 `type=button`、`setIcon(el, name)`、`setLabel(el, 文字)`、`keepFocus(el)`、`openDialog()`；
  - `src/core/model.mjs`：`isAv(kind)`、`isAvPage(page)`、`kindIcon(kind)`；
  - `src/ui/dialog.mjs`：`onClosed`、`backdropClose`、`dialogHeader`（对话框的关闭收尾、点背景关闭、标题栏）；
  - `src/panels/settings.mjs` 的 `toggle(ctx, {id, group, label, hint?, def?, apply?})`：开关类设置一处登记偏好与条目（`apply(布尔)` 在本窗口与别的窗口切换后调用）；
  - `src/reader/edge.mjs`：边缘唤出；`src/shelf/sweep.mjs`：后台扫描的时间片与读盘队列；`src/marks/listview.mjs` 的 `markGrid`：书签列表控制器。
- 拆文件的标准：一个文件一件事，拆出的部分有清楚的名字和接口；**纯规则（不碰 DOM、不碰 ctx）拆到 `src/core/` 并配 `tests/core/` 单测**；不为了行数硬拆，拆完总行数不应明显变多。
- 安装后一定存在的成员不写 `?.`；删掉的函数、字段同步删注释与测试。
- ctx：不新增成员（确有必要的写进报告）；无状态的工具直接 import，不经 ctx；只有一个文件在用、且那个文件能直接 import 的 ctx 成员，由使用方改成直接 import（`app.mjs` 上的定义由 core 组 / 统筹清理）。
- 审计条目是线索不是命令：动手前重新核对；发现结论不成立或风险明显大于收益就跳过，并在报告里说明。
- 测试：`node tests/run.mjs "<浏览器路径>" 名称…` 只跑相关文件（全机浏览器名额共用，排队属正常）；不跑全量。浏览器测试都从 `tests/harness.mjs` 的 `openBrowser` / `browserTest` 起步；界面的异步变化之后用 `wait` 等到位再断言，不写“操作后立即断言”。只改跟随自己改动而失效的断言与步骤（时序不稳的修补归 tests 组）。
- 分支：在自己的 worktree 里 `git checkout -b <分支名> <起点提交>`（不要用 `git reset --hard`）。按条目分几次提交（英文一句话 + Co-Authored-By 行），不 push、不改版本号。交付前 `npx prettier@3 --write` 改过的文件，核心测试（`node --test "tests/core/*.test.mjs"`）与相关浏览器测试通过。
- 用时以 45 分钟为宜：排在前面的条目先做；做不完就停在测试通过的状态，把没做的列进报告。

## 分组（第二批：跨目录的结构调整，同时开工）

| 组 | 分支 | 名下文件 | 审计报告 |
| --- | --- | --- | --- |
| core | `rf2/core` | `src/core/` 下除 control / engine / fold / pip / playlist / stitch / sections / timeline / selection / subtitles / tilegrid 之外的文件，`src/app.mjs` | audit-core.md |
| reader | `rf2/reader` | `src/reader/`，`src/style.css`，`src/core/control.mjs`、`engine.mjs`、`fold.mjs` | audit-reader.md |
| media | `rf2/media` | `src/media/` 下除 pip*、queue* 之外的文件，`src/core/timeline.mjs`、`selection.mjs`、`subtitles.mjs` | audit-media.md |
| pip-ui | `rf2/pip` | `src/media/pip*`、`src/media/queue*`，`src/core/pip.mjs`、`playlist.mjs`、`stitch.mjs`、`sections.mjs`，`src/ui/`，`src/shelf/presetmenu.mjs` | audit-pip.md、audit-marks-ui.md（ui 部分） |
| shelf-marks | `rf2/shelf` | `src/shelf/`（除 presetmenu.mjs），`src/marks/`，`src/panels/`，`src/core/tilegrid.mjs` | audit-shelf.md、audit-marks-ui.md |
| tests | `rf2/tests` | `tests/`（harness、run、各浏览器测试里时序不稳的等待与断言） | — |

### core

做（按顺序）：
1. #4 分层：`src/core/` 不再 import `reader/`、`ui/`、`shelf/`（现在 `books.mjs` 等仍在引用）。改成事件（`core/events.mjs`）或由 `app.mjs` 装配时注入；做完后在 `tests/core/` 加一条检查：`src/core/` 下的文件只 import `src/core/`。
2. #7 `newBook` 工厂：建书记录只在一处（`core/`）；`shelf/import.mjs` 等调用点改用它（别组文件，最小改动）；之后 `normalize` 只留类型防御，删掉“单文件夹转源”和 `added` 补写；`mediaPos`、`subPick` 等数组字段在读入时归一（使用方的 `Array.isArray` 守卫留给统筹删）。
3. #11 拆 `sources.mjs`（按职责；三张会话 `WeakMap` 收在一个文件里）。
4. #13 其余：`app.mjs` 不放功能代码（`EDGE` / `atEdge` 移到 `reader/edge.mjs`，语言设置条目移到它所属的模块；别组文件，最小改动）；ctx 上只有单个文件在用、且该文件能直接 import 的成员改为直接 import 并从 ctx 删除。
5. #9 偏好：默认值只写一处、登记方式统一（与 `panels/settings.mjs` 的 `toggle` 配合，不另造一套）。
6. #17 重复实现与重复常量（限自己的文件）。

不做：#6（文案下放，下一批）、#12 / #14 / #15 / #20（数据字段改名，单独安排）、#16（横幅，下一批）。

### reader

做（按顺序）：
1. #5 拆 `view.mjs`（998 行）：页名 / 显示名等名称工具移到 `src/ui/` 或 `src/core/` 的新文件（`media/`、`marks/` 的 import 路径最小改动），其余按职责拆。
2. #6 拆 `thumbs.mjs`（缩略图存取、生成队列、视频帧三件事）。
3. 接入第一批的共用件：`controlbar.mjs`、`toolbar.mjs`、`focus.mjs` 的开关设置条目改用 `toggle`；`overview-sheet.mjs` 的对话框接入 `ui/dialog.mjs`；`overview-marks.mjs` 接入 `marks/listview.mjs` 的 `markGrid`（需要它多一个选项时可最小改动 `listview.mjs`）。
4. #18 主滚动容器上的 scroll 监听合并（限 `reader/` 自己的监听；一个入口、按帧合并、各处订阅）。
5. #13（`tap.mjs` 名不符实；`keys` / `actions` 直接 import shelf 模块）、#20、#21（界面与数据分开）。
6. #16：`style.css` 里属于 `reader/` 各部件的规则移到对应部件的 css（属于别组部件的规则原地不动，在报告里列出归属）；#14 先评估，收益不明显就跳过。

不做：#15、#17（样式统一，下一批）、#3。

### media

做（按顺序）：
1. #15 拆 `track.mjs`、#16 拆 `shell.mjs`、#13 `media/marks.mjs`（装配不靠微任务；进度条标记的布局算成纯函数放 `core/` 并配单测；指针移动时不逐标记读布局）。
2. #17 `merge.mjs` 的纯规则移到 `core/` 并配单测。
3. #11 隐藏 `<video>` 的共用底层（一个 `openMedia`，限时、可取消、顺手记录时长）：自己的文件改用它；`reader/` 的视频帧与 `marks/snap.mjs` 的截图是别组文件，不改，报告里列出可接入的位置。
4. #9 余下（`p.time` 删除：`media/queue.mjs` 里的两处写入改读 `S.resume`，别组文件，最小改动）、#8（滚动路径上的监听；`autoplay.watch` 不在每个滚动事件里读布局）、`driver.mjs` 的 `canStep` 不每帧全书扫描（参照 `reader/autoscroll.mjs` 的 `avOf`）。
5. #18 `ctx.media` / `ctx.player` 的对外接口登记在一处（不必改名）；`autoplay.mjs` 的开关条目改用 `toggle`；`sublist.mjs` 的对话框接入 `ui/dialog.mjs`。

不做：#19 的字段改名、#14（queue，pip-ui 组）。

### pip-ui

做（按顺序）：
1. pip #2：预设菜单移到 `src/ui/presetmenu.mjs`，书架的两种预设与画中画的收藏列表共用一份（`shelf/presets.mjs`、`shelf/sort.mjs` 等的 import 路径最小改动）。
2. pip #9：`core/playlist.mjs` 里的区段播放 / 自动滚动规则移到 `core/sections.mjs`（`timeline.mjs` 不再反向依赖 playlist；它的 import 最小改动）。
3. pip #6（音量 / 切换键位判定与 `media/keys.mjs` 共用一份，放 `core/`；`media/keys.mjs` 最小改动）、#7（`reader/` 不直接 import `media/pip.mjs` 的内部实现）。
4. pip #15：固定行高的虚拟列表做成 `src/ui/` 的共用件，`piplist` 改用（`media/sublist.mjs` 是 media 组的，不改，报告里列出）。
5. pip #14（画中画“过滤”三个开关按约定带小勾，与总控栏折叠模式开关同一表现）、#11 / #12 / #16 余下、`queue.mjs` 里等 `sectionsMedia` 的 `queueMicrotask` 删除（`S.only` 已是 getter）、无人用的 `ctx.pip` 成员。
6. ui 部分：audit-marks-ui 的 #9（`notice` 的签名：`notice(null, text)` 约 40 处，改成清楚的两个入口；调用点遍布各组，**只改 `ui/` 的定义并保留旧签名可用**，调用点下一批统一换）、#10 残留。

不做：#17 / #18（样式与文案，下一批）。

### shelf-marks

做（按顺序）：
1. 对话框接入 `ui/dialog.mjs`：`marks/startpick.mjs`、`shelf/cover.mjs`、`shelf/add.mjs`、`shelf/restore.mjs`、`panels/backup.mjs` 的询问框（行为不变；点背景关闭只加在原来就能这样关的对话框上）。`marks/dock.mjs` 的开关条目改用 `toggle`；`panels/backup.mjs` 的 `usage()` 加缓存（设置面板重开不重读）。
2. `shelf/card.mjs`、`shelf/layout.mjs` 的封面键 / 签名 / `1.42` 改用 `shelf/bookcover.mjs` 的导出；`shelf.mjs` 文件头注释里提到已删除的 `util.mjs` 的地方更正。
3. shelf #14（书架打开不靠推断：一个明确的入口）、#16（菜单方向键、Esc 捕获、标签 x 按钮的重复）、#15 余下（恢复对话框拆文件）、#11 / #12 余下（刷新时同名分桶的 O(k²)、导入时每个文件夹扫全部书）。
4. shelf #22：`shelf.css`（1626 行）里四个对话框的样式拆到各自的 css。
5. marks-ui #15（`SIDE_MIN` 的归属）、#19（marks 的共享对象 `S` 的成员登记已做，补安装顺序的说明）。
6. shelf #20（书架网格改用 `core/tilegrid.mjs` + `ui/vgrid.mjs`）：先用 `tests/stress/library.mjs --books=5000` 量，改后不变慢、相关测试全过才保留，否则回退并在报告里说明。

不做：#18（`fp` 结构）、#21（`<input>` 回退路径保留）、文案、字段改名；“同一文件夹只扫一遍”（要改 `core/sources.mjs`，core 组正在拆它，留给统筹）。

### tests

背景：全量 72 个文件 8 个并行约 4 分钟，每次都有 3–6 个文件因时序在并行时失败、单独重试才过，个别（`motion`、`dragscroll`）单独跑也偶发失败。目标：**同样负载下不靠重试也稳定通过**，并缩短最慢的几个。

做：
1. 修稳（只改等待与断言的写法，不改断言的含义，不改 `src/`；确需被测代码配合的写进报告）：
   - `motion`（“Only slowing down into it”“Then slides in over several frames”：逐帧位移）、`dragscroll`（“Keeps moving after release”“No glide after pausing before release”“A second fling … adds up”：惯性）——按真实时间的速度 / 趋势判断，或给足稳定条件；
   - `filebar`（“Selected card: no dimming, no ring”）、`audiocard`（一处样式快照断言在过渡中途取值）、`queue`、`controlbar`、`adjacentmedia`、`readinglist`（“滚动保持流畅”的耗时断言）、`shelfmarks`（约 193 行的等待）、`stepkeys`、`transport`、`pip`（“Moved into the window without a reload or a pause”）、`toolbar`（“Bottom edge needs a short dwell”）、`single`（触摸板翻页）、`seekbar`、`sublist`、`marksfollow`；
   - 通用原因先排查：异步界面变化后立即断言（改 `wait`）、固定 `delay` 当同步手段、过渡 / 动画中途取样式、统一后的 `wait` 每 25 ms 轮询比原来各文件的 60 ms 更快暴露的竞态。
2. 验证方法：把要验证的文件和一批重的文件（如 `transport controlbar sections help toolbar mediamarks thumbkeep overview`）一起跑，重复至少 5 轮，目标文件每轮都在第一次就通过；报告里给出每个文件修之前 / 之后的通过轮数。
3. 缩短最慢的：`transport`（约 88 秒）、`controlbar`（45）、`help`（41）、`sections`（37）、`toolbar`（33）、`mediamarks`（32）、`thumbkeep`（31）——找固定等待、真实时长的播放、重复的建书步骤；能用素材缓存或更短素材的就用；把过长的文件按主题拆成两个也可以（并行度是 8，单个长文件决定总时长下限）。
4. 可选：`windows` 里每个页面各自一套 `connect`，把“再开一个页面并连上”做成 `harness.mjs` 的工具。

注意：其他组同时会改一些测试里跟随功能改动的断言；你只改等待 / 时序，合并冲突由统筹处理。

## 之后的批次（统筹在第二批合并、全量通过后安排）

1. 数据字段改名（书签 `name` / `label` / `at`、`fp`、排序字段等）：单独一组，跨目录。
2. 界面文案与图标：文案 key 的检查测试、同义 key 合并、`lang.mjs` 下放、`notice` 调用点、图标登记统一与孤儿图标、文字按钮换图标、浮层 / 图标按钮 / 横幅样式统一、首次使用的引导、术语统一。
3. 文档：开发约定、协作流程、README。
