// 边缘呼出（顶部工具栏 toolbar.mjs、右侧缩略图栏 panel.mjs、底部总控栏 controlbar.mjs 共用）：
// - edgeReveal：鼠标进入 side 边的触发区（ctx.atEdge，距离见 app.mjs）并停留 dwell 毫秒即 open()；条件不再成立或指针离开窗口即取消。
//   allow()：此刻允许呼出（没有对话框、没有显示、开关打开等，不依赖指针；先判触发区、再问它，所以读偏好也不在每次移动里发生）；near(e)：触发区的判定，默认是 ctx.atEdge(side, e, inset())。
//   inset 是顶缘的起点（窗口控件覆盖区以下），它要读布局，所以只在需要时算一次并缓存，窗口缩放、窗口控件区变化、根元素样式变化（--top）后重算，不在 pointermove 里读布局。
// - leaveWatch：呼出之后指针移开时延时收起：inside(e) 在栏上或触发区里就保持（stay），否则 leave 毫秒后若 idle()（没有悬停、没有键盘焦点）即 close()。
//   指针在新出现的面板下方时浏览器未必补发 pointerenter / pointerleave，所以由 pointermove 兜底。
export function edgeReveal(ctx, { side, inset = null, dwell, allow, near = null, open }) {
  let timer = 0;
  const cancel = () => {
    clearTimeout(timer);
    timer = 0;
  };
  document.addEventListener('pointermove', (e) => {
    const hit =
      e.pointerType === 'mouse' && !e.buttons && (near ? near(e) : ctx.atEdge(side, e, inset?.() ?? 0)) && allow();
    if (!hit) cancel();
    else if (!timer)
      timer = setTimeout(() => {
        timer = 0;
        if (allow()) open();
      }, dwell);
  });
  document.addEventListener('pointerout', (e) => {
    if (!e.relatedTarget) cancel();
  });
  return { cancel };
}

export function leaveWatch({ leave, inside, idle, close }) {
  let timer = 0;
  const stay = () => {
    clearTimeout(timer);
    timer = 0;
  };
  return {
    stay,
    // 在 pointermove 里调用（只在栏显示、由边缘呼出时调用）。
    watch(e) {
      if (inside(e)) return stay();
      timer ||= setTimeout(() => {
        timer = 0;
        if (idle()) close();
      }, leave);
    },
  };
}

// 缓存的顶缘起点：measure() 读布局，失效条件见文件开头。
export function cachedInset(measure) {
  let value = null;
  const dirty = () => (value = null);
  addEventListener('resize', dirty);
  navigator.windowControlsOverlay?.addEventListener('geometrychange', dirty);
  new MutationObserver(dirty).observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });
  return () => (value ??= measure());
}
