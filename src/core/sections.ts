// 没有当前曲目时总控栏的上一个 / 下一个媒体（纯函数，tests/core/sections.test.mjs 覆盖）。媒体页的时间范围（页记录上的 a / b）的规则在 core/timeline.ts。

// 没有当前曲目时总控栏的上一个 / 下一个媒体（media/driver.ts，d 为 ±1）：list 为本书可播放的媒体的页序号，按页序，两端相接；
// cur 不在列表里时取页序上的前 / 后一项。没有别的项为 null。
export function stepIn(list: readonly number[], cur: number, d: number): number | null {
  const others = list.filter((i) => i !== cur);
  if (!others.length) return null;
  return (
    (d > 0 ? others.find((i) => i > cur) : others.findLast((i) => i < cur)) ??
    (d > 0 ? others[0] : others.at(-1)!)
  );
}
