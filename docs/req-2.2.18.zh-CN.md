# 2.2.18 需求与设计（过程文档，做完删除）

两部分：第 0–8 节用「标记范围 + 虚拟书」取代区段书签与两个折叠模式；第 9–12 节是同批的其他需求（书签列表里的折叠、总控栏、媒体功能面板、跟随）。规则按 [开发约定](dev-guidelines.zh-CN.md)，流程按 [agent-workflow](agent-workflow.zh-CN.md)。
术语：按开发约定写「虚拟书」（不写「书籍」）、「媒体」（不写「音视频」）、「筛选」。

## 0. 概念

- **虚拟书**：一本内容全部引用自其他书的书。只有文件内容是引用，其余状态（书名、封面、标签、评分、位次、阅读位置、书签、播放位置）都是它自己的。
- **原书 / 原页**：被引用的那本书和那一页。引用总是指向非虚拟的书（在虚拟书里取内容时沿用它的引用，不嵌套）。
- **片段**：一次添加进虚拟书的内容，由若干连续的页组成；图片是整页，媒体页可以带时间范围。
- **标记范围**：取代「添加区段书签」的操作：两次触发定出一段范围，随即添加到某本虚拟书。范围不保存在原书上。

## 1. 数据

- 书目记录：`virtual: true`，没有 `sources`，`ordered: 'manual'`（只有手动顺序）。判断一律用 `isVirtual(书)`；`isLoose` 改为「不是虚拟书且没有源」。
- 页：`{name, file, ref: {book, page}, clip, a?, b?}`。
  - `name`：生成的唯一 id，不随编辑、排序变化（书签、阅读位置、播放位置按它记）；同一原页可以被引用多次，各是不同的页。
  - `file`：原页的文件名（类型、显示名照常由它得出）；`ref`：原书 id 与原页名；`clip`：片段 id，相邻且 `clip` 相同的页是一个片段。
  - `a` / `b`：媒体的时间范围（秒，毫秒精度），省略为文件开头 / 结尾。
  - 尺寸、时长等页记录在添加时从原页抄一份，之后照常各自更新。
- 取文件只改 `core/sources.mjs` 的 `source(书, 页)`：页带 `ref` 时转到原书的原页。缩略图、视频画面的会话缓存按原页的键，不读第二遍；媒体片段的缩略图取 `a` 处的画面。字幕沿用原页配对的字幕。
- 引用失效（原书过期、原页所在的源暂时找不到、原页不在页表里）：该页不显示、记录保留，恢复后回到原来的位置；原书的可用状态变化后重算引用它的虚拟书。全部页都失效的虚拟书算过期。
- 删除原书：确认框写明「N 本虚拟书里来自这本书的内容会一并移除」，确认后移除这些页（连同其上的书签）。
- 多窗口：虚拟书的页表是用户数据，经 `ctx.persist` 保存，两个窗口都改时以后写入的为准。
- 备份：虚拟书与其他书一样导出、按 id 合并；引用的书不在本机时按失效处理。
- 区段书签的 `end` 字段不再读写，不写转换。存档结构的变化在 `docs/todo-2.3.0.zh-CN.md` 的变更记录各记一行。

## 2. 虚拟书作为一本书

- 在书架、书库、阅读列表、跨书循环、书架预设、筛选、书架书签、播放列表里与普通的书相同；新建的进书架、排最前。可以重命名、设置封面（默认取第一页）、加标签、评分、删除（只删记录）。
- 不适用的入口：刷新、恢复、定位原文件、导入 .pbf 不出现；排序对话框的选项 `aria-disabled` + 变暗，悬停与点击提示「虚拟书按手动顺序排列，在全屏缩略图里调整」。
- 没有内容的虚拟书可以存在，阅读区显示空状态与「标记范围」的用法提示。
- 书签：在虚拟书里添加的书签只属于虚拟书，不写回原书；原书的书签不显示在虚拟书里。媒体书签记实际的文件时间。
- 定位：书签、播放列表项、最近书签都定位到它们所在的书（在虚拟书里产生的就定位到虚拟书）。
- **在原书中显示**：文件行图片的按钮区、媒体功能面板的标记组（第 11 节）与画中画功能栏各有一个按钮，排在各自一组的末尾、只在虚拟书的页上出现，切到原书并定位到原页（媒体定位到当前时间，不改播放状态）；原书不可用时 `aria-disabled` 并说明原因。提示里带原书的书名。

