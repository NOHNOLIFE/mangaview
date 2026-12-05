import type { Book, Page, Seconds } from '../types/model.ts';
import type { Ctx } from '../types/ctx.ts';
import type { MarkPos, OriginLook } from './types.ts';
import type { MarksShared, MediaPlayer } from './bookmarks.ts';
import { extend } from '../core/lang.ts';
import { isAv, pageKind, pageList } from '../core/model.ts';
import { say } from '../ui/dom.ts';

extend({
  originShow: [
    'Show in the original book: {title}',
    '在原书中显示：{title}',
    '元の本で表示：{title}',
    '원본 책에서 보기: {title}',
  ],
  originShowAny: ['Show in the original book', '在原书中显示', '元の本で表示', '원본 책에서 보기'],
  originGone: [
    'The original book is not available right now, so it can’t be shown there',
    '原书暂时不可用，无法在原书中显示',
    '元の本が今は使えないため、元の本で表示できません',
    '원본 책을 지금은 사용할 수 없어 원본에서 볼 수 없습니다',
  ],
});

export function install(ctx: Ctx, S: MarksShared): void {
  const { t, fmt } = ctx;
  const virtual = (book: Book | null | undefined): book is Book => !!book && ctx.virtual.is(book);
  const playerApi = (): { time(p: MediaPlayer): number | null | undefined } => ctx.player.api;
  function originLook(book: Book | null | undefined, page: Page): OriginLook {
    if (!virtual(book)) return { shown: false, why: '', label: t('originShowAny') };
    const o = ctx.virtual.originOf(book, page) as { book: Book; page: Page } | null;
    if (!o) return { shown: true, why: t('originGone'), label: t('originGone') };
    return { shown: true, why: '', label: fmt('originShow', { title: ctx.title(o.book) }) };
  }
  const timeOf = (book: Book, page: Page, player?: MediaPlayer): Seconds =>
    player ? playerApi().time(player) || 0 : (ctx.player.position(book, page)?.t ?? 0);
  function showOrigin(book: Book | null | undefined, page: Page, player?: MediaPlayer): boolean {
    const o = virtual(book) ? (ctx.virtual.originOf(book, page) as { book: Book; page: Page } | null) : null;
    if (!book || !o) {
      say(t('originGone'));
      return false;
    }
    let pos: MarkPos;
    if (isAv(pageKind(page))) pos = { t: timeOf(book, page, player) };
    else {
      const at = book === ctx.current ? S.here() : null;
      pos = { f: at?.page === page.name ? at.f : 0.5 };
    }
    if (o.book !== ctx.current) ctx.select(o.book);
    const i = ctx.current === o.book ? pageList(o.book).indexOf(o.page) : -1;
    if (i < 0 || !S.starts()) {
      say(t('originGone'));
      return false;
    }
    S.seat(i, pos);
    return true;
  }
  Object.assign(S, { originLook, showOrigin } satisfies Partial<MarksShared>);
}
