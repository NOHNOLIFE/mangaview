# 2.2.19 需求：去掉画中画，改为播放器模式；播放设置各窗口独立

过程文档，做完即删。分四组同时开工（文件归属见各组），流程按 [agent-workflow](agent-workflow.zh-CN.md) 第 3 节。
基础提交里已经完成：`pip` 一律改名为 `deck`（文件、类名、文案 key、偏好键、测试；行为未变，此刻 `deck` 仍是真实的画中画窗口）。

存档不必兼容旧数据（2.3.0 之前）。**效率优先**：测试只保主路径——每个行为一条断言即可，不为边角逐一补；已删除功能的断言直接删，不改写成别的；相关测试通过即交付，不反复重跑。

浏览器路径：`C:/Program Files/Google/Chrome/Application/chrome.exe`。

## 目标

1. **没有画中画窗口了**（不再用 Document Picture-in-Picture）。原来「打开画中画」的入口改为进入**播放器模式**：同一个窗口里，播放器面板（原画中画面板）盖满整个窗口，退出后回到进入前的界面。
2. **播放设置各窗口独立**（运行时类偏好）：窗口启动时读一次存档，之后只用自己内存里的值、只写不读；任何一项改动都把本窗口的整套播放设置写进存档，下次启动（任何窗口）读到的是最后写入的那一整套。窗口之间不再同步这些设置，也不互相暂停播放。
3. 顶部工具栏加「打开窗口副本」。
4. 面板只存在于主文档：为「装进另一个文档」写的适配全部去掉。

## 共用约定（各组只用不改，属于标注的那一组）

- `ctx.deck`（D1）：`on`（getter，是否在播放器模式）、`enter(file?)`、`exit()`、`entry(file)`（入口的动作）、`look(file) → {pressed, label}`、`play(file)`（中键）、`mount(容器, {keys, resize})`（D2 提供实现，签名不变）。进入 / 退出时派发 `ctx.emit('media', 'deck')`。不再有 `supported`、`window()`、`close()`。基础提交里 `on` 已有（暂时 = 画中画窗口开着）。
- 播放器面板的根元素仍是 `.deck`，装在 `#deckLayer`（D1 建，盖满窗口的一层）里；`mount` 的 `keys` 传 `window`。
- 面板的样式表已在 `index.html` 静态链接（`deck.css` 归 D1：层的样式；`deckview.css` / `decklist.css` / `deckfav.css` / `deckmerge.css` 归 D2）。
- `ctx.prefs.runtime(键, 默认值)`（S）：登记运行时类偏好；`ctx.get` / `ctx.put` 用法不变。
- 用词：界面与文档里叫「播放器模式」「播放器」（英文 Player mode / Player），不再出现「画中画」。

## S 组：播放设置各窗口独立 + 窗口副本（分支 r19/prefs）

文件：`src/core/prefs.mjs`、`src/core/windows.mjs`、`src/reader/transport.mjs`、`src/reader/fold.mjs`、`src/reader/single.mjs`、`src/reader/controlbar.mjs`、`src/reader/toolbar.mjs`、`src/core/overflow.mjs`、`src/media/volume.mjs`、`src/media/autoplay.mjs`、`src/media/follow.mjs`、`src/media/queue.mjs`、`src/media/merge.mjs`、`src/media/subtitles.mjs`、`src/panels/settings.mjs`、`index.html` 的工具栏按钮行、`src/ui/icons.mjs`（只加自己的图标）；测试 `windows` `transport` `transportfold` `follow` `queue` `settings` `toolbar` `subtitles`；README「多个窗口」及各处「在所有窗口同步」的句子、开发约定第 3 节偏好与「多个窗口」、`docs/todo-2.3.0.zh-CN.md` 变更记录一行。