## 3. 媒体页的时间范围

带 `a` / `b` 的媒体页，它自己的时间轴就是 `[a, b]`（`core/timeline.mjs`），始终生效、没有开关：

- 进度条只显示这一段，时间显示为「范围内已播 / 范围总长」；点击、拖动、快进 / 快退、跳字幕落在范围外时取到范围内。
- 起播、播放位置记忆、单文件循环都在范围内；播到 `b` 即算这个媒体播完（照常接续）。
- 合并进度条按每项的时间轴拼装：带范围的页用它的范围，其余用整个文件。
- 播放列表里带范围的项在文件名后显示范围（如 `01:20–03:45`）。

## 4. 标记范围

入口不变：长按 `Shift+F` / `Shift+Enter`、书签面板的按钮、文件行（图片）与标题行 + 播放行组件（媒体）的按钮。名称一律改为「标记范围」。

1. **第一次触发**：在当前位置放下前置标记。位置的取法同「添加书签」（图片取屏幕中央所在的页，媒体取它的当前时间）。
   - 前置标记只在本窗口内存里、属于放下它的那本书；各入口的「[ ]」图标左半边亮起（配色 `--virt`），缩略图上与进度条上标出它的位置。
   - 图标 `bm-section` 的线条比现在略粗。
   - 有前置标记时，按钮悬停或键盘聚焦弹出（`ui/hoverpop.mjs`）「跳到前置标记」「取消标记」。
   - 在另一本书里再触发：前置标记改放到这本书的当前位置，并提示。
2. **第二次触发**：在当前位置放下后置标记，算出范围，打开「添加到虚拟书」对话框（第 5 节）。确认后清除前置标记；取消则保留前置标记。
3. **范围的规则**（纯规则，`core/`，配单测）：
   - 按当前页序取两个位置之间的页，先后不限（后置在前置之前时对调）；图片与媒体可以混在一段里。
   - 只收录当时没被折叠的页（如图片模式下不收录中间的媒体）。
   - 两端所在的页总是算在内。图片不裁，整页收录。
   - 两端是媒体时按时间裁：前端从它的时间起（离开头不到 3 秒算从 00:00 起，不记 `a`），后端到它的时间止（离结尾不到 3 秒算到结尾，不记 `b`）；中间的媒体整个收录。
   - 裁出来不足 3 秒的按整个文件收录。两次触发在同一处即收录当前这一页 / 这个文件。
   - 在虚拟书里标记：收录的是各页的原页，时间范围在该页已有的范围之内。
4. 单击 `Shift+F`（上一个书签）等其余按键不变。

## 5. 「添加到虚拟书」对话框

标记范围与全屏缩略图的多选共用（`ui/dialog.mjs`）：

- 顶部一行摘要：图片页数、媒体个数、媒体总时长（时长未知的不计并注明）。
- 列表：第一项「新建虚拟书」（选中时显示书名输入框，默认名为当前书的书名，重名加序号），其下是已有的虚拟书（封面、书名、页数），默认选中上次添加到的那本，没有则选中「新建」。
- 位置：「末尾」（默认）/「开头」。精确位置在全屏缩略图里调。
- 方向键或点击改选，回车或「确定」确认（双击直接确认），`Esc` 或「取消」取消；悬停只高亮、不改选。
- 确认后不切书、不滚动，提示「已添加到《书名》」。一次添加是一个片段。

## 6. 全屏缩略图：多选与编辑

多选对所有的书可用，交互与书架多选一致（`--pick`、打勾圆标）：

