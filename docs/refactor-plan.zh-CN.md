# 2.2.16 重构计划（过程文档，做完即删）

目标：提升整体代码质量，让今后的维护升级更顺畅。项目尚未推给真实用户，**存档可以不兼容**，为旧版本保留的兼容代码一律可删；行为（用户看到的功能）保持不变，除非条目里写明。
审计报告（每组的依据，条目编号指它）在 `C:\Users\76077\AppData\Local\Temp\claude\f553ebfa2425a5f7\b44cec9d-6a1e-455a-8672-553582c0295e\scratchpad\audit-*.md`，各组读自己的那份。

## 通用规则（所有组）

- 先读 `docs/agent-workflow.zh-CN.md` 的「子代理须知」和 `docs/dev-guidelines.zh-CN.md`（第 0 节红线：只用测试自己生成的临时数据）。
- **只改自己名下的文件**。需要别组文件里的一处小改动（加一个 `export`、改一个调用点）可以做，限于最小改动，并在报告里逐条列出；更大的跨组改动不做，写进报告留给统筹。
- 公共文件：`sw.js` 的 `shell`、`index.html` 的 `<link>` 与 sprite、开发约定第 7 节的文件清单，只增删自己文件对应的行；README 本轮不改（文案、图标、文档在后面的批次统一做）。
- **文案不改写、key 不改名**（后面的批次统一做）；只删除因为你删代码而没人用的 key。
- 已有的共用小工具，自己名下的文件里的同类重复一律换成它们：
  - `src/core/async.mjs`：`withTimeout(promise, ms)`（超时为 TimeoutError）、`idle(timeout, fallback)`；
  - `src/ui/dom.mjs`：`make('button')` 默认 `type=button`（删掉各处多余的 `.type = 'button'`）、`setIcon(el, name)`、`setLabel(el, 文字)`、`keepFocus(el)`（鼠标点击不夺焦点）、`openDialog()`；
  - `src/core/model.mjs`：`isAv(kind)`、`isAvPage(page)`、`kindIcon(kind)`。
- 安装后一定存在的成员不写 `?.`（去掉掩盖安装顺序问题的可选调用）；删掉的函数、字段同步删注释与测试。
- ctx：不新增成员（确有必要的写进报告）；只有一个文件在用、且那个文件能直接 import 的 ctx 成员，由使用方改成直接 import（ctx 上的定义由统筹在合并后清理，不要自己删 `app.mjs` 里别人还在用的成员）。
- 审计条目是线索不是命令：动手前重新核对（行号已变）；发现结论不成立或风险明显大于收益就跳过，并在报告里说明。
- 测试：`node tests/run.mjs "<浏览器路径>" 名称…` 只跑相关文件（全机浏览器名额共用，排队属正常）；不跑全量。**测试文件开头的启动样板（import、起服务器、起浏览器、cdp / js / wait 等工具的定义，到进入页面为止）不要动**——另一组正在把它们迁到 `tests/harness.mjs`；只改测试体里的断言与步骤。删掉兼容代码后失效的旧存档用例一并删除或改成新格式。
- 提交：按条目分几次提交（英文一句话 + Co-Authored-By 行），不 push、不改版本号。交付前 `npx prettier@3 --write "src/**/*.{mjs,css}" "tests/**/*.mjs" sw.js`，核心测试（`node --test "tests/core/*.test.mjs"`）与相关浏览器测试通过。
- 用时以 45 分钟为宜：排在前面的条目先做；做不完就停在测试通过的状态，把没做的列进报告。

## 分组（第一批，同时开工）

| 组 | 分支 | 名下文件 | 审计报告 |
| --- | --- | --- | --- |
| core | `refactor/core` | `src/core/` 下除 control / engine / pip / playlist / stitch / timeline / selection / sections / fold / tilegrid / subtitles 之外的文件，`src/app.mjs`，`src/panels/backup.mjs`，新建的 `src/core/backup.mjs` | audit-core.md |
| reader | `refactor/reader` | `src/reader/` 全部，`src/style.css`，`src/core/control.mjs`、`core/engine.mjs`、`core/fold.mjs` | audit-reader.md |
| media | `refactor/media` | `src/media/` 下除 pip*.mjs / pip*.css / queue.mjs 之外的文件，`src/core/timeline.mjs`、`core/selection.mjs`、`core/subtitles.mjs` | audit-media.md |
| pip | `refactor/pip` | `src/media/pip*.mjs`、`pip*.css`、`queue.mjs`，`src/core/pip.mjs`、`core/playlist.mjs`、`core/stitch.mjs` | audit-pip.md |
| shelf-ui | `refactor/shelf-ui` | `src/shelf/` 的 shelf / layout / card / filter / filterbar / criteria / presets / presetmenu / shelfsets / picks / select / bulk / tags / rename / rating / actions / sort / order / storage，`shelf.css` | audit-shelf.md |
| shelf-data | `refactor/shelf-data` | `src/shelf/` 的 import / add / addlist / drop / pick / refresh / relink / remove / restore / pairing / cover / covercache / bookcover / util | audit-shelf.md |
| marks | `refactor/marks` | `src/marks/` 全部，`src/core/sections.mjs`、`core/tilegrid.mjs` | audit-marks-ui.md |
| ui | `refactor/ui` | `src/ui/` 全部，`src/panels/settings.mjs`、`help.mjs` 及两者的 css | audit-marks-ui.md |
| tests-a / tests-b | `refactor/tests-a`、`-b` | 还没用 `tests/harness.mjs` 的浏览器测试的启动样板（按文件名各一半） | 见下 |