1. `core/prefs.mjs` 增加第三类偏好「运行时类」`prefs.runtime(键, 默认值)`：全部运行时类偏好存在**一个** localStorage 键（`mv2:play`，值为对象）里；本窗口第一次读时载入一次，之后读写都在内存，`put` 任何一项即把整套写回；别的窗口的写入（`storage` 事件）不理会；「还原默认设置」清除它。提供 `ctx.prefs.save()`（立刻把本窗口的整套写回，窗口副本用）。
2. 以下键由设置类（`prefs.sync`）改为运行时类：`playMode`、`scrollRate`、`playRate`、`singleFile`、`loopMode`、`autoplay`、`volume`、`muted`、`playScope`、`playTypes`、`playMarked`、合并进度条的偏好、`follow`、`subs`。随之删掉只为跨窗口同步存在的代码：各 `set(..., local)` 的 `local` 分支、`ctx.emit('transport', 字段, local)` 的第三个参数与读它的地方、「别的窗口改动只更新状态」之类的分支与注释。设置面板里的各项、语言、默认排序仍是设置类（跨窗口同步）；布局类不变。
3. 跟随（`follow.mjs`）：`ctx.deck.on` 时当前曲目变化不滚动正文（正文被盖住，不为此读盘）；收到 `'media','deck'` 且已退出、跟随开着时定位一次。
4. 「打开窗口副本」：顶部工具栏加按钮 `data-act="clone"`（图标 + 文案，排在「全屏」之前，登记进收起顺序）。点击：`ctx.flush()`、`ctx.prefs.save()`，然后 `window.open(location.href, '_blank', 特性)`——应用窗口里（`!matchMedia('(display-mode: browser)').matches`）特性为 `popup` 加与当前窗口相同的宽高、位置右下偏移 32px；浏览器标签页里不带特性（新标签页）。新窗口照常启动，读到的就是这本书、这个阅读位置和这套播放设置（播放列表、播放器模式不复制）。测试只断言：点击后调用了 `window.open`（替身），之前位置与整套设置已写入。
5. 多窗口测试（`windows.browser.mjs`）：原来断言「播放设置跨窗口同步」的改为断言互不影响（一条即可），新开窗口读到最后写入的整套。

## D1 组：播放器模式（分支 r19/deck）

文件：`src/media/deck.mjs`、`src/media/deck.css`、`src/core/deck.mjs`、`src/media/stage.mjs`、`src/media/track.mjs`、`src/media/fullscreen.mjs`、`src/media/mediapanel.mjs` / `.css`、`src/media/shell.css`、`src/ui/middle.mjs`、`src/shelf/actions.mjs`、`src/shelf/bulk.mjs`、`src/panels/help.mjs`、`src/core/lang.mjs`、`src/reader/keys.mjs`、`src/reader/view.mjs`、`src/reader/engine.mjs`、`src/app.mjs`；测试 `deckstage`、`mediapanel`、`filebar`、`tests/core/deck.test.mjs`、`tests/stress/book.mjs` 里的引用，新增 `tests/deckmode.browser.mjs`；README「画中画」一节里入口、窗口、显示位置的部分与按键表的 `Z`、开发约定里画中画窗口的条目。

1. `ctx.deck` 按上面的约定重写，删掉 Document Picture-in-Picture 的全部代码（`requestWindow`、`askSize` 与 sessionStorage 的请求尺寸、`pagehide` 收回等）。
2. **进入**（`enter(file?)`）：停止自动滚动、退出视频全屏、`ctx.flush()`；在 `#deckLayer`（盖满窗口，层级在阅读区与各栏之上、对话框之下；书架等对话框照常可以盖在它上面打开）里 `mount` 面板，`stage.take(面板的 screen)`；`file` 是视频 / 音频时它成为当前曲目并播放（已在播放的不中断）。**退出**（`exit()`）：画面收回页内、销毁面板、回到进入前的界面与焦点。
3. 入口不变、含义改为进出播放器模式：媒体功能面板的按钮、音频卡片的按钮、`Z`、媒体上的中键（进入并播放它）。规则（`core/deck.mjs` 的 `entry`）：已在播放器模式 → 退出；否则视频 / 音频 → 成为当前曲目并进入，图片或没有文件 → 只进入。书架的「添加到播放列表」不再以浏览器支持为条件（文案去掉「画中画」）。
4. **显示位置大幅简化**（`stage.mjs`）：播放器模式开着，当前曲目的画面就在面板里；关着就在页内。删掉「上一次的明确选择」（`want`）、页内的占位（「正在画中画播放 · 点击在此处显示」与那一帧画面）、`back()`。
5. **播放器模式期间阅读区停摆**：全局快捷键、边缘弹出、各栏与侧栏都不响应（`reader/keys.mjs` 开头让路；被盖住的界面 `inert`）；正文视图不因窗口尺寸变化重排、不读图（给 `view` 加暂停 / 恢复，恢复时按进入前的锚点重排一次）。退出后阅读位置不变。
6. **窗口的位置与大小**（只在应用窗口里：`!matchMedia('(display-mode: browser)').matches`；已实测应用窗口里 `resizeTo` / `moveTo` 不需要用户手势，浏览器标签页里无效）：进入时记下当前窗口的外框（`screenX/Y`、`outerWidth/Height`，存 sessionStorage，刷新后仍能还原），把窗口改成播放器的外框（布局类偏好 `deckWindow` = `{x, y, width, height}`，没有记录时位置不动、480×540；夹在当前屏幕的可用区域内）；播放器模式期间窗口尺寸变化后去抖保存，退出时再存一次并还原进入前的外框。窗口最大化或全屏时不改窗口。计算做成 `core/deck.mjs` 的纯函数（核心测试覆盖），真正动窗口的那几行经 `ctx.deck.frame = {can(), rect(), apply(rect)}`，浏览器测试用替身（无头浏览器里是标签页，`can()` 为假）。`mount` 的 `resize` 传 `frame.can()`。
7. 是否在播放器模式记在 sessionStorage：刷新后回到播放器模式（不再改窗口），新开的窗口从阅读界面开始。
8. `tests/deckmode.browser.mjs`：进入（面板在层里、画面进面板）、退出（画面回页内、阅读位置不变）、`Z` 与中键、替身 frame 收到的外框，各一条。