- 右键点选 / 取消点选一页，`Shift`+右键选中从上一次点选到这里的一段（按当前显示顺序，只在搜索、筛选的结果内）；折叠块不能点选。左键、`空格` / `Enter` 照常跳转并关闭。
- 有点选时 `Esc` 先取消全部点选（搜索框里的 `Esc` 仍先清空搜索）；关闭全屏缩略图、切书即退出多选。
- 标题行加「批量操作」按钮（`ui/hoverpop.mjs`，同书架的批量操作菜单，角标为点选数）：顶部一行「已选 N 页」与「退出多选」；没有点选时菜单只有一句提示「右键点选页，可批量操作」。
  - 所有的书：「添加到虚拟书 N」（按显示顺序，媒体为整个文件或它已有的范围；打开第 5 节的对话框）。
  - 虚拟书另有：「移到开头 N」「移到末尾 N」（保持它们之间的先后）、「移除 N」（先确认，说明不删除原文件、不影响原书，其上的书签一并删除）。
- **拖动排序**（只在虚拟书、且没有搜索词和类型筛选时）：按住已点选的页拖动即移动全部点选的页，格子之间显示插入位置，靠近上下边缘时列表自动滚动，`Esc` 取消；未点选的页上按住拖动仍是拖动滚动。有搜索或筛选时拖动不可用并提示原因。
- **片段**：虚拟书的全屏缩略图里，每个片段的首页带一个片段标记（`--virt`）；右键点这个标记即点选 / 取消点选整个片段。
- 编辑后阅读位置留在原来的页上（按页名）；只更新受影响的格子。缩略图栏不加多选。
- 有失效的页时，标题行显示「N 页不可用」，批量操作菜单里另有「移除不可用的页」（先确认）。

## 7. 虚拟书的标识

一个图标（`book-virtual`）加一个配色（`--virt`，建议紫色 `#b08cff`，与强调色、`--pick` 都分得开），做成一个共用件，各处不各画一套。「标记范围」的图标、前置标记、片段标记也用 `--virt`，`--sec` 删除。

- 书架卡片：封面左上角的实底角标；书详情框（`ctx.bookPeek`）里注明「虚拟书」与来源的书数。阅读区首尾保险区的封面、上一本 / 下一本同样带角标。
- 阅读界面：顶部工具栏书名前的图标；缩略图栏与全屏缩略图的书名处同样。
- 播放列表（画中画）：虚拟书的书名小标题带图标并用 `--virt`；它的项左侧一条 `--virt` 细线。
- 书架书签栏、全屏书架书签：虚拟书的分组带同一标识。
- 「添加到虚拟书」对话框的列表。

## 8. 退役

- 区段书签：`end` 字段、「选择起点」对话框（`marks/startpick.*`）、配对 / 嵌套 / 交叉 / 分层的规则、书签列表里的区段两项、缩略图与全屏缩略图的区段范围、进度条上的区段标记、最近书签里的区段终点、备份合并里的区段终点、图标 `bm-end`。
- 图片折叠模式、影音折叠模式：两个偏好、总控栏的「折叠模式」按钮、媒体功能面板与画中画的「影音折叠模式」按钮、「本书没有区段书签」提示、图片区段只在文件名正序下可用的全部规则与排序对话框的限制、播放列表的折叠（「已折叠 N 项」）、列表项的区段标记位。
- 保留：按滚动模式的折叠（图片模式折叠媒体、影音模式折叠图片）及其折叠行、折叠块；退出的文案见第 9 节。全文不再出现「折叠模式」，「折叠」只作为现象的描述。
- 文档：README 两个语言版本的相应段落、开发约定第 3 / 5 / 9 节里关于区段与折叠模式的条目、帮助图示的键位说明。

## 9. 书签列表里的折叠、退出的文案

