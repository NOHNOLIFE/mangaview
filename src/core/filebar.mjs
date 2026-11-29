// 文件栏标题行右端按钮的纯逻辑：各类文件有哪些按钮、窄窗口时哪些收进「⋯」。
// 书签、区段两个按钮（DIRECT）由标题行组件（media/trackbar.mjs）排在按钮区的最前，文件栏只排其余的（arrange 的结果去掉 DIRECT）。
// 按钮在标题行右端靠右排列（与「画中画」等其他模块登记的按钮一起），有几个排几个，不留空位：
// 图片：书签、区段、设置为封面；视频：书签、区段、设置为封面、全屏；音频：书签、区段。
// 窄窗口（文件名已缩短仍放不下）时次要按钮（SECONDARY：设置为封面、全屏）收进「⋯」，「⋯」排在它们原来的位置；
// 只有一个次要按钮时换成「⋯」省不出位置，照常直接显示。
export const BUTTONS = ['bookmark', 'section', 'cover', 'full'];
export const DIRECT = ['bookmark', 'section'];
export const SECONDARY = ['cover', 'full'];
const HAS = {
  image: ['bookmark', 'section', 'cover'],
  video: ['bookmark', 'section', 'cover', 'full'],
  audio: ['bookmark', 'section'],
};
// 某类文件（'image' | 'video' | 'audio'，其他为空）有的按钮，按 BUTTONS 的次序。
export const buttonsOf = (kind) => [...(HAS[kind] ?? [])];
// 排布：row 为标题行上依次排列的按钮（按钮 id 或 'more'），more 为「⋯」里的按钮；compact 为窄窗口。
export function arrange(kind, compact = false) {
  const has = buttonsOf(kind),
    inMore = compact ? has.filter((id) => SECONDARY.includes(id)) : [];
  if (inMore.length < 2) return { row: has, more: [] };
  return { row: [...has.filter((id) => !inMore.includes(id)), 'more'], more: inMore };
}
