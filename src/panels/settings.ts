import { extend } from '../core/lang.ts';
import { resetPrefs } from '../core/prefs.ts';
import { dialogHeader, backdropClose } from '../ui/dialog.ts';
import { addToolButton } from '../reader/toolbar.ts';
import type { Ctx } from '../types/ctx.ts';
import type { SettingItem, SettingOption } from '../types/runtime.ts';
import type { ToggleCtx, ToggleOptions } from './types.ts';
// 设置面板：打开时按 group 分节渲染 ctx.settings（createPanel 也用来建「存储与备份」面板，panels/storage.ts；条目按 panel 字段分到各自的面板）。条目字段见 app.ts，另支持可选字段：
// hint(说明文案 key)；button 可加 action(按钮文字 key，缺省用 label)、icon、danger；type:'custom' 时 render(ctx)→Node 自绘整行。
// 布尔开关用导出的 toggle(ctx, {id, group, label, hint?, def?, apply?}) 登记（偏好登记与条目一处完成）；其余类型直接 push 到 ctx.settings。
// 开关、选项切换后只更新控件自己的状态，不重建整个面板；打开、换语言、别的窗口改了设置、按钮项执行后才整体重画。
// 文案 key 必须已登记（缺了会在渲染时抛错，让问题在开发时暴露）。点背景、右上角的关闭按钮或 Esc 关闭（ui/dialog.ts）。
extend({
  setGeneral: ['General', '常规', '一般', '일반'],
  setReading: ['Reading', '阅读', '閲覧', '읽기'],
  setEdge: ['Edge pop-ups', '边缘弹出', '画面端での表示', '화면 가장자리 표시'],
  setData: ['Data', '数据', 'データ', '데이터'],
  resetPrefs: ['Restore default settings', '还原默认设置', '既定の設定に戻す', '기본 설정으로 복원'],
  resetPrefsHint: [
    'Settings and layout (side panels, widths, default sort…) go back to their defaults. Books, bookmarks, tags and reading progress are kept.',
    '设置项和界面布局（侧栏、宽度、默认排序等）恢复默认；书、书签、标签和阅读进度不受影响。',
    '設定とレイアウト（サイドパネル、幅、既定の並べ替えなど）を既定に戻します。本・しおり・タグ・読書位置はそのままです。',
    '설정과 레이아웃(사이드 패널, 너비, 기본 정렬 등)을 기본값으로 되돌립니다. 책, 책갈피, 태그, 읽기 위치는 유지됩니다.',
  ],
  confirmResetPrefs: [
    'Restore all settings and the layout to their defaults? The page will reload. Books, bookmarks, tags and reading progress are kept.',
    '将所有设置和界面布局恢复为默认？页面会重新载入。书、书签、标签和阅读进度不受影响。',
    'すべての設定とレイアウトを既定に戻しますか？ ページを再読み込みします。本・しおり・タグ・読書位置はそのままです。',
    '모든 설정과 레이아웃을 기본값으로 되돌릴까요? 페이지를 다시 불러옵니다. 책, 책갈피, 태그, 읽기 위치는 유지됩니다.',
  ],
  resetDone: [
    'Settings restored to defaults',
    '已还原默认设置',
    '既定の設定に戻しました',
    '기본 설정으로 복원했습니다',
  ],
});

// 声明式的开关登记：一处完成偏好登记（设置类，跨窗口同步，「还原默认设置」重置）与设置条目。
// toggle(ctx, {id, group, label(文案 key), hint?, def?, apply?})：偏好键就是 id，值是布尔，缺省为 def（默认 true）；
// apply(开关) 在本窗口切换、别的窗口切换（跨窗口同步）后调用，用来落实效果。
export function toggle(ctx: ToggleCtx, { id, group, label, hint, panel, def = true, apply }: ToggleOptions): void {
  ctx.prefs.sync(id, apply ? (v) => apply(!!(v ?? def)) : null, def);
  ctx.settings.push({
    id,
    group,
    panel,
    label,
    hint,
    type: 'toggle',
    get: () => !!ctx.get(id),
    set(v) {
      ctx.put(id, !!v);
      apply?.(!!v);
    },
  });
}