- 三个书签列表（书签面板、书架书签栏、全屏书架书签）里，所在页被折叠的书签不逐个显示：连续的一串合成**一个折叠块**，占一格，不再是独占一行的横条（`core/tilegrid.mjs` 的 `band` 随之删除）。例：影音模式下 1–5 号是图片书签、6–8 号是视频书签，列表里是一个折叠块加 6、7、8 三格。
- 折叠块就是缩略图列表里的那一个（`ctx.fold.tile`：一叠错开的小图 + ×N），样式与尺寸相同，不另画一套：书签面板、书架书签栏同缩略图栏，全屏书架书签同全屏缩略图。小图的尺寸固定、不随格子放大，高度不超过一格，明显小于未折叠的书签图。
- 跨书：书架书签栏与全屏书架书签都把各书的书签首尾相接再合并（`marks/list.mjs` 的 `crossFolds`）。跨了书的一串（含连续多本整本被折叠的书）合成一个折叠块，独立成组、没有书名小标题，无论多少本只占一行；整本都在其中的书没有自己的分组。全屏书架书签原来的「已折叠 · N 本书」分组（每本一格）删除。
- 点击 / `Enter` 跳到这一串的第一个书签，提示「已折叠 N 个书签（M 本书）」；`F` / `Enter` 照旧跳过被折叠的书签。
- **现状待查**：反馈称影音模式下左侧的书架书签栏看不到折叠块、被折叠的书签仍各占一格。实现前先用测试数据复现，并补上覆盖这一情形的测试。
- **「漫画模式」改名「图片模式」**：滚动模式的名称、提示、帮助图示、README 两个语言版本、开发约定全部改（四种语言；内部的值 `comic` 不变）。机械替换，由统筹用脚本做。
- 文案：「退出折叠」一律改为按当前滚动模式写的「退出影音模式」/「退出图片模式」，动作是回到混合模式——折叠行上的按钮、整本被折叠时的说明与按钮、切书确认框。相应的句子改为「内容已被折叠，请退出影音模式或切换书」「其他书均被折叠，请先退出影音模式」「其他书的内容均被折叠。是否退出影音模式？」（图片模式同理）。

## 10. 总控栏：控制行重排

```
[上一本][书首][书尾][下一本]    [滚动速率][滚动模式] (自动滚动) [单文件模式][循环][自动播放]    [⋯][固定]
```

- 「自动滚动」圆形主按钮回到控制行正中：相对总控栏居中，不随两侧按钮的数量偏移。文件行的媒体播放键仍在文件行最左。
- 中区紧贴主按钮：左边是滚动速率、滚动模式，右边是单文件模式、循环、自动播放。左区靠左：上一本、书首、书尾、下一本。右区靠右：「⋯」（有按钮被收起时才出现）、固定。「折叠模式」按钮删除（第 8 节）。
- **自动播放**：开关按钮（按下 = 开），就是原来设置面板里的「自动播放」（同一个偏好），设置面板里不再有这一项。图片模式下 `aria-disabled` 并说明原因。
- 观感：区与区之间靠间距分开，不画分隔线；强调色只用于主按钮、开着的开关和轮换按钮的当前状态，切书与书首 / 书尾用普通色。总高 `BAR_H`、两行不变。
- 窄窗口：不换行，主按钮始终在正中；按「书首、书尾、单文件模式、循环、自动播放、滚动速率、滚动模式、上一本、下一本」的顺序收进「⋯」，主按钮与固定从不收起。

## 11. 媒体功能面板：精简

约 460 × 150，仍是三段：

- 头部：类型图标 + 文件名（点击切换跟随，第 12 节），右端「画中画」「全屏」。
- 主区（一行）：「上一个媒体」「下一个媒体」两个大按钮，音量（静音键、滑杆、百分比）。播放速率的滑杆和一排档位删除。
- 底部（一行图标按钮，两组）：
  - 标记：添加书签、标记范围、设置为封面、在原书中显示（只在虚拟书的页上）。
  - 播放方式：播放速率、循环范围、合并进度条、字幕。
- **播放速率**是一个显示当前倍数的按钮，与总控栏的滚动速率按钮是同一个组件（`reader/controlbar-dial.mjs`）：悬停或键盘聚焦弹出滑杆与常用档位，点击回到 1.0×，滚轮或方向键逐档。
- 不可用的按钮照旧变暗占位。

## 12. 跟随

