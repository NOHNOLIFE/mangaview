// 媒体页的时间范围（页记录上的 a / b，media/sections.mjs、seekbar.mjs、position.mjs、player.mjs、core/timeline.mjs clipOf）：
// 带范围的页，它自己的时间轴就是这一段，始终生效：进度条的时间是「范围内已播 / 范围总长」，定位落在范围外时取到范围内，
// 起播（和从范围外的位置恢复）从范围起点开始，播到范围的终点即算播完；只有 a（没有 b）播到文件末尾；范围就是整个文件的等于没有范围。
// 独立临时配置 + OPFS 里现场生成的音频，不读用户的书库或浏览器配置。
import assert from 'node:assert/strict';
import { browserTest } from './harness.mjs';

await browserTest(
  { name: 'clip', media: true, autoplay: true, size: '1280,900', lang: 'en-US' },
  async ({ js, wait, delay }) => {
    await wait(() => js('document.querySelector("#empty")?.hidden===false&&!!window.mvCtx'), 'the empty state');
    await js(`localStorage.setItem('mv2:autoplay','false')`);
    await js(`(async()=>{const root=await navigator.storage.getDirectory(),dir=await root.getDirectoryHandle('Clip',{create:true});
      for(const [n,s] of [['01 range.wav',6],['02 tail.wav',6],['03 whole.wav',6],['04 plain.wav',3]])await mvMedia.write(dir,n,mvMedia.wav({seconds:s}));
      window.showDirectoryPicker=async()=>dir;document.querySelector('#empty [data-act="folder"]').click();
      await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addMany.click();})()`);
    await wait(() => js(`!!document.querySelector('#reader .page[data-name="04 plain.wav"]')`), 'book opened');
    await js(`window.P=n=>mvCtx.player.list().find(p=>p.page.name===n);
      window.node=n=>reader.querySelector('.page[data-name="'+CSS.escape(n)+'"]');
      window.clock=n=>node(n)?.querySelector('.mv-clock')?.textContent;
      window.T=n=>mvCtx.player.api.time(P(n));
      window.pg=n=>mvCtx.current.pages.find(p=>p.name===n);`);
    for (const n of ['01 range.wav', '02 tail.wav', '03 whole.wav', '04 plain.wav']) {
      await js(`mvCtx.view.jump({i:mvCtx.current.pages.findIndex(p=>p.name==='${n}'),f:0.5})`);
      await wait(() => js(`!!P('${n}')&&mvCtx.player.api.duration(P('${n}'))>2`), 'metadata of ' + n);
    }
    // 定位完成（不在 seeking）：连发的定位会叠在一起，机器忙时媒体管线可能一直不回报完成，所以每次定位都等它完成再做下一步。
    const still = (n) => wait(() => js(`!P('${n}')?.el?.seeking`), 'seek done on ' + n);
    // 页记录上的时间范围：01 为 2–4 秒，02 只有起点 2 秒（到文件末尾 6 秒），03 的 0–6 秒就是整个文件。
    await js(
      `Object.assign(pg('01 range.wav'),{a:2,b:4});Object.assign(pg('02 tail.wav'),{a:2});Object.assign(pg('03 whole.wav'),{a:0,b:6})`,
    );
    for (const n of ['01 range.wav', '02 tail.wav', '03 whole.wav', '04 plain.wav'])
      (await js(`mvCtx.player.api.seek(P('${n}'),mvCtx.player.api.time(P('${n}')))`), await still(n));
    await wait(async () => (await js(`clock('01 range.wav')`)) === '0:00 / 0:02', 'the range is the progress bar');
    assert.deepEqual(
      await js(`['02 tail.wav','03 whole.wav','04 plain.wav'].map(clock)`),
      ['0:00 / 0:04', '0:00 / 0:06', '0:00 / 0:03'],
      'Only a: to the end of the file; the whole file is no range; no range at all',
    );
    // 定位：范围之前取到起点，范围内不变，范围之后取到终点（离终点不到一点点的算在里面）。
    await js(`mvCtx.player.api.seek(P('01 range.wav'),0.5)`);
    await wait(async () => Math.abs((await js(`T('01 range.wav')`)) - 2) < 0.06, 'before the range: its start');
    await still('01 range.wav');
    await js(`mvCtx.player.api.seek(P('01 range.wav'),3)`);
    await wait(async () => Math.abs((await js(`T('01 range.wav')`)) - 3) < 0.06, 'inside the range: unchanged');
    await still('01 range.wav');
    assert.equal(await js(`clock('01 range.wav')`), '0:01 / 0:02', 'Time within the range');
    // 起播：当前位置在范围之外（5.5 秒）时从范围起点开始，不从 5.5 秒起。
    // 先回到这一页、等它挂着源（上面逐页看过一遍，页离开视窗后源会被卸载，卸载的时机不定），再定位。
    await js(`mvCtx.view.jump({i:mvCtx.current.pages.findIndex(p=>p.name==='01 range.wav'),f:0.5})`);
    await wait(() => js(`P('01 range.wav')?.state==='ready'`), 'the first page has its source');
    await js(`mvCtx.player.api.seek(P('01 range.wav'),2)`);
    await wait(async () => Math.abs((await js(`T('01 range.wav')`)) - 2) < 0.06, 'at the range start');
    await still('01 range.wav');
    await js(`P('01 range.wav').el.currentTime=5.5`);
    await wait(async () => (await js(`T('01 range.wav')`)) > 5.4, 'positioned outside the range');
    await still('01 range.wav');
    // 只记开始播放（play 事件）之后的进度：定位到 5.5 秒排队的 timeupdate 可能在监听挂上之后才送到，不能算进「播到哪里」；
    // 起播时产品代码先回到范围起点再播，所以 play 事件时的位置已在范围内。
    await js(
      `window.maxT=0;(e=>{let on=false;e.addEventListener('play',()=>{on=true;});e.addEventListener('timeupdate',()=>{if(on)maxT=Math.max(maxT,e.currentTime);});})(P('01 range.wav').el)`,
    );
    await js(`mvCtx.media.press(P('01 range.wav'),'bar')`);
    await wait(() => js(`!P('01 range.wav').el.paused`), 'playing');
    const t0 = await js(`T('01 range.wav')`);
    assert.ok(t0 >= 1.9 && t0 < 3, 'Started at the range start, not at 5.5 s: ' + t0);
    // 播到终点即播完：暂停，照常接续到播放列表的下一项（02，从它的范围起点开始），不继续往后播到文件末尾。
    await wait(() => js(`P('01 range.wav').done===true&&maxT>3.5`), 'finished at the range end');
    await wait(
      () => js(`mvCtx.media.track()===P('02 tail.wav')&&!P('02 tail.wav').el.paused`),
      'and goes on with the next item',
    );
    await js(`mvCtx.player.api.pause(P('02 tail.wav'))`);
    const t1 = await js('maxT');
    assert.ok(t1 > 3.5 && t1 < 5, 'Played to the end of the range, not the end of the file: ' + t1);
    // 再播：从范围起点重来（播完清掉了位置记忆，也不会停在终点上一播就结束）。
    await js(`mvCtx.media.press(P('01 range.wav'),'bar')`);
    await wait(() => js(`!P('01 range.wav').el.paused`), 'playing again');
    const t2 = await js(`T('01 range.wav')`);
    assert.ok(t2 >= 1.9 && t2 < 3.2, 'Plays again from the range start: ' + t2);
    await js(`mvCtx.player.api.pause(P('01 range.wav'))`);
    // 只有起点：02 从 2 秒起播，进度条随之走（离起点 0.5 秒以上的位置才记忆）。
    await js(`mvCtx.media.press(P('02 tail.wav'),'bar')`);
    await wait(() => js(`!P('02 tail.wav').el.paused`), 'tail plays');
    const t3 = await js(`T('02 tail.wav')`);
    assert.ok(t3 >= 1.9 && t3 < 3.2, 'A range with only a starts at a: ' + t3);
    await js(`mvCtx.player.api.pause(P('02 tail.wav'))`);
    // 没有范围（整个文件）：从头播。
    await js(`mvCtx.media.press(P('03 whole.wav'),'bar')`);
    await wait(() => js(`!P('03 whole.wav').el.paused`), 'whole plays');
    assert.ok((await js(`T('03 whole.wav')`)) < 1, 'The whole file as a range is no range: from the start');
    await js(`mvCtx.player.api.pause(P('03 whole.wav'))`);
    return 'media page time ranges: the progress bar is the range (a and b, only a, the whole file is none), seeks land inside it, starting from outside the range goes to its start, playing to b finishes, playing again starts over at a';
  },
);
