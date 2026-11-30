// 混合模式的相邻媒体（core/engine.mjs 的 chained、reader/engine.mjs）：播完的媒体后面紧挨着也是媒体时直接定位到它居中播放，不匀速滚动；
// 图片与媒体之间照常滚动，中线到达媒体页的上沿即跳到它居中处（core/engine.mjs 的 entering）。独立临时配置 + OPFS 测试数据；音频、视频由 tests/media-fixtures.mjs 在测试页里现场生成，不使用任何真实文件。
import assert from 'node:assert/strict';
import { openBrowser } from './harness.mjs';
const t = await openBrowser({ name: 'adjacent', autoplay: true, media: true, lang: 'en-US', open: false });
const { cdp, js, wait } = t;
try {
  const key = async (key, code, vk, opts = {}) => {
    const text = key.length === 1 ? key : undefined;
    await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk, text, ...opts });
    if (!opts.hold) await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk });
  };

  await cdp('Page.addScriptToEvaluateOnNewDocument', {
    source: `localStorage.setItem('mv2:autoplay','false');`,
  });
  await cdp('Page.navigate', { url: t.origin });
  await wait(() => js('document.querySelector("#empty")?.hidden===false'));
  // 书 Pair：图、音频、视频（紧挨着）、高图、音频、图（音频之后还有图，它能居中）。
  await js(`(async()=>{const root=await navigator.storage.getDirectory(),d=await root.getDirectoryHandle('Pair',{create:true});
    const svg=(w,h,c)=>new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="'+w+'" height="'+h+'"><rect width="100%" height="100%" fill="'+c+'"/></svg>'],{type:'image/svg+xml'});
    await mvMedia.write(d,'01.svg',svg(600,300,'teal'));await mvMedia.write(d,'02 a.wav',mvMedia.wav({seconds:1}));
    await mvMedia.write(d,'03 v.webm',await mvMedia.webm({seconds:1,width:320,height:180}));
    await mvMedia.write(d,'04.svg',svg(600,1400,'#534'));await mvMedia.write(d,'05 c.wav',mvMedia.wav({seconds:1}));await mvMedia.write(d,'06.svg',svg(600,600,'#345'));
    window.showDirectoryPicker=async()=>d;document.querySelector('#empty [data-act="folder"]').click();
    await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addMany.click();})()`);
  await wait(() => js(`bookTitle.textContent==='Pair'`), 'imported');
  await js(`window.frame=()=>new Promise(r=>requestAnimationFrame(()=>setTimeout(r,0)));
    window.node=name=>reader.querySelector('.page[data-name="'+CSS.escape(name)+'"]');
    window.mid=name=>{const n=node(name);return n.offsetTop+n.offsetHeight/2;};
    window.record=()=>{window.rec=[];window.recT=[];window.recOn=true;const f=t=>{rec.push(reader.scrollTop+reader.clientHeight/2);recT.push(t);if(recOn)requestAnimationFrame(f);};requestAnimationFrame(f);};`);
  const B = (id) => `document.querySelector('#controlbar [data-id="${id}"]')`;
  const running = async () => (await js(`${B('play')}.getAttribute('aria-pressed')`)) === 'true';
  const playing = () =>
    js(`[...reader.querySelectorAll('video,audio')].filter(m=>!m.paused).map(m=>m.closest('.page').dataset.name)`);
  await js(
    `localStorage.setItem('mv2:scrollRate','4');dispatchEvent(new StorageEvent('storage',{key:'mv2:scrollRate',newValue:'4',storageArea:localStorage}))`,
  );
  await js(`${B('mode-mixed')}.click()`);
  await js('reader.scrollTop=0;reader.focus()');
  await js('frame()');
  // 每段只播一秒，机器忙时轮询可能整段错过：页面里按「开始播放」的事件记下依次播放的页，等的是这个顺序，不是某一刻的状态。
  await js(
    `window.order=[];document.addEventListener('play',e=>{const n=e.target.closest('.page')?.dataset.name;if(n&&order.at(-1)!==n)order.push(n);},true)`,
  );
  const inOrder = (...names) =>
    wait(
      () =>
        js(`((o,w)=>{let i=0;for(const n of o)if(n===w[i])i++;return i===w.length})(order,${JSON.stringify(names)})`),
      'plays in order: ' + names.join(' → '),
    );
  await js('record()');
  await key(' ', 'Space', 32, { modifiers: 8 }); // Shift+空格：自动滚动（单按空格会后台播放视窗中心的音频）
  await inOrder('02 a.wav');
  await inOrder('02 a.wav', '03 v.webm');
  const [a, v] = await js(`[mid('02 a.wav'),mid('03 v.webm')]`);
  await inOrder('02 a.wav', '03 v.webm', '05 c.wav');
  const [c, cTop] = await js(`[mid('05 c.wav'),node('05 c.wav').offsetTop]`);
  await inOrder('02 a.wav', '03 v.webm', '05 c.wav', '02 a.wav'); // 书尾回到书首的循环
  await key(' ', 'Space', 32); // 运行中空格即停止
  await wait(async () => !(await running()), 'stopped by hand');
  const centres = await js('recOn=false,rec'),
    times = await js('recT'),
    lo = await js('reader.clientHeight/2'),
    hi = await js('reader.scrollHeight-reader.clientHeight/2'),
    clamp = (x) => Math.min(hi, Math.max(lo, x));
  // 音频 → 紧挨着的视频：不匀速滚过去、也不瞬移，滑过去（先快后慢，几十帧之内到位）。
  const between = (p, q) => centres.filter((x) => x > clamp(p) + 2 && x < clamp(q) - 2);
  // 从 p 滑到 q：中间有连续的几帧、一直向前、很快到位；曲线起步平缓（core/engine.mjs：先加速、再减速停在目标上，从匀速滚动转入时
  // 带着原来的速度接着加速），所以最快的一段在中途，开头与末尾都比它慢（匀速滚动速度不变）。按每帧的时间算速度：偶尔一帧来得晚（主线程卡了一下）时那一步大，速度并不大。
  const slid = (p, q, what) => {
    const k0 = centres.findLastIndex((x, k) => x <= p + 2 && centres.slice(k + 1).some((y) => y >= q - 2)),
      k1 = centres.findIndex((x, k) => k > k0 && x >= q - 2),
      seq = centres.slice(k0, k1 + 1),
      steps = seq.slice(1).map((x, k) => x - seq[k]),
      gap = (j) => (j > 0 ? times[j] - times[j - 1] : 0),
      // 记录在动画帧里、可能先于运动器的那次写入，看到的是上一帧的位置：一步的时长取它与前一帧间隔中较长的（主线程卡了一下的那一帧不算成快）。
      speeds = steps.map((d, k) => d / Math.max(1, gap(k0 + k + 1), gap(k0 + k)));
    assert.ok(k0 >= 0 && k1 > k0, what + ': reaches the target');
    assert.ok(steps.length >= 4 && steps.length < 45, what + ': a short slide, not a jump: ' + steps.length);
    assert.ok(
      steps.every((d) => d >= -0.5),
      what + ': always forward',
    );
    const peak = Math.max(...speeds);
    assert.ok(
      speeds[0] < peak && speeds.at(-1) < peak / 2,
      what + ': eases in, slows down at the end: ' + speeds.map((v) => v.toFixed(2)) + ' (steps ' + steps + ')',
    );
  };
  assert.ok(clamp(v) - clamp(a) > 20, 'The two media are apart: ' + [a, v]);
  slid(clamp(a), clamp(v), 'To the next media');
  assert.ok(
    centres.some((x) => Math.abs(x - clamp(v)) < 2),
    'Lands with the video centred',
  );
  // 视频 → 图片 → 音频：照常匀速滚动过去。
  assert.ok(between(v, cTop).length > 5, 'Scrolls past the image as usual');
  // 图片 → 音频：中线到达音频页的上沿即滑到它居中处（不再匀速滚到对齐）。
  assert.ok(clamp(c) - cTop > 20, 'The audio centre is below its top edge: ' + [cTop, c]);
  assert.ok(
    centres.some((x) => x > cTop - 40 && x <= cTop + 2),
    'Scrolls up to the top edge of the audio',
  );
  slid(cTop, clamp(c), 'From the top edge to the centre');
  t.pass(
    'mixed mode slides between adjacent media, scrolls between images and media, slides from the top edge of a media to its centre',
  );
} finally {
  await t.close();
}