- 点击媒体的文件名（总控栏文件行、媒体功能面板的头部、画中画功能栏的标题行，同一个文件名按钮）不再是定位一次，而是开 / 关「跟随」。文件名旁有一个图钉图标（新图标，与「固定」的 `pin-*` 不同）：开着时为强调色，关着时变暗；文件名与图钉是一个按钮（`aria-pressed`），提示写「跟随：开 / 关」。
- 开着时：当前曲目每次变化（播完接续、上一个 / 下一个、点播放列表里的项、载入收藏列表），主窗口自动跳到它所在的页并居中、落焦，必要时切书；打开跟随的那一刻也跳一次。只定位，不改播放状态。经现有的 `ctx.media.queue.locate`，不另写一套。
- 自动滚动运行中不跟随（它自己带着走）。曲目所在的页被折叠时落在它的折叠行上。
- 是设置类偏好（记住、跨窗口同步、「还原默认设置」重置），默认关。
- 播放列表每项上的「定位」不变（定位一次）。图片的文件名不变（可选中的文字）。

## 13. 分批与分组

通用规则（[agent-workflow](agent-workflow.zh-CN.md) 第 2、3 节）在本批的落法：

- 一个文件只属于一组。下表没列到、又确实要改的文件：没有别的组在用就改并在报告里列出；属于别的组就不改，写进报告的「留给统筹接线」。
- 公共清单各组只增删自己的行：`ui/icons.mjs`（按 id 字母序；自己不再用且全仓库没有别的使用方的图标随手删掉，还有别组在用的留着）、`index.html` 的 `<link>`、`sw.js` 的 `shell`（`node tests/sync-shell.mjs`）、README 两个语言版本、开发约定第 7 节、`docs/todo-2.3.0.zh-CN.md` 的变更记录。
- 别组的文件还在用的名字（文案 key、导出、ctx 成员、偏好）不删：留一个不起作用的版本，写进报告的「待统筹删除」。已知的见各组备注。
- 别组的测试因为自己的改动而失败时不去改它，写进报告。

### 第一批（五组并行，基础提交之上）

基础提交已做：「漫画模式」改名「图片模式」；文案 key `secAdd` 改名 `rangeMark`（「标记范围」）；`--virt`（`style.css`）。

**跨组约定**

- **时间范围**就是页记录上的 `a` / `b`（秒，可只有一个）。A2 直接读它；B 在建页时写它。任何书的页带了 `a` / `b` 都按第 3 节生效（测试里可以直接给普通书的页写这两个字段）。
- **`ctx.virtual`**（B 提供，`core/virtual.mjs` 是规则、界面一侧的模块由 B 自定）：
  - `is(书)`、`list()`（全部虚拟书）、`originOf(书, 页) → {book, page} | null`（失效为 null）、`lost(书) → 失效的页数`。
  - `create({title, items, where?}) → 书`、`append(书, items, where = 'end' | 'start')`：`items` 是 `[{book, page, a?, b?}]`（书与页的对象；书是虚拟书时取它的原页，范围取在该页已有的范围之内）。一次调用是一个片段。
  - `move(书, 页名[], 插入位置)`、`remove(书, 页名[])`（连同其上的书签）。
  - 变化经现有的书目更新途径通知（`ctx.persist` 与相应事件），不另设事件。
- **「标记范围」的入口**（长按键、书签面板、文件行、标题行、媒体功能面板的按钮）第一批保留，内部的 id 仍是 `section`，都调用 `ctx.marks.markRange(播放器?)`（A1 提供；第一批里它只转给 `ctx.range?.mark(播放器?)`，`ctx.range` 由第二批的 C 提供）。
- **折叠块**：`ctx.fold.tile`（`reader/fold.mjs`，A2 的文件）A1 只用不改；要改它的样式或接口时写进报告。
- **跟随**的范围：总控栏文件行、媒体功能面板的头部、画中画功能栏的标题行（都经 `ui/names.mjs` 的文件名按钮）。

| 组 | 分支 | 内容 |
| --- | --- | --- |
| A1 书签侧 | `r18/marks` | 第 8 节的区段书签部分；第 9 节的书签列表折叠（含「现状待查」） |
| A2 折叠与时间范围 | `r18/fold` | 第 8 节的折叠模式部分；第 3 节；第 9 节的退出文案 |
| B 虚拟书底座 | `r18/virtual` | 第 1、2 节（「在原书中显示」的按钮留给第二批，只提供能力） |
| F 总控栏 | `r18/controlrow` | 第 10 节 |
| G 媒体功能面板与跟随 | `r18/panel` | 第 11、12 节 |

