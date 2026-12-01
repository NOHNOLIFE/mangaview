# 2.3.0 待办：存档兼容

2.3.0 之前，存档结构（书目记录、偏好键、备份格式）直接演进，不写旧版本的转换：这之前的数据只有开发用的测试数据。
从 2.3.0 起，用户数据要能跨版本升级。升到 2.3.0 之前按这份清单统一处理一次，处理完删除本文件，规则并入 [开发约定](dev-guidelines.zh-CN.md) 第 3 节。

## 升到 2.3.0 之前要做的

1. **冻结格式**：盘点并写明 2.3.0 的存档格式——书目记录的全部字段（含书签、`mediaPos`、`subPick`、源、页）、IndexedDB 的库与版本、localStorage 的全部键（`mv2:*`：偏好、阅读位置、预设、收藏列表）、备份文件的结构。
2. **版本号**：书目记录、备份文件各带一个格式版本（偏好按键名演进）；读入时按版本逐级转换。
3. **转换入口**：转换只写在 `core/normalize.mjs`（按版本的转换链，备份导入、别的窗口同步来的记录走同一入口），别处不读旧字段名；每一步注明版本。
4. **冻结样本**：`tests/` 里放一份自造的 2.3.0 格式样本（书目 + 偏好 + 备份），此后每个版本的测试都要能读入它，且书签、标签、进度、阅读位置、评分、预设不丢。
5. **偏好键**：盘点 `ctx.prefs` 登记的键与 `ctx.get` / `ctx.put` 的用户数据键；之后改名、删除要带转换或清理。
6. **升级流程**：核对 IndexedDB 升级（`core/store.mjs`、多窗口的 `dbUpgraded` 提示）与 Service Worker 换版的顺序；评估升级前是否自动留一份备份。
7. **约定文档**：把第 3 节「存档结构在 2.3.0 之前可以直接演进」改写为向后兼容的规则，第 7 节相应一条同步修改。

## 变更记录（2.3.0 之前改动存档结构时记一行）

- 2.2.16：书签 `name` / `label` / `at` → `page` / `name` / `created`；`mediaPos`、`subPick` 条目的 `id` → `page`；书的 `sortOverride` / `sortMode` → `sort` / `ordered`。
- 2.2.17：删除上述改名的读入转换（旧字段名的记录不再识别）。
- 2.2.18：新增虚拟书（书 `virtual` / `parked` / `order`，页 `ref` / `clip` / 可选 `a` / `b`，`ordered` 固定 `manual`）；不再读写书签的区段终点 `end`（备份合并也只按 `id` 取并集）。
- 2.2.18（时间范围与折叠模式）：媒体页记录新增可选的 `a` / `b`（秒，时间范围）；删除偏好 `sectionsImage`、`sectionsMedia`（旧偏好 `sectionsOnly` 的读入一并删除，旧值不再识别）。
- 2.2.19（播放设置各窗口独立）：播放设置偏好 `playMode`、`scrollRate`、`playRate`、`singleFile`、`loopMode`、`autoplay`、`volume`、`muted`、`playScope`、`playTypes`、`playMarked`、`playMerge`、`follow`、`subs` 不再各占一个 localStorage 键，改为合并存在一个键 `mv2:play`（值为对象，运行时类偏好 `ctx.prefs.runtime`）；旧键不再读取。
- 2.2.19（播放器模式）：布局类偏好 `pipWindow` / `pipPin` / `pipSide` 改名为 `deckWindow` / `deckPin` / `deckSide`，其中 `deckWindow` 的值由画中画窗口的内尺寸 `{width, height}` 改为应用窗口的外框 `{x, y, width, height}`；sessionStorage 的 `mv2:pipAsk` 删除，新增 `mv2:deckMode`（是否在播放器模式与进入前的窗口外框）。旧键不再读取。
- 2.2.20（跟随改为按是否在眼前自动判断）：删除运行时类偏好 `follow`（`mv2:play` 里的同名字段不再读写）。
- 2.2.20（播放器窗口居中切换）：布局类偏好 `deckWindow` 的值由 `{x, y, width, height}` 改为只记大小 `{width, height}`（旧记录里的坐标忽略）。
- 2.2.20（模式记忆）：新增 localStorage 键 `mv2:deckLast`（`{before, frame}`，最后关闭的窗口在播放器模式时才有；本机窗口状态，不进备份）。
- 2.2.20（去掉虚拟书的片段标记）：虚拟书的页记录不再写 `clip`（已有的字段忽略）。