/** 一个按分组渲染 ctx.settings 的面板（设置面板、「存储与备份」面板）。 */
export interface PanelSpec {
  /** dialog 的 id；标题元素的 id 为 id + 'Title'。 */
  id: string;
  /** 标题的文案 key。 */
  title: string;
  /** 只渲染 panel 等于它的条目（缺省为设置面板的条目）。 */
  panel?: 'storage';
  /** 分组的先后与标题（文案 key）；没列出的分组排在后面、用组名作标题 key。 */
  groups: Array<[group: string, title: string]>;
  /** 面板末尾的自绘部分（设置面板的「还原默认设置」）。 */
  foot?: () => HTMLElement;
}
export function createPanel(
  ctx: Ctx,
  spec: PanelSpec,
): { dialog: HTMLDialogElement; draw: () => void; open: () => void } {
  const { make, icon, t } = ctx;
  const label = (key: string) => t(key);
  const groups = spec.groups.map(([g]) => g),
    titles = Object.fromEntries(spec.groups);
  const dialog = make('dialog', 'set-panel');
  dialog.id = spec.id;
  dialog.setAttribute('aria-labelledby', spec.id + 'Title');
  const header = dialogHeader({ id: spec.id + 'Title', onClose: () => dialog.close() }),
    body = make('div', 'set-body');
  dialog.append(header.head, body);
  document.body.append(dialog);
  backdropClose(dialog);
  // 开关与选项在切换后只更新控件自己的状态（不重建整个面板，存储占用等耗时的自绘项不重新读取）：
  // 每个控件登记一个 sync，任何一项改动后全部核对一次（设置之间可能互相影响）。
  let syncs: Array<() => void> = [];
  const syncAll = () => syncs.forEach((f) => f());
  function control(s: SettingItem<Ctx>): HTMLElement | null {
    if (s.type === 'toggle') {
      const el = make('button', 'set-switch');
      el.setAttribute('role', 'switch');
      el.append(make('span', 'knob'));
      const sync = () => el.setAttribute('aria-checked', String(!!s.get()));
      sync();
      syncs.push(sync);
      el.onclick = ctx.safe(async () => {
        await s.set(!s.get());
        syncAll();
      });
      return el;
    }
    if (s.type === 'choice') {
      const text = (o: SettingOption) => o.text ?? label(o.label!);
      if (s.options.length <= 3) {
        // 选项少时用分段按钮，多时用下拉框
        const box = make('div', 'set-seg'),
          buttons = s.options.map((o) => {
            const b = make('button', '', text(o));
            b.onclick = ctx.safe(async () => {
              if (o.value !== s.get()) await s.set(o.value);
              syncAll();
            });
            return b;
          });
        box.setAttribute('role', 'group');
        box.style.setProperty('--n', String(s.options.length));
        box.append(...buttons);
        const sync = () => {
          const value = s.get();
          s.options.forEach((o, i) => buttons[i].setAttribute('aria-pressed', String(o.value === value)));
          box.style.setProperty(
            '--i',
            String(
              Math.max(
                0,
                s.options.findIndex((o) => o.value === value),
              ),
            ),
          );
        };
        sync();
        syncs.push(sync);
        return box;
      }
      const sel = make('select', 'set-select');
      for (const o of s.options) {
        const opt = make('option', '', text(o));
        opt.value = String(o.value);
        sel.append(opt);
      }
      const sync = () => (sel.value = s.get() as string);
      sync();
      syncs.push(sync);
      sel.onchange = ctx.safe(async () => {
        await s.set(s.options[sel.selectedIndex].value);
        syncAll();
      });
      return sel;
    }
    if (s.type === 'button') {
      const b = make('button', s.danger ? 'danger' : '');
      if (s.icon) b.append(icon(s.icon));
      b.append(make('span', '', label(s.action ?? s.label)));
      b.onclick = ctx.safe(async () => {
        b.disabled = true;
        try {
          await s.run();
        } finally {
          b.disabled = false;
        }
        if (dialog.open) draw();
      });
      return b;
    }
    return null;
  }
  function row(s: SettingItem<Ctx>): HTMLElement {
    if (s.type === 'custom') {
      const el = make('div', 'set-row set-custom');
      el.dataset.id = s.id;
      el.append(s.render(ctx));
      return el;
    }
    const el = make('div', 'set-row'),
      text = make('div', 'set-text'),
      name = make('span', 'set-label', label(s.label)),
      ctl = control(s);
    el.dataset.id = s.id;
    name.id = 'set-' + s.id;
    text.append(name);
    if (s.hint) text.append(make('small', '', label(s.hint)));
    if (ctl) ctl.setAttribute(s.type === 'button' ? 'aria-describedby' : 'aria-labelledby', name.id);
    el.append(text);
    if (ctl) el.append(ctl);
    return el;
  }
  // 整体重画：打开、换语言、别的窗口改了设置、按钮项执行之后。
  function draw(): void {
    const active = document.activeElement;
    const focus = active && dialog.contains(active) && (active.closest<HTMLElement>('[data-id]')?.dataset.id ?? false);
    header.sync(t(spec.title));
    syncs = [];
    const mine = ctx.settings.filter((s) => s.panel === spec.panel),
      order = [...groups, ...new Set(mine.map((s) => s.group).filter((g) => !groups.includes(g)))];
    body.replaceChildren(
      ...order.flatMap((g) => {
        const items = mine.filter((s) => s.group === g);
        if (!items.length) return [];
        const sec = make('section', 'set-group'),
          h = make('h3', '', label(titles[g] ?? g));
        h.id = 'set-group-' + g;
        sec.setAttribute('aria-labelledby', h.id);
        const list = make('div', 'set-list');
        list.append(...items.map(row));
        sec.append(h, list);
        return [sec];
      }),
      ...(spec.foot ? [spec.foot()] : []),
    );
    const at = focus ? body.querySelector(`[data-id="${CSS.escape(focus)}"]`) : null;
    (at?.querySelector<HTMLElement>('[aria-pressed=true]') || at?.querySelector<HTMLElement>('button,select'))?.focus();
  }
  const open = () => {
    draw();
    if (!dialog.open) dialog.showModal();
  };
  ctx.on('lang', () => {
    if (dialog.open) draw();
  });
  ctx.on('pref', () => {
    if (dialog.open) draw();
  }); // 别的窗口改了设置
  return { dialog, draw, open };
}

