// 压缩包密码（ctx.packPass）：解锁流程、密码框 #packPass、跨窗口共享本次输入过的密码、启动时清掉不记密码的加密包的解压缓存。
// 规则见 {HiBako_H}/pwa/docs/guide/engineering/data.md「压缩包」；候选密码与锁的判断是 core/keyring.ts 的纯逻辑，书架格子上的锁在 card.ts。
// - 导入时不弹框：需要密码的书在书架格子上显示锁；打开它（reader/session.ts 的 select 经 gate）或点它的卡片（card.ts，先解锁、取消则留在书架）时才问。
// - 解锁：先用候选密码（本书与所有书记住的、本次输入过的）逐个校验（provider.unlock，只校验开头），都不对才弹密码框：
//   输入框 + 「记住密码」（默认不勾）；密码错在框内提示、可重输；取消则不打开。勾选记住 → 写同一个包的各个源的 pass 并保存（@sync）；
//   不记住的只在内存（known：包指纹 → 密码），经跨窗口通道 'mv-packpass' 共享给本次运行的其他窗口（新开的窗口启动时向已开的要一份）。
// - 包读不到（找不到、没授权）时不拦：交给打开书的正常流程（过期、恢复授权）提示。
// - 封面：解锁前没有封面的书用文字封面占位（card.ts），解锁后打开时按现有流程补封面（covercache.ts 在 'select' 时生成）。
import type { Ctx } from '../types/ctx.ts';
import type { Book, BookId, Source } from '../types/model.ts';
import { extend } from '../core/lang.ts';
import { idle } from '../core/async.ts';
import { booksOf, candidates, encSources, locked, packOf, pending, remember, stale } from '../core/keyring.ts';
import { onClosed } from '../ui/dialog.ts';

extend({
  packPassTitle: ['Password', '输入密码', 'パスワード', '비밀번호'],
  packPassText: [
    '"{name}" is in an encrypted archive. Enter its password.',
    '「{name}」所在的压缩包已加密，请输入密码。',
    '「{name}」は暗号化された圧縮ファイルにあります。パスワードを入力してください。',
    '"{name}"은(는) 암호화된 압축 파일에 있습니다. 비밀번호를 입력하세요.',
  ],
  packPassRemember: ['Remember password', '记住密码', 'パスワードを記憶する', '비밀번호 기억'],
  packPassRememberHint: [
    'Saved unencrypted on this device and included in backups.',
    '以明文保存在本机，并随备份导出。',
    'この端末に暗号化せずに保存され、バックアップにも含まれます。',
    '이 기기에 암호화되지 않은 채 저장되며 백업에도 포함됩니다.',
  ],
  packPassWrong: [
    'Wrong password. Try again.',
    '密码不对，请重新输入。',
    'パスワードが違います。もう一度入力してください。',
    '비밀번호가 맞지 않습니다. 다시 입력하세요.',
  ],
  packPassOk: ['Unlock', '解锁', 'ロック解除', '잠금 해제'],
  packPassLocked: [
    'Password needed: click to unlock',
    '需要密码：点击解锁',
    'パスワードが必要です：クリックして解除',
    '비밀번호 필요: 클릭하여 잠금 해제',
  ],
});

const CHANNEL = 'mv-packpass';
type Message =
  { type: 'pw'; fp: string; pw: string } | { type: 'want' } | { type: 'all'; list: Array<[string, string]> };
const isStr = (x: unknown): x is string => typeof x === 'string';

/** 'pack' 数据源里解锁用的那一项（pack/provider.ts 的 PackProvider.unlock，app.ts 注入）。 */
export interface PackUnlocker {
  unlock(src: Source, candidates: readonly string[]): Promise<string | null>;
}

