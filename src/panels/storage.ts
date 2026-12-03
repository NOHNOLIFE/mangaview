// 「存储与备份」面板（#storage）：存储位置与存储占用、自动备份、导入与导出、解压缓存。条目由各模块登记到 ctx.settings（panel: 'storage'），
// 用 panels/settings.ts 的 createPanel 渲染，与设置面板同一套行；设置面板的「数据」组里只有一行「存储与备份」打开它（ctx.actions.storage）。
// 各组的条目：存储位置 panels/datadir.ts、存储占用与清除全部数据 panels/backup.ts、自动备份 panels/autobackup.ts、导入与导出 panels/backup.ts、解压缓存 panels/datadir.ts。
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