### core
做：#1（死代码；`following` 归 pip 组）、#2 里 core 自己文件的部分（`normalize` 只留类型防御、`joinLoose` 与启动调用、`looseNames`、`added` 补写、`random`、备份 `format 1` 与 `shelfSort` 特判）、#5（`BY_ID` 补 `shelfPresets`，加测试）、#8（`persist` / `persistFields` 合成带 `keys` 的一条路径，`update` / `updateMany` 合并；对外名字保留）、#9 里的 `isPref` 预编译（不新增偏好 API）、#10（拆出 `core/backup.mjs` 放数据逻辑，逐本序列化、`putMany` 一个事务）、#13 的第 2 点（书目载入搬进 `core/books.mjs` 的 `load()`）与删除 `ctx.pageHold = null` 占位、#3 的第 1 步里**零引用**的 ctx 成员（`normalize`、`updateProgress`、`isLive`、`discard`、`setLang`、`dropThumbs`）。
不做（留给后面的批次）：#4 分层倒置、#6 文案下放、#7 `newBook`、#11 拆 `sources.mjs`、#12 / #14 / #15 / #20 字段改名、#16 提示条、ctx 的大规模改直接 import。

### reader
做：#1（连同 #19：页类型与折叠结果的缓存放在 reader 一侧）、#2、#3、#9（`updateProgress` 不变不写）、#10、#12、#7（reader 与 `core/control.mjs` 里的旧偏好迁移；`sortOverride` 是现行字段不要动）、#8（三处边缘呼出抽成一个 reader 内的小模块，`topInset` 不在 mousemove 里读布局）、#11 与 #4 在自己文件里的替换；另：阅读位置（`session.mjs` 的 `pos:`）改为停止滚动后写 + 离开页面时写（core 审计 #18）。`tests/motion.browser.mjs` 并行时偶发失败（逐帧位移的断言），顺带看能否让断言更稳。
不做：#5 / #6 拆文件、#13、#14、#15 / #16 / #17 样式整理、#18、#20、#21（后面的批次）。

### media
做：#1、#2（去掉转发包装与多余的 `?.`；播放器对象 p 的字段在 `shell.mjs` 的 `build()` 处一次声明并注释；`media.mjs` 文件头登记 S 的成员）、#3（`S.only` 改 getter，去掉 `merge.mjs` 里的 `queueMicrotask`；`queue.mjs` 那处归 pip 组、合并后由统筹清理）、#4（`S.playable` 定义在 `media.mjs`，自己文件里全部改用；局部的 `isMedia` 改名 `isAv`）、#5、#6（`order` 并入 `driver`，`tile` 并入 `art`，`align` 移入 `driver`；`ctx.mediaTile(page, book)` 加可选的 book）、#7 在自己文件里的替换（文案不改）、#9、#10、#12（`ownLine` 进 `core/timeline.mjs`，`paintBar` 不再吃伪播放器）。
不做：#8、#11、#13–#19（后面的批次）。

### pip
做：#1（含 `following` 与冻结导出清单的测试）、#3 在自己文件里的替换、#5（`view.media` 白名单，去掉 piplist / pipmerge 的重复监听）、#8（`pipview.mjs` 拆出文档引导 `ui/hostdoc.mjs`、悬停浮出状态机 `ui/peeker.mjs`、按键 `media/pipkeys.mjs`）、#10（收藏列表：内存缓存、按引用比较「已修改」、紧凑的存储格式，旧格式不兼容）、#11（`queue.mjs` 拆出收藏与整理两个文件）、#13、#16。
不做：#2（并入共用的预设菜单）、#4 / #6 / #9（跨组）、#12、#14、#15、#17、#18（后面的批次）。

