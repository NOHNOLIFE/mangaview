# HiBako（仓库名 mangaview）

**红线：禁止读取或使用开发者本机的真实浏览器配置、应用存档、漫画目录和备份文件（可能含敏感内容，会触发 AI 平台风控），只用测试生成的临时数据。**

## 开发文档入口

- 开发文档位于独立嵌套私有仓库 `HiBako_H/`（记作 `{HiBako_H}`；git worktree 下为主工作目录 `git rev-parse --path-format=absolute --git-common-dir` 的上一级）。本机 `.git/hooks` 拒绝含 `HiBako_H` 的提交与推送，误暂存用 `git reset -q -- HiBako_H`（不用 `--no-verify`）；新克隆装钩子见 `{HiBako_H}/pwa/docs/setup.md`。
- 讨论需求或改动前先读 `{HiBako_H}/pwa/docs/README.md`，按其中「按任务读什么」按需读取对应小文件：
  - `rules/`：长期硬规则，必须遵守；
  - `context/`：现状与架构参考，**非开发规则**，需求变更可直接推翻；
  - `temp/`：临时探讨稿与待办，**默认不读**，严禁反向引用。
- 文档里本项目一律称 **HiBako**；搜索开发文档时，在 worktree 下显式将 `{HiBako_H}/pwa/docs` 加入搜索路径。
- 改任何图片化列表（封面、书签格、全屏缩略图、缩略图栏等）前必读 `{HiBako_H}/pwa/docs/rules/tile-ui.md`。

## 常用命令与检索

- 构建与检查（TypeScript + Vite，新 worktree 先 `npm install`）：`npm run dev`（开发服 4175，自动清 SW）、`npm run build`（产物 `build/`）、`npm run check`（类型检查 + 核心测试 + lint）、`npm run format`。`local_run.bat`（4173）是用户本地离线 PWA 与真实数据所在源，开发时不要占用或清理。
- 查代码符号引用/调用方/定义：优先使用 LSP 工具，文本搜索用于字符串、注释与非代码文件，LSP 不可用时再退回 rg。
- 查 claude / agy 的 5h 与周额度及重置倒计时：在 herdr 窗口内运行 `node HiBako_H/pwa/tools/quota.mjs`（固定输出两行，勿用 `herdr pane read` 整屏读）。
