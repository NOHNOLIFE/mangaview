// 预设菜单：搜索预设（presets.ts）与书架预设（shelfsets.ts）共用的一套菜单与按钮状态，行为见开发文档 guide/interaction.md「预设行为一致」：
// 点选即应用并停留在该预设上（按钮高亮、提示写预设名，菜单里当前项打勾）；之后内容被改动时按钮加圆点、菜单里标出「已修改」，
// 并提供「用当前内容更新」；另有保存为新预设（就地命名）、改名、删除；预设多于 6 个时菜单顶部有搜索框。
// 菜单头部一行是三个纯图标按钮（文字在 tooltip 与 aria-label，始终占位，不可用时置灰），从左到右：
// 「保存为预设」（主要操作，占满剩余宽度；点了这一行变成名称输入框）、「空白预设」（内容变空并脱离当前预设，不确认；内容本来就空时置灰）、
// 「退出预设」（离开当前预设（不再高亮、没有打勾项），内容原样保留；没有当前预设时置灰）。后两个点了之后菜单保持打开并重画。
// presetMenu(ctx, 按钮, 弹出层, 选项) → {draw 重画菜单（打开着时）, sync 按钮状态（打开着且没在命名时连同菜单）}。选项：
//   items() 预设列表 [{id, name}]；current() 当前预设 id；modified(p) 当前预设是否已修改；sub(p) 名称下的一行说明；
//   addLabel() / addDisabled() / defaultName() / create(名称) 保存为新预设；apply(p)；update(p)；rename(p, 名称)；remove(p)；
//   leave() 退出当前预设（只把当前预设置空，不改内容）；leaveHint 「退出预设」按钮的提示（文案 key）；
//   blank() 空白预设（让内容变空并把当前预设置空，可以是异步的）；blankDisabled() 是否置灰；blankHint 「空白预设」按钮的提示（文案 key）；
//   icon 菜单里未选中的预设行的图标名；
//   changed() 预设或当前项变了之后（重画相关界面）；empty 没有预设时的说明（文案 key）；updateLabel 更新按钮的文案 key；
//   idle 没有当前预设时按钮的提示（文案 key）；now 有当前预设时的提示（文案 key，{s} 为名称）。
// 另有一组可选项，供与书架不同的宿主（播放器的收藏列表）使用：
//   place(pop, btn) 弹出层的定位（默认 anchor：按钮下方）；菜单开着时每次重画后也会调用；
//   keys 为真时是键盘操作模式：↑ ↓ 在按钮间移动、菜单里的按键不外传、重画后焦点回到第一个可用按钮；
//   tryApply(p) 代替 apply：先应用，返回 false 表示失败（菜单保持打开，菜单里写 gone 的文案 key）；成功才收起；
//   saved 保存后的提示文案 key（默认 presetSaved，null 为不提示）；nameHint 名称框的占位文案 key（默认 presetName）；
//   blankLabel / leaveLabel / renameLabel / deleteLabel 对应按钮的文案 key（默认 presetBlank / presetLeave / presetRename / presetDelete）；
//   blankHint / leaveHint 缺省时按钮的提示就是它的文案。
//   返回的 note(文字) 把一句说明写进菜单里（在头部与列表之间，下次操作或重新打开时清除）。
import { norm } from '../core/match.ts';
import { extend } from '../core/lang.ts';
import { say } from './dom.ts';
import type { CoreCtx } from '../core/types.ts';
import type { UiCtx } from './types.ts';

export interface PresetItem {
  id: string;
  name: string;
}
export interface PresetMenuOptions<P extends PresetItem> {
  items(): readonly P[];
  current(): string | null | undefined;
  modified(p: P): boolean;
  sub(p: P): string;
  addLabel(): string;
  addDisabled(): boolean;
  defaultName(): string;
  create(name: string): void;
  apply?(p: P): void | Promise<void>;
  tryApply?(p: P): boolean | Promise<boolean>;
  gone?: string;
  update(p: P): void;
  rename(p: P, name: string): void;
  remove(p: P): void;
  leave(): void | Promise<void>;
  leaveHint?: string;
  leaveLabel?: string;
  blank(): void | Promise<void>;
  blankDisabled(): boolean;
  blankHint?: string;
  blankLabel?: string;
  renameLabel?: string;
  deleteLabel?: string;
  icon: string;
  changed(): void;
  empty: string;
  updateLabel: string;
  idle: string;
  now: string;
  saved?: string | null;
  nameHint?: string;
  place?: (pop: HTMLElement, btn: HTMLElement) => void;
  keys?: boolean;
}
export interface PresetMenuHandle {
  draw(): void;
  sync(): void;
  editing(): string | null;
  note(text: string): void;
}
type PresetMenuCtx = Pick<CoreCtx, 't' | 'fmt'> & Pick<UiCtx, 'make' | 'icon' | 'iconButton'>;

