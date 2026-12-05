import type { Ctx } from '../types/ctx.ts';
import type { HudHost, MediaHud, MediaState } from './types.ts';

export function install(ctx: Ctx, S: MediaState): void {
  const { make, icon } = ctx;
  function create(host: HudHost): MediaHud {
    const at = typeof host === 'function' ? host : () => host;
    const hud = make('div', 'mv-hud'),
      hudIcon = icon('volume'),
      hudText = make('span', 'mv-hud-text'),
      hudBar = make('i', 'mv-hud-bar');
    let timer = 0;
    hud.hidden = true;
    hud.setAttribute('aria-hidden', 'true');
    hud.append(hudIcon, hudText, hudBar);
    at().append(hud);
    const hide = (ms = 0): void => {
      clearTimeout(timer);
      if (!ms) hud.hidden = true;
      else
        timer = setTimeout(() => {
          hud.hidden = true;
        }, ms);
    };
    return {
      el: hud,
      show(name, text, ratio = null, ms = 900) {
        clearTimeout(timer);
        (hudIcon.firstChild as Element).setAttribute('href', '#i-' + name);
        hudText.textContent = text;
        hudBar.hidden = ratio == null;
        if (ratio != null) hudBar.style.setProperty('--v', String(ratio));
        const place = at();
        if (hud.parentNode !== place) place.append(hud);
        hud.hidden = false;
        if (ms)
          timer = setTimeout(() => {
            hud.hidden = true;
          }, ms);
      },
      hide,
    };
  }
  S.hud = create(() =>
    document.fullscreenElement?.classList.contains('media') ? document.fullscreenElement : document.body,
  );
  S.makeHud = create;
}
