import { extend } from '../core/lang.ts';
import { createPanel } from './settings.ts';
import type { Ctx } from '../types/ctx.ts';

extend({
  storageTitle: ['Storage & backup', '存储与备份', '保存とバックアップ', '저장 및 백업'],
  storageHint: [
    'Storage location, automatic backups, import and export, and the unpacking cache.',
    '存储位置、自动备份、导入导出和解压缓存。',
    '保存場所、自動バックアップ、読み込みと書き出し、展開キャッシュ。',
    '저장 위치, 자동 백업, 가져오기와 내보내기, 압축 해제 캐시.',
  ],
  storageOpen: ['Open', '打开', '開く', '열기'],
  stoLoc: ['Storage', '存储', '保存', '저장'],
  stoAuto: ['Backup', '备份', 'バックアップ', '백업'],
  stoMove: ['Import & export', '导入与导出', '読み込みと書き出し', '가져오기와 내보내기'],
  stoCache: ['Unpacking cache', '解压缓存', '展開キャッシュ', '압축 해제 캐시'],
});

export function install(ctx: Ctx): void {
  const panel = createPanel(ctx, {
    id: 'storage',
    title: 'storageTitle',
    panel: 'storage',
    groups: [
      ['stoLoc', 'stoLoc'],
      ['stoAuto', 'stoAuto'],
      ['stoMove', 'stoMove'],
      ['stoCache', 'stoCache'],
    ],
  });
  ctx.actions.storage = panel.open;
  ctx.settings.push({
    id: 'storage',
    group: 'data',
    type: 'button',
    label: 'storageTitle',
    hint: 'storageHint',
    action: 'storageOpen',
    icon: 'folder',
    run: panel.open,
  });
}