## D2 组：播放器面板（分支 r19/deckview）

文件：`src/media/deckview.mjs` / `.css`、`decklist.mjs` / `.css`、`deckfav.mjs` / `.css`、`deckmerge.mjs` / `.css`、`deckkeys.mjs`、`src/ui/hostdoc.mjs`（删除）；测试 `deck`、`deckarrange`、`deckclip`、`deckstyles`（删除）、`merge`、`origin`、`seekbar`、`sublist`、`thumbkeep`、`virtmark` 里装配面板的部分；README「画中画」一节里面板内容的部分、开发约定里面板的条目。

1. 面板只装在主文档：去掉 `hostDoc`、样式注入、`own`、各处的 `win` / `doc` 参数（直接用 `window` / `document`）；样式表已静态链接。`mount(容器, {keys, resize})` 的签名与返回值不变。
2. 内容区：有当前曲目时画面总在这里，删掉「正在主窗口播放 + 在画中画显示」的占位；没有曲目时仍是一句说明。
3. 标题行右端加「退出播放器模式」按钮（`ctx.deck.exit()`，图标 `exit`，排在「固定」之后）。
4. 按钮行中组加两个按钮（阅读界面被盖住，媒体功能面板用不了）：播放速率（与媒体功能面板同一个组件）、字幕（同一个控件与菜单）。顺序：上一个、下一个、循环范围、合并进度条、播放速率、字幕、音量。窄窗口（480px）下仍不溢出。
5. 按键（`deckkeys.mjs`）：加 `Esc`（没有弹出层开着、焦点不在输入框时）与 `Z` → `ctx.deck.exit()`。
6. 面板现在会铺满任意大小的窗口（原来只是小窗口）：用 `MV_SHOTS` 看 480×540 与 1600×900 两个尺寸的截图，明显不合适的（音频的图过大、列表过宽或过窄、字幕字号）调到合适，不做大改。
7. `deck.browser.mjs` 里依赖真实画中画窗口的段落（打开 / 关闭窗口、请求尺寸、`noDeck`）直接删；面板装进普通容器的断言保留并跟着上面的改动走。

## C 组：去掉跨文档适配（分支 r19/onedoc）

文件：`src/ui/dragscroll.mjs`、`src/ui/hoverpop.mjs`、`src/ui/cycle.mjs`、`src/ui/presetmenu.mjs`、`src/ui/names.mjs`、`src/ui/peeker.mjs`、`src/ui/sortmenu.mjs`、`src/media/filecard.mjs`、`src/media/peek.mjs`、`src/media/sublist.mjs`、`src/media/wave.mjs`、`src/media/marks.mjs`、`src/media/surface.mjs`、`src/media/hud.mjs`、`src/media/trackbar.mjs`、`src/shelf/bookpeek.mjs`、`src/marks/rangepop.mjs`、`src/reader/imagequeue.mjs`、`src/reader/controlbar-dial.mjs`、`src/reader/actions.mjs`；它们各自的测试；开发约定第 9 节「装进别的文档（画中画窗口）的界面…」一条与别处提到另一个文档 / 窗口的句子。

全应用只有一个文档、一个窗口对象。把为「元素可能在另一个文档里」写的代码改回直接的写法：`el.ownerDocument` / `ownerDocument.defaultView` → `document` / `window`，`nodeType === 1` 这类跨窗口判断按需改回 `instanceof`，按窗口各建一份的缓存 / 实例（如 `ctx.fileCard.within(窗口)`、`dragscroll` 的 `install(窗口)`、`WeakMap(窗口 → …)`）收成一份，随之更新注释。

**D2 正在用的导出与 ctx 成员签名不变**（`ctx.fileCard.within(window, {thumb})`、`ctx.media.hud(容器)`、`ctx.media.surface`、`morePop`、`cycle`、`volumeDial`、`trackBar`、`peeker`、`sortItem` 等照常可调用，多余的窗口参数先忽略）；想删、想改名的在报告的「待统筹删除」里列出。只做等价化简，不改行为、不动样式。
