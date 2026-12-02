// 书的评分（shelf/rating.ts、criteria.ts）与评分筛选：卡片上的「评分」按钮弹出一串五角星（半星、悬停预览、点击保存、键盘、清除、Esc），
// 评分保存进书目、封面上的评分角标（左下角，紧挨在书签数角标右侧、没有书签时在它的位置，不与其他角标重叠，按分数配色），筛选面板的评分条件（摘要、计数、持久化），
// 数字输入框前的图标与说明、宽度，窄窗口不溢出；数字键长按评分（书架里的选中卡片、阅读时的当前书）；过期且没有封面图的书显示文字封面。
// 独立临时配置 + OPFS 测试数据，不读取用户的书库或浏览器配置。
import assert from 'node:assert/strict';
import { browserTest } from './harness.mjs';

await browserTest(
  { name: 'rating', media: true, lang: 'en-US' },
  async ({ js, wait, cdp, delay, shot, move, click, key }) => {
    // 三本书：A、B 只有图片，C 带一个音频（封面右上角有类型角标）；X 之后删掉文件夹、去掉封面图，用来看过期书的文字封面。
    for (const n of ['A', 'B', 'C', 'X']) {
      await js(`(async()=>{const root=await (await navigator.storage.getDirectory()).getDirectoryHandle('zz',{create:true});
      const d=await root.getDirectoryHandle('${n}',{create:true});
      await mvMedia.write(d,'0.svg',new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="300" height="420"><rect width="100%" height="100%" fill="#eee"/></svg>'],{type:'image/svg+xml'}));
      if('${n}'==='C')await mvMedia.write(d,'1.wav',mvMedia.wav());})()`);
    }
    await js(`(async()=>{const d=await (await navigator.storage.getDirectory()).getDirectoryHandle('zz');
    window.showDirectoryPicker=async()=>d;document.querySelector('[data-act="folder"]').click();
    await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addMany.click();})()`);
    const records = () => js(`import('./src/core/store.ts').then(({storage})=>storage().books.getAll())`);
    const rec = async (n) => (await records()).find((b) => b.title === n);
    await wait(async () => (await records()).length === 4, '4 books');
    await wait(() => js(`bookTitle.textContent!=='MangaView'`), 'a current book');
    await js('barTitle.click()');
    await wait(() => js('shelf.open'), 'shelf');
    await js(`document.querySelector('[data-view="all"]').click()`);
    await wait(() => js(`document.querySelectorAll('#books .book').length===4`), 'cards');
    const card = (n) =>
      `[...document.querySelectorAll('#books .book')].find(b=>b.querySelector('.pick').getAttribute('aria-label')==='${n}')`;
    const center = (expr) =>
      js(`(()=>{const r=(${expr}).getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2];})()`);
    const open = () => js(`ratePop.matches(':popover-open')`);
    const num = () => js(`ratePop.querySelector('.rp-num').textContent`);
    const fills = () => js(`[...ratePop.querySelectorAll('.rp-star')].map(s=>+s.style.getPropertyValue('--f')).join()`);
    const flag = (n) => js(`${card(n)}.querySelector('.t-bl>.t-min-l')?.textContent??null`);
    const enter = async () => {
      const p = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 };
      await cdp('Input.dispatchKeyEvent', { type: 'keyDown', ...p, text: '\r' });
      await cdp('Input.dispatchKeyEvent', { type: 'keyUp', ...p });
      await delay(60);
    };
    const hover = async (n) => {
      const [x, y] = await center(`${card(n)}.querySelector('.pick')`);
      await move(x, y + 40);
      await wait(() => js(`${card(n)}.classList.contains('active')`), 'active ' + n);
      await delay(200);
    };

    // 1. 评分按钮弹出一串 10 颗星：在按钮上方（放不下时在下方），不超出窗口；未评分时分数为「–」，「清除评分」不可用；焦点在星上。
    await hover('A');
    assert.equal(await js(`${card('A')}.querySelector('.actions .rate').getAttribute('aria-label')`), 'Rate');
    await click(...(await center(`${card('A')}.querySelector('.actions .rate')`)));
    await wait(open, 'rating pop');
    assert.deepEqual(
      await js(
        `(()=>{const p=ratePop.getBoundingClientRect(),b=${card('A')}.querySelector('.actions .rate').getBoundingClientRect();
      return [ratePop.querySelectorAll('.rp-star').length,p.bottom<=b.top||p.top>=b.bottom,p.left>=0&&p.right<=innerWidth&&p.top>=0&&p.bottom<=innerHeight,
      ratePop.querySelector('.rp-clear').disabled,document.activeElement.className];})()`,
      ),
      [10, true, true, true, 'rp-stars'],
    );
    assert.equal(await num(), '–');
    assert.equal(await js(`${card('A')}.querySelector('.actions .rate').getAttribute('aria-expanded')`), 'true');
    // 悬停预览：第 8 颗星的左半是 7.5，右半是 8；第 1 颗的左半仍是 1 分；移开回到已保存的（未评分）。
    const star = async (i, left) => {
      const r = await js(
        `(()=>{const r=ratePop.querySelectorAll('.rp-star')[${i - 1}].getBoundingClientRect();return [r.left,r.width,r.top+r.height/2];})()`,
      );
      return [r[0] + r[1] * (left ? 0.25 : 0.75), r[2]];
    };
    await move(...(await star(8, true)));
    await wait(async () => (await num()) === '7.5', 'preview 7.5');
    assert.equal(await fills(), '1,1,1,1,1,1,1,0.5,0,0');
    await move(...(await star(8, false)));
    await wait(async () => (await num()) === '8', 'preview 8');
    await move(...(await star(1, true)));
    await wait(async () => (await num()) === '1', 'at least 1');
    await shot('rating-pop');
    const [ax, ay] = await star(1, true);
    await move(ax, ay - 80);
    await wait(async () => (await num()) === '–', 'back to unrated');
    // 点击即保存并收起。
    await click(...(await star(8, true)));
    await wait(async () => !(await open()), 'closed after a click');
    await wait(async () => (await rec('A'))?.rating === 7.5, 'saved 7.5');
    await wait(async () => (await flag('A')) === '7.5', 'flag 7.5');
    // 角标里的星按分数配色（与 criteria.ts 的 rateColor 同一个颜色）。
    assert.equal(
      await js(`import('./src/shelf/criteria.ts').then(({rateColor})=>{const s=document.createElement('span');s.style.color=rateColor(7.5);document.body.append(s);
      const c=getComputedStyle(s).color;s.remove();return c===getComputedStyle(${card('A')}.querySelector('.t-bl>.t-min-l .i')).color;})`),
      true,
    );

    // 2. 键盘：聚焦评分按钮回车打开；→ 从 1 分起每次 0.5，End 到 10、← 回 9.5，回车保存；焦点回到评分按钮。
    await hover('B');
    await js(`${card('B')}.querySelector('.actions .rate').focus()`);
    await delay(200); // 聚焦时卡片滚入视窗，滚动会收起弹出层
    await enter();
    await wait(open, 'opened by Enter');
    await key('ArrowRight');
    await key('ArrowRight');
    assert.equal(await num(), '1.5');
    await key('End');
    await key('ArrowLeft');
    assert.equal(await num(), '9.5');
    assert.equal(await js(`ratePop.querySelector('.rp-stars').getAttribute('aria-valuetext')`), '9.5');
    await enter();
    await wait(async () => (await rec('B'))?.rating === 9.5, 'saved 9.5');
    assert.equal(await open(), false);
    assert.equal(await js(`document.activeElement===${card('B')}.querySelector('.actions .rate')`), true);
    // Esc 只取消（不保存、不关闭书架），焦点回到评分按钮。
    await enter();
    await wait(open, 'opened again');
    await key('Home');
    await key('Escape');
    await wait(async () => !(await open()), 'Esc closes it');
    assert.equal(await js('shelf.open'), true, 'Esc does not close the shelf');
    assert.equal((await rec('B')).rating, 9.5, 'Esc keeps the rating');
    assert.equal(await js(`document.activeElement===${card('B')}.querySelector('.actions .rate')`), true);

    // 3. 角标的位置：在封面左下角，书签数角标的右侧紧挨着（同一行），没有书签角标时在它的位置；不与其他角标重叠。
    await js(`${card('C')}.scrollIntoView({block:'center'})`);
    await delay(250); // 滚动会收起弹出层：先滚到位再点
    await js(`__hover(${card('C')}).querySelector('.actions .rate').click()`);
    await wait(open, 'C');
    await key('ArrowRight');
    await enter();
    await wait(async () => (await flag('C')) === '1', 'flag 1 on C');
    await move(5, 5);
    await delay(300);
    const overlaps =
      await js(`(()=>{const out=[];for(const el of document.querySelectorAll('#books .book .t-bl>.t-min-l')){
      const r=el.getBoundingClientRect();for(const o of el.closest('.book').querySelectorAll('.t-bl>.t-chip:not(.t-min-l),.t-br>*,.t-warn')){const q=o.getBoundingClientRect();
      if(r.left<q.right&&q.left<r.right&&r.top<q.bottom&&q.top<r.bottom)out.push(o.className);}}return out;})()`);
    assert.deepEqual(overlaps, [], 'The rating flag overlaps no other flag');
    // 没有书签：在封面左下角（原书签角标的位置）。
    const place = (n) =>
      js(`(()=>{const c=${card(n)}.querySelector('.cover')??${card(n)},cr=c.getBoundingClientRect(),f=${card(n)}.querySelector('.t-bl>.t-min-l').getBoundingClientRect(),m=${card(n)}.querySelector('.t-bl>.t-chip:not(.t-min-l)')?.getBoundingClientRect();
        return {left:Math.round(f.left-cr.left),bottom:Math.round(cr.bottom-f.bottom),mark:m?{gap:Math.round(f.left-m.right),row:Math.abs(f.top-m.top)<1}:null};})()`);
    const pc = await place('C');
    assert.equal(pc.mark, null, 'C has no bookmarks');
    assert.ok(pc.left <= 12 && pc.bottom <= 16, 'Bottom left without bookmarks: ' + JSON.stringify(pc));
    // 有书签：紧挨在书签角标右侧、同一行。
    await js(
      `(()=>{const b=mvCtx.books.get(${card('C')}.dataset.id);b.bookmarks=[{id:'x1',page:'a.svg',y:0.1,created:Date.now()}];mvCtx.drawShelf();})()`,
    );
    await wait(
      () => js(`!!${card('C')}.querySelector('.t-bl>.t-chip:not(.t-min-l)+.t-min-l')`),
      'C gets a bookmark flag',
    );
    const pm = await place('C');
    assert.ok(
      pm.mark.row && pm.mark.gap >= 2 && pm.mark.gap <= 6,
      'Right next to the bookmark flag: ' + JSON.stringify(pm),
    );
    assert.equal(
      await js(`getComputedStyle(${card('A')}.querySelector('.t-bl>.t-min-l')).backdropFilter`),
      'none',
      'No backdrop-filter on a card flag',
    );
    await shot('rating-flags');

    // 4. 清除评分：字段去掉，角标消失。
    await hover('A');
    await js(`__hover(${card('A')}).querySelector('.actions .rate').click()`);
    await wait(open, 'A again');
    assert.equal(await num(), '7.5', 'Shows the saved rating');
    assert.equal(await js(`ratePop.querySelector('.rp-clear').disabled`), false);
    await js(`ratePop.querySelector('.rp-clear').click()`);
    await wait(async () => !('rating' in (await rec('A'))), 'cleared');
    await wait(async () => (await flag('A')) === null, 'flag gone');

    // 5. 评分筛选：「图标 [框]–[框]」，图标在输入框外、不可点击、悬停显示「页数」/「评分」；输入框悬停显示各自的说明，不写 placeholder；宽度按位数。
    await js('filterToggle.click()');
    await wait(() => js('!filterPanel.hidden'), 'filter panel');
    assert.deepEqual(
      await js(`['min','max','rmin','rmax'].map(id=>{const i=document.getElementById(id),g=i.closest('.range'),ic=g.querySelector('.nf-icon');
      const r=ic.getBoundingClientRect(),a=g.querySelector('input').getBoundingClientRect(),b=g.querySelectorAll('input')[1].getBoundingClientRect();
      return [i.placeholder,i.title,i.getAttribute('aria-label'),ic.title,ic.matches('button,[tabindex]'),ic.querySelector('use').getAttribute('href'),
        r.right<=a.left&&a.right<b.left&&Math.abs(r.top+r.height/2-(a.top+a.height/2))<1.5,!/[≥≤<>]/.test(g.textContent),Math.round(ic.querySelector('svg').getBoundingClientRect().width)].join('|');})`),
      [
        '|Min pages|Min pages|Pages|false|#i-pages|true|true|20',
        '|Max pages|Max pages|Pages|false|#i-pages|true|true|20',
        '|Min rating|Min rating|Rating|false|#i-star|true|true|20',
        '|Max rating|Max rating|Rating|false|#i-star|true|true|20',
      ],
    );
    const widths = await js(`['min','rmin'].map(id=>document.getElementById(id).getBoundingClientRect().width)`);
    assert.ok(widths[0] < 110 && widths[0] > 70, 'Pages input about five digits wide: ' + widths[0]);
    assert.ok(widths[1] < widths[0] && widths[1] > 55, 'Rating input about three digits wide: ' + widths[1]);
    // 五位数的页数、三位的评分完整显示（不被图标或微调按钮挡住）。
    assert.equal(
      await js(
        `(()=>{const i=document.getElementById('min');i.value='99999';const ok=i.scrollWidth<=i.clientWidth;i.value='';return ok;})()`,
      ),
      true,
    );
    await shot('rating-filter-panel');
    const shown = () =>
      js(
        `[...document.querySelectorAll('#books .book')].map(b=>b.querySelector('.pick').getAttribute('aria-label')).sort().join('')`,
      );
    const type = async (id, v) => {
      await js(
        `(()=>{const i=document.getElementById('${id}');i.value='${v}';i.dispatchEvent(new Event('input',{bubbles:true}));})()`,
      );
    };
    await type('rmin', '1');
    await wait(async () => (await shown()) === 'BC', 'only rated books match');
    await type('rmin', '8');
    await wait(async () => (await shown()) === 'B', 'at least 8');
    await type('rmax', '9');
    await wait(async () => (await shown()) === '', 'between 8 and 9: none');
    await type('rmin', '');
    await wait(async () => (await shown()) === 'C', 'at most 9');
    assert.equal(await js('filterBadge.textContent'), '1', 'One filter counted');
    // 条件持久保存（去抖）。
    await wait(
      async () => JSON.parse(await js(`localStorage.getItem('mv2:shelfFilter')`))?.rmax === '9',
      'saved filter',
    );
    // 收起面板：摘要里有评分条件，可单独移除。
    await js('filterToggle.click()');
    await wait(() => js('!filterSummary.hidden'), 'summary');
    assert.deepEqual(await js(`[...filterSummary.querySelectorAll('.fchip')].map(c=>c.firstChild.textContent)`), [
      'Rating ≤ 9',
    ]);
    await js(`filterSummary.querySelector('.fchip .tag-x').click()`);
    await wait(async () => (await shown()) === 'ABCX', 'rating filter removed');
    assert.equal(await js(`document.getElementById('rmax').value`), '');

    // 6. 窄窗口：筛选面板不溢出，评分弹出层在窗口内。
    await js('filterToggle.click()');
    await cdp('Emulation.setDeviceMetricsOverride', { width: 360, height: 760, deviceScaleFactor: 1, mobile: false });
    await delay(400);
    assert.ok(
      await js(
        `(()=>{const p=filterPanel.getBoundingClientRect();return [...filterPanel.querySelectorAll('input,button,.nf-icon')].every(e=>{const r=e.getBoundingClientRect();return !r.width||r.left>=p.left-.5&&r.right<=p.right+.5&&r.right<=innerWidth;});})()`,
      ),
      'The filter panel fits a narrow window',
    );
    await js(`${card('A')}.scrollIntoView({block:'center'})`);
    await delay(200);
    await js(`__hover(${card('A')}).querySelector('.actions .rate').click()`);
    await wait(open, 'narrow');
    assert.ok(
      await js(
        `(()=>{const p=ratePop.getBoundingClientRect();return p.left>=0&&p.right<=innerWidth&&p.top>=0&&p.bottom<=innerHeight;})()`,
      ),
      'The stars fit a narrow window',
    );
    await shot('rating-narrow');
    await key('Escape');
    await cdp('Emulation.clearDeviceMetricsOverride');

    // 6b. 评分快捷键：主键盘数字键长按约 0.5 秒评分（0 为 10 分），进度环提示；书架里作用于选中的卡片，阅读时作用于当前书。
    // 提前松开、带 Shift、在输入框里都不评分；进度环在书架对话框里（顶层），完成后亮色提示「评分 N」。
    const digit = async (d, type, extra = {}) =>
      cdp('Input.dispatchKeyEvent', {
        type,
        key: String(d),
        code: 'Digit' + d,
        windowsVirtualKeyCode: 48 + d,
        ...(type === 'keyDown' && !extra.modifiers ? { text: String(d) } : {}),
        ...extra,
      });
    const ring = (where) =>
      js(
        `(()=>{const r=[...document.querySelectorAll('.hold')].find(e=>${where}.contains(e));return r&&!r.hidden?[r.classList.contains('done'),r.textContent]:null;})()`,
      );
    await hover('A');
    await digit(0, 'keyDown');
    await wait(async () => (await ring('shelf'))?.[1] === 'Keep holding to rate 10', 'ring in the shelf');
    await wait(async () => (await rec('A')).rating === 10, 'A rated 10 by holding 0');
    assert.deepEqual(await ring('shelf'), [true, 'Rating 10']);
    await shot('rating-key-shelf');
    await digit(0, 'keyUp');
    await wait(async () => (await flag('A')) === '10', 'flag 10');
    // 提前松开：取消。
    await hover('B');
    await digit(3, 'keyDown');
    await delay(250);
    await digit(3, 'keyUp');
    await delay(500);
    assert.equal((await rec('B')).rating, 9.5, 'Released early: no change');
    // 带 Shift：不响应。
    await digit(5, 'keyDown', { modifiers: 8 });
    await delay(700);
    await digit(5, 'keyUp', { modifiers: 8 });
    assert.equal((await rec('B')).rating, 9.5, 'Shift+digit: no change');
    // 输入框里：不响应。
    await js('query.focus()');
    await digit(4, 'keyDown');
    await delay(700);
    await digit(4, 'keyUp');
    assert.equal((await rec('B')).rating, 9.5, 'Typing in the search box: no change');
    await js(`query.value='';query.dispatchEvent(new Event('input',{bubbles:true}));query.blur()`);
    // 阅读时：当前书；进度环在阅读界面。
    await js('shelf.close()');
    await wait(() => js('!shelf.open'), 'shelf closed');
    const cur = await js('bookTitle.textContent');
    await js('reader.focus()');
    await digit(8, 'keyDown');
    await wait(async () => (await rec(cur)).rating === 8, 'current book rated 8');
    assert.deepEqual(await ring(`({contains:(e)=>!shelf.contains(e)})`), [true, 'Rating 8'], 'The main ring shows it');
    assert.equal(await js(`document.querySelectorAll('.hold').length`), 1, 'One ring, back in the reading view');
    await digit(8, 'keyUp');
    await shot('rating-key');

    // 7. 过期且没有封面图的书：文字封面（作品名），不留空白。
    const xid = (await rec('X')).id;
    await js(`(async()=>{const d=await (await navigator.storage.getDirectory()).getDirectoryHandle('zz');await d.removeEntry('X',{recursive:true});
    const {storage}=await import('./src/core/store.ts');await storage().thumbs.delete('${xid}:cover');})()`);
    await cdp('Page.reload');
    await wait(
      () => js('document.readyState==="complete"&&!!window.mvCtx&&bookTitle.textContent!=="MangaView"'),
      'reloaded',
    );
    await js('barTitle.click()');
    await wait(() => js('shelf.open'), 'shelf again');
    await wait(() => js(`!document.querySelector('#shelf [data-act="refresh"]').disabled`), 'idle');
    await js(`document.querySelector('#shelf [data-act="refresh"]').click()`);
    await wait(() => js(`!document.querySelector('[data-view="expired"]').hidden`), 'X expired');
    await js(`document.querySelector('[data-view="expired"]').click()`);
    await wait(() => js(`${card('X')}?.querySelector('.cover .text-cover')?.textContent==='X'`), 'text cover');
    assert.equal(await js(`${card('X')}.querySelector('.cover img')`), null);
    await shot('rating-expired-text-cover');
    return 'rating: stars above the button (half stars, hover preview, at least 1, click saves and closes, keys, Esc cancels, clear), saved in the record, a flag at the bottom left of the cover right next to the bookmark count (or in its place) in the colour of the score without overlapping other flags, rating filter (only rated books, range, count, saved, summary chip), holding a digit key rates the selected card / the current book (ring, early release, Shift, inputs), icons before the number inputs with the same tips, narrow widths, no overflow in a narrow window; an expired book without a cover picture shows a text cover';
  },
);
