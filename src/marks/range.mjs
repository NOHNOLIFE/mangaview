// 标记范围（需求见 docs/req-2.2.18.zh-CN.md 第 4 节）：两次触发定出一段范围，随即添加到某本虚拟书（对话框在 addto.mjs，范围的规则在 core/range.mjs）。
// ctx.range：
// - mark(播放器?)：触发一次（各入口经 ctx.marks.markRange 调到这里）：没有前置标记时放下前置标记，有则放下后置标记并打开「添加到虚拟书」。
// - front() → {book, page, f?, t?} | null：前置标记（只在本窗口内存里；page 是页对象，图片带页内位置 f，媒体带时间 t）。
// - clear()：取消前置标记；jump()：跳到前置标记。
// 前置标记变化时派发 ctx.emit('range')（缩略图栏、全屏缩略图、进度条、各入口的图标据此重画）。
export function install(ctx) {
  ctx.range = {
    mark: async () => {},
    front: () => null,
    clear() {},
    jump() {},
  };
}
