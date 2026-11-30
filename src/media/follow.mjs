// 跟随（ctx.media.follow）：开着时，当前曲目每次变化（播完接续、上一个 / 下一个、点播放列表里的项、载入收藏列表），主窗口自动跳到它所在的页
// 并居中、落焦，必要时切书；打开跟随的那一刻（用户在本窗口操作）也跳一次。只定位，不改变播放状态与当前曲目：经 ctx.media.queue.locate，不另写一套。
// - 不跟随的情形：自动滚动运行中（它自己带着走）；视频全屏（全屏本来就跟随当前曲目）；曲目是自动播放、W / S 落到媒体开始的（p.by 为 'auto' / 'walk'：
//   它就是阅读焦点所在的页，跳过去反而会打断用户的滚动）。曲目所在的页被折叠时落在它的折叠行上（locate 经 ctx.motion.to，规则同别处）。
// - 设置类偏好 'follow'（默认关）：记住、跨窗口同步（别的窗口改动只更新状态，不跳）、「还原默认设置」重置；变化时派发 ctx.emit('media', 'follow')。
// - 按钮：文件名按钮（ui/names.mjs followName）调用 bind(按钮) 登记，之后开关状态、提示随变化与换语言重画（按钮在别的文档里也一样）；
//   登记只持弱引用，按钮随宿主回收。
// ctx.media.follow = {on（getter）, set(开关), toggle(), bind(按钮), label()}：set / toggle 是本窗口的操作（打开时跳一次）。
import { extend } from '../core/lang.mjs';

extend({
  followOn: ['Follow: on', '跟随：开', '追従：オン', '따라가기: 켜짐'],
  followOff: ['Follow: off', '跟随：关', '追従：オフ', '따라가기: 꺼짐'],
});

export function install(ctx, S) {
  const { t } = ctx;
  let on = false;
  const refs = [], // 登记的按钮（弱引用）
    seen = new WeakSet();
  const label = () => t(on ? 'followOn' : 'followOff');
  function paint(b) {
    b.setAttribute('aria-pressed', String(on));
    b.title = b.dataset.path ? label() + '\n' + b.dataset.path : label();
  }
  function paintAll() {
    for (let i = refs.length - 1; i >= 0; i--) {
      const b = refs[i].deref();
      if (b) paint(b);
      else refs.splice(i, 1);
    }
  }
  function bind(b) {
    if (!seen.has(b)) {
      seen.add(b);
      refs.push(new WeakRef(b));
    }
    paint(b);
  }
  // 跳到当前曲目所在的页。
  function jump() {
    const p = S.track;
    if (!on || !p || S.full || ctx.transport.running || p.by === 'auto' || p.by === 'walk') return;
    ctx.media.queue.locate();
  }
  function apply(v) {
    v = !!v;
    if (v === on) return false;
    on = v;
    paintAll();
    ctx.emit('media', 'follow');
    return true;
  }
  ctx.prefs.sync('follow', apply, false);
  on = !!ctx.get('follow');
  function set(v) {
    v = !!v;
    if (v !== on) {
      ctx.put('follow', v);
      apply(v);
    }
    if (on) jump();
  }
  ctx.on('media', (key) => key === 'track' && jump());
  ctx.on('lang', paintAll);
  ctx.media.follow = {
    get on() {
      return on;
    },
    set,
    toggle: () => set(!on),
    bind,
    label,
  };
}
