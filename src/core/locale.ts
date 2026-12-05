import type { Book } from '../types/model.ts';
import type { Lang } from '../types/prefs.ts';
import type { KeyValueStore } from '../types/storage.ts';
import { detect, translate } from './lang.ts';
// 注入前按浏览器语言；注入后以固定语言偏好为准
let kv: Pick<KeyValueStore, 'get'> | null = null;
const browserLangs = (): readonly string[] => navigator.languages || [navigator.language];
export const langPref = (): Lang | null => {
  try {
    return JSON.parse(kv?.get('mv2:lang') as string) as Lang | null;
  } catch {
    return null;
  }
};
export let lang: Lang = detect(browserLangs());
export function initLocale(store: Pick<KeyValueStore, 'get'>, languages: () => readonly string[] = browserLangs): void {
  kv = store;
  lang = langPref() || detect(languages());
}
export const t = (key: string): string => translate(key, lang),
  title = (b: Pick<Book, 'name' | 'title'>): string => b.name || (b.title ?? t('loose'));
export const fmt = (key: string, vars: Record<string, string | number>): string =>
  t(key).replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k]));
export function setLangValue(code: Lang): void {
  lang = code;
}
