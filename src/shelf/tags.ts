// 书的标签：标签芯片、标签统计（按使用次数）、标签编辑对话框（输入行下方的联想面板、最近用过的标签）；书名编辑对话框（同属「书的编辑对话框」）。
// 书名输入框随输入把当前系统不允许用在文件名里的字符换成全角（core/filename.ts liveFix，规则按 ctx.host.system.platform()），保持光标位置、不弹提示；保存时去首尾空白。
import type { Ctx } from '../types/ctx.ts';
import type { Book } from '../types/model.ts';
import type { ChipOptions, ShelfState, TagCount } from './state.ts';
import { natural } from '../core/model.ts';
import { hue } from '../core/match.ts';
import { liveFix, rulesFor } from '../core/filename.ts';
import { extend } from '../core/lang.ts';
import { tagsOf, normTag } from './criteria.ts';
import { $ as byId } from '../ui/dom.ts';
import { modal } from '../ui/dialog.ts';
import { toolsState } from '../reader/shell.ts';
import { bookName } from '../ui/virtmark.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => byId(id) as T;
interface Suggestion extends TagCount {
  recent?: boolean;
}

extend({
  tagRecent: ['Recent', '最近', '最近', '최근'],
  tagHint: [
    '↑ ↓ to choose · Enter to add',
    '↑ ↓ 选择 · 回车添加',
    '↑ ↓ で選択 · Enter で追加',
    '↑ ↓ 선택 · Enter 추가',
  ],
});
export function install(ctx: Ctx, S: ShelfState): void {
  const { books, t, fmt, make, icon, safe, get, put } = ctx;
  modal({
    id: 'tagEditor',
    titleId: 'tagTitle',
    titleKey: 'editTags',
    html: `<p id="tagBook" class="tag-book"></p><div id="tagList" class="tag-list"></div><form id="tagForm" class="tag-form"><input id="tagInput" data-placeholder="addTag" autocomplete="off" maxlength="40" role="combobox" aria-autocomplete="list" aria-controls="tagSuggest" aria-expanded="false"><button class="icon-btn primary" type="submit" data-label="add"><svg class="i" aria-hidden="true"><use href="#i-plus"/></svg></button><div id="tagSuggest" class="tag-suggest" role="listbox" data-aria="editTags" hidden></div></form>`,
  });
  modal({
    id: 'renameBook',
    titleId: 'renameTitle',
    titleKey: 'rename',
    html: `<form id="renameForm" class="tag-form"><input id="renameInput" autocomplete="off" maxlength="200" data-placeholder="renameHolder"><button class="icon-btn primary" type="submit" data-label="renameSave"><svg class="i" aria-hidden="true"><use href="#i-check"/></svg></button></form><p id="renameHint" class="tag-book"></p>`,
  });
  function allTags(filter: (book: Book) => boolean = () => true): Array<[string, TagCount]> {
    const counts = new Map<string, TagCount>();
    for (const b of books.values())
      if (filter(b))
        for (const x of tagsOf(b)) {
          const k = normTag(x),
            c = counts.get(k);
          counts.set(k, { tag: c?.tag ?? x, n: (c?.n ?? 0) + 1 });
        }
    return [...counts].sort((a, b) => b[1].n - a[1].n || natural(a[1].tag, b[1].tag));
  }
  // plain：筛选摘要里的条件项（样式 fchip，没有色相），否则是按名称配色的标签。
  function chip(
    tag: string,
    { onclick, pressed, count, remove, plain }: ChipOptions = {},
  ): HTMLButtonElement | HTMLSpanElement {
    const el = make(onclick ? 'button' : 'span', plain ? 'fchip' : 'tag', tag);
    if (!plain) el.style.setProperty('--h', String(hue(tag)));
    if (onclick) {
      (el as HTMLButtonElement).type = 'button';
      el.onclick = onclick;
      if (pressed != null) el.setAttribute('aria-pressed', String(pressed));
    }
    if (count != null) el.append(make('small', '', String(count)));
    if (remove) {
      const x = make('button', 'tag-x');
      x.type = 'button';
      x.setAttribute('aria-label', t('remove') + ' · ' + tag);
      x.append(icon('close'));
      x.onclick = remove;
      el.append(x);
    }
    return el;
  }

  // ---- 标签编辑：输入即联想已有标签（前缀匹配优先，再按包含），↑ ↓ 选择、回车添加；输入为空时列出最近用过和常用的标签。
  let tagging: Book | null = null,
    hl = -1,
    sugs: Suggestion[] = [],
    sugOff = false; // sugOff：联想浮层被 Esc 收起，再输入或按 ↑ ↓ 时重新显示
  const recentTags = (): string[] => {
    const r = get('recentTags', []);
    return Array.isArray(r) ? r.filter((x) => typeof x === 'string') : [];
  };
  function editTags(b: Book): void {
    tagging = b;
    hl = -1;
    sugOff = false;
    bookName($('tagBook'), ctx.title(b), ctx.virtual.is(b));
    $<HTMLInputElement>('tagInput').value = '';
    drawTagEditor();
    $<HTMLDialogElement>('tagEditor').showModal();
    $<HTMLInputElement>('tagInput').focus();
  }
  const lastPart = (v: string) => v.split(/[,，、#]/).pop() as string;
  function suggestions(): Suggestion[] {
    const have = new Set(tagsOf(tagging!).map(normTag)),
      q: string = normTag(lastPart($<HTMLInputElement>('tagInput').value)),
      all = allTags().filter(([k]) => !have.has(k));
    if (!q) {
      const byKey = new Map(all),
        out: Suggestion[] = [],
        seen = new Set<string>();
      for (const x of recentTags()) {
        const k = normTag(x),
          c = byKey.get(k);
        if (c && !seen.has(k)) {
          seen.add(k);
          out.push({ tag: c.tag, n: c.n, recent: true });
        }
        if (out.length >= 8) break;
      }
      for (const [k, { tag, n }] of all) {
        if (out.length >= 30) break;
        if (!seen.has(k)) out.push({ tag, n });
      }
      return out;
    }
    const pre: Suggestion[] = [],
      mid: Suggestion[] = [];
    for (const [k, { tag, n }] of all)
      if (k.startsWith(q)) pre.push({ tag, n });
      else if (k.includes(q)) mid.push({ tag, n });
    return pre.concat(mid).slice(0, 30);
  }
  function drawTagEditor() {
    const b = tagging;
    if (!b) return;
    const input = $<HTMLInputElement>('tagInput');
    $('tagList').replaceChildren(
      ...tagsOf(b).map((x: string) =>
        chip(x, {
          remove: safe(async () => {
            b.tags = tagsOf(b).filter((y: string) => y !== x);
            await saveTags(b);
          }),
        }),
      ),
    );
    sugs = suggestions();
    if (hl >= sugs.length) hl = sugs.length - 1;
    // 联想是输入行下方的一栏（在对话框里，左右与输入行对齐）：对话框顶部位置不动、随它向下撑高，输入框位置不变；
    // 面板自身限高、内部滚动；标签紧凑地一行排多个。
    const box = $('tagSuggest');
    box.hidden = sugOff || !sugs.length;
    input.setAttribute('aria-expanded', String(!box.hidden));
    box.replaceChildren(
      ...sugs.map((s, i) => {
        const row = make('button', 'sug');
        row.type = 'button';
        row.id = 'tag-sug-' + i;
        row.tabIndex = -1;
        row.setAttribute('role', 'option');
        row.setAttribute('aria-selected', String(i === hl));
        row.append(chip(s.tag), make('small', '', s.recent ? t('tagRecent') : String(s.n)));
        row.onmousedown = (e) => e.preventDefault();
        row.onclick = safe(() => pick(i));
        return row;
      }),
    );
    if (sugs.length) box.append(make('p', 'sug-hint', t('tagHint')));
    if (hl >= 0 && !box.hidden) {
      input.setAttribute('aria-activedescendant', 'tag-sug-' + hl);
      box.children[hl]?.scrollIntoView({ block: 'nearest' });
    } else input.removeAttribute('aria-activedescendant');
  }
  function pick(i: number) {
    const s = sugs[i];
    if (!s) return;
    const parts = $<HTMLInputElement>('tagInput').value.split(/[,，、#]/);
    parts[parts.length - 1] = s.tag;
    hl = -1;
    return addTags(parts.join(','));
  }
  async function addTags(raw: string): Promise<void> {
    const b = tagging;
    if (!b) return;
    const known = new Map(allTags().map(([k, { tag }]) => [k, tag])),
      added: string[] = [];
    for (let x of raw
      .split(/[,，、#]/)
      .map((s: string) => s.trim())
      .filter(Boolean)) {
      x = known.get(normTag(x)) ?? x; // 与已有标签只差大小写或全半角时沿用已有写法
      if (!tagsOf(b).some((y: string) => normTag(y) === normTag(x))) {
        b.tags = [...tagsOf(b), x];
        added.push(x);
      }
    }
    if (added.length) {
      const r = recentTags().filter((x) => !added.some((y) => normTag(y) === normTag(x)));
      put('recentTags', [...added.reverse(), ...r].slice(0, 12));
    }
    $<HTMLInputElement>('tagInput').value = '';
    hl = -1;
    await saveTags(b);
    $<HTMLInputElement>('tagInput').focus();
  }
  async function saveTags(b: Book): Promise<void> {
    await ctx.persist(b);
    drawTagEditor();
    S.cardChanged(b);
  }
  $('tagForm').onsubmit = (e) => {
    e.preventDefault();
    if (hl >= 0) safe(pick)(hl);
    else safe(addTags)($<HTMLInputElement>('tagInput').value);
  };
  $<HTMLInputElement>('tagInput').oninput = () => {
    hl = -1;
    sugOff = false;
    drawTagEditor();
  };
  $<HTMLInputElement>('tagInput').onkeydown = (e) => {
    if (e.isComposing) return;
    // ↑ ↓ 随时选择；← → 只在已选中某项时切换（否则留给光标移动）。Esc 先收起浮层，再按才关闭对话框。
    const step = { ArrowDown: 1, ArrowUp: -1, ...(hl >= 0 && !sugOff ? { ArrowRight: 1, ArrowLeft: -1 } : {}) }[e.key];
    if (step) {
      e.preventDefault();
      if (!sugs.length) return;
      if (sugOff) {
        sugOff = false;
        hl = -1;
      }
      hl = step > 0 ? (hl + 1) % sugs.length : hl <= 0 ? sugs.length - 1 : hl - 1;
      drawTagEditor();
    } else if (e.key === 'Escape' && !$('tagSuggest').hidden) {
      e.preventDefault();
      hl = -1;
      sugOff = true;
      drawTagEditor();
    }
  };
  $<HTMLDialogElement>('tagEditor').addEventListener('close', () => {
    if (!$<HTMLDialogElement>('tagEditor').open) tagging = null;
  }); // 同上：迟到的 close 不能让刚重新打开的编辑器失效
  // ---- 书名编辑：只改显示名（b.name），文件夹名 b.title 仍用于识别同一文件夹和恢复过期书；留空恢复原名。
  let renaming: Book | null = null;
  function editName(b: Book): void {
    renaming = b;
    $<HTMLInputElement>('renameInput').value = ctx.title(b);
    $('renameHint').textContent = fmt('renameHint', { name: b.title ?? t('loose') });
    $<HTMLDialogElement>('renameBook').showModal();
    $<HTMLInputElement>('renameInput').select();
  }
  // 随输入换全角：输入法组字期间不动（组字结束时再换），换完把光标放回原处（liveFix 逐字符映射，新位置 = 光标前文字换后的长度）。
  const renameInput = $<HTMLInputElement>('renameInput');
  function widen(): void {
    const el = renameInput,
      rules = rulesFor(ctx.host.system.platform()),
      v = el.value,
      next = liveFix(v, rules);
    if (next === v) return;
    const start = el.selectionStart ?? v.length,
      end = el.selectionEnd ?? start;
    el.value = next;
    el.setSelectionRange(liveFix(v.slice(0, start), rules).length, liveFix(v.slice(0, end), rules).length);
  }
  renameInput.addEventListener('input', (e) => {
    if (!(e as InputEvent).isComposing) widen();
  });
  renameInput.addEventListener('compositionend', widen);
  $('renameForm').onsubmit = (e) => {
    e.preventDefault();
    safe(async () => {
      const b = renaming,
        v = $<HTMLInputElement>('renameInput').value.trim();
      if (!b) return;
      if (v && v !== (b.title ?? t('loose'))) b.name = v;
      else delete b.name;
      await ctx.persist(b);
      $<HTMLDialogElement>('renameBook').close();
      toolsState();
      S.changed(); // 书名也决定同位次的书的先后，整个重画
    })();
  };
  // close 事件异步派发：关闭后立刻为另一本书重新打开时，迟到的事件不能清掉新的编辑对象。
  $<HTMLDialogElement>('renameBook').addEventListener('close', () => {
    if (!$<HTMLDialogElement>('renameBook').open) renaming = null;
  });
  S.editName = editName;
  S.allTags = allTags;
  S.chip = chip;
  S.editTags = editTags;
}
