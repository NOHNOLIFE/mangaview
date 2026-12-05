// 版本更新与跨窗口库结构升级提示：注册 Service Worker 并在就绪时同步重载所有窗口，避免新旧版本共存。
import type { Ctx } from '../types/ctx.ts';
import { extend } from '../core/lang.ts';
import { banner } from '../ui/banner.ts';

interface BannerHandle {
  el: HTMLDivElement;
  text: HTMLSpanElement;
  buttons: Record<string, HTMLButtonElement>;
  show(): void;
}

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
const CHECK = 3600e3;

export function install(ctx: Ctx): void {
  // 存储结构在别的窗口升级后本窗口不可再写入，常驻提示重载。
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
  if (!sw || import.meta.env.DEV) return; // 开发服务器下不注册 Service Worker，且 vite 插件会注销旧注册
  const controlled = !!sw.controller; // 仅已受控窗口在后续 controllerchange 时重载，首次安装不重载
  let reg: ServiceWorkerRegistration | null = null,
    bar: BannerHandle | null = null,
    later = false,
    reloading = false,
    checked = performance.now();
  function reload() {
    if (reloading) return;
    reloading = true;
    location.reload();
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
            else reload(); // 等待中的版本已被其他窗口唤醒接管时直接重载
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