**A1** 

- 文件：`src/marks/` 全部（`startpick.*` 删除）、`media/marks.mjs`、`media/media.css`（进度条标记）、`core/recent.mjs`、`core/barmarks.mjs`、`core/tilegrid.mjs`、`reader/overview-marks.mjs`、`reader/overview.css`（书签与区段的部分）、`shelf/cover.mjs`（设置封面里的书签列表）。
- 测试：`sections`、`startpick`（删除）、`bookmarks`、`marklayers`、`markfolds`、`marklists`、`markcross`、`marknames`、`marktiles`、`marksfollow`、`shelfmarks`、`mediamarks`、`pbf`、`core/list`、`core/recent`、`core/barmarks`、`core/tilegrid`、`core/pbf`。
- 备注：`ctx.marks` 里别组还在用的成员（`ranges`、`mediaRanges`、`sectionable`、`sectionHint`、`canSection`、`entries`、`isMedia` 等）留不起作用的版本（空数组、可用、空串），文案 key `secStart`、`secEnd`、`secOnlyName` 同理，列入「待统筹删除」。`core/sections.mjs` 是 A2 的文件：只去掉对 `starts`、`layers` 的引用。`core/backup.mjs` 的区段终点合并由 B 删。图标 `bm-section` 的造型、`ui/dom.mjs` 里它的配色留给第二批。

**A2**

- 文件：`core/fold.mjs`、`core/sections.mjs`、`core/engine.mjs`、`core/timeline.mjs`、`core/stitch.mjs`、`core/playlist.mjs`、`media/sections.mjs`、`media/merge.mjs`、`media/pipmerge.*`、`media/queue.mjs`、`media/queuefav.mjs`、`media/queuesort.mjs`、`media/pipview.*`、`media/piplist.*`、`media/filecard.*`、`media/driver.mjs`、`media/player.mjs`、`media/position.mjs`、`media/seekbar.mjs`、`media/keys.mjs`、`media/media.mjs`、`media/shell.*`、`reader/fold.*`、`reader/engine.mjs`、`reader/transport.mjs`、`reader/session.mjs`、`reader/keys.mjs`。
- 测试：`fold`、`transportfold`、`transport`、`pipfold`、`pip`、`piparrange`、`pipstage`、`merge`、`filecard`、`audiocard`、`seekbar`、`queue`、`playback`、`readinglist`、`background`、`motion`、`single`、`core/fold`、`core/sections`、`core/engine`、`core/timeline`、`core/stitch`、`core/playlist`、`core/position`。
- 备注：两个偏好 `sectionsImage`、`sectionsMedia` 及其 setter 直接删（总控栏、媒体功能面板里读它们的按钮在 A2 的分支里不起作用，由 F、G 各自删掉）。`core/sections.mjs` 的 `starts`、`layers` 及其单测留着，列入「待统筹删除」。`reader/sort.mjs` 里折叠模式对排序的限制由 B 删。`media/pipview.mjs` 传给标题行的 `locate` 不动（G 的组件忽略它，合并后统筹删）。

**B**

- 文件：新 `core/virtual.mjs`、`core/sources.mjs`、`core/status.mjs`、`core/normalize.mjs`、`core/backup.mjs`、`core/rebind.mjs`、`core/model.mjs`、`core/sortplan.mjs`、`core/books.mjs`、`core/merge.mjs`、`core/store.mjs`、`core/sidecars.mjs`、`src/shelf/` 全部（`cover.mjs` 除外）、`panels/backup.mjs`、`reader/shell.*`、`reader/sort.mjs`、`ui/sortmenu.*`、`reader/thumbs.mjs`、`reader/toolbar.mjs`（只做入口的隐藏）、`app.mjs`（装配）。
- 测试：新 `core/virtual`、`virtual`；`core/sources`、`core/status`、`core/normalize`、`core/backup`、`core/model`、`core/sortplan`、`core/merge`、`core/restoreplan`、`shelf`、`shelfui`、`shelfsort`、`shelfselect`、`shelforder`、`import`、`add`、`rating`、`toolbar`。
- 备注：新建虚拟书在第二批才有界面入口，这一批经 `ctx.virtual` 建、用测试覆盖（打开、滚动、缩略图、媒体播放、书签、删除原书、引用失效与恢复、备份、多窗口）。`reader/sort.mjs`：删掉图片折叠模式对排序的限制（`sectionsImage` 的三处与相应文案），换成虚拟书的限制。「导入 .pbf」的入口在 A1 的 `marks/` 里时不改，写进报告。

