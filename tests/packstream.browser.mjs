// 流式播放（src/platform/web/packstream.ts + src/sw.ts 的 __pack/ 转发）：压缩包里要变换才能读的音视频经 Service Worker 按 Range 回应给 <video>。
// 用页面里的替身 ByteSource（现场录制的测试视频包装成 'direct' 型与只能顺序读的 'stream' 型；按规律生成字节的大条目）验证：
// 能播放、拿到时长、向前与向后定位后继续播放；'stream' 型连续读与近距离向前跳沿用同一条顺序流，往回、远跳才重开；
// 206 / 200 / 416 / 404 / 500 与超过 10GB 的 Content-Range、Content-Length；'stream' 型按进展限时（慢而一直前进的远跳不超时、停住回 504）、reached()、
// release() 立即中止进行中的读取；没有 Service Worker 控制本页时 url() 为 null。只用测试现场生成的数据。
import assert from 'node:assert/strict';
import { browserTest } from './harness.mjs';

await browserTest({ name: 'packstream', media: true, autoplay: true }, async ({ js, wait, cdp }) => {
  await wait(() => js('!!navigator.serviceWorker.controller'), 'the service worker controls the page', 30000);
  await js(`(async()=>{
    const m=await import('./src/platform/web/packstream.ts');
    window.ps={host:m.createStreamHost({chunk:64<<10}),parseRange:m.parseRange,make:m.createStreamHost};
    window.clip=await mvMedia.webm({seconds:4,width:320,height:180});
    window.opens=[];
    window.direct=(blob)=>({size:blob.size,access:'direct',blob,read:async(s,e)=>new Uint8Array(await blob.slice(s,e).arrayBuffer()),stream:(s=0)=>blob.slice(s).stream()});
    // 只能顺序读：每次 stream(start) 都从头读起、丢掉 start 之前的（像 deflate 那样），记下每次打开的起点；不提供随机读。
    window.seq=(blob)=>({size:blob.size,access:'stream',read:async()=>{throw Error('random read on a stream source')},
      stream(start=0){opens.push(start);let at=0;const r=blob.stream().getReader();
        return new ReadableStream({async pull(ctl){for(;;){const {done,value}=await r.read();if(done)return ctl.close();const from=at;at+=value.length;
          if(at<=start)continue;ctl.enqueue(from>=start?value:value.subarray(start-from));return;}},cancel(){r.cancel();}});}});
    // 按规律生成的字节：第 i 个字节为 i % 251。块长是 251 的倍数，每块内容相同。
    const L=251*4096,B=new Uint8Array(L);for(let i=0;i<L;i++)B[i]=i%251;
    window.gen=(size,access)=>({size,access,
      read:async(s,e)=>{const out=new Uint8Array(e-s);for(let i=0;i<out.length;i++)out[i]=(s+i)%251;return out;},
      stream(start=0){opens.push(start);let k=0;return new ReadableStream({pull(ctl){for(;;){const from=k*L;if(from>=size)return ctl.close();k++;
        const to=Math.min(from+L,size);if(to>start)return ctl.enqueue(B.subarray(Math.max(0,start-from),to-from));}}});}});
    // 取一段：返回状态、头，与前 n 个字节；读够即取消（像 <video> 拖动时那样中途丢下请求）。
    window.take=async(url,range,n=100000)=>{const r=await fetch(url,{headers:range?{Range:range}:{}});
      const h=Object.fromEntries(['content-range','content-length','accept-ranges','content-type'].map(k=>[k,r.headers.get(k)]));
      const parts=[];let got=0;if(r.body){const rd=r.body.getReader();while(got<n){const {done,value}=await rd.read();if(done)break;parts.push(value);got+=value.length;}rd.cancel().catch(()=>{});}
      const all=new Uint8Array(got);let at=0;for(const p of parts){all.set(p,at);at+=p.length;}return {status:r.status,h,bytes:all.subarray(0,n)};};
    window.pattern=(bytes,start)=>bytes.length>0&&bytes.every((b,i)=>b===(start+i)%251);
    return true;})()`);

  // ---- <video>：direct 与 stream 两种来源都能播放、拿到时长、向前与向后定位后继续播放 ----
  const play = async (make, label) => {
    await js(`(()=>{window.cur=ps.host.url(${make}(clip),{name:'pack/clip.webm'});const v=window.v=document.createElement('video');v.muted=true;
      v.onerror=()=>window.verr=v.error?.code;window.verr=0;v.src=cur.url;document.body.append(v);return true;})()`);
    assert.match(await js('cur.url'), /\/__pack\/[\w-]+\/clip\.webm$/, label + ': the stream address');
    await wait(() => js('verr||v.duration>3&&v.duration<5'), label + ': duration');
    assert.equal(await js('verr'), 0, label + ': no media error');
    await js('v.play().then(()=>1)');
    await wait(() => js('verr||v.currentTime>0.5'), label + ': plays from the start');
    const seek = async (to, what) => {
      await js(
        `(async()=>{v.pause();const s=new Promise(r=>v.addEventListener('seeked',r,{once:true}));v.currentTime=${to};await s;await v.play();return 1})()`,
      );
      await wait(() => js(`verr||v.ended||v.currentTime>${to}+0.2`), label + ': plays after seeking ' + what, 15000);
      assert.equal(await js('verr'), 0, label + ': no media error after seeking ' + what);
    };
    await seek('v.duration*0.75', 'forward');
    await seek('0.3', 'backward');
    await js('v.pause();v.removeAttribute("src");v.load();v.remove();cur.release();1');
  };
  await play('direct', 'direct');
  await js('opens.length=0');
  await play('seq', 'stream');
  const playOpens = await js('opens.slice()');
  assert.ok(
    playOpens.length >= 1 && playOpens.length <= 4,
    'stream: a few sequential opens for a whole play-through: ' + playOpens,
  );

  // ---- 'stream' 型：顺序流的沿用与重开（块 64KB，条目 200MB） ----
  const reuse = await js(`(async()=>{opens.length=0;const h=ps.host.url(gen(200e6,'stream'),{name:'a.mkv'}),out=[];
    for(const s of [0,10e6,5000,150e6,180e6]){const r=await take(h.url,'bytes='+s+'-');out.push([s,r.status,r.h['content-range'],pattern(r.bytes,s),opens.slice()]);}
    h.release();return out;})()`);
  const [first, near, back, far, after] = reuse;
  assert.deepEqual(first.slice(0, 4), [0, 206, 'bytes 0-199999999/200000000', true]);
  // 新开的顺序流一律从条目开头读起（跳到起点在 packstream 里进行，进度看得见），所以 opens 里都是 0，按条数判断沿用与重开。
  assert.deepEqual(first[4], [0], 'The first request opens one sequential stream');
  assert.deepEqual(
    near.slice(1, 5),
    [206, 'bytes 10000000-199999999/200000000', true, [0]],
    'A near jump forward reuses it',
  );
  assert.deepEqual(back.slice(3, 5), [true, [0, 0]], 'Going back reopens');
  assert.deepEqual(far.slice(3, 5), [true, [0, 0, 0]], 'A far jump reopens');
  assert.deepEqual(after.slice(3, 5), [true, [0, 0, 0]], 'A near jump after it reuses the newest stream');

  // ---- 'stream' 型按进展限时：慢但一直在前进的远跳不判超时，停住才 504；reached() 是读到的最远处；release() 立即中止进行中的读取 ----
  // slow：每 every 毫秒出一块 64KB（按规律的字节），读到 stopAt 之后不再出数据（挂住）；cancelled 记被取消的次数。
  const timing = await js(`(async()=>{const L=64<<10;
    const slow=(size,every,stopAt=Infinity)=>{const s={size,access:'stream',cancelled:0,read:async()=>{throw Error('random read on a stream source')},
      stream(start=0){opens.push(start);let k=0;return new ReadableStream({async pull(ctl){const from=k*L;if(from>=size)return ctl.close();
        await new Promise(r=>setTimeout(r,from>=stopAt?1e9:every));k++;const out=new Uint8Array(Math.min(L,size-from));for(let i=0;i<out.length;i++)out[i]=(from+i)%251;ctl.enqueue(out);},
        cancel(){s.cancelled++;}},{highWaterMark:0});}};return s;};
    const host=ps.make({chunk:L,readMs:500}),out={};
    // 24 块、每块 60ms：跳到第 20 块要约 1.2 秒，超过限时 500ms，但一直有进展。
    const a=host.url(slow(24*L,60),{name:'a.mp4'}),t0=performance.now(),seen=[];
    const watch=setInterval(()=>seen.push(a.reached()),100);
    const ra=await take(a.url,'bytes='+20*L+'-');clearInterval(watch);
    out.slow=[ra.status,pattern(ra.bytes,20*L),performance.now()-t0>1000,seen.some(n=>n>0&&n<20*L),a.reached()>=21*L];a.release();
    // 出 3 块后挂住：远跳读不到，限时到了 504。
    const b=host.url(slow(24*L,10,3*L),{name:'b.mp4'}),t1=performance.now();
    out.stuck=[(await take(b.url,'bytes='+20*L+'-')).status,performance.now()-t1<5000,b.reached()];b.release();
    // 挂住时 release：进行中的请求马上失败，源被取消。
    const cs=slow(24*L,10,3*L),c=host.url(cs,{name:'c.mp4'}),t2=performance.now(),pc=take(c.url,'bytes='+20*L+'-');
    await new Promise(r=>setTimeout(r,150));c.release();
    out.released=[(await pc).status,performance.now()-t2<400,cs.cancelled>0];
    return out;})()`);
  assert.deepEqual(
    timing.slow,
    [206, true, true, true, true],
    'A slow far jump keeps going while it progresses; reached() follows it',
  );
  assert.deepEqual(timing.stuck, [504, true, 3 * 65536], 'A stuck stream times out with 504');
  assert.deepEqual(timing.released, [500, true, true], 'release() stops a read in progress at once');

  // ---- 状态码与头；超过 10GB 的条目 ----
  const codes = await js(`(async()=>{const big=12*2**30+5,h=ps.host.url(gen(big,'seekable'),{name:'big.mp4'}),s=big-93;
    const tail=await take(h.url,'bytes='+s+'-'),mid=await take(h.url,'bytes=8589934592-8589934601'),suffix=await take(h.url,'bytes=-10');
    const out={tail:[tail.status,tail.h,pattern(tail.bytes,s),tail.bytes.length],mid:[mid.status,mid.h['content-range'],mid.h['content-length'],pattern(mid.bytes,8589934592),mid.bytes.length],
      suffix:[suffix.status,suffix.h['content-range'],pattern(suffix.bytes,big-10)],bad:await take(h.url,'bytes='+big+'-').then(r=>[r.status,r.h['content-range']])};
    h.release();out.released=(await take(h.url,'bytes=0-')).status;
    const d=ps.host.url(direct(clip),{name:'x.webm'}),whole=await take(d.url,null,clip.size+10);
    out.whole=[whole.status,whole.h['content-length']===String(clip.size),whole.h['content-range'],whole.bytes.length===clip.size];d.release();
    const f=ps.host.url({size:1000,access:'seekable',read:async()=>{throw Error('broken')},stream:()=>new ReadableStream()},{name:'f.webm'});
    out.fail=(await take(f.url,'bytes=0-')).status;f.release();
    out.unknown=(await fetch(new URL('__pack/nope/x.webm',navigator.serviceWorker.controller.scriptURL))).status;
    return out;})()`);
  assert.deepEqual(
    codes.tail,
    [
      206,
      {
        'content-range': 'bytes 12884901800-12884901892/12884901893',
        'content-length': '93',
        'accept-ranges': 'bytes',
        'content-type': 'video/mp4',
      },
      true,
      93,
    ],
    'Over 10GB: exact Content-Range / Content-Length, right bytes',
  );
  assert.deepEqual(
    codes.mid,
    [206, 'bytes 8589934592-8589934601/12884901893', '10', true, 10],
    'A closed range past 8GB',
  );
  assert.deepEqual(codes.suffix, [206, 'bytes 12884901883-12884901892/12884901893', true], 'A suffix range');
  assert.deepEqual(codes.bad, [416, 'bytes */12884901893'], 'A range past the end');
  assert.equal(codes.released, 404, 'A released token');
  assert.deepEqual(codes.whole, [200, true, null, true], 'No Range: 200 with the whole entry');
  assert.equal(codes.fail, 500, 'A failing read');
  assert.equal(codes.unknown, 404, 'An unknown token');

  // ---- Service Worker 被浏览器停掉后（token 表在窗口里），新的请求照常回应 ----
  await js(`window.h2=ps.host.url(gen(1e6,'seekable'),{name:'b.mp3'});1`);
  await cdp('ServiceWorker.enable');
  await cdp('ServiceWorker.stopAllWorkers');
  assert.deepEqual(
    await js(`take(h2.url,'bytes=500-').then(r=>[r.status,r.h['content-type'],pattern(r.bytes,500)])`),
    [206, 'audio/mpeg', true],
    'Served again after the worker was stopped',
  );
  await js('h2.release();1');

  // ---- 没有 Service Worker 控制本页（强制刷新绕过它）：url() 为 null ----
  await cdp('Page.reload', { ignoreCache: true });
  await wait(() => js('document.readyState==="complete"&&!navigator.serviceWorker.controller'), 'an uncontrolled page');
  assert.equal(
    await js(
      `import('./src/platform/web/packstream.ts').then(m=>m.createStreamHost().url({size:1,access:'stream',read:async()=>new Uint8Array(1),stream:()=>new ReadableStream()},{name:'a.mp4'}))`,
    ),
    null,
    'Without a controlling service worker url() is null',
  );
  return 'video plays, gets its duration and seeks both ways over direct and stream-only sources; stream reads reuse the sequential stream; 206/200/416/404/500 and >10GB ranges; works after the worker restarts; null without a service worker';
});
