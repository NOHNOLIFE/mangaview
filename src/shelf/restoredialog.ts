// 恢复确认对话框（#restore）：列出「旧记录 → 新文件夹」的配对（名称、封面、页数、路径与匹配理由），可勾选后恢复。流程与决定见 restore.ts。
// openRestore({title, hint, go, rows, checks, onGo})：rows 是 pairing.ts 的配对；checks 时每行带勾选框（默认勾上封面摘要一致的），onGo(选中的配对) 在点「恢复」后调用。
// 候选文件夹封面的对象地址在对话框关闭后释放。
import type { RestoreRow } from './restoreplan.ts';
import { allPages, keyOf } from '../core/sources.ts';
import { extend } from '../core/lang.ts';
import { t, title as bookTitle } from '../core/locale.ts';
import { $ as byId, make as domMake, safe } from '../ui/dom.ts';
import { onClosed, modal as uiModal } from '../ui/dialog.ts';
import { getThumb, makeThumb } from '../reader/thumbs.ts';
import { coverFile } from './pairing.ts';
import { defaultKey } from './bookcover.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => byId(id) as T;
const make = domMake as <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string | null,
) => HTMLElementTagNameMap[K];
const modal = uiModal as (opts: {
  id: string;
  titleId: string;
  titleKey?: string | null;
  className?: string;
  html?: string;
}) => HTMLDialogElement;

export interface OpenRestoreOptions<R extends RestoreRow = RestoreRow> {
  title: string;
  hint: string;
  go: string;
  rows: R[];
  checks?: boolean;
  onGo: (chosen: R[]) => void | Promise<void>;
}

extend({
  sameMedia: [
    'Media files match by name and size',
    '媒体文件的名称和大小大多相符',
    'メディアファイルの名前とサイズがほぼ一致',
    '미디어 파일 이름과 크기가 대부분 일치',
  ],
  sameName: ['Same name', '名称相同', '同じ名前', '이름 같음'],
  diffName: ['Different name', '名称不同', '名前が異なる', '이름 다름'],
  sameCover: ['Same cover', '封面相同', '同じ表紙', '표지 같음'],
  diffCover: ['Different cover', '封面不同', '表紙が異なる', '표지 다름'],
  oldRecord: ['Record', '原记录', '記録', '기록'],
});
modal({
  id: 'restore',
  titleId: 'restoreTitle',
  html: `<p id="restoreHint" class="hint"></p><div id="restoreList" class="restore-list"></div><footer><span class="spacer"></span><button data-close data-t="cancel"></button><button id="restoreGo" class="primary"></button></footer>`,
});
let urls: string[] = [],
  wired = false;
function release(): void {
  for (const u of urls) URL.revokeObjectURL(u);
  urls = [];
}
function side(label: string, name: string | null, meta: string, load: () => Promise<string | undefined>): HTMLSpanElement {
  const s = make('span', 'side'),
    mini = make('span', 'mini'),
    txt = make('span', 'txt');
  load()
    .then((u) => {
      if (u) {
        const img = new Image();
        img.alt = '';
        img.src = u;
        mini.append(img);
      }
    })
    .catch(() => {});
  txt.append(make('small', '', label), make('strong', '', name), make('span', '', meta));
  s.append(mini, txt);
  return s;
}
export function openRestore<R extends RestoreRow>({
  title,
  hint,
  go,
  rows,
  checks = false,
  onGo,
}: OpenRestoreOptions<R>): void {
  const dlg = $<HTMLDialogElement>('restore');
  if (!wired) {
    wired = true;
    onClosed(dlg, release);
  }
  release();
  $('restoreTitle').textContent = title;
  $('restoreHint').textContent = hint;
  $('restoreGo').textContent = go;
  $('restoreList').replaceChildren(
    ...rows.map((p) => {
      const row = make(checks ? 'label' : 'div', 'match');
      if (checks) {
        const box = make('input');
        box.type = 'checkbox';
        box.checked = !!p.cover;
        p.box = box;
        row.append(box);
      }
      const pages = (n: number) => n + ' ' + t('pages');
      // 合并作品的某一卷：显示“书名 · 卷名”和这一卷的页数、路径。
      const vol = p.merged && p.source,
        n = vol ? allPages(p.book).filter((x) => keyOf(x) === vol.key).length : p.book.pages.length;
      row.append(
        side(
          t('oldRecord'),
          bookTitle(p.book) + (vol ? ' · ' + vol.title : ''),
          [pages(n), vol ? vol.path : p.book.path].filter(Boolean).join(' · '),
          async () => (await getThumb(defaultKey(p.book.id)))?.url,
        ),
        make('span', 'arrow', '→'),
        side(
          t('addFolder'),
          p.cand.title,
          [pages(p.cand.names.length), p.cand.path].filter(Boolean).join(' · '),
          async () => {
            const th = await makeThumb(await coverFile(p.cand.cover ?? p.cand), { width: 120 });
            const u = URL.createObjectURL(th.blob);
            urls.push(u);
            return u;
          },
        ),
      );
      const why = make('span', 'why');
      why.append(make('span', p.same ? '' : 'bad', t(p.same ? 'sameName' : 'diffName')));
      if (p.cover != null) why.append(make('span', p.cover ? '' : 'bad', t(p.cover ? 'sameCover' : 'diffCover')));
      if ((p.media ?? 0) >= 0.6) why.append(make('span', '', t('sameMedia'))); // 含媒体的书：按「文件名 + 大小」重合度列出的
      row.append(why);
      return row;
    }),
  );
  $('restoreGo').onclick = safe(async () => {
    const chosen = checks ? rows.filter((p) => p.box!.checked) : rows;
    dlg.close();
    if (chosen.length) await onGo(chosen);
  });
  dlg.showModal();
}