**F**

- 文件：`reader/controlbar.mjs`、`reader/controlbar.css`、`core/control.mjs`、`core/overflow.mjs`、`media/autoplay.mjs`、`panels/settings.*`、`reader/filebar.*`、`core/filebar.mjs`、`ui/cycle.*`。
- 测试：`controlbar`、`controlpin`、`bars`、`resize`、`settings`、`zones`、`core/control`、`core/overflow`、`core/filebar`。
- 备注：「折叠模式」按钮与它的二级按钮、相应文案删除；媒体功能面板与画中画还在用的文案 key（`cbSecMedia`、`cbSecMediaTip`、`cbNamed` 等）留着，列入「待统筹删除」。`reader/controlbar-dial.mjs` 是 G 的文件，只用不改。`reader/filebar.mjs` 传给标题行的 `locate` 不动。

**G**

- 文件：`media/mediapanel.*`、`core/mediapanel.mjs`、`media/trackbar.*`、`ui/names.mjs`、`reader/controlbar-dial.mjs`、`media/volume.mjs`、新 `media/follow.mjs`（装配行加在 `media/media.mjs` 里，只加这一处）。
- 测试：`mediapanel`、`filebar`、`names`、新 `follow`、`core/mediapanel`、`core/names`；`pip` 里只改「点击标题定位」的断言（其余归 A2）。
- 备注：「影音折叠模式」按钮删除；标题行里「标记范围」按钮不再有「图片只在文件名正序下可用」的限制（`sectionable` / `sectionHint` 的引用删掉）。组件的 `locate` 参数保留签名、不再使用。

### 第二批（三组并行，第一批已合并且全量通过）

第二批的基础提交已做：`ctx.range`（`marks/range.mjs`）、`ctx.addTo`（`marks/addto.mjs`）的空实现并已装配，`ui/virtmark.mjs` 的 `virtMark()` 与图标 `book-virtual`。三个文件开头的注释就是接口约定。

**第一批落下的事实**（实现时以代码为准）

- `ctx.virtual`（`shelf/virtual.mjs`，规则 `core/virtual.mjs`）：`is`、`list`、`originOf`、`lost`、`create`、`append`、`move`、`remove`、`settle`；失效的页在 `book.parked`，完整页序在 `book.order`。建书、加页、编辑只经它。
- 时间范围：页记录上的 `a` / `b`，规则 `core/timeline.mjs`（`clipOf` 等），媒体一侧 `media/sections.mjs`。
- 「标记范围」的各入口都调用 `ctx.marks.markRange(播放器?)`，它只转给 `ctx.range.mark`；入口的内部 id 是 `section`，文案 key `rangeMark`、`rangeKeep`。
- 跟随：`ctx.media.follow`，文件名按钮 `ui/names.mjs` 的 `followName`。媒体功能面板底部两组：标记（添加书签、标记范围、设置为封面）、播放方式。
- 书签列表的折叠块占一格（`ctx.fold.tile`）；`core/tilegrid.mjs` 的组头可以按组给出。

**跨组约定**

- `ctx.range.front()` 与事件 `'range'`：C 提供；D 在全屏缩略图的格子上按它标出前置标记（只读、只画）。缩略图栏、进度条、各入口图标上的标记归 C。
- `ctx.addTo.open(items, {title?})`：C 提供；D 的「添加到虚拟书 N」只调用它。
- `virtMark(cls?)`：E 提供样式（`ui/virtmark.css`）与最终的图标造型；C（对话框的列表）、D（全屏缩略图的书名处、片段标记的配色）只调用它或用 `--virt`，不另画。
- `--sec` 与区段蓝（`style.css` 的 `--sec`、`--hint-sec`、`.hold.sec`，`ui/dom.mjs` 的 `sec` 类，`.bm-sec`）由 C 换成 `--virt` 并删除 `--sec`；D、E 的文件里还有 `--sec` 时各自换掉。

