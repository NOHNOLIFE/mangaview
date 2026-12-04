# HiBako（仓库名 mangaview）

**红线：禁止读取或使用开发者本机的真实浏览器配置、应用存档、漫画目录和备份文件（可能含敏感内容，会触发 AI 平台风控），只用测试生成的临时数据。**

开发文档在私有仓库里，路径记作 `{HiBako_H}`：本仓库主工作目录下的 `HiBako_H/`（它是独立的嵌套仓库，不被 .gitignore 排除，搜索工具能直接搜到；本机 `.git/hooks` 的 pre-commit / pre-push 会拒绝任何含 `HiBako_H` 的提交与推送，误暂存后用 `git reset -q -- HiBako_H` 取消，不要用 `--no-verify`；新克隆要重装钩子，见 `{HiBako_H}/pwa/docs/setup.md`）。在 git worktree 里自己目录下没有它，主工作目录是 `git rev-parse --path-format=absolute --git-common-dir` 的上一级。改动前先读 `{HiBako_H}/pwa/docs/README.md`，再按其中「按任务读什么」读相关文档；新需求未说明之处按正式文档（`guide/`）执行，`proposals/`、`tracking/` 里的内容不是约定。文档里本项目一律称 HiBako。
搜索开发文档：主工作目录里 rg / Grep 会一并搜到；在 worktree 里或拿不准时，显式把 `{HiBako_H}/pwa/docs` 作为搜索路径。
查代码符号的引用、调用方、定义与实现：有 LSP 工具时优先用它（findReferences / incomingCalls / goToDefinition 等，基于类型，不漏重导出与同名符号），文本搜索只用于查字符串、注释与非代码文件；LSP 不可用时再退回 rg。
产品行为说明见 README.zh-CN.md。
构建：TypeScript + Vite（新 worktree 先 `npm install`）。`npm run dev`（开发服务器 4175，会注销同源 Service Worker，仅开发用）、`local_run.bat`（用户的本地离线版：构建后 `vite preview` 于 4173，关掉窗口后已装好的 PWA 仍可离线运行；4173 的源下有用户已装好的应用与数据，开发时不要占用或清理）、`npm run build`（产物在 build/）、`npm run check`（类型检查 + 核心测试 + lint）。代码组织（目录分层、类型契约、平台适配层）见 `{HiBako_H}/pwa/docs/guide/engineering/code.md`。
改任何图片化列表（书架封面、书签格、全屏缩略图、缩略图栏等带缩略图的格子）前先读 `{HiBako_H}/pwa/docs/guide/ui/tile-ui.md`：格子的槽位、状态、动画与性能规范。

查 claude / agy 的 5h 与周额度及重置倒计时：在 herdr 窗口内运行 `node HiBako_H/pwa/tools/quota.mjs`，固定输出两行；不要用 `herdr pane read` 整屏读取。仅读同工作区窗口状态栏，依赖当前状态栏格式。
