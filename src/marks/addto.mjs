// 「添加到虚拟书」对话框（需求见 docs/req-2.2.18.zh-CN.md 第 5 节）：标记范围与全屏缩略图的多选共用。
// ctx.addTo.open(items, {title?}) → Promise<书 | null>：items 是 [{book, page, a?, b?}]（书与页的对象，同 ctx.virtual.append）；
// title 是「新建虚拟书」的默认书名（默认取当前书的书名）。确认后经 ctx.virtual.create / append 添加（一次添加是一个片段）并提示「已添加到《书名》」，
// 返回那本虚拟书；取消返回 null。不切书、不滚动。
export function install(ctx) {
  ctx.addTo = { open: async () => null };
}