export function install(ctx: Ctx, packs: PackUnlocker): void {
  const { books, t, fmt, make } = ctx;
  const known = new Map<string, string>(), // 本次运行解开的包：包指纹 → 密码
    running = new Map<BookId, Promise<boolean>>();
  const channel = ctx.host.windows.channel(CHANNEL);
  const post = (m: Message): void => channel?.post(m);
  // 这个包所在的书的卡片重画（锁随之出现 / 消失）。
  const touched = (fp: string): void => {
    for (const b of booksOf(books.values(), fp)) ctx.refreshCard(b);
  };
  function learn(fp: string, pw: string, share = true): void {
    if (known.get(fp) === pw) return;
    known.delete(fp);
    known.set(fp, pw);
    if (share) post({ type: 'pw', fp, pw });
    touched(fp);
  }
  channel?.onMessage((raw) => {
    const m = raw as Partial<Message> | null;
    if (!m || typeof m !== 'object') return;
    if (m.type === 'pw' && isStr(m.fp) && isStr(m.pw)) learn(m.fp, m.pw, false);
    else if (m.type === 'want' && known.size) post({ type: 'all', list: [...known] });
    else if (m.type === 'all' && Array.isArray(m.list))
      for (const x of m.list)
        if (Array.isArray(x) && isStr(x[0]) && isStr(x[1]) && !known.has(x[0])) learn(x[0], x[1], false);
  });
  post({ type: 'want' });

  // ---- 密码框：输入框 + 「记住密码」（默认不勾）；密码错在框内提示，可重输。
  let box: { run(book: Book, src: Source): Promise<string | null> } | null = null;
  function boxOf() {
    if (box) return box;
    const dialog = make('dialog', 'confirm-box pack-pass'),
      form = make('form'),
      title = make('h2'),
      text = make('p', 'cf-text'),
      input = make('input'),
      wrong = make('p', 'pp-wrong'),
      label = make('label', 'pp-remember'),
      keep = make('input'),
      keepText = make('span'),
      hint = make('p', 'pp-hint'),
      row = make('div', 'cf-actions'),
      no = make('button', 'cf-cancel'),
      ok = make('button', 'cf-ok primary');
    dialog.id = 'packPass';
    title.id = 'packPassTitle';
    text.id = 'packPassText';
    dialog.setAttribute('aria-labelledby', title.id);
    dialog.setAttribute('aria-describedby', text.id);
    input.type = 'password';
    input.id = 'packPassInput';
    input.autocomplete = 'off';
    input.spellcheck = false;
    wrong.id = 'packPassWrong';
    wrong.setAttribute('role', 'alert');
    keep.type = 'checkbox';
    keep.id = 'packPassKeep';
    hint.id = 'packPassHint';
    keep.setAttribute('aria-describedby', hint.id);
    no.type = 'button';
    ok.type = 'submit';
    label.append(keep, keepText);
    row.append(no, ok);
    form.append(title, text, input, wrong, label, hint, row);
    dialog.append(form);
    document.body.append(dialog);
    let done: ((pw: string | null) => void) | null = null,
      src: Source | null = null,
      busy = false;
    const finish = (pw: string | null): void => {
      const fn = done;
      done = null;
      src = null;
      if (dialog.open) dialog.close();
      fn?.(pw);
    };
    no.onclick = () => finish(null);
    dialog.addEventListener('cancel', (e) => {
      e.preventDefault();
      finish(null);
    });
    dialog.addEventListener('keydown', (e) => e.stopPropagation()); // 输入时不触发阅读区的快捷键
    onClosed(dialog, () => finish(null));
    input.addEventListener('input', () => (wrong.hidden = true));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const pw = input.value,
        s = src;
      if (busy || !s) return;
      if (!pw) return input.focus();
      busy = ok.disabled = true;
      void packs
        .unlock(s, [pw])
        .catch((): null => null)
        .then(async (got) => {
          busy = ok.disabled = false;
          if (src !== s) return; // 期间已关闭
          if (got === null) {
            wrong.hidden = false;
            input.select();
            return;
          }
          if (keep.checked) for (const b of remember(books.values(), packOf(s), got)) await ctx.persist(b);
          finish(got);
        });
    });
    return (box = {
      run(book, s) {
        finish(null);
        src = s;
        title.textContent = t('packPassTitle');
        text.textContent = fmt('packPassText', { name: ctx.title(book) });
        wrong.textContent = t('packPassWrong');
        wrong.hidden = true;
        keepText.textContent = t('packPassRemember');
        hint.textContent = t('packPassRememberHint');
        no.textContent = t('cancel');
        ok.textContent = t('packPassOk');
        input.value = '';
        keep.checked = false;
        return new Promise<string | null>((resolve) => {
          done = resolve;
          dialog.showModal();
          input.focus();
        });
      },
    });
  }

  // 逐个包解锁：已解开的跳过；候选都不对才弹框（同一个包的多个源只问一次）。
  async function run(book: Book, ask: boolean): Promise<boolean> {
    for (const src of encSources(book)) {
      const fp = packOf(src);
      if (known.has(fp)) continue;
      let pw: string | null;
      try {
        pw = await packs.unlock(src, api.candidates(src, fp));
      } catch {
        continue; // 包读不到：交给打开书的正常流程
      }
      if (pw === null) {
        if (!ask) return false;
        pw = await boxOf().run(book, src);
        if (pw === null) return false;
      }
      learn(fp, pw);
    }
    return true;
  }
  let ticket = 0,
    pass: Book | null = null;
  const api = {
    locked: (b: Book) => locked(b, known),
    pending: (b: Book) => pending(b, known),
    unlock(book: Book, ask = true): Promise<boolean> {
      const have = running.get(book.id);
      if (have) return have;
      const p = run(book, ask).finally(() => running.delete(book.id));
      running.set(book.id, p);
      return p;
    },
    gate(book: Book | null, go: () => void, quiet?: boolean): boolean {
      const my = ++ticket;
      if (pass && pass === book) {
        pass = null;
        return false;
      }
      pass = null;
      if (!book || !pending(book, known)) return false;
      void api
        .unlock(book, !quiet)
        .catch(() => false)
        .then((ok) => {
          if (!ok || my !== ticket) return;
          pass = book;
          go();
        });
      return true;
    },
    candidates: (src: Source, fp: string) => candidates(src, books.values(), known, fp),
    async clean() {
      await ctx.disk.turn();
      await idle();
      const cache = await ctx.dataDir.cache().catch(() => null);
      if (!cache) return;
      for (const fp of stale(await cache.packs().catch((): string[] => []), books.values(), known))
        await cache.drop(fp).catch(() => {});
    },
  };
  ctx.packPass = api;
}