extend({
  presetName: ['Preset name', '预设名称', 'プリセット名', '프리셋 이름'],
  presetFind: ['Find preset', '查找预设', 'プリセットを検索', '프리셋 찾기'],
  presetNoMatch: ['No matching presets', '没有匹配的预设', '一致するプリセットはありません', '일치하는 프리셋 없음'],
  presetModified: ['modified', '已修改', '変更あり', '수정됨'],
  presetRename: ['Rename', '重命名', '名前を変更', '이름 바꾸기'],
  presetDelete: ['Delete preset', '删除预设', 'プリセットを削除', '프리셋 삭제'],
  presetSaved: ['Preset saved', '已保存预设', 'プリセットを保存しました', '프리셋을 저장했습니다'],
  presetLeave: ['Exit preset', '退出预设', 'プリセットを終了', '프리셋 종료'],
  presetBlank: ['Blank preset', '空白预设', '空のプリセット', '빈 프리셋'],
});
// 弹出层放在按钮下方（不超出窗口）；right 为真时与按钮右对齐。预设菜单与书架的「整理顺序」菜单（shelf/sort.ts）共用。
export function anchor(popEl: HTMLElement, btn: HTMLElement, right = false): void {
  popEl.addEventListener('toggle', (e) => {
    if (e.newState !== 'open') return;
    const r = btn.getBoundingClientRect(),
      w = popEl.offsetWidth;
    popEl.style.top = Math.max(8, Math.min(r.bottom + 6, innerHeight - popEl.offsetHeight - 8)) + 'px';
    popEl.style.left =
      Math.max(8, Math.min(right ? r.right - w : r.left, document.documentElement.clientWidth - w - 8)) + 'px';
  });
}
export function presetMenu<P extends PresetItem>(
  ctx: PresetMenuCtx,
  btn: HTMLElement,
  pop: HTMLElement,
  o: PresetMenuOptions<P>,
): PresetMenuHandle {
  const { t, fmt, make, icon, iconButton } = ctx;
  let query = '',
    note = '',
    editing: string | null = null; // editing：正在命名的预设 id，'new' 表示新建
  const isOpen = (): boolean => pop.matches(':popover-open');
  const pick = <T extends HTMLElement = HTMLElement>(sel: string): T | null => pop.querySelector<T>(sel);
  const first = (): HTMLButtonElement | null => pick<HTMLButtonElement>('button:not(:disabled)');
  const refocus = (sel?: string): void => {
    if (o.keys) ((sel ? pick(sel) : null) || first())?.focus();
  };
  function draw(): void {
    const q: string = norm(query),
      all = o.items(),
      list = all.filter((p) => !q || norm(p.name).includes(q) || norm(o.sub(p)).includes(q)),
      rows: HTMLElement[] = [];
    if (editing === 'new')
      rows.push(
        nameRow(o.defaultName(), (name) => {
          o.create(name);
          if (o.saved !== null) say(t(o.saved || 'presetSaved'));
        }),
      );
    else {
      const add = iconButton(
        'plus',
        o.addLabel(),
        () => {
          editing = 'new';
          note = '';
          draw();
        },
        'pp-add primary',
      );
      add.disabled = o.addDisabled();
      // 「空白预设」与「退出预设」：之后菜单保持打开、重画，焦点留在头部这一行。
      const after = (): void => {
        o.changed();
        note = '';
        sync();
        draw();
        (pick('.pp-top button:not(:disabled)') || pick('button:not(:disabled),input'))?.focus();
      };
      const side = (
        name: string,
        cls: string,
        label: string,
        hint: string | undefined,
        run: () => unknown,
      ): HTMLButtonElement => {
        const b = iconButton(
          name,
          label,
          async () => {
            await run();
            after();
          },
          cls,
        );
        if (hint) {
          b.title = t(hint);
          b.setAttribute('aria-label', label + ' · ' + b.title);
        }
        return b;
      };
      const blank = side('blank', 'pp-blank', t(o.blankLabel || 'presetBlank'), o.blankHint, () => o.blank()),
        leave = side('exit', 'pp-leave', t(o.leaveLabel || 'presetLeave'), o.leaveHint, () => o.leave());
      blank.disabled = o.blankDisabled();
      leave.disabled = !o.items().some((p) => p.id === o.current());
      const top = make('div', 'pp-top');
      top.append(add, blank, leave);
      rows.push(top);
    }
    if (note) rows.push(make('p', 'pp-note', note));
    if (all.length > 6) {
      const s = make('label', 'pp-search'),
        input = make('input');
      input.type = 'search';
      input.value = query;
      input.placeholder = t('presetFind');
      input.setAttribute('aria-label', input.placeholder);
      input.oninput = () => {
        query = input.value;
        draw();
        const again = pick<HTMLInputElement>('.pp-search input');
        again?.focus();
        again?.setSelectionRange(9999, 9999);
      };
      s.append(icon('search'), input);
      rows.push(s);
    }
    const box = make('div', 'pp-list');
    if (!all.length) box.append(make('p', 'pp-empty', t(o.empty)));
    else if (!list.length) box.append(make('p', 'pp-empty', t('presetNoMatch')));
    for (const p of list) {
      if (editing === p.id) {
        box.append(nameRow(p.name, (name) => o.rename(p, name)));
        continue;
      }
      const on = p.id === o.current(),
        mod = on && o.modified(p),
        row = make('div', 'pp-row' + (on ? ' on' : ''));
      const apply = make('button', 'pp-apply');
      apply.type = 'button';
      apply.setAttribute('aria-pressed', String(on));
      const txt = make('span', 'pp-txt');
      const name = make('strong', '', p.name);
      name.title = p.name;
      txt.append(name, make('small', '', (mod ? t('presetModified') + ' · ' : '') + o.sub(p)));
      apply.append(icon(on ? 'check' : o.icon), txt);
      apply.onclick = async () => {
        if (o.tryApply) {
          if (!(await o.tryApply(p))) {
            note = o.gone ? t(o.gone) : '';
            return draw();
          }
          pop.hidePopover();
        } else {
          pop.hidePopover();
          await o.apply?.(p);
        }
        sync();
      };
      row.append(apply);
      if (mod)
        row.append(
          iconButton(
            'refresh',
            t(o.updateLabel),
            () => {
              o.update(p);
              o.changed();
              sync();
              draw();
              refocus('.pp-row.on .pp-apply');
            },
            'pp-update',
          ),
        );
      row.append(
        iconButton('pencil', t(o.renameLabel || 'presetRename'), () => {
          editing = p.id;
          note = '';
          draw();
        }),
        iconButton(
          'trash',
          t(o.deleteLabel || 'presetDelete'),
          () => {
            o.remove(p);
            o.changed();
            sync();
            draw();
            refocus();
          },
          'danger',
        ),
      );
      box.append(row);
    }
    rows.push(box);
    pop.replaceChildren(...rows);
    if (o.place && isOpen()) o.place(pop, btn);
  }
  function nameRow(value: string, done: (name: string) => void): HTMLFormElement {
    const f = make('form', 'pp-name'),
      input = make('input'),
      ok = iconButton('check', t('renameSave'), () => {}, 'primary');
    input.value = value;
    input.maxLength = 60;
    input.placeholder = t(o.nameHint || 'presetName');
    input.setAttribute('aria-label', input.placeholder);
    ok.type = 'submit';
    f.onsubmit = (e) => {
      e.preventDefault();
      const v = input.value.trim();
      if (!v) return input.focus();
      done(v);
      editing = null;
      o.changed();
      sync();
      draw();
      (pick('.pp-row.on .pp-apply') || first())?.focus();
    };
    input.onkeydown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        editing = null;
        draw();
        refocus();
      }
    };
    f.append(input, ok);
    queueMicrotask(() => {
      input.focus();
      input.select();
    });
    return f;
  }
  // 按钮：正在使用预设时高亮，预设名写在提示里；内容被改动后加“已修改”圆点。打开着的菜单（没在命名时）一并重画。
  function sync(): void {
    const p = o.items().find((x) => x.id === o.current()),
      mod = !!p && o.modified(p);
    btn.classList.toggle('on', !!p);
    btn.classList.toggle('modified', mod);
    btn.title = p ? fmt(o.now, { s: p.name + (mod ? ' (' + t('presetModified') + ')' : '') }) : t(o.idle);
    btn.setAttribute('aria-label', btn.title);
    if (isOpen() && !editing) draw();
  }
  pop.addEventListener('beforetoggle', (e) => {
    if (e.newState === 'open') {
      editing = null;
      query = '';
      note = '';
      draw();
    }
  });
  const place = o.place;
  if (place) pop.addEventListener('toggle', (e) => e.newState === 'open' && place(pop, btn));
  else anchor(pop, btn);
  if (o.keys)
    pop.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const list = [...pop.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')],
          i = list.indexOf(document.activeElement as HTMLButtonElement),
          n = list.length;
        if (n) list[i < 0 ? 0 : (i + (e.key === 'ArrowDown' ? 1 : n - 1)) % n].focus();
        e.preventDefault();
      }
      e.stopPropagation();
    });
  return {
    draw,
    sync,
    editing: () => editing,
    note(text) {
      note = text;
      draw();
    },
  };
}
