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

## 分组（第三批：接线收尾、文案、图标与样式，同时开工）

这一批按“关注点”而不是目录分工，三组会改到同一批文件的不同位置：**只动自己关注点的那几行**，不顺手整理别的，减少合并冲突。前两批已做的事见 git log（`git log --oneline 3dc3424..HEAD`）。

| 组 | 分支 | 关注点 | 审计报告 |
| --- | --- | --- | --- |
| wiring | `rf3/wiring` | 前两批留下的跨模块接线与重复实现（JS 逻辑） | 各组报告留下的清单（见下） |
| text | `rf3/text` | 界面文案：`src/core/lang.mjs`、各模块的 `extend({…})` 文案块、`t('key')` 的 key、测试里对文案的断言 | audit-ui-text.md（#1、#4、#5、#6、#7、#9、#10、#12），其余报告里的文案条目 |
| look | `rf3/look` | 图标与样式：`src/ui/icons.mjs`、`index.html` 的 sprite 与静态标记、各 css、按钮 / 浮层 / 横幅的 DOM 结构 | audit-ui-text.md（#2、#3、#8、#11、#13、#15、#17、#18、#21），audit-reader.md #15 / #17，audit-pip.md #17 |

### wiring

做（按顺序；每条都是前两批的报告里核对过的接线点，动手前仍要核对）：
1. `ctx.atEdge`：`marks/dock`、`media/piplist`、`reader/controlbar`、`reader/panel`、`reader/toolbar`、`tests/toolbar` 改成直接 import `reader/edge.mjs` 的 `atEdge`，然后从 `app.mjs` 的 ctx 删除。`ctx.atEnd`（`reader/shell.mjs` 用它躲循环依赖）能解开就解开并删除。
2. 偏好默认值只写一处：各处 `ctx.get('键', 默认值)` 里与登记处（`toggle` 的 `def`、`prefs.sync / add` 的第三个参数）重复的字面默认值去掉；`core/prefs.mjs` 里已由 `toggle` 登记的静态条目（如 `focusMode`）去掉。
3. `media/position.mjs`、`media/subtitles.mjs` 里对 `book.mediaPos`、`book.subPick` 的 `Array.isArray` 守卫删除（读入时已归一）。
4. 隐藏 `<video>` 的共用底层：`reader/grab.mjs`（`openVideo` / `until`）、`marks/snap.mjs`、`marks/pbf.mjs`、`reader/view.mjs` 里各自打开隐藏视频 / 限时等待的写法接入 `media/openmedia.mjs`（或把它移到 `core/`、`ui/` 下更合适的位置，全项目只留一份）。
5. 重复实现合一：`reader/autoscroll.mjs` 与 `media/driver.mjs` 的 `avOf`（放 `core/model.mjs`）；`media/subtitles.mjs`、`media/pipfav.mjs` 里的菜单方向键改用 `ui/hoverpop.mjs` 的 `menuKeys`；`media/sublist.mjs` 的固定行高列表改用 `ui/vrows.mjs` + `core/rows.mjs`；`reader/controlbar.mjs` 的多选小勾改用 `ui/dom.mjs` 的 `pickCheck`，`.pick-check` 的样式合成一处；`core/match.mjs` 的 `norm` 与 `core/subtitles.mjs` 的 `fold`、两个 `stem`。
6. `notice`：约 40 处 `notice(null, text)` / `ctx.notice(null, …)` 换成 `say(text)` / `sayKey(key)`（`ui/dom.mjs`），全部换完后删掉旧签名。
7. `reader/keys.mjs`、`reader/actions.mjs` 直接 import shelf 模块：把 `folder`、`files`、`refresh`、`clear`、`locate`、删除等条目改由 shelf 的模块登记到 `ctx.actions`（reader 不再 import shelf）。评估后风险大就跳过并说明。
8. 小项：`app.mjs` 的 `redrawShelf` 里多余的 `if (shelf.open)`、`tapInput` 变量名（文件已叫 `nav.mjs`）；`style.css` 里说 `SIDE_MIN` 在 `marks/dock.mjs` 的注释；`tests/thumbkeep.browser.mjs` 首行注释里的 `media/pip.mjs 的 middle`；ctx 上现在零引用或只有一个文件使用（且能直接 import）的成员再清一遍，`app.mjs` 末尾“其余成员由各模块安装时添加”的注释按现状更新。
9. “同一文件夹只扫一遍”（恢复时 `scan` 与 `looseImages` 各扫一遍同一个文件夹，见 audit-shelf.md #15）：现在 `core/scan.mjs`、`core/loose.mjs` 已拆开，评估能否共用一次列目录的结果；风险大就跳过。