| 组 | 分支 | 内容 |
| --- | --- | --- |
| C 标记范围 | `r18/range` | 第 4、5 节；第 2 节的「在原书中显示」；`--sec` 换成 `--virt` |
| D 多选与编辑 | `r18/pick` | 第 6 节；全屏缩略图上的前置标记与书名处的标识 |
| E 标识 | `r18/badge` | 第 7 节（全屏缩略图的书名处除外）；补一个测试：批量删除原书时虚拟书里的引用页一并移除 |

**C**

- 文件：`marks/range.mjs`、`marks/addto.mjs`（样式新建 `marks/addto.css`）、新 `core/range.mjs`、`marks/actions.mjs`、`marks/panel.mjs`、`marks/bookmarks.mjs`、`marks/bookmarks.css`、`marks/pagemarks.mjs`、`media/marks.mjs`、`media/media.css`、`media/trackbar.*`、`media/mediapanel.*`、`core/mediapanel.mjs`、`media/pipview.*`、`reader/filebar.*`、`core/filebar.mjs`、`ui/dom.mjs`、`src/style.css`、`panels/help.*`。
- 测试：新 `core/range`、`range`、`addto`、`origin`；`marksoverview`、`bookmarks`、`filebar`、`mediapanel`、`mediamarks`、`audiocard`、`seekbar`、`help`、`core/help`、`core/filebar`、`core/mediapanel`；`pip` 里只改自己弄坏的断言，新的断言写在新文件里。
- 备注：图标 `bm-section` 线条略粗、左半边亮起的状态（`ui/icons.mjs` 只动自己的行）。「在原书中显示」三处：文件行图片的按钮区、媒体功能面板的标记组、画中画功能栏，各自一组的末尾，只在虚拟书的页上出现。

**D**

- 文件：`reader/overview-pages.mjs`、`reader/overview-sheet.mjs`、`reader/overview.mjs`、`reader/overview.css`、新 `reader/overview-pick.mjs`、`core/virtual.mjs`、`shelf/virtual.mjs`、`core/selection.mjs`。
- 测试：新 `overviewpick`；`overview`、`core/virtual`、`virtual`、`core/selection`、`thumbkeep`、`mediathumbs`。
- 备注：`reader/overview-marks.mjs`（全屏书架书签）是 E 的文件。

**E**

- 文件：`ui/virtmark.mjs`、新 `ui/virtmark.css`、`shelf/card.mjs`、`shelf/shelf.css`、`shelf/bookcover.mjs`、`shelf/bookpeek.*`、`reader/toolbar.*`、`reader/zones.mjs`、`reader/panel.*`（缩略图栏的书名处）、`media/piplist.*`、`marks/dock.mjs`、`marks/listview.mjs`、`reader/overview-marks.mjs`。
- 测试：新 `virtmark`（含批量删除原书的那一个）；`shelfui`、`shelf`、`toolbar`、`zones`、`shelfmarks`、`markcross`；`pip` 里只改自己弄坏的断言。
- 备注：`marks/` 里只有 `dock.mjs`、`listview.mjs` 是 E 的，其余归 C。

## 14. 讨论中未明确、已按下面的默认写入的点

1. 标识配色用紫色 `--virt`，「标记范围」同色，`--sec` 删除。
2. 删除原书时，虚拟书里引用它的页一并移除（确认框写明）；原书只是过期或暂时找不到时保留。
3. 拖动排序是「按住已点选的页拖动」，因为全应用左键按住拖动是滚动。
4. 从虚拟书移除页要确认，其上的书签一并删除。
5. 多选只加在全屏缩略图，缩略图栏不加。
6. 标记范围的两端吸附阈值为 3 秒。
7. 书签列表里的折叠块占一格、与缩略图列表的折叠块相同；跨书的一串独立成组、只占一行。
8. 自动播放只在总控栏，设置面板里不再有。
9. 跟随是记住的偏好，会切书；自动滚动运行中不跟随。