export function install(ctx: Ctx): { dialog: HTMLDialogElement; draw: () => void } {
  const { make, icon, t } = ctx;
  // 面板末尾：还原默认设置（见 core/prefs.ts 的 resetPrefs），确认后重新载入。
  function foot(): HTMLElement {
    const el = make('div', 'set-foot'),
      hint = make('small', '', t('resetPrefsHint')),
      b = make('button');
    el.dataset.id = 'resetPrefs';
    hint.id = 'set-resetPrefs';
    b.setAttribute('aria-describedby', hint.id);
    b.append(icon('history'), make('span', '', t('resetPrefs')));
    b.onclick = async () => {
      if (await ctx.confirm(t('confirmResetPrefs'), { ok: t('resetPrefs') })) resetPrefs();
    };
    el.append(hint, b);
    return el;
  }
  const panel = createPanel(ctx, {
    id: 'settings',
    title: 'settings',
    groups: [
      ['general', 'setGeneral'],
      ['reading', 'setReading'],
      ['edge', 'setEdge'],
      ['data', 'setData'],
    ],
    foot,
  });
  addToolButton({ act: 'settings', icon: 'settings', label: 'settings', after: 'help' });
  ctx.actions.settings = panel.open;
  return { dialog: panel.dialog, draw: panel.draw };
}