### shelf-ui
做：#2 与 #3 在自己文件里的部分（`shelfLayout`、`shelfSort`、预设的 `ordered`、`criteria` 的旧分支；靠 `mv2:shelfSort` 造顺序的测试改成直接写 `rank`）、#5 里的 `rename.mjs` 并入 `tags.mjs`、`storage.mjs` 并入 `shelf.mjs`，自己的文件不再从 `util.mjs` 取东西（`$` 用 `ui/dom.mjs` 的；`util.mjs` 本身由 shelf-data 组处理）、#6（`shelf.mjs` 提供一个「改完重画并通知」的入口，自己文件里统一用它；`S.move` 移到 `sort.mjs`）、#7（先用 `tests/stress/library.mjs --books=5000` 量一次，再做 1–6 点，改后再量，报告里给出对比）、#9（匹配规则移进 `criteria.mjs` 并补单测）、#10（两种预设共用一个存取；搜索预设的当前 id 改存独立偏好）、#16 里的 `kindIcon`。
不做：#13、#14、#18、#20、#22（后面的批次）。

### shelf-data
做：#2（`restore.mjs` / `pairing.mjs` 直接 import `relink.mjs`、`pick.mjs`，不再经 ctx 绕一圈；死导出；多余的 `?.`）、#3 里封面指纹的旧字段回退（`picOf` 等；`card.mjs` 里对应的两行可以一并改）、#4、#5 里的 `util.mjs`（`digest` 移到 `core/match.mjs`，`anchor` 留在书架内合适的文件，自己的文件改完后若 shelf-ui 组的文件还在引用就保留文件、在报告里说明）、#8、#11、#13（封面的键、签名、比例常量在 `bookcover.mjs` 一处定义，自己文件里全部引用；去掉对 `ctx.saveThumb` 的替换）、#15（恢复时同一文件夹只扫描一遍，`planRestore` 抽成纯函数）。
不做：#12（先量再定，时间够再做）、#18、#21。

### marks
做：#1 在 marks 里的部分（`bare` / `ensure` / `sweep` / `fillNames` 与 pbf 的 `legacy` 分支；`name()` 退化为纯函数）、#5、#4（书签面板与书架书签栏共用一个列表控制器；`reader/overview-marks.mjs` 不动）、#12 / #13 / #19 / #20 / #21 / #24 在自己文件里的部分、#18（`bookmarks.css` 里重复的块合并）。另：`tests/shelfmarks.browser.mjs:248` 的断言在当前版本就是失败的（书签格子最小宽度改成 106px 后，260px 宽是两列），按现行行为改断言与注释。
不做：#14 字段改名（后面的批次统一做）。

### ui
做：#6（新建 `ui/dialog.mjs`：关闭守卫、点背景关闭、标题栏；先接入 `ui/confirm.mjs`、`panels/settings.mjs`）、#7（`panels/settings.mjs` 导出声明式的开关登记函数，一处完成偏好登记与条目；自己文件里的条目改用它）、#10（`step` 移到 `core/cycle.mjs`，`cycle.mjs` 用 `dom.mjs` 的 `make` / `icon`，`viewmode` 不再造哑按钮）、#16、#17、#22、#2 / #3 在自己文件里的替换。
不做：#8 文案、#9 `notice` 签名、#23（后面的批次）。

### tests-a / tests-b
把还在复制启动代码的浏览器测试（`grep -L browserTest tests/*.browser.mjs tests/browser.mjs`，40 个；tests-a 做文件名排序的前 20 个，tests-b 做后 20 个）改成用 `tests/harness.mjs` 的 `openBrowser`（用法见该文件开头的第 2 种）：删掉各文件自己的服务器、启动、WebSocket、`cdp` / `js` / `wait` / `shot` / `click` / `tap` 等定义，从 `openBrowser` 的返回值里取；签名不同的本地工具（如带虚拟键码的 `key`）保留在文件里。**测试体原样保留、不改缩进**（保持在 `try { … } finally { await t.close(); }` 里），结尾的「页面没有抛出异常 + PASS」换成 `t.pass('…')`。语言、窗口大小、自动播放、是否注入素材按原文件的写法传给选项；原来在导航之后才 `js(MEDIA_FIXTURES)` 的改用 `media: true`。每迁一个文件单独跑一遍确认通过（原来就失败的 `shelfmarks` 除外，它的断言归 marks 组）；`harness.mjs` 缺的通用能力补进去（两组都可能改它：只加不改已有行为，写进报告）。报告里列出迁移中发现的并行时不稳的文件。

## 之后的批次（统筹在第一批合并、全量通过后安排）

1. 跨目录的结构调整：core 不再引用 reader / ui（事件化）、`newBook`、拆 `sources.mjs`、`view.mjs` / `thumbs.mjs` 拆分与名称工具移到 ui、隐藏 video 的共用底层、预设菜单移到 ui 并让画中画的收藏列表共用、对话框与设置项在各模块的接入、`media` 的文件拆分、数据字段改名。
2. 界面文案与图标：文案 key 的检查测试、同义 key 合并、lang.mjs 下放、图标登记统一与孤儿图标、首次使用的引导、术语统一。
3. 文档：开发约定、协作流程、README。
