// 总控（transport）：总控栏背后的状态与对外接口 ctx.transport，不含界面（界面在 controlbar.ts，纯逻辑在 core/control.ts）。
// - 运行时类偏好（ctx.prefs.runtime：各窗口独立，只写不读，见 core/prefs.ts，「还原默认设置」重置）：模式 mode（'comic' 图片 | 'mixed' 混合 | 'media' 影音，默认混合）、
//   滚动速率 scrollRate、播放速率 playRate、单文件模式 single、循环 loop（键 'loopMode'：'file' 单文件 | 'book' 本书〔默认〕| 'books' 跨书，
//   core/control.ts loopOf；没有"不循环"）（折叠由模式决定，规则见 core/fold.ts）。
//   各有 setXxx(值)。
// - running：是否在自动滚动（总控栏的大按钮「自动滚动」处于运行状态），每个窗口独立、不记忆。
// - 运行由各模式的驱动器完成：drive(模式, {start(), stop()}) 登记（图片、混合在 reader/engine.ts，影音在 media/driver.ts）；
//   start() / stop() / toggle() 调当前模式的驱动器，尚未登记驱动器的模式退回使用 'media' 驱动器。start() 返回 false 表示没有可运行的内容（running 保持 false）。
//   任何书都能开始：有折叠规则生效（ctx.fold.on）而本书在当前规则下没有可看的内容（!ctx.fold.fits，如影音模式下没有视频、音频的书）时，先切到阅读列表里之后第一本符合的书（到末尾回绕）再开始；一本都没有时提示「其他书均被折叠，请先退出……模式」（ctx.fold.text('none')，reader/fold.ts）、不开始。
// - 折叠（ctx.fold，reader/fold.ts）由这里随总控一起安装：它完全由模式决定。
//   驱动器经 report(名称, on) 报告实际状态（如媒体被暂停、播完不再继续时为 false）；只有当前模式生效的驱动器的报告会改变 running。
//   切换模式即停止自动滚动（折叠变化，reader/fold.ts），所以运行中不会换驱动器。
// - 任何状态变化派发 ctx.emit('transport', 字段名)。
import type { Ctx } from '../types/ctx.ts';
import type { LoopMode, PlayMode } from '../types/prefs.ts';
import type { TransportDriver } from './types.ts';
import { modeOf, rateOf, loopOf } from '../core/control.ts';
import { install as folding } from './fold.ts';
import { say } from '../ui/dom.ts';

interface TransportState {
  mode: PlayMode;
  scrollRate: number;
  playRate: number;
  single: boolean;
  loop: LoopMode;
  running: boolean;
}
type SettingField = Exclude<keyof TransportState, 'running'>;
type TransportPrefKey = 'playMode' | 'scrollRate' | 'playRate' | 'singleFile' | 'loopMode';
type FieldMap = { [K in SettingField]: readonly [TransportPrefKey, (v: unknown) => TransportState[K]] };

// 字段 → 偏好键名与读入时的归一化。
const FIELDS: FieldMap = {
  mode: ['playMode', modeOf],
  scrollRate: ['scrollRate', (v) => rateOf(v, 'scroll')],
  playRate: ['playRate', (v) => rateOf(v, 'play')],
  single: ['singleFile', (v) => v === true],
  loop: ['loopMode', loopOf],
};

export function install(ctx: Ctx): void {
  const { get, put } = ctx;
  const putPref = put as (key: TransportPrefKey, value: TransportState[SettingField]) => void;
  const state: TransportState = {
    mode: 'mixed',
    scrollRate: 1,
    playRate: 1,
    single: false,
    loop: 'book',
    running: false,
  };
  for (const field of Object.keys(FIELDS) as SettingField[]) {
    const [key, norm] = FIELDS[field];
    ctx.prefs.runtime(key);
    (state as Record<SettingField, TransportState[SettingField]>)[field] = norm(get(key));
  }
  const drivers = new Map<PlayMode, TransportDriver>();
  let active: PlayMode | null = null; // 正在运行的驱动器名
  const effective = (): PlayMode => (drivers.has(state.mode) ? state.mode : 'media');
  function running(on: boolean): void {
    if (!on) active = null;
    if (state.running === on) return;
    state.running = on;
    ctx.emit('transport', 'running');
  }
  function set<K extends SettingField>(field: K, value: unknown): void {
    const [key, norm] = FIELDS[field],
      v = norm(value);
    if (state[field] === v) return;
    state[field] = v;
    putPref(key, v);
    ctx.emit('transport', field);
  }
  function start(): boolean {
    const name = effective(),
      d = drivers.get(name),
      book = ctx.current;
    if (!d) return false;
    if (book && ctx.fold.on && !ctx.fold.fits(book)) {
      const to = ctx.fold.next(1, book);
      if (!to) {
        say(ctx.fold.text('none'));
        return false;
      }
      ctx.select(to, { auto: true });
    }
    active = name;
    const ok = d.start() !== false;
    running(ok);
    return ok;
  }
  function stop(): void {
    const d = drivers.get(active ?? effective());
    running(false);
    d?.stop();
  }
  ctx.transport = {
    get mode() {
      return state.mode;
    },
    get scrollRate() {
      return state.scrollRate;
    },
    get playRate() {
      return state.playRate;
    },
    get single() {
      return state.single;
    },
    // 循环：'file' | 'book' | 'books'（跨书循环：单击 F / Enter 的跨书跳转也跟随它）。
    get loop() {
      return state.loop;
    },
    get running() {
      return state.running;
    },
    setMode: (m) => set('mode', m),
    setScrollRate: (x) => set('scrollRate', x),
    setPlayRate: (x) => set('playRate', x),
    setSingle: (b) => set('single', !!b),
    setLoop: (v) => set('loop', v),
    start,
    stop,
    toggle() {
      if (state.running) stop();
      else start();
    },
    drive(mode, driver) {
      drivers.set(mode, driver);
    },
    report(name, on) {
      const eff = effective();
      if (name !== eff) return;
      if (on) active = eff;
      running(!!on);
    },
  };
  // 切书：运行状态由驱动器随之报告（媒体卸载即暂停）；这里不另做处理。
  folding(ctx);
}
