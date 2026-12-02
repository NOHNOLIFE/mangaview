import type { Lang } from '../types/prefs.ts';

export type LangEntry = readonly [string, string, string, string];
const languages: readonly Lang[] = ['en', 'zh', 'ja', 'ko'];
const strings = {
  welcome: ['Open a comic', '打开一本漫画', '漫画を開く', '만화 열기'],
  intro: [
    'Pick or drop a comic folder: each folder with images becomes a book, and videos and audio work too. Loose files go to “Loose images”; move the mouse to a window edge for the tools.',
    '选择或拖入漫画文件夹：每个含图片的文件夹是一本书，视频、音频也能读。零散文件可加入「散图图集」；鼠标移到窗口边缘呼出工具栏。',
    '漫画のフォルダーを選ぶかドロップしてください。画像のあるフォルダーが 1 冊の本になり、動画や音声も一緒に読めます。単独のファイルは「個別の画像」へ。ウィンドウの端にマウスを寄せるとツールが出ます。',
    '만화 폴더를 선택하거나 끌어다 놓으세요. 이미지가 있는 폴더 하나가 한 권의 책이 되며 동영상·오디오도 함께 볼 수 있습니다. 낱장 파일은 「낱장 이미지」로, 창 가장자리로 마우스를 가져가면 도구가 나타납니다.',
  ],
  featLocal: [
    'Files are read on this device and never uploaded',
    '文件只在本机读取，不上传',
    'ファイルは端末内で読み取られ、アップロードされません',
    '파일은 기기에서만 읽으며 업로드되지 않습니다',
  ],
  featStrip: ['Built for long strips', '为长条漫画优化', '縦読みマンガに最適', '세로 스크롤 만화에 최적화'],
  dropHere: ['Drop to add to your shelf', '松开即可添加到书架', 'ドロップして本棚に追加', '놓으면 책장에 추가됩니다'],
  dropMerge: ['Add as one book', '添加为单个作品', '1 冊として追加', '한 권으로 추가'],
  dropLoose: ['Add to Loose images', '添加到散图图集', '個別の画像に追加', '낱장 이미지에 추가'],
  dropLooseHint: [
    'Drop here to add every image, video and audio file, including those inside folders, as loose images',
    '拖到这里，所有图片、视频和音频（包括文件夹里的）都作为散图添加',
    'ここにドロップすると、フォルダー内も含むすべての画像・動画・音声を個別の画像として追加します',
    '여기에 놓으면 폴더 안의 것까지 모든 이미지·동영상·오디오를 낱장 이미지로 추가합니다',
  ],
  dropMergeHint: [
    'Drop here to join all the folders into one book',
    '拖到这里，把所有文件夹合成一本书',
    'ここにドロップすると全フォルダーを 1 冊にまとめます',
    '여기에 놓으면 모든 폴더를 한 권으로 합칩니다',
  ],
  github: ['GitHub project', 'GitHub 项目主页', 'GitHub プロジェクト', 'GitHub 프로젝트'],
  refresh: ['Refresh folders', '刷新文件夹', 'フォルダーを更新', '폴더 새로고침'],
  upgraded: [
    'MangaView has been upgraded and moved here. Install this version from the address bar, then uninstall the old app.',
    'MangaView 已升级并迁移到此地址。可从地址栏安装新版，然后卸载旧版应用。',
    'MangaView は新しいアドレスに移行しました。アドレスバーから新版をインストールし、旧版を削除してください。',
    'MangaView가 업그레이드되어 이 주소로 이동했습니다. 주소창에서 새 버전을 설치하고 이전 앱을 삭제하세요.',
  ],
  reading: ['Reading area', '阅读区', '閲覧エリア', '읽기 영역'],
  tools: ['Reading tools', '阅读工具', '閲覧ツール', '읽기 도구'],
  shelf: ['Bookshelf', '书架', '本棚', '책장'],
  openShelf: ['Open bookshelf', '打开书架', '本棚を開く', '책장 열기'],
  prev: ['Previous book', '上一本', '前の本', '이전 책'],
  next: ['Next book', '下一本', '次の本', '다음 책'],
  shuffle: ['Shuffle', '打乱顺序', 'シャッフル', '순서 섞기'],
  sort: ['Sort', '排序', '並べ替え', '정렬'],
  nameAsc: ['Filename · ascending', '文件名 · 正序', 'ファイル名 · 昇順', '파일명 · 오름차순'],
  nameDesc: ['Filename · descending', '文件名 · 反序', 'ファイル名 · 降順', '파일명 · 내림차순'],
  timeAsc: ['Modified · ascending', '修改时间 · 正序', '更新日時 · 昇順', '수정일 · 오름차순'],
  timeDesc: ['Modified · descending', '修改时间 · 反序', '更新日時 · 降順', '수정일 · 내림차순'],
  sortScope: ['Apply sort to', '排序设置范围', '並べ替えの対象', '정렬 적용 범위'],
  folderSort: ['This book', '这本书', 'この本', '이 책'],
  globalSort: ['Default (all books)', '默认（所有书）', '既定（すべての本）', '기본 (모든 책)'],
  fit: ['Fit to width', '铺满宽度', '幅に合わせる', '너비에 맞춤'],
  preview: ['Preview strip', '缩略图导航', 'サムネイルナビ', '미리보기 탐색'],
  full: ['Toggle fullscreen', '切换全屏', '全画面切替', '전체 화면 전환'],
  tbClone: ['Open window copy', '打开窗口副本', 'ウィンドウのコピーを開く', '창 복사본 열기'],
  width: ['Preview width', '预览宽度', 'プレビュー幅', '미리보기 너비'],
  help: ['Keyboard & mouse', '键鼠操作', 'キーとマウス操作', '키보드와 마우스'],
  close: ['Close', '关闭', '閉じる', '닫기'],
  search: ['Title, path or #tag', '书名、路径或 #标签', '書名・パス・#タグ', '제목, 경로 또는 #태그'],
  min: ['Min pages', '最少页数', '最少ページ数', '최소 쪽수'],
  max: ['Max pages', '最多页数', '最大ページ数', '최대 쪽수'],
  rateMin: ['Min rating', '最低评分', '最低評価', '최저 평점'],
  rateMax: ['Max rating', '最高评分', '最高評価', '최고 평점'],
  copied: ['Copied', '已复制', 'コピーしました', '복사됨'],
  remove: ['Delete record', '删除记录', '記録を削除', '기록 삭제'],
  loose: ['Loose images', '散图图集', '個別の画像', '낱장 이미지'],
  pages: ['pages', '页', 'ページ', '쪽'],
  missing: [
    'Source unavailable. Reconnect the drive, grant access or locate the originals.',
    '暂时无法读取源文件。请连接磁盘、授权或重新指定原文件。',
    '元のファイルを読み取れません。ドライブを接続するか、許可または再指定してください。',
    '원본을 읽을 수 없습니다. 드라이브를 연결하거나 권한을 허용하거나 원본을 다시 지정하세요.',
  ],
  allow: ['Grant access', '重新授权', 'アクセスを許可', '권한 허용'],
  locate: ['Locate originals', '定位原文件', '元ファイルを再指定', '원본 다시 지정'],
  noImages: ['No supported files found', '没有找到支持的文件', '対応ファイルがありません', '지원하는 파일이 없습니다'],
  failed: [
    'Operation failed. Check access and try again.',
    '操作未完成，请检查权限后重试。',
    '操作できません。権限を確認して再試行してください。',
    '작업을 완료하지 못했습니다. 권한을 확인하고 다시 시도하세요.',
  ],
  storage: [
    'Cannot save history on this device.',
    '无法在此设备保存历史。',
    'この端末に履歴を保存できません。',
    '기기에 기록을 저장할 수 없습니다.',
  ],
  settings: ['Settings', '设置', '設定', '설정'],
  bookmarks: ['Bookmarks', '书签', 'しおり', '책갈피'],
  shelfmarks: ['Shelf bookmarks', '书架书签', '本棚のしおり', '책장 책갈피'],
  autoCheck: ['Check folders on startup', '启动时检查文件夹', '起動時にフォルダーを確認', '시작할 때 폴더 확인'],
  // 书架 / 书库 / 过期书籍 / 标签 / 恢复
  views: ['Book lists', '书的列表', '本の一覧', '책 목록'],
  viewShelf: ['Shelf', '书架', '本棚', '책장'],
  viewLibrary: ['Library', '书库', 'ライブラリ', '서고'],
  viewAll: ['All', '全部', 'すべて', '전체'],
  viewExpired: ['Missing', '过期书籍', '見つからない本', '찾을 수 없는 책'],
  expiredHint: [
    "These books' folders can't be found — a drive may be unplugged, or the folder was moved or renamed. Records, tags and bookmarks are kept until you delete them.",
    '这些书找不到原文件夹：可能是移动硬盘未连接，或文件夹被移动、改名。记录、标签和书签会一直保留，直到你手动删除。',
    'フォルダーが見つからない本です。ドライブ未接続、移動、名前変更などが考えられます。削除するまで記録・タグ・しおりは保持されます。',
    '폴더를 찾을 수 없는 책입니다. 드라이브 미연결, 이동, 이름 변경 등이 원인일 수 있습니다. 직접 삭제하기 전까지 기록, 태그, 책갈피는 유지됩니다.',
  ],
  movedLibraryN: ['{n} moved to the library', '已将 {n} 本移入书库', '{n} 冊をライブラリへ移動', '{n}권을 서고로 이동'],
  editTags: ['Tags', '编辑标签', 'タグを編集', '태그 편집'],
  addTag: ['New tag, press Enter', '输入标签，回车添加', 'タグを入力して Enter', '태그 입력 후 Enter'],
  add: ['Add', '添加', '追加', '추가'],
  cancel: ['Cancel', '取消', 'キャンセル', '취소'],
  filters: ['Filters', '筛选', '絞り込み', '필터'],
  hasBookmarks: ['Has bookmarks', '包含书签', 'しおりあり', '책갈피 있음'],
  kindImage: ['Image', '图片', '画像', '이미지'],
  kindVideo: ['Video', '视频', '動画', '동영상'],
  kindAudio: ['Audio', '音频', '音声', '오디오'],
  fileTypes: ['File types', '文件类型', 'ファイルの種類', '파일 형식'],
  clearFilters: ['Clear filters', '清除筛选', '絞り込みを解除', '필터 지우기'],
  findTag: ['Find tag', '查找标签', 'タグを検索', '태그 찾기'],
  restore: ['Restore', '恢复', '復元', '복원'],
  restoreAll: ['Restore from folder…', '批量恢复…', 'フォルダーから復元…', '폴더에서 복원…'],
  rename: ['Edit title', '编辑书名', '書名を編集', '제목 편집'],
  renameSave: ['Save', '保存', '保存', '저장'],
  renameHolder: ['Title', '书名', '書名', '제목'],
  renameHint: [
    'Original name: {name}. Leave empty to restore it.',
    '原名：{name}。留空即恢复原名。',
    '元の名前：{name}。空欄にすると元に戻ります。',
    '원래 이름: {name}. 비워 두면 원래 이름으로 돌아갑니다.',
  ],
  controlBar: ['Control bar', '总控栏', 'コントロールバー', '컨트롤 바'],
  shelfSort: ['Arrange books', '整理顺序', '並び順を整理', '순서 정리'],
  bsFolderNew: ['Folder time · descending', '文件夹时间 · 反序', 'フォルダー日時 · 降順', '폴더 시간 · 내림차순'],
  bsFolderOld: ['Folder time · ascending', '文件夹时间 · 正序', 'フォルダー日時 · 昇順', '폴더 시간 · 오름차순'],
  restoreTitle: ['Restore book', '恢复书', '本を復元', '책 복원'],
  scanningN: ['Scanning folders… {n}', '正在扫描文件夹… {n}', 'フォルダーを走査中… {n}', '폴더 검색 중… {n}'],
  ready: ['Ready for offline reading', '已可离线阅读', 'オフラインで読めます', '오프라인 읽기 준비 완료'],
  bsNameAsc: ['Title · ascending', '书名 · 正序', '書名 · 昇順', '책 이름 · 오름차순'],
  bsNameDesc: ['Title · descending', '书名 · 反序', '書名 · 降順', '책 이름 · 내림차순'],
  hkHold: ['Hold', '长按', '長押し', '길게'],
  hkTipMarks: ['Full-screen bookmarks', '全屏书签', '全画面しおり', '전체 화면 책갈피'],
  hkTipThumbs: ['Full-screen thumbnails', '全屏缩略图', '全画面サムネイル', '전체 화면 미리보기'],
  more: ['More', '更多', 'その他', '더 보기'],
  setToolbar: ['Toolbar', '工具栏', 'ツールバー', '도구 모음'],
  deckPanel: ['Player mode', '播放器模式', 'プレーヤーモード', '플레이어 모드'],
};
export function detect(list: readonly string[]): Lang {
  for (const tag of list) {
    const base = tag.toLowerCase().split('-')[0];
    if ((languages as readonly string[]).includes(base)) return base as Lang;
  }
  return 'en';
}
// 功能模块用 extend 注册自己的文案，格式与上方相同：key:[en,zh,ja,ko]。
export function extend(table: Record<string, LangEntry>): void {
  Object.assign(strings, table);
}
export const languageList: readonly Lang[] = languages;
export function translate(key: string, lang: Lang): string {
  return (
    (strings as Record<string, readonly string[]>)[key][languages.indexOf(lang)] ??
    (strings as Record<string, readonly string[]>)[key][0]
  );
}
