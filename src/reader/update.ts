// 版本更新（以及存储结构在别的窗口升级的提示 #dbUpgraded，同一种提示条 ui/banner.ts）：注册 Service Worker（离线缓存，sw.js）、检查新版本；新版本下载完成后主动弹出常驻提示「新版本已就绪」。
// - 检查：启动时一次；窗口从后台回到前台时再查，至多每小时一次（长时间不关的窗口也能发现更新）。离线或下载失败时什么也不发生。
// - 新版本就绪（新的 Service Worker 进入等待：本次启动之前就已下载好的也算）时，每个打开着的窗口各自弹出提示（popover，放在顶层；
//   模态对话框开着时点不到它，关掉对话框后仍在）：「立即刷新」与「稍后」。首次安装（页面还没有被接管）不提示。
// - 「稍后」：收起提示，本窗口不再提示；所有窗口继续使用完整的旧版本，全部关闭后重新打开即是新版（sw.js 不自行 skipWaiting）。开发服务器（npm run dev）下不注册 Service Worker，改动重新载入即生效。
// - 「立即刷新」：让等待中的新版本接管（给它发 'skipWaiting'）；它接管时（controllerchange）每个打开着的窗口都重新载入到新版本，
//   不会出现新旧版本的窗口并存。
import type { Ctx } from '../types/ctx.ts';
import { extend } from '../core/lang.ts';
import { banner as rawBanner } from '../ui/banner.ts';

interface BannerAction {
  key: string;
  tip?: string;
  icon?: string;
  iconOnly?: boolean;
  primary?: boolean;
  act?: string;
  run?: (btn: HTMLButtonElement) => void;
}
interface BannerOptions {
  id: string;
  icon: string;
  text: string;
  tone?: string;
  popover?: boolean;
  hidden?: boolean;
  role?: string | null;
  actions?: BannerAction[];
}
interface BannerHandle {
  el: HTMLDivElement;
  text: HTMLSpanElement;
  buttons: Record<string, HTMLButtonElement>;
  show(): void;
}
const banner = rawBanner as unknown as (opts: BannerOptions) => BannerHandle;

extend({
  updateReady: [
    'A new version is ready',
    '新版本已就绪，刷新后生效',
    '新しいバージョンの準備ができました',
    '새 버전이 준비되었습니다',
  ],
  updateNow: ['Refresh now', '立即刷新', '今すぐ更新', '지금 새로 고침'],
  updateNowTip: [
    'Reloads every open MangaView window',
    '会重新载入所有已打开的 MangaView 窗口',
    '開いているすべての MangaView ウィンドウを再読み込みします',
    '열려 있는 모든 MangaView 창을 다시 불러옵니다',
  ],
  updateLater: [
    'Later (applies after all windows are closed)',
    '稍后（全部窗口关闭后重新打开生效）',
    'あとで（すべてのウィンドウを閉じると適用）',
    '나중에 (모든 창을 닫으면 적용)',
  ],
});
const CHECK = 3600e3; // 回到前台时再次检查的最短间隔

export function install(ctx: Ctx): void {
  // 存储结构已在别的窗口升级（core/windows.ts）：本窗口不能再保存，常驻提示重新载入。
  ctx.on('dbUpgraded', () =>
    banner({
      id: 'dbUpgraded',
      icon: 'alert',
      text: 'dbUpgraded',
      popover: true,
      role: 'alert',
      actions: [{ key: 'dbReload', primary: true, run: () => location.reload() }],
    }).show(),
  );
  const sw = navigator.serviceWorker;
  if (!sw || import.meta.env.DEV) return; // 开发服务器下不注册 Service Worker（vite.config.ts 的插件还会注销旧的注册）
  const controlled = !!sw.controller; // 载入时已被旧版本接管：之后换了接管者就是换了版本
  let reg: ServiceWorkerRegistration | null = null,
    bar: BannerHandle | null = null,
    later = false,
    reloading = false,
    checked = performance.now();
  function reload() {
    if (reloading) return;
    reloading = true;
    location.reload(); // 阅读位置在 pagehide 里保存（reader/session.ts）
  }
  function show() {
    if (bar || later || !sw.controller) return;
    bar = banner({
      id: 'swUpdate',
      icon: 'refresh',
      text: 'updateReady',
      tone: 'neutral',
      popover: true,
      actions: [
        {
          key: 'updateNow',
          tip: 'updateNowTip',
          icon: 'refresh',
          primary: true,
          run(now) {
            now.disabled = true;
            const w = reg?.waiting;
            if (w) w.postMessage('skipWaiting');
            else reload(); // 等待中的版本已经接管（其他窗口都关了）：直接重新载入
          },
        },
        {
          key: 'updateLater',
          icon: 'close',
          iconOnly: true,
          run() {
            later = true;
            bar?.el.remove();
            bar = null;
          },
        },
      ],
    });
    bar.show();
  }
  sw.addEventListener('controllerchange', () => {
    if (controlled) reload();
  });
  // 跟踪一个正在安装的新版本：装好（进入等待）即提示。
  const track = (w: ServiceWorker | null) =>
    w?.addEventListener('statechange', () => {
      if (w.state === 'installed') show();
    });
  const check = () => {
    checked = performance.now();
    return reg?.update().catch(() => {});
  };
  sw.register('./sw.js', { updateViaCache: 'none' })
    .then((r) => {
      reg = r;
      if (r.waiting) show();
      track(r.installing);
      r.addEventListener('updatefound', () => track(r.installing));
      if (r.active) check();
    })
    .catch(() => {});
  sw.ready.then(() => {
    const el = document.getElementById('offline');
    if (el) el.hidden = false;
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && performance.now() - checked >= CHECK) check();
  });
}