不做：文案（text 组）、图标与样式（look 组）、数据字段改名。

### text

目标：文案精简、统一、对新用户友好；四种语言（en / zh / ja / ko）同步改，含义一致。

做（按顺序）：
1. #1：加一条核心测试检查文案 key —— 代码里 `t('key')` / `sayKey('key')` / `label: 'key'` 等用到的 key 都有定义，定义了的 key 都有人用，四种语言都齐；先让它通过（删无人用的 key）。
2. #10：`lang.mjs` 里只被一个模块用的 key 下放到那个模块的 `extend({…})`；`lang.mjs` 只留多个模块共用的。
3. #4 同义 key 合并（同一句话只留一个 key；含 audit-pip #18、audit-shelf #17、audit-marks-ui #23 的条目）。
4. #5（“图片区段书签与折叠模式只在文件名正序下可用”的 5 句并成 2 句）、#9（啰嗦或难懂的提示按建议改写）、audit-marks-ui #8（四个“边缘弹出”开关的分组名与文案统一）、备份合并提示 `bakMergeHint`（现在搜索预设按 id 取并集，文案要对上）。
5. #7 术语统一：同一概念只用一个词（如 过滤 → 筛选；影音 / 音视频 / 媒体、书 / 书籍 / 书本、书名 / 名称 各定一个）。**保留不改的固定术语：“作品”“散图图集”“过期书籍”**。
6. #6、#12：首次使用与空状态的文案——空书架 / 空书库给出下一步怎么做；“无结果 / 清除筛选”的空状态文案统一。只改文案和极少量的结构（需要新的静态标记时写进报告，由 look 组的范围避开）。

不做：README；图标；按钮从文字换成图标（look 组）。测试里断言的英文文案跟着改。

### look

目标：图标一致、能用图标的地方用图标加 tooltip、同类控件一个样子。外观上的变化要克制：只统一明显不一致的，不重新设计。

做（按顺序）：
1. #11 图标登记统一成一张表（现在两套方式并存）；#2 删除孤儿图标与同形重复图标；加一条核心测试：用到的图标都已登记、登记的图标都有人用。
2. #3（同一功能不同图标、不同功能同一图标）、#21（播放三角实心 / 线条混用）；书架的筛选按钮用漏斗图标、整理顺序按钮用排序图标（如现状不是）。
3. #15：仍显示文字的按钮里，适合的换成图标 + tooltip（`setLabel`），应保留文字的保留（按审计的清单逐个判断）。
4. 浮层盒子样式（audit-reader #15、audit-pip #17：约 7 份几乎相同的 popover 样式）收成一个基类；三套图标按钮样式（audit-reader #17：`.icon-btn` / `.cb-btn` / `#bar .tb`）的 pressed / hover 表现统一。
5. #17 三种手写的横幅（`#access`、`#dbUpgraded`、`#swUpdate`）做成一个共用件（含 `core/windows.mjs` 里不随语言切换的那个）；#18 工具栏里属于别的模块、写死在 `index.html` 的三个按钮改由所属模块登记；#8 排序对话框里当状态变量用的 hidden `<select>`；#13 对话框的静态标记散在 `index.html` 与模块两处的，收到模块里（用 `ui/dialog.mjs`）。
6. 每做完一条用 `MV_SHOTS=<临时目录>` 跑相关测试截图自查外观（截图只放临时目录，不提交）。

不做：文案改写与 key 改名（text 组；新按钮的 tooltip 文案用现有 key，没有合适的才新增并写进报告）、JS 逻辑接线（wiring 组）。

## 之后（统筹）

1. 数据字段改名（书签 `name` / `label` / `at`、`fp`、排序字段等）：第三批合并后单独一组。
2. 文档：开发约定、协作流程、README；版本号；删除本文件。
