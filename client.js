window.__ModuleLoader__.load({
  id: 'dsh-multitab',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useLayoutEffect, useRef, useSyncExternalStore, useCallback, memo, Fragment } = React;

    const NS = 'multiSession';
    // Persistence is split so several browser tabs never overwrite each other's tab bar:
    //  - this browser tab's own tabs live in sessionStorage (survives reload, private to the tab);
    //  - shared preferences (position, heights) live in localStorage and sync live across tabs;
    //  - a snapshot of the last-changed tab set seeds the very first tab after a browser restart.
    const PREFS_KEY = 'dsh-multi-session.prefs.v3';
    const TABS_KEY = 'dsh-multi-session.tabs.v3';
    const SNAPSHOT_KEY = 'dsh-multi-session.snapshot.v3';
    const ALIVE_KEY = 'dsh-multi-session.alive.v3';
    const LEGACY_KEYS = ['dsh-multi-session.v2', 'dsh-multi-session.v1'];
    // cross-page status facts: when a session was last looked at, and which sessions wait for an answer
    const READ_KEY = 'dsh-multi-session.read.v1';
    const PENDING_KEY = 'dsh-multi-session.pending.v1';
    // tab snapshots: named saves plus an automatic timeline, shared by every page of this browser profile
    const SNAPS_KEY = 'dsh-multi-session.snapshots.v1';
    const MAX_SAVED = 30;
    const MAX_AUTO = 20;
    const SNAP_H_MIN = 300;
    const SNAP_H_MAX = 900;
    const clampSnapH = (n) => Math.max(SNAP_H_MIN, Math.min(SNAP_H_MAX, Math.round(n)));
    // a version unfolds / folds on a critically damped spring (see SnapFold in SnapPanel): smooth, no rebound;
    // the long window is how long scroll follow may run while the spring is still visibly moving
    const SNAP_SPRING_K = 360;
    const SNAP_SPRING_C = 38;
    const SNAP_SPRING_MS = 560;
    const SNAP_DEBOUNCE_MS = 2500;
    const OFFER_DELAY_MS = 4000;            // let the catalog load before offering the last strip back
    const OFFER_TTL_MS = 14 * 24 * 3600 * 1000;
    const READ_SKEW_MS = 2000;   // pages see the same run end a few ms apart
    const READ_TTL_MS = 7 * 24 * 3600 * 1000;
    const MAX_READ = 200;
    const ALIVE_BEAT_MS = 10000;
    const ALIVE_TTL_MS = 90000;  // hidden tabs may be throttled to one timer per minute
    // A page removes its heartbeat when it closes. One whose heartbeat merely went quiet was most likely frozen or
    // discarded by the browser (background tabs, memory saver) and is still open, so it keeps counting as open for
    // this long. Desktop (Electron) never freezes its window: a quiet heartbeat there means the app was killed.
    const NEVER_FROZEN = typeof navigator !== 'undefined' && /\bElectron\//.test(String(navigator.userAgent || ''));
    const OPEN_KEEP_MS = NEVER_FROZEN ? ALIVE_TTL_MS : 3 * 24 * 3600 * 1000;
    // one id per document: a live plugin reload in the same page keeps it, so its sessionStorage stays its own
    const PAGE_ID = (() => {
      const fresh = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      try { return window.__dshMultiSessionPageId || (window.__dshMultiSessionPageId = fresh); } catch (_) { return fresh; }
    })();
    const RETAIN_SOURCE = 'multiSessionTabs';
    const MAX_WARM = 8;          // warm non-pinned, non-running tabs kept besides the current one
    const MAX_TABS = 60;         // hard cap on remembered tabs (hidden ones included)
    const MAX_CLOSED = 20;
    const RETRY_FAILED_MS = 30000;
    const UNDO_MS = 5000;        // how long the "closed — undo" pill stays
    const STACK_SHOW = 10;       // entries offered with a digit hint in the closed-tab stack
    const HOLD_MS = 420;         // hold Alt+Shift+T this long to open the stack instead of undoing one
    const TB_MIN = 30;
    const TB_MAX = 48;
    const TB_DEFAULT = 36;       // a touch slimmer than the shipped 40px caption
    const TB_PRESETS = [32, 36, 40, 44];
    // tab bar below the conversation header (browser / Web profile)
    const BAR_MIN = 28;
    const BAR_MAX = 52;
    const BAR_DEFAULT = 38;
    const BAR_PRESETS = [32, 38, 44, 50];
    const EMPTY_MAP = new Map();

    // ------------------------------------------------------------------ copy
    const EN = {
      tablist: 'Open sessions', newSession: 'New session', untitled: 'Untitled session', newTab: 'New session tab',
      close: 'Close tab', closeOthers: 'Close other tabs', closeRight: 'Close tabs to the right',
      rename: 'Rename', renameFailed: 'Rename failed', open: 'Switch to this tab',
      pin: 'Pin tab', unpin: 'Unpin tab', pinned: 'Pinned',
      moveLeft: 'Move left', moveRight: 'Move right',
      reopen: 'Reopen closed tab', recent: 'Recently closed', recentEmpty: 'Nothing closed yet', clearRecent: 'Clear history',
      overflowHead: 'When there are too many tabs', overflowScroll: 'Scroll horizontally', overflowShrink: 'Shrink tabs to fit',
      placement: 'Tab bar position', placeTitlebar: 'Title bar', placeBelow: 'Below conversation header', titlebarOnly: 'Windows Desktop only',
      swapPlacement: 'Swap tab bar position',
      layoutHead: 'Tab bar row', layoutStacked: 'Below the title', layoutTop: 'At the very top, above the title',
      swapLayout: 'Switch tab bar row', layoutHintStacked: 'Tabs under the session title', layoutHintTop: 'Tabs above the session title',
      tbHeight: 'Title bar height', tbCompact: 'Compact', tbDefault: 'Default', tbStandard: 'Original', tbRoomy: 'Roomy',
      tbDragHint: 'Drag to resize the title bar, double-click to reset',
      barHeight: 'Tab bar height', barDragHint: 'Drag to resize the tab bar, double-click to reset', tbXL: 'Extra roomy',
      rightbar: 'Toggle right sidebar', rightbarNone: 'Open a session to use the right sidebar',
      bottom: 'Toggle bottom panel', bottomNone: 'No bottom panel is installed',
      stRunning: 'Running', stAwaiting: 'Waiting for your approval or answer', stUnread: 'Finished — not read yet',
      stError: 'Failed — not read yet', stIdle: 'Idle', stConnecting: 'Connecting', stCold: 'Idle (not kept in memory)',
      attnJump: 'Jump to the next tab that needs you', attnPrev: 'Jump to the previous tab that needs you',
      attnMany: 'need you', attnOne: 'needs you',
      wsOther: 'Other sessions', wsScope: 'Workspace', wsNewSession: 'New session in this workspace',
      wsCloseAll: 'Close every tab of this workspace', wsHide: 'Group tabs by workspace',
      wsColor: 'Workspace colour', wsEmpty: 'No tabs here',
      previewOpen: 'Show these tabs', previewNew: 'New session', previewHint: 'Hover a tab to switch to it',
      fork: 'Fork from this tab', forkHint: 'A copy of the conversation, opened after this tab',
      closeGroupOthers: 'Close other tabs in this group',
      undo: 'Undo', undoOne: 'Closed a tab', undoMany: 'Closed tabs',
      stackTitle: 'Recently closed', stackHint: 'Enter restores, Shift+Enter restores without switching',
      stackSearch: 'Filter closed tabs', stackRemove: 'Remove from history', stackEmpty: 'Nothing closed yet',
      stackLimit: 'Newest first · keeps up to 20',
      justNow: 'just now', minShort: 'm ago', hourShort: 'h ago', dayShort: 'd ago',
      restoreBg: 'Restore without switching',
      noTabs: 'No session tabs',
      groupNew: 'Add tab to new group', groupAddTo: 'Add tab to group', groupRemove: 'Remove from group', groupUngroup: 'Ungroup',
      groupRename: 'Rename group', groupColor: 'Colour', groupCollapse: 'Collapse group', groupExpand: 'Expand group',
      groupClose: 'Close group', groupNewTab: 'New tab in group', groupUnnamed: 'Group', groupTabs: 'tabs',
      groupMoveLeft: 'Move group left', groupMoveRight: 'Move group right', groupHint: 'Drag a tab onto another tab to group them',
      snapTitle: 'Tab snapshots', snapSub: 'Keep the open tabs as they are, bring them back as they were', snapButton: 'save and restore every open tab',
      snapSave: 'Save all tabs', snapSaved: 'Saved', snapAuto: 'Recorded automatically',
      snapAutoHint: 'Every change to the tabs (new, closed, moved, grouped…) records a version; keeps the latest 20.',
      snapEmptySaved: 'Nothing saved yet. Save the tabs open now to bring them all back later in one click.',
      snapEmptyAuto: 'Nothing recorded yet',
      snapTabsN: '{n} tabs', snapWsN: '{n} workspaces', snapOffN: '{n} unavailable', snapOff: 'unavailable',
      snapReplace: 'Replace current tabs', snapAppend: 'Add to current tabs', snapDelete: 'Delete', snapKeep: 'Keep',
      snapKeepHint: 'Move to Saved so it never expires',
      snapSame: 'same as now', snapReasonClose: 'page closed', snapReasonRestore: 'before restoring', snapThisPage: 'this page',
      snapHint: 'Hover or ↑↓ to preview · restore with the buttons inside', snapToday: 'Today', snapYesterday: 'Yesterday',
      snapRestored: 'Restored “{name}”', snapAppended: 'Added the tabs of “{name}”', snapNoted: 'Saved as “{name}”',
      snapNothing: 'There are no tabs to save', snapGone: 'None of these sessions are available right now',
      snapOffer: 'Restore the {n} tabs from last time?', snapOfferGo: 'Restore', snapOfferView: 'Snapshots', snapView: 'View',
      snapSaveMenu: 'Save all open tabs as a snapshot', snapOpenMenu: 'Tab snapshots…', snapNamePh: 'Snapshot name',
      snapResize: 'Resize the snapshot panel', snapResizeHint: 'Drag to resize · double-click to fit the content',
      allTitle: 'Tab list', allSub: 'Every open workspace and its tabs, with live status — click to switch', allButton: 'list every open workspace and tab',
      allFilter: 'Filter tabs or workspaces…', allNoMatch: 'No tabs match “{q}”', allEmpty: 'No tabs are open',
      allHint: '↑↓ move · Enter switch · drag to reorder · Esc close', allDragHint: 'Drag to reorder', allFold: 'Collapse workspace', allUnfold: 'Expand workspace', allCurrent: 'Current', allPinned: 'Pinned',
      allWsCount: '{n} workspaces', allTabCount: '{n} tabs', allNeedCount: '{n} need you',
      allStRunning: 'Running', allStAwaiting: 'Needs you', allStUnread: 'Unread', allStError: 'Failed', allStConnecting: 'Connecting', allStIdle: 'Idle', allStCold: 'Not loaded',
      allLastTalk: 'Last conversation',
    };
    const ZH = {
      tablist: '已打开的会话', newSession: '新会话', untitled: '未命名会话', newTab: '新建会话标签',
      close: '关闭标签', closeOthers: '关闭其他标签', closeRight: '关闭右侧标签',
      rename: '重命名', renameFailed: '重命名失败', open: '切换到此标签',
      pin: '固定标签', unpin: '取消固定', pinned: '已固定',
      moveLeft: '向左移动', moveRight: '向右移动',
      reopen: '恢复最近关闭的标签', recent: '最近关闭', recentEmpty: '还没有关闭过标签', clearRecent: '清空记录',
      overflowHead: '标签太多时', overflowScroll: '横向滚动', overflowShrink: '缩小宽度，全部显示',
      placement: '标签栏位置', placeTitlebar: '标题栏', placeBelow: '会话头部下方', titlebarOnly: '仅 Windows 桌面端',
      swapPlacement: '切换标签栏位置',
      layoutHead: '标签栏排布', layoutStacked: '标题之下', layoutTop: '最顶部（标题之上）',
      swapLayout: '切换标签栏排布', layoutHintStacked: '标签在会话标题下面', layoutHintTop: '标签在会话标题上面',
      tbHeight: '标题栏高度', tbCompact: '紧凑', tbDefault: '默认', tbStandard: '原始', tbRoomy: '宽松',
      tbDragHint: '拖动调整标题栏高度，双击恢复默认',
      barHeight: '标签栏高度', barDragHint: '拖动调整标签栏高度，双击恢复默认', tbXL: '特大',
      rightbar: '切换右侧边栏', rightbarNone: '打开会话后才能使用右侧边栏',
      bottom: '切换底部面板', bottomNone: '当前没有安装底部面板',
      stRunning: '运行中', stAwaiting: '等待你审批或回答', stUnread: '已完成，尚未查看',
      stError: '出错了，尚未查看', stConnecting: '连接中', stIdle: '空闲', stCold: '空闲（未常驻内存）',
      attnJump: '跳到下一个需要你处理的标签', attnPrev: '跳到上一个需要你处理的标签',
      attnMany: '个需要你处理', attnOne: '个需要你处理',
      wsOther: '其他会话', wsScope: '工作区', wsNewSession: '在此工作区新建会话',
      wsCloseAll: '关闭此工作区的全部标签', wsHide: '按工作区分组',
      wsColor: '工作区颜色', wsEmpty: '这个工作区没有标签',
      previewOpen: '看看这些标签', previewNew: '新建会话', previewHint: '点标签即可切换过去',
      fork: '从此标签分叉', forkHint: '复制这段对话，新标签排在它右边',
      closeGroupOthers: '关闭同组其他标签',
      undo: '撤销', undoOne: '已关闭 1 个标签', undoMany: '已关闭 {n} 个标签',
      stackTitle: '最近关闭', stackHint: '回车恢复，Shift+回车后台恢复不切换',
      stackSearch: '搜索已关闭的标签', stackRemove: '从记录中移除', stackEmpty: '还没有关闭过标签',
      stackLimit: '最近关闭的排在最前 · 最多保留 20 条',
      justNow: '刚刚', minShort: ' 分钟前', hourShort: ' 小时前', dayShort: ' 天前',
      restoreBg: '后台恢复，不切换',
      noTabs: '没有会话标签',
      groupNew: '添加到新分组', groupAddTo: '添加到分组', groupRemove: '移出分组', groupUngroup: '取消分组',
      groupRename: '重命名分组', groupColor: '颜色', groupCollapse: '折叠分组', groupExpand: '展开分组',
      groupClose: '关闭分组', groupNewTab: '在分组中新建标签', groupUnnamed: '分组', groupTabs: '个标签',
      groupMoveLeft: '分组左移', groupMoveRight: '分组右移', groupHint: '把一个标签拖到另一个标签上即可组成分组',
      snapTitle: '标签快照', snapSub: '收好现在的标签，需要时原样带回', snapButton: '保存与恢复全部标签',
      snapSave: '保存全部标签', snapSaved: '已保存', snapAuto: '自动记录',
      snapAutoHint: '每次标签变化（新建、关闭、移动、分组等）都会记一版，最多保留 20 条',
      snapEmptySaved: '还没有保存过。把现在打开的标签存一份，以后一键全部恢复。',
      snapEmptyAuto: '暂无自动记录',
      snapTabsN: '{n} 个标签', snapWsN: '{n} 个工作区', snapOffN: '{n} 个暂不可用', snapOff: '暂不可用',
      snapReplace: '替换当前标签', snapAppend: '追加到当前', snapDelete: '删除', snapKeep: '保留',
      snapKeepHint: '移到“已保存”，不再自动过期',
      snapSame: '与当前相同', snapReasonClose: '关闭页面时', snapReasonRestore: '恢复前', snapThisPage: '本页',
      snapHint: '悬停或 ↑↓ 预览 · 展开后用按钮恢复', snapToday: '今天', snapYesterday: '昨天',
      snapRestored: '已恢复「{name}」', snapAppended: '已追加「{name}」的标签', snapNoted: '已保存为「{name}」',
      snapNothing: '没有可保存的标签', snapGone: '这个快照里的会话暂时都不可用',
      snapOffer: '恢复上次的 {n} 个标签？', snapOfferGo: '恢复', snapOfferView: '查看快照', snapView: '查看',
      snapSaveMenu: '保存全部标签为快照', snapOpenMenu: '标签快照…', snapNamePh: '快照名称',
      snapResize: '调整快照面板高度', snapResizeHint: '拖动调整高度，双击恢复为自动',
      allTitle: '标签列表', allSub: '所有已打开的工作区与标签，实时状态一目了然 · 点击直接切换', allButton: '列出所有工作区与标签',
      allFilter: '筛选标签或工作区…', allNoMatch: '没有匹配“{q}”的标签', allEmpty: '还没有打开的标签',
      allHint: '↑↓ 选择 · Enter 切换 · 拖动排序 · Esc 关闭', allDragHint: '拖动排序', allFold: '折叠工作区', allUnfold: '展开工作区', allCurrent: '当前', allPinned: '已固定',
      allWsCount: '{n} 个工作区', allTabCount: '{n} 个标签', allNeedCount: '{n} 个需要你',
      allStRunning: '运行中', allStAwaiting: '等你处理', allStUnread: '未读', allStError: '出错', allStConnecting: '连接中', allStIdle: '空闲', allStCold: '未常驻',
      allLastTalk: '最后对话',
    };
    // group colours: hues spread around the wheel, each readable as a chip
    // fill with white text and as a thin underline on light and dark pages
    // Each colour has a light-theme and a dark-theme shade (saturated on a light page, pastel on a dark
    // one), so a name tag and its rail stay readable without the plugin knowing the theme.
    const GROUP_COLORS = [
      { id: 'blue', zh: '蓝', en: 'Blue', c: '#1a73e8', d: '#8ab4f8' }, { id: 'teal', zh: '青', en: 'Teal', c: '#007b83', d: '#78d9ec' },
      { id: 'green', zh: '绿', en: 'Green', c: '#188038', d: '#81c995' }, { id: 'amber', zh: '琥珀', en: 'Amber', c: '#f9ab00', d: '#fdd663' },
      { id: 'orange', zh: '橙', en: 'Orange', c: '#fa903e', d: '#fcad70' }, { id: 'rose', zh: '玫红', en: 'Rose', c: '#d01884', d: '#ff8bcb' },
      { id: 'violet', zh: '紫', en: 'Violet', c: '#9334e6', d: '#d7aefb' }, { id: 'slate', zh: '灰', en: 'Slate', c: '#5f6368', d: '#dadce0' },
    ];
    const swatchOf = (id) => GROUP_COLORS.find((g) => g.id === id) || GROUP_COLORS[0];
    const colorOf = (id) => { const s = swatchOf(id); return `light-dark(${s.c}, ${s.d})`; };
    // white type on a dark fill, near-black type on a light one
    const inkOn = (hex) => { const n = parseInt(hex.slice(1), 16); return 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255) < 128 ? '#fff' : '#202124'; };
    const inkOf = (id) => { const s = swatchOf(id); return `light-dark(${inkOn(s.c)}, ${inkOn(s.d)})`; };

    // ------------------------------------------------------------------ helpers
    const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
    const clampTb = (n) => Math.max(TB_MIN, Math.min(TB_MAX, Math.round(n)));
    const clampBar = (n) => Math.max(BAR_MIN, Math.min(BAR_MAX, Math.round(n)));
    function readJson(storage, key) {
      try { const raw = storage.getItem(key); return raw ? JSON.parse(raw) : null; } catch (_) { return null; }
    }
    function writeJson(storage, key, value) {
      try { storage.setItem(key, JSON.stringify(value)); return true; } catch (_) { return false; }
    }
    const local = (() => { try { return window.localStorage; } catch (_) { return null; } })();
    const session = (() => { try { return window.sessionStorage; } catch (_) { return null; } })();
    const strArr = (a) => (Array.isArray(a) ? a.filter((x) => typeof x === 'string') : []);
    const cleanWsOrder = (a) => {
      const out = [];
      const seen = new Set();
      if (Array.isArray(a)) for (const k of a) {
        if (typeof k === 'string' && k.length < 400 && !seen.has(k)) { seen.add(k); out.push(k); }
      }
      return out;
    };

    // what belongs to this browser tab only
    function sanitizePage(v) {
      const tabs = [...new Set(strArr(v && v.tabs))].slice(-MAX_TABS);
      const pinnedSet = new Set(strArr(v && v.pinned).filter((id) => tabs.includes(id)));
      // invariant: pinned tabs form the leading group, in tab order
      const ordered = [...tabs.filter((id) => pinnedSet.has(id)), ...tabs.filter((id) => !pinnedSet.has(id))];
      const seen = {};
      if (v && isObj(v.seen)) for (const k of ordered) if (typeof v.seen[k] === 'number') seen[k] = v.seen[k];
      const current = v && typeof v.current === 'string' ? v.current : null;
      // groups: { id, name, color, collapsed }; groupOf: tab -> group id. A
      // pinned tab is never in a group (pinned is its own group); a group
      // with no tabs left is dropped; each group's tabs are kept together.
      const groups = (Array.isArray(v && v.groups) ? v.groups : [])
        .filter((g) => g && typeof g.id === 'string')
        .map((g) => ({ id: g.id, name: String(g.name || '').slice(0, 40), color: GROUP_COLORS.some((c) => c.id === g.color) ? g.color : 'blue', collapsed: !!g.collapsed }));
      const known = new Set(groups.map((g) => g.id));
      const groupOf = {};
      if (v && isObj(v.groupOf)) for (const id of ordered) if (!pinnedSet.has(id) && known.has(v.groupOf[id])) groupOf[id] = v.groupOf[id];
      const used = new Set(Object.values(groupOf));
      const out = { tabs: ordered, pinned: ordered.filter((id) => pinnedSet.has(id)), seen, current, groups: groups.filter((g) => used.has(g.id)), groupOf };
      return contiguous(out);
    }
    /** Keep each group's tabs next to each other, the group placed where its
     * first tab is; pinned tabs stay first. */
    function contiguous(s) {
      const pinned = new Set(s.pinned);
      const out = s.tabs.filter((id) => pinned.has(id));
      const placed = new Set();
      for (const id of s.tabs) {
        if (pinned.has(id) || placed.has(id)) continue;
        const g = s.groupOf[id];
        if (!g) { out.push(id); placed.add(id); continue; }
        for (const x of s.tabs) if (!pinned.has(x) && s.groupOf[x] === g && !placed.has(x)) { out.push(x); placed.add(x); }
      }
      const used = new Set(Object.values(s.groupOf));
      return { ...s, tabs: out, groups: s.groups.filter((g) => used.has(g.id)) };
    }
    const sanitizeClosed = (a) => (Array.isArray(a)
      ? a.filter((c) => c && typeof c.id === 'string')
        .map((c) => ({ id: c.id, title: String(c.title || ''), index: Number(c.index) || 0, at: Number(c.at) || 0, pinned: !!c.pinned, group: typeof c.group === 'string' ? c.group : undefined, ws: typeof c.ws === 'string' ? c.ws : undefined, wsTitle: typeof c.wsTitle === 'string' ? c.wsTitle : undefined }))
        .slice(0, MAX_CLOSED)
      : []);
    // what every browser tab shares (preferences + the recently-closed history)
    function sanitizePrefs(v) {
      const placement = { desktop: null, web: null };
      if (v && isObj(v.placement)) for (const r of ['desktop', 'web']) if (v.placement[r] === 'titlebar' || v.placement[r] === 'below') placement[r] = v.placement[r];
      const titlebarHeight = v && typeof v.titlebarHeight === 'number' && Number.isFinite(v.titlebarHeight) ? clampTb(v.titlebarHeight) : null;
      const barHeight = v && typeof v.barHeight === 'number' && Number.isFinite(v.barHeight) ? clampBar(v.barHeight) : null;
      const overflow = v && v.overflow === 'shrink' ? 'shrink' : 'scroll';
      // workspace bands: on by default, one collapsed set and one colour override per workspace
      const wsBands = !(v && v.wsBands === false);
      const wsCollapsed = {};
      if (v && isObj(v.wsCollapsed)) for (const k of Object.keys(v.wsCollapsed)) { if (v.wsCollapsed[k] === true && k.length < 400) wsCollapsed[k] = true; }
      // workspaces folded in the tab list only (independent of the strip's own workspace bands)
      const allCollapsed = {};
      if (v && isObj(v.allCollapsed)) for (const k of Object.keys(v.allCollapsed)) { if (v.allCollapsed[k] === true && k.length < 400) allCollapsed[k] = true; }
      const wsColor = {};
      if (v && isObj(v.wsColor)) for (const k of Object.keys(v.wsColor)) { if (k.length < 400 && GROUP_COLORS.some((c) => c.id === v.wsColor[k])) wsColor[k] = v.wsColor[k]; }
      // explicit workspace order chosen by dragging in the tab list; unlisted workspaces follow in strip order
      const wsOrder = cleanWsOrder(v && v.wsOrder);
      // where the bar sits in the conversation pane: at the very top (default, the browser's arrangement)
      // or under the session title row
      const layout = v && v.layout === 'stacked' ? 'stacked' : 'top';
      // tab snapshot panel height chosen by dragging its bottom edge; null = fit the content
      const snapHeight = v && typeof v.snapHeight === 'number' && Number.isFinite(v.snapHeight) ? clampSnapH(v.snapHeight) : null;
      return { placement, titlebarHeight, barHeight, overflow, layout, bottomHidden: !!(v && v.bottomHidden), wsBands, wsCollapsed, allCollapsed, wsColor, wsOrder, closed: sanitizeClosed(v && v.closed), snapHeight };
    }
    const pageOf = (s) => ({ tabs: s.tabs, pinned: s.pinned, seen: s.seen, current: s.current, groups: s.groups, groupOf: s.groupOf });
    const prefsOf = (s) => ({ placement: s.placement, titlebarHeight: s.titlebarHeight, barHeight: s.barHeight, overflow: s.overflow, layout: s.layout, bottomHidden: s.bottomHidden, wsBands: s.wsBands, wsCollapsed: s.wsCollapsed, allCollapsed: s.allCollapsed, wsColor: s.wsColor, wsOrder: s.wsOrder, closed: s.closed, snapHeight: s.snapHeight });

    // ------------------------------------------------------------------ tab snapshots (storage side)
    const SNAP_REASONS = ['auto', 'close', 'restore', 'manual'];
    function sanitizeSnap(v, kind) {
      if (!isObj(v) || typeof v.id !== 'string') return null;
      const seen = new Set();
      const tabs = (Array.isArray(v.tabs) ? v.tabs : [])
        .filter((x) => x && typeof x.id === 'string' && !seen.has(x.id) && seen.add(x.id))
        .slice(0, MAX_TABS)
        .map((x) => ({
          id: x.id, title: String(x.title || '').slice(0, 200),
          ws: typeof x.ws === 'string' ? x.ws.slice(0, 400) : '', wsTitle: String(x.wsTitle || '').slice(0, 80),
          wsColor: GROUP_COLORS.some((c) => c.id === x.wsColor) ? x.wsColor : '',
        }));
      if (!tabs.length) return null;
      // the same invariants as a live strip: pinned first, a group's tabs together
      const page = sanitizePage({ tabs: tabs.map((x) => x.id), pinned: v.pinned, groups: v.groups, groupOf: v.groupOf, current: v.current });
      const byId = new Map(tabs.map((x) => [x.id, x]));
      const at = Number(v.at) || 0;
      return {
        id: v.id, kind: kind || (v.kind === 'saved' ? 'saved' : 'auto'),
        name: typeof v.name === 'string' && v.name.trim() ? v.name.slice(0, 60) : undefined,
        reason: SNAP_REASONS.includes(v.reason) ? v.reason : 'auto',
        at, from: Number(v.from) || at, page: typeof v.page === 'string' ? v.page : '',
        tabs: page.tabs.map((id) => byId.get(id)), pinned: page.pinned, groups: page.groups, groupOf: page.groupOf, current: page.current,
        // null on snapshots written before workspace order existed; they follow the live order
        wsOrder: Array.isArray(v.wsOrder) ? cleanWsOrder(v.wsOrder) : null,
      };
    }
    function sanitizeSnaps(v) {
      const list = (a, kind, max) => (Array.isArray(a) ? a : []).map((x) => sanitizeSnap(x, kind)).filter(Boolean);
      const saved = list(v && v.saved, 'saved').slice(0, MAX_SAVED);
      const auto = list(v && v.auto, 'auto').sort((a, b) => b.at - a.at).slice(0, MAX_AUTO);
      return { saved, auto };
    }
    function readSnaps() { return sanitizeSnaps(local ? readJson(local, SNAPS_KEY) : null); }
    function writeSnaps(v) {
      if (!local) return;
      if (writeJson(local, SNAPS_KEY, v)) return;
      // over quota: the automatic timeline gives way first, saved snapshots last
      writeJson(local, SNAPS_KEY, { saved: v.saved, auto: v.auto.slice(0, Math.ceil(v.auto.length / 2)) })
        || writeJson(local, SNAPS_KEY, { saved: v.saved, auto: [] });
    }
    /** What makes two strips the same: the tabs in order, which are pinned, and how they are grouped. */
    function snapWsOrder(sn) {
      const keys = [];
      const seen = new Set();
      for (const x of sn.tabs || []) {
        const k = x && typeof x.ws === 'string' ? x.ws : '';
        if (!seen.has(k)) { seen.add(k); keys.push(k); }
      }
      const order = cleanWsOrder(sn.wsOrder);
      if (!order.length) return keys;
      const rank = new Map(order.map((k, i) => [k, i]));
      return keys.slice().sort((a, b) => (rank.has(a) ? rank.get(a) : 1e9) - (rank.has(b) ? rank.get(b) : 1e9));
    }
    function snapSig(sn) {
      const pinned = new Set(sn.pinned || []);
      const gname = new Map((sn.groups || []).map((g) => [g.id, `${g.name}/${g.color}`]));
      const tabs = (sn.tabs || []).map((x) => {
        const g = sn.groupOf && sn.groupOf[x.id];
        return `${x.id}${pinned.has(x.id) ? '^' : ''}${g ? `@${gname.get(g) || g}` : ''}`;
      }).join('|');
      return `${tabs}#ws:${snapWsOrder(sn).join('\u0003')}`;
    }

    // other pages that have not said goodbye: live ones plus frozen / discarded ones (see OPEN_KEEP_MS)
    function otherOpenPages() {
      const map = local ? readJson(local, ALIVE_KEY) : null;
      const out = new Set();
      if (!isObj(map)) return out;
      const now = Date.now();
      for (const id of Object.keys(map)) if (id !== PAGE_ID && typeof map[id] === 'number' && now - map[id] < OPEN_KEEP_MS) out.add(id);
      return out;
    }
    // this document is the same browser tab coming back (F5, crash reload, a discarded tab re-activated),
    // not a new tab that was handed a copy of another tab's sessionStorage (opened from a link, duplicated)
    function reloadedInPlace() {
      try { if (document.wasDiscarded) return true; } catch (_) { /* not supported */ }
      try {
        const nav = performance.getEntriesByType('navigation')[0];
        return !!nav && nav.type === 'reload';
      } catch (_) { return false; }
    }
    function alivePages() {
      const map = local ? readJson(local, ALIVE_KEY) : null;
      const out = new Set([PAGE_ID]);
      if (!isObj(map)) return out;
      const now = Date.now();
      for (const id of Object.keys(map)) if (typeof map[id] === 'number' && now - map[id] < ALIVE_TTL_MS) out.add(id);
      return out;
    }

    // { [sessionId]: time some page last showed it in a visible main view }
    function readReadMap() {
      const map = local ? readJson(local, READ_KEY) : null;
      const out = {};
      if (!isObj(map)) return out;
      const now = Date.now();
      for (const id of Object.keys(map)) if (typeof map[id] === 'number' && now - map[id] < READ_TTL_MS) out[id] = map[id];
      return out;
    }
    function markRead(id, at) {
      if (!local || !id) return;
      const map = readReadMap();
      if ((map[id] || 0) >= at) return;
      map[id] = at;
      const ids = Object.keys(map);
      if (ids.length > MAX_READ) ids.sort((a, b) => map[a] - map[b]).slice(0, ids.length - MAX_READ).forEach((k) => delete map[k]);
      writeJson(local, READ_KEY, map);
    }
    // { [sessionId]: { page, at } }: a page that can see a pending interaction for that session
    function readPendingMap() {
      const map = local ? readJson(local, PENDING_KEY) : null;
      return isObj(map) ? map : {};
    }
    function writePendingFacts(ids) {
      if (!local) return;
      const alive = alivePages();
      const prev = readPendingMap();
      const next = {};
      for (const id of Object.keys(prev)) {
        const e = prev[id];
        if (!isObj(e) || typeof e.page !== 'string' || e.page === PAGE_ID || !alive.has(e.page)) continue;
        next[id] = e;
      }
      const now = Date.now();
      for (const id of ids) {
        const own = isObj(prev[id]) && prev[id].page === PAGE_ID ? prev[id] : null;
        next[id] = own || { page: PAGE_ID, at: now };
      }
      const a = JSON.stringify(prev); const b = JSON.stringify(next);
      if (a !== b) writeJson(local, PENDING_KEY, next);
    }

    function loadInitial() {
      // shared preferences: v3, else migrate from the old single-key layouts
      let prefsRaw = local ? readJson(local, PREFS_KEY) : null;
      let legacy = null;
      if (local) for (const k of LEGACY_KEYS) { legacy = readJson(local, k); if (legacy) { legacy.__v1 = k.endsWith('.v1'); break; } }
      if (!prefsRaw && legacy) {
        // v1 stored one placement for web and desktop; drop it so Desktop defaults to the title bar
        prefsRaw = legacy.__v1 ? { bottomHidden: legacy.bottomHidden, closed: legacy.closed } : legacy;
      }
      if (prefsRaw && !Array.isArray(prefsRaw.closed)) {
        // 0.3.0 kept the history per browser tab; fold the newest copy back into the shared list
        const old = (session && readJson(session, TABS_KEY)) || (local && readJson(local, SNAPSHOT_KEY));
        if (old && Array.isArray(old.closed)) prefsRaw = { ...prefsRaw, closed: old.closed };
      }
      const prefs = sanitizePrefs(prefsRaw);

      // this browser tab's own tab bar:
      //  1) sessionStorage written by this same browser tab (reload, crash reload, discarded tab) — keep it;
      //     a copy the browser handed to a new tab (opened from a link, duplicated) while its owner is still
      //     open does not count: that new tab starts clean;
      //  2) no other open page at all (every page closed properly) — first page after a browser/app restart
      //     picks up the last snapshot;
      //  3) another page is open, even if the browser froze it — start clean so the two never mirror each other.
      const open = otherOpenPages();
      const own = session ? readJson(session, TABS_KEY) : null;
      const owner = own && typeof own.owner === 'string' ? own.owner : null;
      let page = null;
      let source;
      let inherited = null;
      if (own && (!owner || !open.has(owner) || reloadedInPlace())) { page = own; source = 'session'; inherited = owner; }
      else if (own || open.size) source = 'fresh';
      else { page = (local && readJson(local, SNAPSHOT_KEY)) || legacy; source = 'snapshot'; }
      return { state: { ...sanitizePage(page), ...prefs }, source, inherited };
    }

    function createStore() {
      const initial = loadInitial();
      let state = initial.state;
      const subs = new Set();
      let timer = null;
      let lastPrefs = JSON.stringify(prefsOf(state));
      const flush = () => {
        timer = null;
        const page = pageOf(state);
        // owner: lets a copy of this sessionStorage in another browser tab tell that it is not its own
        if (session) writeJson(session, TABS_KEY, { ...page, owner: PAGE_ID });
        // newest tab set wins the snapshot used after a restart; it never feeds a page that is already open
        if (local) writeJson(local, SNAPSHOT_KEY, page);
        const prefs = JSON.stringify(prefsOf(state));
        if (local && prefs !== lastPrefs) {
          lastPrefs = prefs;
          try { local.setItem(PREFS_KEY, prefs); } catch (_) { /* memory only */ }
        }
      };
      const emit = () => { for (const f of [...subs]) f(); };
      // claim this browser tab's sessionStorage right away, so a reload before the first change reads it as its own
      if (session) writeJson(session, TABS_KEY, { ...pageOf(state), owner: PAGE_ID });
      return {
        source: initial.source,
        inherited: initial.inherited,
        get: () => state,
        set(fn, opts) {
          const next = fn(state);
          if (!next || next === state) return;
          state = next;
          if (!(opts && opts.persist === false)) {
            // coalesce bursts (drag, rapid switching) into one write
            if (timer === null) timer = setTimeout(flush, 120);
          }
          emit();
        },
        // preferences changed in another browser tab: adopt them without echoing back
        adoptPrefs(raw) {
          const prefs = sanitizePrefs(raw);
          const json = JSON.stringify(prefs);
          if (json === JSON.stringify(prefsOf(state))) return;
          lastPrefs = json;
          state = { ...state, ...prefs };
          emit();
        },
        flush() { if (timer !== null) { clearTimeout(timer); flush(); } },
        subscribe(f) { subs.add(f); return () => subs.delete(f); },
      };
    }

    function createCell(initial) {
      let value = initial;
      const subs = new Set();
      return {
        get: () => value,
        set(v) { if (Object.is(v, value)) return; value = v; for (const f of [...subs]) f(); },
        subscribe(f) { subs.add(f); return () => subs.delete(f); },
      };
    }

    function currentOf(list) {
      if (!list || !list.byId) return undefined;
      const ids = list.ids || Object.keys(list.byId);
      for (const id of ids) {
        const s = list.byId[id];
        if (s && s.retainedBy && (s.retainedBy.mainView || 0) > 0) return id;
      }
      return undefined;
    }
    function titleOf(summary, t) {
      if (!summary) return t('untitled');
      const raw = (summary.title && String(summary.title).trim()) || (summary.displayTitle && String(summary.displayTitle).trim());
      if (raw) return raw;
      return summary.blank ? t('newSession') : t('untitled');
    }
    function move(arr, from, to) {
      const next = arr.slice();
      const [x] = next.splice(from, 1);
      next.splice(Math.max(0, Math.min(next.length, to)), 0, x);
      return next;
    }
    const titlebarAvailable = () => typeof document !== 'undefined' && document.documentElement.hasAttribute('data-windows-titlebar');
    const cssEscape = (v) => ((window.CSS && window.CSS.escape) ? window.CSS.escape(v) : String(v).replace(/["\\]/g, '\\$&'));
    function isTypingTarget(el) {
      if (!el || el.nodeType !== 1) return false;
      if (el.closest('.xterm')) return true;
      const tag = el.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
      return !!el.closest('[contenteditable=""],[contenteditable="true"],[contenteditable="plaintext-only"]');
    }
    const modalOpen = () => !!document.querySelector('[role=dialog][aria-modal=true],[role=alertdialog]');

    // ------------------------------------------------------------------ icons
    const svg = (children, size) => h('svg', { width: size || 14, height: size || 14, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, focusable: 'false' }, children);
    const Icon = {
      plus: () => svg([h('path', { key: 1, d: 'M8 3.25v9.5M3.25 8h9.5' })]),
      grip: () => svg([5.25, 10.75].flatMap((x) => [4.25, 8, 11.75].map((y, j) => h('circle', { key: `${x}-${j}`, cx: x, cy: y, r: 0.95, fill: 'currentColor', stroke: 'none' }))), 12),
      chevron: () => svg([h('path', { key: 1, d: 'M6 3.75 10.25 8 6 12.25' })], 12),
      close: () => svg([h('path', { key: 1, d: 'M4.5 4.5l7 7M11.5 4.5l-7 7' })], 12),
      pin: () => svg([h('path', { key: 1, d: 'M6 2.75h4M6.75 2.75v3.6L4.75 9h6.5l-2-2.65v-3.6M8 9v4.25' })], 12),
      history: () => svg([h('path', { key: 1, d: 'M2.75 8a5.25 5.25 0 1 0 1.6-3.78' }), h('path', { key: 2, d: 'M2.6 2.75v2.6h2.6' }), h('path', { key: 3, d: 'M8 5.25V8l1.9 1.3' })]),
      swap: () => svg([h('path', { key: 1, d: 'M5 2.75v10.5M2.75 5 5 2.75 7.25 5' }), h('path', { key: 2, d: 'M11 13.25V2.75M13.25 11 11 13.25 8.75 11' })]),
      rightbar: () => svg([h('rect', { key: 1, x: 2.25, y: 2.75, width: 11.5, height: 10.5, rx: 2 }), h('path', { key: 2, d: 'M10 2.75v10.5' })]),
      bottom: () => svg([h('rect', { key: 1, x: 2.25, y: 2.75, width: 11.5, height: 10.5, rx: 2 }), h('path', { key: 2, d: 'M2.25 9.75h11.5' })]),
      check: () => svg([h('path', { key: 1, d: 'M3.5 8.25 6.5 11l6-6.25' })], 12),
      bell: () => svg([h('path', { key: 1, d: 'M4.4 7a3.6 3.6 0 0 1 7.2 0v3.1l1.15 1.65H3.25L4.4 10.1z' }), h('path', { key: 2, d: 'M6.6 13.2a1.45 1.45 0 0 0 2.8 0' })], 13),
      fork: () => svg([h('circle', { key: 1, cx: 4.6, cy: 4.2, r: 1.6 }), h('circle', { key: 2, cx: 4.6, cy: 11.8, r: 1.6 }), h('circle', { key: 3, cx: 11.4, cy: 8, r: 1.6 }), h('path', { key: 4, d: 'M4.6 5.8v4.4M6.2 4.9h2.6a1.6 1.6 0 0 1 1.6 1.6v.3' })], 13),
      // a miniature of the arrangement itself: the title line and the filled tab row swap places
      layoutStacked: () => svg([
        h('path', { key: 1, d: 'M3.5 4.4h9' }),
        h('rect', { key: 2, x: 1.5, y: 7.4, width: 13, height: 4.2, rx: 1.6, fill: 'currentColor', stroke: 'none' }),
      ], 15),
      layoutTop: () => svg([
        h('rect', { key: 1, x: 1.5, y: 2.4, width: 13, height: 4.2, rx: 1.6, fill: 'currentColor', stroke: 'none' }),
        h('path', { key: 2, d: 'M3.5 10.2h9' }),
      ], 15),
      // a small clock for each row's last conversation time
      clock: () => svg([h('circle', { key: 1, cx: 8, cy: 8, r: 5.25 }), h('path', { key: 2, d: 'M8 4.9V8l2.15 1.4' })], 12),
      // a magnifier for the tab list's filter
      find: () => svg([h('circle', { key: 1, cx: 6.9, cy: 6.9, r: 3.9 }), h('path', { key: 2, d: 'M9.9 9.9 13.4 13.4' })]),
      // a bulleted index: every open tab, grouped under its Workspace
      list: () => svg([
        h('circle', { key: 1, cx: 3.1, cy: 4, r: 0.95, fill: 'currentColor', stroke: 'none' }),
        h('circle', { key: 2, cx: 3.1, cy: 8, r: 0.95, fill: 'currentColor', stroke: 'none' }),
        h('circle', { key: 3, cx: 3.1, cy: 12, r: 0.95, fill: 'currentColor', stroke: 'none' }),
        h('path', { key: 4, d: 'M6.2 4h6.9M6.2 8h6.9M6.2 12h6.9' }),
      ]),
      // a stack of tab sheets with a bookmark: the strip kept for later
      snap: () => svg([
        h('path', { key: 1, d: 'M4.6 2.75h6.8' }),
        h('rect', { key: 2, x: 2.25, y: 5, width: 11.5, height: 8.25, rx: 1.8 }),
        h('path', { key: 3, d: 'M6.6 5v4.6L8 8.55l1.4 1.05V5' }),
      ]),
    };

    // ------------------------------------------------------------------ styles
    const CSS = `
.dms-strip,.dms-menu{--dms-accent:var(--dsw-alias-brand-primary,#3a6df0);--dms-warn:var(--dsw-alias-state-warn-primary,#e5a00d);--dms-error:var(--dsw-alias-state-error-primary,#d94a4a);--dms-idle:var(--dsw-alias-label-caption,#8a8f99);--dms-mono:ui-monospace,"Cascadia Mono","JetBrains Mono",SFMono-Regular,Consolas,monospace;--dms-r:6px}
.dms-strip{--dms-h:28px;--dms-th:28px;--dms-page:var(--dsw-alias-bg-base,#fff);--dms-text:var(--dsw-alias-label-primary,#1b1e23);--dms-ink:var(--dsw-alias-label-secondary,#4a5160);
  --dms-muted:var(--dsw-alias-label-tertiary,#8a8f99);--dms-edge:var(--dsw-alias-border-l3,rgba(127,127,127,.24));--dms-face:color-mix(in srgb,var(--dms-text) 9%,transparent);
  position:relative;display:flex;align-items:flex-end;gap:0;min-width:0;box-sizing:border-box;font-size:var(--dsh-content-font-size-secondary,13px);line-height:1.4;color:var(--dms-ink);-webkit-app-region:no-drag;user-select:none}
.dms-strip *{box-sizing:border-box}
.dms-strip[data-host=overlay]{--dms-h:clamp(20px,calc(var(--dsh-windows-titlebar-height,40px) - 10px),28px);--dms-th:calc(var(--dsh-windows-titlebar-height,40px) - 5px);position:fixed;top:0;height:var(--dsh-windows-titlebar-height,40px);
  left:max(var(--dms-menu-end,180px),calc(var(--dsh-windows-sidebar-width,0px) + 12px));
  right:calc(100vw - env(titlebar-area-x,0px) - env(titlebar-area-width,calc(100vw - 144px)) + 10px);
  pointer-events:none;-webkit-app-region:drag;z-index:5}
.dms-strip[data-host=overlay] > *{pointer-events:auto;-webkit-app-region:no-drag}
/* Web placement: a frame a shade off the page, one hairline along its foot; the selected tab is the
   page itself and breaks through that hairline */
.dms-strip[data-host=leading]{--dms-h:clamp(22px,calc(var(--dms-bar,38px) - 10px),34px);--dms-th:calc(var(--dms-bar,38px) - 5px);width:auto;margin:8px -28px 0 -20px;padding:0 20px 0 6px;height:var(--dms-bar,38px);
  background:light-dark(color-mix(in srgb,var(--dms-page) 97%,var(--dms-text)),color-mix(in srgb,var(--dms-page) 93%,var(--dms-text)))}
/* The bar's hairline and every group's rail are *cut* under the selected tab rather than painted over:
   with a translucent page colour (glass themes) a covered line still shows through the tab and runs on
   past its feet. The cut spans the tab plus both feet ([--dms-cut-a, --dms-cut-b], measured after every
   layout and scroll), and the feet draw the line across that span themselves. */
.dms-strip[data-host=leading]::before{content:"";position:absolute;left:0;right:0;bottom:0;height:1px;background:var(--dms-edge);pointer-events:none}
.dms-strip[data-host=leading]::before,.dms-group::after,.dms-band::after{
  -webkit-mask-image:linear-gradient(90deg,#000 var(--dms-cut-a0,-99px),transparent var(--dms-cut-a0,-99px),transparent var(--dms-cut-b0,-99px),#000 var(--dms-cut-b0,-99px));
  mask-image:linear-gradient(90deg,#000 var(--dms-cut-a0,-99px),transparent var(--dms-cut-a0,-99px),transparent var(--dms-cut-b0,-99px),#000 var(--dms-cut-b0,-99px))}
/* the rails start 4px left of their group, so their mask is shifted by the same amount */
.dms-strip{--dms-cut-a0:var(--dms-cut-a,-99px);--dms-cut-b0:var(--dms-cut-b,-99px)}
:is(.dms-group,.dms-band){--dms-cut-a0:calc(var(--dms-cut-a,-99px) + 4px);--dms-cut-b0:calc(var(--dms-cut-b,-99px) + 4px)}
/* custom properties inherit: a group without its own cut must not pick up the strip's */
:is(.dms-strip,.dms-group,.dms-band):not([data-cut]){--dms-cut-a:-99px;--dms-cut-b:-99px}
/* at the very top the bar is flush with the pane: no title row above it to sit under */
.dms-strip[data-host=leading][data-layout=top]{margin:0 -28px 0 -20px;align-self:stretch;flex:0 0 auto}
.dms-scroll{position:relative;flex:0 1 auto;min-width:0;height:100%;display:flex;align-items:flex-end;padding:0 12px;overflow-x:auto;overflow-y:hidden;scrollbar-width:none;overscroll-behavior-x:contain}
.dms-scroll::-webkit-scrollbar{display:none}
.dms-scroll[data-fade~=l]{-webkit-mask-image:linear-gradient(90deg,transparent,#000 22px);mask-image:linear-gradient(90deg,transparent,#000 22px)}
.dms-scroll[data-fade~=r]{-webkit-mask-image:linear-gradient(90deg,#000 calc(100% - 22px),transparent);mask-image:linear-gradient(90deg,#000 calc(100% - 22px),transparent)}
.dms-scroll[data-fade~=l][data-fade~=r]{-webkit-mask-image:linear-gradient(90deg,transparent,#000 22px,#000 calc(100% - 22px),transparent);mask-image:linear-gradient(90deg,transparent,#000 22px,#000 calc(100% - 22px),transparent)}
.dms-tabs{position:relative;display:flex;align-items:flex-end;gap:0;height:100%;padding:0}
/* A tab at rest is just its text: no fill, no outline, a short divider between neighbours, a soft
   rounded face on hover. The selected one becomes a piece of the page: filled, outlined, with two
   concave feet that flow into the hairline (or into the Workspace's rail). */
.dms-tab{--dms-o:var(--dms-edge);--dms-ow:1px;--dms-R:8px;position:relative;isolation:isolate;flex:0 1 auto;display:flex;align-items:center;gap:6px;width:auto;min-width:176px;max-width:32em;height:var(--dms-th);
  padding:0 5px 3px 12px;border-radius:8px 8px 0 0;cursor:default;color:var(--dms-ink);outline:none;transition:color .12s ease}
.dms-tab + .dms-tab{margin-left:1px}
.dms-tab:where(:not([aria-selected=true])) + .dms-tab:where(:not([aria-selected=true]))::before{content:"";position:absolute;left:-1px;top:calc(50% - 8.5px);width:1px;height:14px;
  background:color-mix(in srgb,var(--dms-text) 20%,transparent);pointer-events:none;transition:opacity .1s ease-out}
/* the wash is the whole tab, same shape and radius as the tab itself: a smaller inset block reads as a
   second, lighter background sitting under the label */
.dms-tab:where(:not([aria-selected=true])):hover::after{content:"";position:absolute;inset:0;border-radius:var(--dms-R) var(--dms-R) 0 0;background:var(--dms-face);z-index:-1;pointer-events:none}
.dms-tab:hover::before,:where(.dms-tab:hover) + .dms-tab::before{opacity:0}
.dms-tab:hover{color:var(--dms-text)}
/* A tab is as wide as its title needs, and gives that width back when the bar runs out of room: in scroll
   mode down to 176px and then sideways scrolling, in shrink mode all the way down to an icon. --dms-nat is
   the width the title wants, measured after layout (a container query cannot do this: inline-size
   containment makes the tab's own content contribute nothing to its width), so a tab never grows past its
   own title while shorter neighbours stay short. */
.dms-strip[data-overflow=shrink] .dms-scroll{flex:1 1 auto}
.dms-strip[data-overflow=shrink] .dms-tabs{min-width:0;flex:1 1 auto}
.dms-strip[data-overflow=shrink] .dms-tab{flex:0 100 var(--dms-nat,176px);width:auto;min-width:34px}
.dms-strip .dms-tab[data-renaming],.dms-strip[data-overflow=shrink] .dms-tab[data-renaming]{flex:0 0 176px;width:176px;max-width:none}
/* a selected tab keeps room for its close button even when every other tab has shrunk to an icon */
.dms-strip[data-overflow=shrink] .dms-tab[aria-selected=true]{min-width:72px}
/* what a narrowing tab drops, in order: the number key, then the title, then the close button */
.dms-tab[data-nokey] .dms-key{display:none}
.dms-tab[data-nolabel] .dms-label,.dms-tab[data-nolabel] .dms-unpin{display:none}
.dms-tab[data-nolabel] .dms-sig{margin-left:auto}
.dms-tab[data-nolabel] .dms-x{margin-right:auto}
.dms-tab[data-noclose] .dms-x{display:none}
.dms-tab[aria-selected=true]{z-index:2;background:transparent;color:var(--dms-text);font-weight:500}
.dms-band .dms-tab[aria-selected=true]{--dms-o:var(--dms-w);--dms-ow:2px;--dms-R:10px}
.dms-group:not([data-kind=pinned]) .dms-tab[aria-selected=true]{--dms-o:var(--dms-g);--dms-ow:2px;--dms-R:10px}
/* The selected tab is a sheet of the page: a rectangle whose side line stops a foot above the floor,
   where a quarter arc turns it outward onto the floor line (the bar's hairline, or the Workspace's
   2px rail). The feet are SVG paths: the page colour inside the curve, the outline colour on it, and
   nothing outside — so no halo lands on the frame. Their two ends sit on the centre line of the lines
   they meet, and the tab itself starts on a whole pixel (the name tags are rounded up to one), which
   keeps a 2px rail and a 2px arc on the same device columns instead of a pixel apart. */
.dms-surface{--dms-wing:11px;--dms-foot:9px;position:absolute;inset:0 calc(0px - var(--dms-wing));z-index:-1;pointer-events:none}
.dms-surface[data-grouped]{--dms-wing:14px;--dms-foot:12px}
/* both feet paint above the sheet: the left one comes before it in the DOM, and the sheet would
   otherwise cover the foot's vertical run and the start of its arc */
.dms-surface > svg{position:absolute;bottom:0;left:0;display:block;z-index:1}
.dms-surface > svg:last-child{left:auto;right:0}
/* The sheet is the selected tab's own box — the rectangle the two feet hang off — and the only shape a
   theme can paint without drawing a corner the browser-tab outline does not have. Themes should target
   [data-dms-sheet] here (fill via --dms-sheet-fill, frost via --dms-sheet-blur) instead of painting
   .dms-tab: a background or an inset ring on the tab element itself is a rectangle, so its bottom edge
   and bottom corners show up beside the feet. A rim on the sheet must leave the bottom side out. */
/* the tab's body, from its top down to the foot line (the feet own everything below it) */
/* The paper is ONE element. Before it is shaped it is the tab's own rectangle (rounded top corners);
   once the tab is measured it spans the whole surface — tab plus both wings — and a clip-path traces the
   outline: up each side, round the top corners, and down into each foot along the centre of the curve.
   Two abutting fills (a rectangle beside two corner pieces) leave a hairline wherever their antialiased
   edges meet, and a translucent, blurred paper shows the backdrop through it; a single clipped box has
   no such joint. The clip also bounds the backdrop blur, so neighbouring tabs are never frosted. */
.dms-surface-c{position:absolute;inset:0 var(--dms-wing);background:var(--dms-sheet-fill,var(--dms-page));border-radius:var(--dms-R) var(--dms-R) 0 0;
  -webkit-backdrop-filter:var(--dms-sheet-blur,none);backdrop-filter:var(--dms-sheet-blur,none)}
.dms-surface-c[data-shaped]{inset:0;border-radius:0}
/* The outline (both sides and the rounded top) is drawn on the surface, outside the paper's clip-path.
   Drawn inside it, the clip cut the outer half pixel off the antialiased top corners again, so the
   corners read thinner than the straight top and the feet — most visibly on a fractional display scale
   (the Desktop app). Same geometry as before: from wing to wing, top down to the foot line. */
.dms-surface::after{content:"";position:absolute;inset:0 var(--dms-wing) var(--dms-foot);z-index:1;border:var(--dms-ow) solid var(--dms-o);border-bottom:0;border-radius:var(--dms-R) var(--dms-R) 0 0;pointer-events:none}
.dms-line{display:none}
.dms-tab:focus-visible{box-shadow:inset 0 0 0 2px var(--dms-accent)}
.dms-tab[data-cold=true] .dms-label{opacity:.72}
.dms-tab[data-state=awaiting]:not([aria-selected=true]) .dms-label{color:var(--dsw-alias-state-warn-label,var(--dms-warn))}
.dms-tab[data-dragging=true]{opacity:.38}
.dms-tab[data-drop=before]::before,.dms-tab[data-drop=after]::after{content:"";position:absolute;top:5px;bottom:8px;height:auto;width:2px;border-radius:1px;background:var(--dms-accent);opacity:1;z-index:3}
.dms-tab[data-drop=before]::before{left:-2px;right:auto}.dms-tab[data-drop=after]::after{right:-2px;left:auto}
.dms-divider{flex:none;align-self:center;width:1px;height:14px;margin:0 6px;background:color-mix(in srgb,var(--dms-text) 20%,transparent)}
/* ---- manual groups and Workspaces share one grammar: a filled name tag in the group's colour,
 * and a 2px rail of that colour running under the tag and every tab of the group. The selected
 * tab of a group is outlined in that colour and its feet land on the rail. Pinned tabs are a
 * quiet group of their own with a pin for a tag and no rail. */
.dms-group,.dms-band{position:relative;flex:none;display:flex;align-items:flex-end;height:100%;padding:0 14px 0 0;margin-left:12px}
:is(.dms-group,.dms-band):first-child{margin-left:0}
.dms-group::after,.dms-band::after{content:"";position:absolute;left:-4px;right:0;bottom:0;height:2px;border-radius:2px;pointer-events:none;transform-origin:left center;animation:dms-gline .26s cubic-bezier(.3,.7,.2,1)}
.dms-group::after{background:var(--dms-g)}
.dms-band::after{background:var(--dms-w)}
:is(.dms-group,.dms-band)[data-collapsed]{padding-right:4px}
:is(.dms-group,.dms-band)[data-collapsed] > :is(.dms-gchip,.dms-wchip){margin-right:0}
.dms-group[data-kind=pinned]{--dms-g:transparent;margin-left:0;padding-right:4px}
.dms-group[data-kind=pinned] > .dms-gchip{margin-right:2px}
.dms-group[data-kind=pinned]::after{display:none}
.dms-group[data-dragging]{opacity:.42}
.dms-group[data-drop=before]::before,.dms-group[data-drop=after]::before{content:"";position:absolute;top:5px;bottom:8px;width:2px;border-radius:1px;background:var(--dms-accent)}
.dms-group[data-drop=before]::before{left:-7px}.dms-group[data-drop=after]::before{right:2px}
@keyframes dms-gline{from{transform:scaleX(.2);opacity:0}}
.dms-group:not([data-kind=pinned]) > .dms-tab{animation:dms-gin .2s cubic-bezier(.3,.7,.2,1)}
@keyframes dms-gin{from{opacity:0;transform:translateX(-5px)}}
/* the name tag: the only filled shape on the bar, so a group can never be mistaken for a tab */
.dms-gchip,.dms-wchip{flex:none;position:relative;display:inline-flex;align-items:center;justify-content:center;gap:4px;align-self:flex-end;height:22px;min-width:22px;
  margin:0 14px calc((var(--dms-th) + 3px) / 2 - 11px) 0;padding:0 7px;border:0;border-radius:6px;font-size:12px;font-weight:500;line-height:1;letter-spacing:.01em;
  cursor:pointer;outline:none;white-space:nowrap;transition:box-shadow .12s ease,transform .12s cubic-bezier(.3,.7,.2,1)}
.dms-gchip{background:var(--dms-g);color:var(--dms-gink,#fff)}
.dms-wchip{background:var(--dms-w);color:var(--dms-wink,#fff)}
/* tags are text-sized, so their width is fractional; round it up so every tab after a tag starts on a whole
   pixel — then a selected tab's side line and its feet land on the same device column at 1x and 2x */
:is(.dms-gchip,.dms-wchip) > .dms-gname{display:inline-block}
.dms-gchip:hover{box-shadow:inset 0 0 0 100px color-mix(in srgb,var(--dms-gink,#fff) 14%,transparent)}
.dms-wchip:hover{box-shadow:inset 0 0 0 100px color-mix(in srgb,var(--dms-wink,#fff) 14%,transparent)}
:is(.dms-gchip,.dms-wchip):active{transform:scale(.97)}
.dms-gchip:focus-visible{outline:2px solid var(--dms-g);outline-offset:2px}
.dms-wchip:focus-visible{outline:2px solid var(--dms-w);outline-offset:2px}
.dms-gchip:not([data-named]){padding:0 4px}
.dms-gchip[data-drop=into],.dms-band[data-drop=into] .dms-wchip{transform:scale(1.06);outline:2px solid var(--dms-accent);outline-offset:2px}
.dms-gname{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;line-height:1.3}
/* the count rides on the tag as a small white disc, and only once the group is folded */
.dms-gcount{flex:none;display:inline-grid;place-items:center;min-width:16px;height:16px;padding:0 4px;margin-right:-3px;border-radius:999px;background:rgba(255,255,255,.92);color:#202124;
  font-size:10.5px;font-weight:600;line-height:1;font-variant-numeric:tabular-nums}
.dms-band:not([data-collapsed]) .dms-gcount,.dms-group:not([data-collapsed]) .dms-gchip[data-named] .dms-gcount{display:none}
.dms-gsig{position:static;flex:none;width:7px;height:7px;border-radius:50%;background:#fff;box-shadow:0 0 0 1.5px rgba(255,255,255,.92)}
.dms-gsig[data-state=awaiting]{background:var(--dms-warn);animation:dms-breathe-dot 1.6s ease-in-out infinite}
.dms-gsig[data-state=error]{background:var(--dms-error)}
.dms-gsig[data-state=running]{background:#fff;box-shadow:0 0 0 1.5px rgba(0,0,0,.2);animation:dms-breathe-dot 1.1s ease-in-out infinite}
@keyframes dms-breathe-dot{0%,100%{transform:scale(.8)}50%{transform:scale(1.1)}}
.dms-gchip[data-kind=pinned]{min-width:0;padding:0 2px;margin-right:2px;background:transparent;color:var(--dms-muted);box-shadow:none;cursor:default}
.dms-gchip[data-kind=pinned]:hover{box-shadow:none}
.dms-group[data-kind=pinned][data-drop=into] .dms-gchip{color:var(--dms-accent);transform:scale(1.15);outline:none}
.dms-ginput{flex:none;align-self:flex-end;width:112px;height:22px;margin:0 7px calc((var(--dms-th) + 3px) / 2 - 11px) 0;padding:0 8px;border:0;border-radius:6px;outline:2px solid var(--dms-g);outline-offset:0;
  background:var(--dms-page);color:var(--dms-text);font-family:inherit;font-size:12px;font-weight:500;user-select:text}
.dms-tab[data-drop=merge]{background:color-mix(in srgb,var(--dms-accent) 13%,transparent);outline:1.5px dashed var(--dms-accent);outline-offset:-1.5px}
.dms-tabs[data-drop-end]::after{content:"";flex:none;align-self:center;width:2px;height:16px;margin-left:4px;border-radius:1px;background:var(--dms-accent)}
.dms-strip[data-overflow=shrink] :is(.dms-group,.dms-band){flex:0 1 auto;min-width:0}
/* The tag carries the Workspace's name, so it is the last thing to give way: the tabs (shrink 100) give up
   their width first and reach their minimum, and only then does the name ellipsize. */
.dms-strip[data-overflow=shrink] :is(.dms-gchip,.dms-wchip){flex:0 1 auto}
.dms-mi-dot{flex:none;width:8px;height:8px;border-radius:50%;background:var(--dot);box-shadow:inset 0 0 0 .5px rgba(0,0,0,.18)}
.dms-wdot,.dms-wchev{display:none}
/* a pinned tab sits outside every band, so it keeps a short bar in its Workspace's colour */
.dms-wsbar{display:none}
.dms-group[data-kind=pinned] .dms-wsbar{display:block;flex:none;width:2px;height:12px;border-radius:2px;background:var(--dms-w);opacity:.6}
/* needs you: one quiet pill for the whole bar, the count in tabular type */
.dms-attn{display:inline-flex;align-items:center;gap:4px;height:min(24px,var(--dms-h));padding:0 7px;border:0;border-radius:999px;cursor:pointer;
  background:color-mix(in srgb,var(--dms-warn) 15%,transparent);color:var(--dsw-alias-state-warn-label,var(--dms-warn));
  font:700 11px/1 var(--dms-mono);font-variant-numeric:tabular-nums;box-shadow:inset 0 0 0 .5px color-mix(in srgb,var(--dms-warn) 38%,transparent);
  transition:background-color .14s ease,transform .14s cubic-bezier(.3,.7,.2,1)}
.dms-attn:hover{background:color-mix(in srgb,var(--dms-warn) 26%,transparent)}
.dms-attn:active{transform:scale(.95)}
.dms-attn:focus-visible{outline:1.5px solid var(--dms-warn);outline-offset:1px}
/* closed — undo: the one affordance a tab bar is expected to have */
.dms-undo{position:absolute;right:10px;top:calc(100% + 8px);z-index:30;display:flex;align-items:center;gap:8px;
  padding:6px 8px 6px 12px;border-radius:999px;background:var(--dsw-alias-bg-overlay,var(--dsw-alias-bg-layer-2));color:var(--dsw-alias-label-primary);
  box-shadow:0 0 0 .5px var(--dsw-alias-border-l2,rgba(127,127,127,.3)),0 10px 26px -10px color-mix(in srgb,#000 34%,transparent);
  font-size:12px;animation:dms-pop .16s ease-out;-webkit-app-region:no-drag;pointer-events:auto;white-space:nowrap}
.dms-undo-t{white-space:nowrap}
.dms-undo-b{border:0;border-radius:999px;padding:4px 10px;cursor:pointer;font:600 12px/1 inherit;color:#fff;background:var(--dms-accent);transition:filter .12s ease,transform .12s ease}
.dms-undo-b:hover{filter:brightness(1.08)}
.dms-undo-b:active{transform:scale(.96)}
.dms-undo-b:focus-visible{outline:1.5px solid var(--dsw-alias-bg-base,#fff);outline-offset:1px}
.dms-undo-x{display:grid;place-items:center;width:20px;height:20px;padding:0;border:0;border-radius:50%;background:transparent;color:var(--dsw-alias-label-caption);cursor:pointer}
.dms-undo-x:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
/* hover preview of a band or a manual group */
.dms-prev{position:fixed;z-index:2147483000;min-width:236px;max-width:330px;padding:5px;border-radius:9px;
  background:var(--dsw-alias-bg-overlay,var(--dsw-alias-bg-layer-2));color:var(--dsw-alias-label-primary);
  box-shadow:0 0 0 .5px var(--dsw-alias-border-l2,rgba(127,127,127,.3)),0 14px 34px -10px color-mix(in srgb,#000 34%,transparent);
  font-size:12.5px;line-height:1.4;-webkit-app-region:no-drag;pointer-events:auto;animation:dms-pop .12s ease-out;box-sizing:border-box}
.dms-prev *{box-sizing:border-box}
.dms-prev-h{display:flex;align-items:baseline;justify-content:space-between;gap:8px;padding:5px 8px 4px;font-size:11px;color:var(--dsw-alias-label-caption);letter-spacing:.02em}
.dms-prev-t{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600;color:var(--dsw-alias-label-secondary)}
.dms-prev-n{flex:none;font:700 10px/1 var(--dms-mono)}
.dms-prev-l{display:flex;flex-direction:column;max-height:min(46vh,320px);overflow:auto}
.dms-prev-i{display:flex;align-items:center;gap:8px;width:100%;padding:5px 8px;border:0;border-radius:6px;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer}
.dms-prev-i:hover,.dms-prev-i:focus-visible{background:var(--dsw-alias-interactive-bg-hover);outline:none}
.dms-prev-lb{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dms-prev-e{padding:8px;color:var(--dsw-alias-label-caption)}
.dms-prev-new{display:flex;align-items:center;gap:7px;width:100%;margin-top:4px;padding:6px 8px;border:0;border-radius:0 0 6px 6px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;text-align:left;cursor:pointer;
  box-shadow:inset 0 1px 0 var(--dsw-alias-border-l3,rgba(127,127,127,.18))}
.dms-prev-new:hover,.dms-prev-new:focus-visible{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-interactive-bg-hover);outline:none}
/* the closed-tab stack */
.dms-stack{position:absolute;right:8px;top:calc(100% + 8px);z-index:31;display:flex;flex-direction:column;min-width:340px;max-width:410px;max-height:min(64vh,440px);padding:0;overflow:hidden}
.dms-stack-h{display:flex;align-items:center;justify-content:space-between;padding:9px 10px 3px;font-size:11px;letter-spacing:.02em;color:var(--dsw-alias-label-caption)}
.dms-stack-n{font:700 10px/1 var(--dms-mono)}
.dms-stack-q{margin:2px 8px 7px;height:26px;padding:0 9px;border:0;border-radius:6px;background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);font:inherit;outline:none;user-select:text}
.dms-stack-q:focus{box-shadow:0 0 0 1.5px var(--dms-accent)}
.dms-stack-l{flex:1 1 auto;min-height:0;overflow:auto;padding:0 5px 4px}
.dms-stack-i{display:flex;align-items:center;gap:8px;width:100%;padding:5px 7px;border:0;border-radius:5px;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer}
.dms-stack-i[data-sel]{background:var(--dsw-alias-interactive-bg-hover)}
.dms-stack-i:disabled{color:var(--dsw-alias-label-caption);cursor:default}
.dms-stack-k{flex:none;width:12px;font:600 9.5px/1 var(--dms-mono);color:var(--dsw-alias-label-caption)}
.dms-stack-t{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dms-stack-w{flex:none;max-width:98px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:10.5px;color:var(--dsw-alias-label-caption);padding:1px 5px;border-radius:999px;background:var(--dsw-alias-interactive-bg-hover)}
.dms-stack-d{flex:none;font-size:10.5px;color:var(--dsw-alias-label-caption);font-variant-numeric:tabular-nums}
.dms-stack-e{padding:10px;color:var(--dsw-alias-label-caption)}
.dms-stack-f{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 9px 8px;box-shadow:inset 0 1px 0 var(--dsw-alias-border-l3,rgba(127,127,127,.2))}
.dms-stack-hint{font-size:10.5px;line-height:1.35;color:var(--dsw-alias-label-caption)}
.dms-stack-clr{border:0;background:transparent;color:var(--dms-accent);font:inherit;cursor:pointer;padding:2px 5px;border-radius:4px}
.dms-stack-clr:hover{background:var(--dsw-alias-interactive-bg-hover)}
.dms-sws{display:flex;flex-wrap:wrap;gap:7px;padding:5px 10px 7px}
.dms-sw{width:18px;height:18px;padding:0;border:0;border-radius:50%;background:var(--sw);cursor:pointer;box-shadow:inset 0 0 0 .5px rgba(0,0,0,.18);transition:transform .12s cubic-bezier(.3,.7,.2,1),box-shadow .12s}
.dms-sw:hover{transform:scale(1.14)}
.dms-sw:focus-visible{outline:none;box-shadow:0 0 0 2px var(--dsw-alias-bg-overlay,#fff),0 0 0 3.5px var(--dms-accent)}
.dms-sw[aria-checked=true]{box-shadow:0 0 0 2px var(--dsw-alias-bg-overlay,#fff),0 0 0 3.5px var(--sw)}
.dms-label{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;line-height:1.4;letter-spacing:.005em}
.dms-label > span{display:inline}
.dms-tab[data-marquee] .dms-label{text-overflow:clip;-webkit-mask-image:linear-gradient(90deg,transparent,#000 6px,#000 calc(100% - 8px),transparent);mask-image:linear-gradient(90deg,transparent,#000 6px,#000 calc(100% - 8px),transparent)}
.dms-tab[data-marquee] .dms-label > span{display:inline-block;padding:0 6px 0 2px;margin-left:-2px;animation:dms-marquee var(--dms-dur,4s) linear 0s infinite alternate;will-change:transform}
@keyframes dms-marquee{0%{transform:translateX(0)}88%,100%{transform:translateX(var(--dms-shift,0px))}}
.dms-x{flex:none;display:grid;place-items:center;width:20px;height:20px;border:0;border-radius:50%;background:transparent;color:var(--dms-muted);opacity:0;cursor:pointer;padding:0;transition:opacity .12s ease,background-color .12s ease,color .12s ease}
.dms-tab:hover .dms-x,.dms-tab[aria-selected=true] .dms-x,.dms-tab:focus-within .dms-x{opacity:1}
.dms-tab[data-pinned=true] .dms-unpin{opacity:.5;margin-right:-4px}
.dms-x:hover{opacity:1 !important;color:var(--dms-text);background:var(--dms-face)}
.dms-input{flex:1 1 auto;min-width:0;height:20px;margin:0 -3px;padding:0 3px;border:0;border-radius:3px;outline:1.5px solid var(--dms-accent);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit;user-select:text}
.dms-key{flex:0 0 auto;order:0;position:relative;z-index:1;min-width:13px;height:14px;padding:0 3px;display:grid;place-items:center;border-radius:3px;font:600 9.5px/1 var(--dms-mono);font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-secondary);background:color-mix(in srgb,var(--dsw-alias-label-primary) 7%,transparent);box-shadow:inset 0 0 0 .5px color-mix(in srgb,var(--dsw-alias-label-primary) 14%,transparent);opacity:0;transition:opacity .14s ease}
.dms-strip:hover .dms-key,.dms-strip:has(.dms-tab:focus-visible) .dms-key{opacity:.7}
.dms-strip:hover .dms-tab:hover .dms-key,.dms-strip:hover .dms-tab[aria-selected=true] .dms-key,.dms-tab:focus-visible .dms-key{opacity:1}
.dms-line{display:none}
/* Web placement, two rows to choose from. Both rule sets are conditional on our own strip, so a host
   without the slot, or the Desktop title bar (data-host=overlay), is untouched.
   stacked — title row, then the tabs, then the host's 对话 / 轨迹 row;
   top — the tabs first, then the title and the view row, the way a browser stacks them. */
header:has(> div > div > .dms-strip[data-host=leading][data-layout=stacked]){grid-template-rows:30px calc(var(--dms-bar,38px) + 8px) !important;padding-bottom:0 !important}
header:has(> div > div > .dms-strip[data-host=leading][data-layout=stacked]) > *:has(.dms-strip){grid-row:2 !important}
/* top — the tabs take the very top, then a single compact row: the view tabs on the left, the session's
   own chips (标准模式 …) and the window buttons on the right. The session title is not repeated there,
   because the selected tab already carries it. */
header:has(> div > div > .dms-strip[data-host=leading][data-layout=top]){display:flex;flex-wrap:wrap;align-items:center;column-gap:10px;
  min-height:0 !important;padding:0 28px 0 20px !important;border-bottom:.5px solid var(--dsw-alias-border-l3,transparent)}
header:has(> div > div > .dms-strip[data-host=leading][data-layout=top]) > div:has(.dms-strip){flex:0 0 100%;order:0;margin:0;padding:0}
/* the header's own slot div is display:contents, so these two become direct flex children of the header */
/* the view tabs take all the width the chips leave: the host folds tabs into "…" when their row is
   narrower than they are, so a row sized to its own content would collapse itself */
header:has(.dms-strip[data-layout=top]) .wSkVaW_tabs{order:1;flex:1 1 0;width:auto !important;min-width:0;height:var(--dms-bar,38px);min-height:0;margin:0 !important;padding:0 !important;align-self:stretch;align-items:stretch}
header:has(.dms-strip[data-layout=top]) .wSkVaW_viewTabs{align-items:stretch;min-height:0;height:100%}
header:has(.dms-strip[data-layout=top]) .wSkVaW_viewsMoreAnchor{align-self:center}
/* the title row is a size container by default, which zeroes its intrinsic width as a flex item */
header:has(.dms-strip[data-layout=top]) .wSkVaW_titleRow{order:2;flex:0 0 auto;width:auto !important;container-type:normal;margin:0 0 0 auto !important;padding:0 !important;min-height:0;align-self:center}
header:has(.dms-strip[data-layout=top]) .wSkVaW_titleCluster{flex:0 0 auto;width:auto;margin:0 !important;padding:0 !important;mask-image:none;overflow:visible}
header:has(.dms-strip[data-layout=top]) .wSkVaW_headerUtilities{margin-left:0 !important;gap:6px}
/* In the compact row the session-panel toggle — which grows into "后台任务 N" while work runs and folds
   back when it ends — goes first, left of 标准模式. The row is right-aligned, so growing there pushes
   only itself leftward and the chips and window buttons to its right stay where they are. */
header:has(.dms-strip[data-layout=top]) :is(.wSkVaW_titleCluster,.wSkVaW_headerUtilities){display:contents}
header:has(.dms-strip[data-layout=top]) .wSkVaW_titleRow{gap:6px}
/* the slot and each registration in it are display:contents wrappers, so the order goes on the component each one renders */
header:has(.dms-strip[data-layout=top]) .wSkVaW_titleRow [data-slot="conversation.session.header.utilities"] > * > *{order:-1}
header:has(.dms-strip[data-layout=top]) .wSkVaW_headerActions{order:0}
header:has(.dms-strip[data-layout=top]) .wSkVaW_headerUtilities > :not([data-slot]){order:1}
header:has(.dms-strip[data-layout=top]) .wSkVaW_headerCorner{order:2;margin-left:2px !important}
/* the title lives on the tab now — showing it here again is the duplicate we are removing */
header:has(.dms-strip[data-layout=top]) .wSkVaW_crumbs{display:none}
/* each view tab is as tall as the row, its label centred on the row's midline (the same midline the
   chips on the right sit on), and its active underline lands on the header's own bottom border */
header:has(.dms-strip[data-layout=top]) .wSkVaW_tab{display:flex;align-items:center;height:100%;min-height:0;margin:0 calc(-1 * var(--dsh-tab-hit-inline,10px)) !important;padding:0 var(--dsh-tab-hit-inline,10px) !important}
/* the view row (对话 / 轨迹 …) spans the full width when it sits under the title */
header:has(> div > div > .dms-strip[data-host=leading][data-layout=stacked]) .wSkVaW_tabs{grid-column:1 / -1 !important}
/* status signal: three slots that each state arranges differently, so the shape alone tells the state */
.dms-sig{position:relative;flex:none;width:12px;height:12px;display:flex;align-items:center;justify-content:center;gap:1.5px}
.dms-sig > i{display:block;flex:none;font-style:normal}
.dms-sig > i + i{display:none}
/* idle: a quiet ring */
.dms-sig > i:first-child{width:6px;height:6px;border-radius:50%;box-shadow:inset 0 0 0 1.25px var(--dms-idle);opacity:.7}
.dms-tab[aria-selected=true] .dms-sig[data-state=idle] > i{box-shadow:inset 0 0 0 1.25px var(--dsw-alias-label-secondary);opacity:1}
/* not kept warm: a small faint seed */
.dms-sig[data-state=cold] > i:first-child{width:4px;height:4px;box-shadow:none;background:var(--dms-idle);opacity:.38}
/* running: a three-bar level meter */
.dms-sig[data-state=running] > i{display:block;width:2px;height:9px;border-radius:1px;box-shadow:none;background:var(--dms-accent);opacity:1;transform-origin:50% 50%;animation:dms-eq .95s ease-in-out infinite}
.dms-sig[data-state=running] > i:nth-child(1){animation-delay:-.62s}
.dms-sig[data-state=running] > i:nth-child(2){animation-delay:-.31s}
/* connecting: three dots passing a wave */
.dms-sig[data-state=connecting] > i{display:block;width:2.5px;height:2.5px;border-radius:50%;box-shadow:none;background:var(--dsw-alias-label-secondary);opacity:.3;animation:dms-wave 1.1s ease-in-out infinite}
.dms-sig[data-state=connecting] > i:nth-child(2){animation-delay:.15s}
.dms-sig[data-state=connecting] > i:nth-child(3){animation-delay:.3s}
/* finished, unread: a solid accent dot with a soft halo, popping in once */
.dms-sig[data-state=unread] > i:first-child{width:7px;height:7px;box-shadow:0 0 0 2px color-mix(in srgb,var(--dms-accent) 22%,transparent);background:var(--dms-accent);opacity:1;animation:dms-land .4s cubic-bezier(.3,1.6,.5,1) both}
/* waiting for you: an amber dot that breathes a halo */
.dms-sig[data-state=awaiting] > i:first-child{position:relative;z-index:1;width:7px;height:7px;box-shadow:none;background:var(--dms-warn);opacity:1}
.dms-sig[data-state=awaiting]::after{content:"";position:absolute;left:50%;top:50%;width:12px;height:12px;margin:-6px 0 0 -6px;border-radius:50%;background:color-mix(in srgb,var(--dms-warn) 45%,transparent);animation:dms-breathe 1.6s ease-in-out infinite}
/* a run that failed: a solid red dot, read like the unread one but unmistakable */
.dms-sig[data-state=error] > i:first-child{width:7px;height:7px;box-shadow:0 0 0 2px color-mix(in srgb,var(--dms-error) 24%,transparent);background:var(--dms-error);opacity:1;animation:dms-land .4s cubic-bezier(.3,1.6,.5,1) both}
.dms-tab[data-state=error]:not([aria-selected=true]) .dms-label{color:var(--dms-error)}
@keyframes dms-eq{0%,100%{transform:scaleY(.34)}50%{transform:scaleY(1)}}
@keyframes dms-wave{0%,60%,100%{opacity:.3;transform:translateY(0)}30%{opacity:1;transform:translateY(-1.5px)}}
@keyframes dms-breathe{0%,100%{transform:scale(.55);opacity:.9}50%{transform:scale(1);opacity:.15}}
@keyframes dms-land{0%{transform:scale(0)}100%{transform:scale(1)}}
.dms-tools{flex:none;display:flex;align-items:center;gap:2px;align-self:flex-end;height:var(--dms-th);padding-bottom:3px}
.dms-tools[data-end]{margin-left:auto;padding-left:8px}
.dms-btn{display:grid;place-items:center;width:26px;height:min(26px,var(--dms-h));padding:0;border:0;border-radius:8px;background:transparent;color:var(--dsw-alias-label-tertiary);cursor:pointer;transition:background-color .12s,color .12s}
.dms-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.dms-btn:active:not(:disabled){background:var(--dsw-alias-interactive-bg-active)}
.dms-btn:focus-visible{outline:1.5px solid var(--dms-accent);outline-offset:-1px}
.dms-btn:disabled{opacity:.35;cursor:default}
.dms-btn[aria-pressed=true]{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-interactive-bg-active)}
.dms-sep{width:1px;height:14px;margin:0 5px;background:var(--dsw-alias-border-l3,rgba(127,127,127,.25))}
/* the tab list button: a fixed cell at the very start of the bar, as tall as the bar itself, outside the
   scrolling tabs — it never moves and stays the same height as the strip in every host */
.dms-lead{flex:none;align-self:stretch;display:flex;align-items:stretch;position:relative;z-index:2}
.dms-lead-b.dms-btn{display:grid;place-items:center;width:auto;min-width:36px;height:100%;padding:0 10px;border-radius:0;color:var(--dsw-alias-label-secondary)}
.dms-lead-b.dms-btn svg{width:16px;height:16px}
.dms-lead-b.dms-btn:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-label-primary) 7%,transparent);color:var(--dsw-alias-label-primary)}
.dms-lead-b.dms-btn[aria-pressed=true]{background:color-mix(in srgb,var(--dms-accent) 11%,transparent);color:var(--dms-accent)}
.dms-lead-b.dms-btn:focus-visible{outline:1.5px solid var(--dms-accent);outline-offset:-3px;border-radius:8px}
.dms-strip[data-host=leading] .dms-lead{box-shadow:inset -1px 0 0 var(--dms-edge)}
.dms-empty{padding:0 8px;color:var(--dsw-alias-label-caption);font-size:12px}
.dms-grip{position:absolute !important;left:0;right:0;bottom:-2px;height:5px;cursor:ns-resize;touch-action:none;z-index:1}
.dms-grip::after{content:"";position:absolute;left:50%;bottom:2px;width:36px;height:2px;margin-left:-18px;border-radius:1px;background:var(--dsw-alias-border-l1,rgba(127,127,127,.5));opacity:0;transition:opacity .15s}
.dms-grip:hover::after,.dms-grip[data-active]::after{opacity:1}
.dms-menu{position:fixed;z-index:2147483000;min-width:216px;max-width:320px;max-height:min(70vh,480px);overflow:auto;padding:4px;border-radius:8px;background:var(--dsw-alias-bg-overlay,var(--dsw-alias-bg-layer-2));color:var(--dsw-alias-label-primary);box-sizing:border-box;
  box-shadow:0 0 0 .5px var(--dsw-alias-border-l2,rgba(127,127,127,.3)),0 12px 32px -8px color-mix(in srgb,#000 32%,transparent);font-size:12.5px;line-height:1.4;-webkit-app-region:no-drag;pointer-events:auto;animation:dms-pop .12s ease-out;transform-origin:var(--dms-origin,top left);user-select:none}
.dms-menu *{box-sizing:border-box}
@keyframes dms-pop{from{opacity:0;transform:scale(.97)}}
.dms-mi{display:flex;align-items:center;gap:9px;width:100%;min-height:28px;padding:0 9px;border:0;border-radius:4px;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer;outline:none}
.dms-mi:hover:not(:disabled),.dms-mi:focus-visible{background:var(--dsw-alias-interactive-bg-hover)}
.dms-mi:disabled{color:var(--dsw-alias-label-caption);cursor:default}
.dms-mi-l{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;line-height:1.5;padding:1px 0}
.dms-mi-k{flex:none;font:500 10.5px/1.4 var(--dms-mono);color:var(--dsw-alias-label-caption)}
.dms-mi-c{flex:none;width:12px;display:grid;place-items:center;color:var(--dms-accent)}
.dms-mh{padding:6px 9px 3px;font-size:11px;line-height:1.5;color:var(--dsw-alias-label-caption);letter-spacing:.02em}
.dms-ms{height:1px;margin:4px 6px;background:var(--dsw-alias-border-l3,rgba(127,127,127,.2))}
@media (prefers-reduced-motion:reduce){.dms-strip *,.dms-strip *::before,.dms-strip *::after,.dms-menu{animation:none !important;transition:none !important}}
[data-conversation-header-leading]:has(.dms-strip[data-host=leading]){grid-area:30/1/31/-1 !important;display:block !important;min-width:0}
header:has(> [data-conversation-header-leading] .dms-strip[data-host=leading]){padding-bottom:0 !important}
/* panels that hang under the strip: .dms-menu is position:fixed for menus at the pointer, which put
   these at 100% of the viewport (off-screen); they belong to the strip instead */
.dms-menu.dms-stack{position:absolute;max-width:410px;padding:0}
/* tab snapshots */
.dms-menu.dms-snap{position:absolute;right:8px;top:calc(100% + 8px);z-index:31;display:flex;flex-direction:column;width:min(460px,calc(100vw - 24px));max-width:none;max-height:calc(100vh - 64px);padding:0;overflow:hidden;outline:none;border-radius:16px;
  background:radial-gradient(125% 80% at 0% 0%,color-mix(in srgb,var(--dms-accent) 9%,transparent),transparent 62%),var(--dsw-alias-bg-overlay,var(--dsw-alias-bg-layer-2,#fff));
  box-shadow:0 0 0 .5px var(--dsw-alias-border-l2,rgba(127,127,127,.4)),0 1px 0 0 color-mix(in srgb,#fff 60%,transparent) inset,0 28px 56px -20px color-mix(in srgb,#000 42%,transparent),0 8px 18px -8px color-mix(in srgb,#000 18%,transparent)}
.dms-snap-h{flex:none;display:flex;align-items:center;gap:11px;padding:14px 12px 13px 14px;border-bottom:.5px solid color-mix(in srgb,var(--dsw-alias-label-primary) 9%,transparent)}
.dms-snap-badge{flex:none;display:grid;place-items:center;width:36px;height:36px;border-radius:11px;color:var(--dms-accent);
  background:linear-gradient(180deg,color-mix(in srgb,var(--dms-accent) 18%,transparent),color-mix(in srgb,var(--dms-accent) 9%,transparent));
  box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--dms-accent) 24%,transparent),0 4px 10px -6px color-mix(in srgb,var(--dms-accent) 60%,transparent)}
.dms-snap-badge svg{width:18px;height:18px}
.dms-snap-ttl{flex:1 1 auto;display:flex;flex-direction:column;gap:2px;min-width:0}
.dms-snap-ttl b{font-size:14px;font-weight:600;line-height:1.25;letter-spacing:.02em;color:var(--dsw-alias-label-primary)}
.dms-snap-ttl small{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11px;line-height:1.4;color:var(--dsw-alias-label-caption)}
.dms-snap-save{flex:none;display:inline-flex;align-items:center;gap:5px;height:32px;padding:0 13px 0 10px;border:0;border-radius:10px;color:#fff;font:inherit;font-size:12px;font-weight:600;line-height:1;white-space:nowrap;cursor:pointer;
  background:linear-gradient(180deg,color-mix(in srgb,var(--dms-accent) 88%,#fff),var(--dms-accent));
  box-shadow:inset 0 1px 0 0 color-mix(in srgb,#fff 30%,transparent),0 8px 16px -8px color-mix(in srgb,var(--dms-accent) 80%,transparent);transition:filter .12s ease,transform .12s ease}
.dms-snap-save:hover{filter:brightness(1.06);transform:translateY(-1px)}
.dms-snap-save:active{filter:brightness(.97);transform:translateY(0)}
.dms-snap-save:focus-visible{outline:2px solid var(--dms-accent);outline-offset:2px}
.dms-snap-l{flex:1 1 auto;min-height:0;overflow:auto;overflow-anchor:none;padding:2px 10px 4px;scrollbar-width:thin;scrollbar-color:color-mix(in srgb,var(--dsw-alias-label-primary) 20%,transparent) transparent}
.dms-snap-l::-webkit-scrollbar{width:10px}
.dms-snap-l::-webkit-scrollbar-thumb{border:3px solid transparent;border-radius:999px;background:color-mix(in srgb,var(--dsw-alias-label-primary) 18%,transparent);background-clip:content-box}
.dms-snap-sec{display:flex;align-items:center;gap:6px;padding:14px 4px 7px;font-size:10.5px;letter-spacing:.08em;color:var(--dsw-alias-label-caption)}
.dms-snap-sec b{flex:1 1 auto;display:inline-flex;align-items:center;gap:6px;min-width:0;font-weight:600}
.dms-snap-sec b::before{content:"";flex:none;width:6px;height:6px;border-radius:2px;background:var(--dms-accent)}
.dms-snap-sec b::after{content:"";flex:1 1 auto;height:1px;margin-left:4px;background:repeating-linear-gradient(90deg,color-mix(in srgb,var(--dsw-alias-label-primary) 18%,transparent) 0 1px,transparent 1px 4px)}
.dms-snap-sec[data-sec=auto] b::before{border-radius:50%;background:color-mix(in srgb,var(--dsw-alias-label-primary) 35%,transparent)}
.dms-snap-cnt{flex:none;display:inline-flex;align-items:center;justify-content:center;min-width:20px;height:17px;padding:0 5px;border-radius:999px;background:color-mix(in srgb,var(--dsw-alias-label-primary) 6%,transparent);font:600 10px/1 var(--dms-mono);color:var(--dsw-alias-label-caption)}
.dms-snap-note{margin:0 4px 8px;font-size:10.5px;line-height:1.5;color:var(--dsw-alias-label-caption)}
.dms-snap-e{margin:2px 0 6px;padding:15px 14px;border-radius:11px;border:1px dashed color-mix(in srgb,var(--dsw-alias-label-primary) 16%,transparent);font-size:11.5px;line-height:1.55;text-align:center;color:var(--dsw-alias-label-caption)}
.dms-snap-grid{display:grid;gap:6px}
.dms-snap-tl{position:relative;display:grid;gap:0;margin-left:6px;padding-left:18px}
.dms-snap-tl::before{content:"";position:absolute;left:4.5px;top:8px;bottom:10px;width:1.5px;border-radius:2px;background:linear-gradient(to bottom,color-mix(in srgb,var(--dsw-alias-label-primary) 5%,transparent),color-mix(in srgb,var(--dsw-alias-label-primary) 16%,transparent) 12%,color-mix(in srgb,var(--dsw-alias-label-primary) 16%,transparent) 86%,transparent)}
.dms-snap-i{position:relative;display:block;width:100%;border-radius:12px;cursor:default;color:inherit;transition:background-color .14s ease,box-shadow .14s ease,transform .14s ease}
.dms-snap-i[data-kind=saved]{padding:10px 11px 10px 15px;background:color-mix(in srgb,var(--dsw-alias-bg-base,#fff) 70%,transparent);box-shadow:inset 0 0 0 .5px color-mix(in srgb,var(--dsw-alias-label-primary) 12%,transparent),0 1px 2px 0 color-mix(in srgb,#000 6%,transparent)}
.dms-snap-i[data-kind=saved]:hover{box-shadow:inset 0 0 0 .5px color-mix(in srgb,var(--dsw-alias-label-primary) 20%,transparent),0 5px 12px -7px color-mix(in srgb,#000 26%,transparent)}
.dms-snap-i[data-kind=saved][data-sel]{background:var(--dsw-alias-bg-base,#fff);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--dms-accent) 42%,transparent),0 12px 24px -14px color-mix(in srgb,#000 42%,transparent),0 2px 6px -3px color-mix(in srgb,#000 14%,transparent)}
.dms-snap-i[data-kind=saved]::before{content:"";position:absolute;left:5px;top:12px;bottom:12px;width:3px;border-radius:3px;background:var(--dms-accent);opacity:.5;transition:opacity .14s ease}
.dms-snap-i[data-kind=saved]:hover::before{opacity:.8}
.dms-snap-i[data-kind=saved][data-sel]::before{opacity:1}
.dms-snap-i[data-kind=auto]{padding:8px 10px 8px 9px;border-radius:10px}
.dms-snap-i[data-kind=auto]:hover{background:color-mix(in srgb,var(--dsw-alias-label-primary) 5%,transparent)}
.dms-snap-i[data-kind=auto][data-sel]{background:color-mix(in srgb,var(--dsw-alias-bg-base,#fff) 88%,transparent);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--dsw-alias-label-primary) 12%,transparent),0 6px 14px -10px color-mix(in srgb,#000 34%,transparent)}
.dms-snap-i[data-kind=auto]::before{content:"";position:absolute;left:-17px;top:16px;width:8px;height:8px;border-radius:50%;background:var(--dsw-alias-bg-overlay,#fff);box-shadow:0 0 0 1.5px color-mix(in srgb,var(--dsw-alias-label-primary) 26%,transparent);transition:background-color .14s ease,box-shadow .14s ease}
.dms-snap-i[data-kind=auto]:hover::before{background:color-mix(in srgb,var(--dms-accent) 55%,var(--dsw-alias-bg-overlay,#fff))}
.dms-snap-i[data-kind=auto][data-sel]::before{background:var(--dms-accent);box-shadow:0 0 0 3px color-mix(in srgb,var(--dms-accent) 20%,transparent)}
.dms-snap-r1{display:flex;align-items:center;gap:6px;min-width:0}
.dms-snap-n{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px;font-weight:600;letter-spacing:.01em;color:var(--dsw-alias-label-primary)}
.dms-snap-i[data-kind=auto] .dms-snap-n{font-size:12px;font-weight:500;color:var(--dsw-alias-label-secondary)}
.dms-snap-i[data-sel] .dms-snap-n{color:var(--dsw-alias-label-primary)}
.dms-snap-in{flex:1 1 auto;min-width:0;height:28px;margin:-3px 0;padding:0 9px;border:0;border-radius:8px;background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary);font:inherit;font-size:12.5px;font-weight:600;outline:none;box-shadow:0 0 0 1.5px var(--dms-accent),0 0 0 4px color-mix(in srgb,var(--dms-accent) 16%,transparent);user-select:text}
.dms-snap-tag{flex:none;display:inline-flex;align-items:center;height:19px;padding:0 7px;border-radius:999px;font-size:10.5px;line-height:1;white-space:nowrap;color:var(--dsw-alias-label-secondary);background:color-mix(in srgb,var(--dsw-alias-label-primary) 6%,transparent)}
.dms-snap-tag[data-same]{font-weight:600;color:var(--dms-accent);background:color-mix(in srgb,var(--dms-accent) 11%,transparent)}
.dms-snap-d{flex:none;margin-left:auto;font:500 10.5px/1 var(--dms-mono);letter-spacing:.01em;color:var(--dsw-alias-label-caption);font-variant-numeric:tabular-nums;white-space:nowrap}
.dms-snap-r2{display:flex;align-items:center;flex-wrap:wrap;gap:2px 8px;margin-top:4px;font-size:11px;line-height:1.5;color:var(--dsw-alias-label-caption)}
.dms-snap-c{flex:none;font-variant-numeric:tabular-nums}
.dms-snap-c em{font-style:normal;color:var(--dms-warn)}
/* a version unfolds in place on a critically damped spring: SnapPanel drives the wrapper's height every
   frame, easing smoothly to the content height with no overshoot or rebound. Folding runs the same spring
   back to zero; interrupted flights keep their height and velocity, so sweeping the list mid-flight
   reverses without a jump. */
.dms-snap-x{height:0;overflow:hidden;pointer-events:none}
.dms-snap-x[data-open]{pointer-events:auto}
.dms-snap-xin{min-height:0}
.dms-snap-xc{padding-top:9px;cursor:default;opacity:0}
/* the expanded version: one block per workspace in strip order, its tabs indented under it */
.dms-snap-tree{display:grid;gap:6px;padding:8px;border-radius:11px;background:color-mix(in srgb,var(--dsw-alias-label-primary) 3.5%,transparent);box-shadow:inset 0 0 0 .5px color-mix(in srgb,var(--dsw-alias-label-primary) 10%,transparent)}
.dms-snap-ws{--c:var(--dsw-alias-label-caption,#8a8f99);min-width:0}
.dms-snap-wsh{display:flex;align-items:center;gap:7px;min-width:0;padding:4px 8px 4px 7px;border-radius:8px;font-size:11px;font-weight:600;line-height:1.5;letter-spacing:.01em;color:var(--dsw-alias-label-primary);
  background:linear-gradient(90deg,color-mix(in srgb,var(--c) 16%,transparent),color-mix(in srgb,var(--c) 7%,transparent));box-shadow:inset 0 0 0 .5px color-mix(in srgb,var(--c) 24%,transparent)}
.dms-snap-wsh > i{flex:none;width:8px;height:8px;border-radius:2.5px;background:var(--c);box-shadow:0 0 0 2px color-mix(in srgb,var(--c) 18%,transparent)}
.dms-snap-wn{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dms-snap-wsh > b{flex:none;margin-left:auto;min-width:18px;padding:0 5px;border-radius:999px;background:color-mix(in srgb,var(--dsw-alias-bg-overlay,#fff) 78%,transparent);font:600 10px/1.7 var(--dms-mono);text-align:center;color:var(--dsw-alias-label-secondary)}
.dms-snap-ts{display:grid;gap:1px;margin:4px 0 2px 10px;padding-left:11px;border-left:1.5px solid color-mix(in srgb,var(--c) 40%,transparent)}
.dms-snap-t{display:flex;align-items:center;gap:7px;min-width:0;padding:2px 6px 2px 4px;border-radius:6px;font-size:11.5px;line-height:1.6;color:var(--dsw-alias-label-primary);transition:background-color .1s ease}
.dms-snap-t:hover{background:color-mix(in srgb,var(--c) 9%,transparent)}
.dms-snap-t::before{content:"";flex:none;width:5px;height:5px;border-radius:50%;background:color-mix(in srgb,var(--c) 62%,transparent)}
.dms-snap-t > .dms-snap-tn{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dms-snap-t > em{flex:none;margin-left:auto;font-style:normal;font-size:10.5px;color:var(--dsw-alias-label-caption)}
.dms-snap-t[data-off]{color:var(--dsw-alias-label-caption)}
.dms-snap-t[data-off]::before{background:var(--dms-warn)}
.dms-snap-pin{flex:none;display:inline-grid;color:var(--dsw-alias-label-caption)}
.dms-snap-acts{display:flex;align-items:center;flex-wrap:wrap;gap:6px;margin-top:10px}
.dms-snap-sp{flex:1 1 auto}
.dms-snap-b{display:inline-flex;align-items:center;height:30px;padding:0 12px;border:0;border-radius:9px;background:color-mix(in srgb,var(--dsw-alias-label-primary) 6%,transparent);color:var(--dsw-alias-label-primary);font:inherit;font-size:11.5px;font-weight:500;line-height:1;white-space:nowrap;cursor:pointer;transition:background-color .12s ease,color .12s ease,filter .12s ease,transform .12s ease}
.dms-snap-b:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-label-primary) 11%,transparent)}
.dms-snap-b[data-primary]{font-weight:600;background:var(--dms-accent);color:#fff;box-shadow:inset 0 1px 0 0 color-mix(in srgb,#fff 20%,transparent),0 6px 12px -7px color-mix(in srgb,var(--dms-accent) 80%,transparent)}
.dms-snap-b[data-primary]:hover:not(:disabled){background:var(--dms-accent);filter:brightness(1.07);transform:translateY(-1px)}
.dms-snap-b[data-primary]:active:not(:disabled){transform:translateY(0)}
.dms-snap-b[data-ghost]{padding:0 8px;background:transparent;color:var(--dsw-alias-label-secondary)}
.dms-snap-b[data-ghost]:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-label-primary) 8%,transparent);color:var(--dsw-alias-label-primary)}
.dms-snap-b[data-danger]:hover:not(:disabled){color:var(--dms-error);background:color-mix(in srgb,var(--dms-error) 10%,transparent)}
.dms-snap-b:disabled{opacity:.45;cursor:default}
.dms-snap-b:focus-visible{outline:2px solid var(--dms-accent);outline-offset:1px}
.dms-snap-e + .dms-snap-sec{margin-top:2px}
.dms-snap .dms-stack-f{flex:none;justify-content:center;padding:8px 12px 6px;background:color-mix(in srgb,var(--dsw-alias-label-primary) 3%,transparent);box-shadow:inset 0 .5px 0 color-mix(in srgb,var(--dsw-alias-label-primary) 8%,transparent)}
.dms-snap .dms-stack-hint{font-size:10.5px;letter-spacing:.02em;text-align:center}
.dms-snap-grip{flex:none;position:relative;display:flex;align-items:center;justify-content:center;height:12px;margin-top:-2px;cursor:ns-resize;touch-action:none;outline:none}
.dms-snap-grip::after{content:"";width:40px;height:4px;border-radius:999px;background:color-mix(in srgb,var(--dsw-alias-label-primary) 16%,transparent);transition:background-color .12s ease,width .12s ease}
.dms-snap-grip:hover::after,.dms-snap-grip[data-active]::after{background:var(--dms-accent)}
.dms-snap-grip[data-active]::after{width:56px}
.dms-snap-grip:focus-visible::after{background:var(--dms-accent);box-shadow:0 0 0 3px color-mix(in srgb,var(--dms-accent) 22%,transparent)}
/* tab list: a live index of the strip. One card per open Workspace in its own colour; every tab a row with
   the strip's own status mark and a plain-word state. Filter at the top, click a row to switch to that tab. */
.dms-menu.dms-all{position:absolute;left:8px;right:auto;top:calc(100% + 8px);z-index:31;display:flex;flex-direction:column;width:min(436px,calc(100vw - 24px));max-width:none;max-height:calc(100vh - 64px);padding:0;overflow:hidden;outline:none;border-radius:16px;
  background:radial-gradient(125% 80% at 100% 0%,color-mix(in srgb,var(--dms-accent) 8%,transparent),transparent 60%),var(--dsw-alias-bg-overlay,var(--dsw-alias-bg-layer-2,#fff));
  box-shadow:0 0 0 .5px var(--dsw-alias-border-l2,rgba(127,127,127,.4)),0 1px 0 0 color-mix(in srgb,#fff 60%,transparent) inset,0 28px 56px -20px color-mix(in srgb,#000 42%,transparent),0 8px 18px -8px color-mix(in srgb,#000 18%,transparent);animation:dms-all-in .16s ease-out}
@keyframes dms-all-in{from{opacity:0;transform:translateY(-4px)}to{opacity:1;transform:none}}
.dms-all-h{flex:none;display:flex;align-items:center;gap:11px;padding:14px 14px 11px}
.dms-all-badge{flex:none;display:grid;place-items:center;width:36px;height:36px;border-radius:11px;color:var(--dms-accent);
  background:linear-gradient(180deg,color-mix(in srgb,var(--dms-accent) 18%,transparent),color-mix(in srgb,var(--dms-accent) 9%,transparent));
  box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--dms-accent) 24%,transparent),0 4px 10px -6px color-mix(in srgb,var(--dms-accent) 60%,transparent)}
.dms-all-badge svg{width:18px;height:18px}
.dms-all-ttl{flex:1 1 auto;display:flex;flex-direction:column;gap:2px;min-width:0}
.dms-all-ttl b{font-size:14px;font-weight:600;line-height:1.25;letter-spacing:.02em;color:var(--dsw-alias-label-primary)}
.dms-all-ttl small{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11px;line-height:1.4;color:var(--dsw-alias-label-caption);font-variant-numeric:tabular-nums}
.dms-all-q{flex:none;display:flex;align-items:center;gap:7px;height:32px;margin:0 12px 10px;padding:0 10px;border-radius:10px;background:color-mix(in srgb,var(--dsw-alias-label-primary) 5%,transparent);box-shadow:inset 0 0 0 .5px color-mix(in srgb,var(--dsw-alias-label-primary) 10%,transparent);transition:background-color .12s ease,box-shadow .12s ease}
.dms-all-q:focus-within{background:var(--dsw-alias-bg-base,#fff);box-shadow:inset 0 0 0 1.5px var(--dms-accent),0 0 0 3px color-mix(in srgb,var(--dms-accent) 16%,transparent)}
.dms-all-q-ico{flex:none;display:grid;place-items:center;color:var(--dsw-alias-label-caption)}
.dms-all-q-ico svg{width:13px;height:13px}
.dms-all-in{flex:1 1 auto;min-width:0;height:100%;padding:0;border:0;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:1.4;outline:none}
.dms-all-in::placeholder{color:var(--dsw-alias-label-caption)}
.dms-all-l{flex:1 1 auto;min-height:0;overflow:auto;overflow-anchor:none;padding:1px 10px 8px;display:flex;flex-direction:column;gap:8px;scrollbar-width:thin;scrollbar-color:color-mix(in srgb,var(--dsw-alias-label-primary) 20%,transparent) transparent}
.dms-all-l::-webkit-scrollbar{width:10px}
.dms-all-l::-webkit-scrollbar-thumb{border:3px solid transparent;border-radius:999px;background:color-mix(in srgb,var(--dsw-alias-label-primary) 18%,transparent);background-clip:content-box}
.dms-all-ws{--c:var(--dsw-alias-label-caption,#8a8f99);position:relative;flex:none;min-width:0;padding:8px 6px 6px;border-radius:12px;
  background:linear-gradient(180deg,color-mix(in srgb,var(--c) 12%,transparent),color-mix(in srgb,var(--c) 3.5%,transparent) 62px,color-mix(in srgb,var(--c) 2%,transparent));
  box-shadow:inset 0 0 0 .5px color-mix(in srgb,var(--c) 26%,transparent)}
.dms-all-ws[data-dragging]{opacity:.55}
.dms-all-ws[data-drop=before]::before,.dms-all-ws[data-drop=after]::after{content:"";position:absolute;left:8px;right:8px;height:3px;border-radius:3px;background:var(--dms-accent);box-shadow:0 0 0 3px color-mix(in srgb,var(--dms-accent) 16%,transparent);z-index:2}
.dms-all-ws[data-drop=before]::before{top:-6px}
.dms-all-ws[data-drop=after]::after{bottom:-6px}
.dms-all-wsh{display:flex;align-items:center;gap:8px;min-width:0;padding:1px 8px 6px 6px;border-radius:8px}
.dms-all-wsh[draggable=true]{cursor:grab;user-select:none}
.dms-all-wsh[draggable=true]:active{cursor:grabbing}
.dms-all-fold{flex:1 1 auto;display:flex;align-items:center;gap:8px;min-width:0;padding:2px 4px;margin:-2px -4px;border:0;border-radius:7px;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer;outline:none;transition:background-color .12s ease}
.dms-all-fold:hover{background:color-mix(in srgb,var(--c) 8%,transparent)}
.dms-all-fold:focus-visible{box-shadow:inset 0 0 0 1.5px color-mix(in srgb,var(--c) 55%,var(--dms-accent))}
.dms-all-caret{flex:none;display:inline-grid;place-items:center;color:var(--dsw-alias-label-caption)}
.dms-all-caret svg{display:block;transition:transform .16s cubic-bezier(.2,.8,.2,1)}
.dms-all-caret[data-open] svg{transform:rotate(90deg)}
.dms-all-grip{flex:none;align-self:center;display:inline-grid;place-items:center;color:var(--dsw-alias-label-caption);opacity:.38;transition:opacity .12s ease,color .12s ease}
.dms-all-grip svg{width:12px;height:12px;display:block}
.dms-all-wsh:hover .dms-all-grip,.dms-all-r:hover .dms-all-grip,.dms-all-r[data-all-sel] .dms-all-grip{opacity:.78;color:var(--dsw-alias-label-secondary)}
.dms-all-grip[data-off]{opacity:.15}
.dms-all-ws[data-dragging] .dms-all-grip,.dms-all-r[data-dragging] .dms-all-grip{opacity:.9;color:var(--dms-accent)}
.dms-all-sw{flex:none;width:9px;height:9px;border-radius:3px;background:var(--c);box-shadow:0 0 0 2px color-mix(in srgb,var(--c) 20%,transparent)}
.dms-all-wn{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11.5px;font-weight:600;line-height:1.5;letter-spacing:.015em;color:var(--dsw-alias-label-primary)}
.dms-all-wc{flex:none;margin-left:auto;min-width:20px;padding:0 6px;border-radius:999px;background:color-mix(in srgb,var(--c) 14%,transparent);color:color-mix(in srgb,var(--c) 72%,var(--dsw-alias-label-primary));font:600 10px/1.8 var(--dms-mono);text-align:center;font-variant-numeric:tabular-nums}
.dms-all-rows{display:flex;flex-direction:column;gap:1px}
.dms-all-r{position:relative;display:flex;align-items:flex-start;gap:8px;width:100%;min-height:30px;padding:6px 8px 6px 7px;border:0;border-radius:8px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:1.45;text-align:left;cursor:pointer;outline:none;transition:background-color .12s ease,box-shadow .12s ease}
.dms-all-r:hover{background:color-mix(in srgb,var(--c) 12%,transparent)}
.dms-all-r:focus-visible{box-shadow:inset 0 0 0 1.5px color-mix(in srgb,var(--c) 55%,var(--dms-accent))}
.dms-all-r[data-cur]{background:color-mix(in srgb,var(--dsw-alias-bg-base,#fff) 86%,transparent);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--c) 38%,transparent),0 4px 10px -8px color-mix(in srgb,#000 30%,transparent)}
.dms-all-r[data-cur]::before{content:"";position:absolute;left:1px;top:8px;bottom:8px;width:3px;border-radius:3px;background:var(--c)}
.dms-all-r[data-all-sel]{background:color-mix(in srgb,var(--dsw-alias-bg-base,#fff) 90%,var(--c) 6%);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--dms-accent) 42%,transparent)}
.dms-all-r[data-all-sel][data-cur]{box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--c) 45%,var(--dms-accent) 20%),0 4px 10px -8px color-mix(in srgb,#000 30%,transparent)}
.dms-all-r[data-dragging]{opacity:.5}
.dms-all-r[data-drop=before]::after,.dms-all-r[data-drop=after]::after{content:"";position:absolute;left:5px;right:5px;height:2px;border-radius:2px;background:var(--dms-accent);box-shadow:0 0 0 2px color-mix(in srgb,var(--dms-accent) 16%,transparent);z-index:2}
.dms-all-r[data-drop=before]::after{top:-2px}
.dms-all-r[data-drop=after]::after{bottom:-2px}
.dms-all-r > .dms-sig{flex:none;align-self:center;margin:0 0 0 2px}
.dms-all-main{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:2px}
.dms-all-top{display:flex;align-items:center;gap:6px;min-width:0}
.dms-all-sub{display:flex;align-items:center;gap:6px;min-width:0;min-height:16px}
.dms-all-t{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:500}
.dms-all-r[data-cur] .dms-all-t{font-weight:600}
.dms-all-grp{flex:none;display:inline-flex;align-items:center;max-width:7.5em;height:17px;padding:0 6px;border-radius:999px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:10px;line-height:1;color:color-mix(in srgb,var(--gc) 72%,var(--dsw-alias-label-primary));background:color-mix(in srgb,var(--gc) 12%,transparent)}
.dms-all-st{flex:none;font-size:10.5px;line-height:1;letter-spacing:.01em;white-space:nowrap;color:var(--dsw-alias-label-caption);font-variant-numeric:tabular-nums}
.dms-all-st[data-state=running],.dms-all-st[data-state=unread]{color:var(--dms-accent);font-weight:600}
.dms-all-st[data-state=awaiting]{color:color-mix(in srgb,var(--dms-warn) 68%,var(--dsw-alias-label-primary));font-weight:600}
.dms-all-st[data-state=error]{color:var(--dms-error);font-weight:600}
.dms-all-st[data-state=connecting]{color:var(--dsw-alias-label-secondary)}
.dms-all-st[data-state=idle],.dms-all-st[data-state=cold]{opacity:.7}
.dms-all-cur{flex:none;display:inline-flex;align-items:center;height:17px;padding:0 6px;border-radius:999px;background:color-mix(in srgb,var(--dms-accent) 12%,transparent);color:var(--dms-accent);font-size:10px;font-weight:600;line-height:1;letter-spacing:.02em;white-space:nowrap}
.dms-all-pin{flex:none;display:inline-grid;place-items:center;color:var(--dsw-alias-label-caption)}
.dms-all-time{flex:none;margin-left:auto;display:inline-flex;align-items:center;gap:3px;font:500 10.5px/1 var(--dms-mono);letter-spacing:.01em;color:var(--dsw-alias-label-caption);font-variant-numeric:tabular-nums;white-space:nowrap}
.dms-all-time svg{width:11px;height:11px;opacity:.8}
.dms-all-e{margin:2px 0 6px;padding:24px 14px;border-radius:12px;border:1px dashed color-mix(in srgb,var(--dsw-alias-label-primary) 16%,transparent);font-size:11.5px;line-height:1.55;text-align:center;color:var(--dsw-alias-label-caption)}
.dms-all .dms-stack-f{flex:none;justify-content:center;padding:8px 12px 9px;background:color-mix(in srgb,var(--dsw-alias-label-primary) 3%,transparent);box-shadow:inset 0 .5px 0 color-mix(in srgb,var(--dsw-alias-label-primary) 8%,transparent)}
.dms-all .dms-stack-hint{font-size:10.5px;letter-spacing:.02em;text-align:center}
.dms-note[data-below]{top:calc(100% + 50px)}
.dms-note-i{display:grid;place-items:center;color:var(--dms-accent)}
.dms-offer-seat{position:fixed;left:50%;bottom:28px;transform:translateX(-50%);z-index:2147483000;display:flex;justify-content:center;pointer-events:none}
.dms-offer-seat .dms-note{position:static;pointer-events:auto}
.dms-note-l{border:0;background:transparent;padding:4px 6px;border-radius:6px;color:var(--dms-accent);font:600 12px/1 inherit;cursor:pointer}
.dms-note-l:hover{background:var(--dsw-alias-interactive-bg-hover)}
`;

    // ------------------------------------------------------------------ plugin
    return {
      inject: ['slots', 'locale', 'sessions', 'uiWorkspace', 'layout'],
      apply(ctx) {
        ctx.effect(() => {
          const offs = [];
          for (const [tag, dict] of [['en', EN], ['zh', ZH], ['zh-CN', ZH]]) {
            try { const off = ctx.locale.register(NS, tag, dict); if (typeof off === 'function') offs.push(off); } catch (_) { /* tag not supported */ }
          }
          return () => { for (const off of offs) off(); };
        }, 'multi-session: locale');
        // shown as data-version on the strip: which build is actually live, instead of guessing from the shape
const BUILD = '0.9.20';
        const tRaw = ctx.locale.bind(NS);
        const t = (key) => {
          const s = tRaw(key);
          return (typeof s !== 'string' || s === key || s === `${NS}.${key}`) ? (EN[key] || key) : s;
        };
        const optional = (name) => { try { return ctx.get(name); } catch (_) { return undefined; } };

        const store = createStore();
        const warm = createCell(new Map()); // id -> 'pending' | 'ready'
        const sessions = ctx.sessions;
        const listSnap = () => { try { return sessions.list.getSnapshot(); } catch (_) { return null; } };
        const runtimeOf = () => {
          const sc = optional('shortcuts');
          if (sc && (sc.runtime === 'desktop' || sc.runtime === 'web')) return sc.runtime;
          return titlebarAvailable() ? 'desktop' : 'web';
        };

        // ---------------- browser tab icon: badge the page's own favicon with the current session's status
        // Static on purpose: browsers do not animate favicons reliably, and timers in background tabs are throttled.
        const tabSignal = createCell(null); // { state, accent, warn }: the most urgent status across this page's tab bar
        // The host never marks the session in the main view as "finished, unread" (you are looking at it).
        // But while this browser tab is in the background you are not, so remember runs that end unseen here
        // and show them as unread until the page is visible again.
        const unseenDone = createCell(new Set());
        ctx.effect(() => {
          if (typeof document.addEventListener !== 'function') return undefined;
          const onVis = () => { if (!document.hidden && unseenDone.get().size) unseenDone.set(new Set()); };
          document.addEventListener('visibilitychange', onVis);
          return () => document.removeEventListener('visibilitychange', onVis);
        }, 'multi-session: unseen completions');
        // Last status per tab, kept outside the tab bar so moving it (title bar <-> header) keeps run transitions.
        const lastStates = { map: new Map() };
        // Cross-page facts shared through localStorage: "unread" and "awaiting" are tracked per page by the host,
        // so a session read in one page, or waiting for an answer in another, would otherwise disagree here.
        const readShared = createCell(readReadMap());
        const pendingShared = createCell(readPendingMap());
        // Shared, non-reactive view facts: the states the bar rendered last (attention routing reads them), the
        // states the user has already looked at (so the bell can go quiet), plus two small cells for the undo
        // pill and the closed-tab stack.
        const stateFacts = { map: new Map(), seen: new Map() };
        const errors = createCell(new Map()); // id -> time its last run failed, cleared when its tab is opened
        const undoCell = createCell(null);    // { ids, at } — the batch the pill can bring back
        const stackCell = createCell(false);  // the closed-tab stack is open
      const allOpenCell = createCell(false); // the tab list (every workspace and its open tabs) is open
      const allQueryCell = createCell('');   // the tab list's filter text, kept while the panel is open
      const allDragCell = createCell(null);  // the tab list's current drag: workspace card or tab row
      const allSelCell = createCell(-1);     // the tab list row highlighted by hover or keyboard; -1 = none
      // workspace the user folded by hand in this opening; on every opening the current tab's workspace is
      // unfolded automatically so the current tab can be brought into view
      const allFoldDismissCell = createCell(null);
      const allMenuCell = createCell(null);  // the tab list's right-click menu: { kind: 'tab' | 'ws', id, x, y }
        const unreadSince = new Map(); // id -> when this page first showed it as unread
        ctx.effect(() => {
          if (!local) return undefined;
          const onStorage = (e) => {
            if (e.storageArea !== local) return;
            if (e.key === READ_KEY) readShared.set(readReadMap());
            else if (e.key === PENDING_KEY) pendingShared.set(readPendingMap());
          };
          window.addEventListener('storage', onStorage);
          // the owner of a pending entry may have closed without cleaning up; drop it once its heartbeat expires
          const timer = setInterval(() => {
            const next = readPendingMap();
            if (JSON.stringify(next) !== JSON.stringify(pendingShared.get())) pendingShared.set(next);
          }, ALIVE_BEAT_MS * 3);
          return () => {
            window.removeEventListener('storage', onStorage);
            clearInterval(timer);
            writePendingFacts([]);
          };
        }, 'multi-session: cross-page status');
        const noteRead = (id) => {
          if (!id) return;
          const now = Date.now();
          markRead(id, now);
          const cur = readShared.get();
          if ((cur[id] || 0) < now) readShared.set({ ...cur, [id]: now });
        };
        ctx.effect(() => {
          const head = document.head;
          if (!head || typeof head.querySelectorAll !== 'function' || typeof document.createElement !== 'function' || typeof MutationObserver !== 'function') return undefined;
          const MARK = 'data-dms-favicon';
          const BADGED = { running: 1, awaiting: 1, unread: 1, connecting: 1 };
          // The host ships one icon per colour scheme (light: dark whale, dark: light whale), each a <link media=…>.
          // Every link is badged from its own original image, so the browser keeps picking the right variant.
          const originals = new Map(); // host <link> -> its own href attribute
          const images = new Map(); // absolute src -> { img, ready }
          const badgedCache = new Map(); // `${sigKey}|${src}|${ready}` -> data URL
          let ownLink = null;
          let mo = null;
          const hostLinks = () => [...head.querySelectorAll('link[rel~="icon"]')].filter((l) => !l.hasAttribute(MARK));
          const absolute = (href) => { try { return new URL(href || '/favicon.ico', document.baseURI).href; } catch (_) { return href || ''; } };
          const settle = () => { if (mo) mo.takeRecords(); }; // drop the mutations we caused ourselves
          const restore = () => {
            for (const [l, href] of originals) { if (l.isConnected) { if (href == null) l.removeAttribute('href'); else l.setAttribute('href', href); } }
            originals.clear();
            if (ownLink) { ownLink.remove(); ownLink = null; }
            settle();
          };
          let render = () => {};
          const imageFor = (src) => {
            let e = images.get(src);
            if (e) return e;
            const im = new Image();
            e = { img: im, ready: false };
            images.set(src, e);
            im.onload = () => { e.ready = true; render(); };
            im.onerror = () => { e.ready = false; };
            im.src = src;
            return e;
          };
          const draw = (sig, base) => {
            const S = 64;
            const c = document.createElement('canvas'); c.width = S; c.height = S;
            const g = c.getContext && c.getContext('2d');
            if (!g) return null;
            let cx = 32; let cy = 32; let r = 26; // no usable app icon: the signal alone, full size
            const img = base && base.ready ? base.img : null;
            if (img) {
              try {
                g.drawImage(img, 0, 0, S, S);
                cx = 45; cy = 45; r = 18;
                // knock a clean gap into the app icon so the badge reads at 16px
                g.globalCompositeOperation = 'destination-out';
                g.beginPath(); g.arc(cx, cy, r + 4, 0, Math.PI * 2); g.fill();
                g.globalCompositeOperation = 'source-over';
              } catch (_) { g.clearRect(0, 0, S, S); cx = 32; cy = 32; r = 26; }
            }
            const fill = (color, fallback) => { g.fillStyle = fallback; if (color) g.fillStyle = color; }; // invalid colors are ignored
            const dot = (x, y, rad) => { g.beginPath(); g.arc(x, y, rad, 0, Math.PI * 2); g.fill(); };
            const bar = (x, y, w, hgt) => { g.beginPath(); if (g.roundRect) g.roundRect(x, y, w, hgt, w / 2); else g.rect(x, y, w, hgt); g.fill(); };
            if (sig.state === 'awaiting') {
              fill(sig.warn, '#e5a00d'); dot(cx, cy, r);
              g.fillStyle = '#fff';
              bar(cx - r * 0.14, cy - r * 0.6, r * 0.28, r * 0.72);
              dot(cx, cy + r * 0.45, r * 0.15);
            } else if (sig.state === 'unread') {
              fill(sig.accent, '#3a6df0'); dot(cx, cy, r);
            } else if (sig.state === 'running') {
              fill(sig.accent, '#3a6df0');
              const w = r * 0.42; const gap = r * 0.2; const base = cy + r * 0.85;
              [0.95, 1.7, 1.25].forEach((k, i) => bar(cx - w * 1.5 - gap + i * (w + gap), base - r * k, w, r * k));
            } else {
              g.fillStyle = '#8a8f99';
              for (const k of [-0.62, 0, 0.62]) dot(cx + r * k, cy, r * 0.24);
            }
            try { return c.toDataURL('image/png'); } catch (_) { return null; }
          };
          render = () => {
            const sig = tabSignal.get();
            if (!sig || !BADGED[sig.state] || runtimeOf() !== 'web') {
              if (originals.size || ownLink) restore();
              return;
            }
            const sigKey = `${sig.state}|${sig.accent}|${sig.warn}`;
            const badged = (src) => {
              const base = imageFor(src);
              const key = `${sigKey}|${src}|${base.ready}`;
              let url = badgedCache.get(key);
              if (url === undefined) {
                url = draw(sig, base);
                if (badgedCache.size > 48) badgedCache.clear();
                badgedCache.set(key, url);
              }
              return url;
            };
            const links = hostLinks();
            if (links.length) {
              if (ownLink) { ownLink.remove(); ownLink = null; }
              for (const l of links) { if (!originals.has(l)) originals.set(l, l.getAttribute('href')); }
              // Pick the variant for the current colour scheme ourselves and give every link that one result,
              // so it is right whether or not the browser honours media on icon links.
              const matches = (l) => { const m = l.getAttribute('media'); if (!m) return true; try { return window.matchMedia(m).matches; } catch (_) { return false; } };
              const chosen = links.find((l) => l.getAttribute('media') && matches(l)) || links.find(matches) || links[0];
              const url = badged(absolute(originals.get(chosen)));
              if (url) for (const l of links) { if (l.getAttribute('href') !== url) l.setAttribute('href', url); }
            } else {
              const url = badged(absolute('/favicon.ico'));
              if (url) {
                if (!ownLink) { ownLink = document.createElement('link'); ownLink.rel = 'icon'; ownLink.setAttribute(MARK, ''); head.appendChild(ownLink); }
                if (ownLink.getAttribute('href') !== url) ownLink.setAttribute('href', url);
              }
            }
            settle();
          };
          // the host may swap its own icon (theme, route); adopt it as the new base and badge it again
          mo = new MutationObserver((records) => {
            let touched = false;
            for (const rec of records) {
              const el = rec.target;
              if (rec.type === 'attributes' && originals.has(el)) { originals.set(el, el.getAttribute('href')); touched = true; }
              else if (rec.type === 'childList') touched = true;
            }
            if (touched) render();
          });
          mo.observe(head, { childList: true, subtree: true, attributes: true, attributeFilter: ['href', 'rel'] });
          const un = tabSignal.subscribe(render);
          const mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
          const onScheme = () => render();
          if (mq && mq.addEventListener) mq.addEventListener('change', onScheme);
          render();
          return () => { un(); if (mq && mq.removeEventListener) mq.removeEventListener('change', onScheme); mo.disconnect(); mo = null; restore(); };
        }, 'multi-session: browser tab icon');

        // ---------------- global stylesheet (once, removed on dispose)
        ctx.effect(() => {
          const el = document.createElement('style');
          el.setAttribute('data-dsh-multi-session', '');
          el.textContent = CSS;
          document.head.appendChild(el);
          return () => el.remove();
        }, 'multi-session: styles');

        // ---------------- title bar presence
        const titlebarCell = createCell(titlebarAvailable());
        ctx.effect(() => {
          const obs = new MutationObserver(() => titlebarCell.set(titlebarAvailable()));
          obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-windows-titlebar'] });
          titlebarCell.set(titlebarAvailable());
          return () => obs.disconnect();
        }, 'multi-session: title bar detection');

        const effectivePlacement = (st, hasTitlebar) => {
          if (!hasTitlebar) return 'below';
          return st.placement[runtimeOf()] || 'titlebar';
        };

        // ---------------- title bar height
        // The Desktop preload writes this variable as an inline style on <html> (and rewrites it
        // whenever it re-marks the document), so a stylesheet rule is not a reliable override.
        // Write our own inline value with !important priority and re-assert it when the
        // preload touches the style attribute again; restore the original value on dispose.
        const TB_VAR = '--dsh-windows-titlebar-height';
        const liveHeight = createCell(null); // transient value while dragging the grip
        const liveBar = createCell(null);    // same, for the bar below the conversation header
        const isFullscreen = () => {
          const v = document.documentElement.getAttribute('data-fullscreen');
          return v !== null && v !== 'false';
        };
        ctx.effect(() => {
          const root = document.documentElement;
          let applied = null;
          let writing = false;
          const wanted = () => {
            const st = store.get();
            if (!titlebarCell.get() || isFullscreen() || effectivePlacement(st, true) !== 'titlebar') return null;
            const hgt = liveHeight.get() != null ? liveHeight.get() : (st.titlebarHeight != null ? st.titlebarHeight : TB_DEFAULT);
            return `${clampTb(hgt)}px`;
          };
          const render = () => {
            const want = wanted();
            const cur = root.style.getPropertyValue(TB_VAR).trim();
            const prio = root.style.getPropertyPriority(TB_VAR);
            if (want === null) {
              if (applied !== null) {
                writing = true;
                root.style.setProperty(TB_VAR, '40px'); // the preload's own value
                writing = false;
                applied = null;
              }
              return;
            }
            if (cur === want && prio === 'important') { applied = want; return; }
            writing = true;
            root.style.setProperty(TB_VAR, want, 'important');
            writing = false;
            applied = want;
          };
          const mo = new MutationObserver(() => { if (!writing) render(); });
          mo.observe(root, { attributes: true, attributeFilter: ['style', 'data-fullscreen', 'data-windows-titlebar'] });
          render();
          const u1 = store.subscribe(render);
          const u2 = liveHeight.subscribe(render);
          const u3 = titlebarCell.subscribe(render);
          return () => {
            u1(); u2(); u3(); mo.disconnect();
            if (applied !== null && titlebarAvailable()) root.style.setProperty(TB_VAR, '40px');
          };
        }, 'multi-session: title bar height');

        // ---------------- bottom panel visibility
        ctx.effect(() => {
          const el = document.createElement('style');
          el.setAttribute('data-dsh-multi-session-dynamic', '');
          document.head.appendChild(el);
          let last = '';
          const render = () => {
            const css = store.get().bottomHidden ? '[data-shell-bottom]{display:none !important}' : '';
            if (css !== last) { last = css; el.textContent = css; }
          };
          render();
          const u = store.subscribe(render);
          return () => { u(); el.remove(); };
        }, 'multi-session: bottom panel');

        // ---------------- shared, cheap environment probes (one timer for the whole plugin)
        const rightbarCell = createCell(false);
        const bottomCell = createCell(false);
        const probe = () => {
          const rs = optional('sidebarRight');
          try { rightbarCell.set(!!(rs && rs.isExpanded())); } catch (_) { rightbarCell.set(false); }
          const row = document.querySelector('[data-shell-bottom]');
          bottomCell.set(!!(row && row.childElementCount > 0));
        };
        ctx.effect(() => {
          let timer = null;
          const start = () => { if (timer === null && document.visibilityState === 'visible') timer = setInterval(probe, 1000); };
          const stop = () => { if (timer !== null) { clearInterval(timer); timer = null; } };
          const onVis = () => { if (document.visibilityState === 'visible') { probe(); start(); } else stop(); };
          document.addEventListener('visibilitychange', onVis);
          const rs = optional('sidebarRight');
          let un = () => {};
          try { if (rs && rs.mounted && rs.mounted.subscribe) un = rs.mounted.subscribe(probe); } catch (_) { /* ignore */ }
          probe(); start();
          return () => { stop(); un(); document.removeEventListener('visibilitychange', onVis); };
        }, 'multi-session: environment probe');

        // ---------------- tab helpers
        const visibleTabs = (list, st) => {
          const s = st || store.get();
          return list && list.byId ? s.tabs.filter((id) => list.byId[id]) : [];
        };
        const pinnedCount = (st) => st.pinned.length;
        // The strip in visual order: pinned first, then one band per Workspace (in the order those Workspaces
        // first appear), and inside a band the tab's own order. Bands are derived, never stored, so a Session
        // can never sit in the wrong band; only which bands are collapsed is remembered.
        const layoutBands = (list, st) => {
          const s = st || store.get();
          const folded = new Set(s.groups.filter((g) => g.collapsed).map((g) => g.id));
          const base = visibleTabs(list, s).filter((id) => !folded.has(s.groupOf[id]));
          const wsv = wsView(list, s);
          const cur = currentOf(list);
          // grouping by workspace turned off: one unnamed container, in plain tab order
          if (s.wsBands === false) {
            return { bands: [{ key: '', meta: wsv.meta(''), ids: base, all: base, collapsed: false }], multi: false, wsv };
          }
          const bands = [];
          const by = new Map();
          for (const id of base) {
            const key = wsv.keyOf(id);
            if (!by.has(key)) { const band = { key, meta: wsv.meta(key), ids: [], collapsed: false }; by.set(key, band); bands.push(band); }
            by.get(key).ids.push(id);
          }
          // an explicit order (dragging workspaces in the tab list) wins; new workspaces fill in after, in strip order
          if (s.wsOrder && s.wsOrder.length) {
            const rank = new Map(s.wsOrder.map((k, i) => [k, i]));
            bands.sort((a, b) => (rank.has(a.key) ? rank.get(a.key) : 1e9) - (rank.has(b.key) ? rank.get(b.key) : 1e9));
          }
          // A lone Workspace is still named: the tag is how you know where you are, and hiding it for the
          // single-workspace case made the bar look different for no reason. Collapsing works the same way.
          const multi = bands.length > 0 && s.wsBands !== false;          for (const band of bands) {
            band.all = band.ids.slice();
            band.collapsed = multi && wsCollapsedOf(s, band.key);
            // a collapsed band keeps the tab you are looking at, so the current session is never hidden
            if (band.collapsed) band.ids = band.ids.filter((id) => id === cur);
          }
          // Two Workspaces can share a folder name (two clones of the same repo). Their colours are hashed
          // from the Workspace id, so they can collide: walk the bands in order and step a collision onto
          // the first free slot. Only the default moves — a colour the user picked is never overridden.
          const usedColors = new Set();
          for (const band of bands) {
            const own = s.wsColor && s.wsColor[band.key];
            if (own) { usedColors.add(band.meta.colorId); continue; }
            let pick = band.meta.colorId;
            if (usedColors.has(pick)) {
              const free = WS_COLORS.find((c) => !usedColors.has(c));
              if (free) { pick = free; band.meta = { ...band.meta, colorId: free, color: colorOf(free) }; }
            }
            usedColors.add(pick);
          }
          return { bands, multi, wsv };
        };
        // tabs on screen, in the order the strip draws them
        const shownTabs = (list, st) => {
          const { bands } = layoutBands(list, st);
          const out = [];
          for (const band of bands) out.push(...band.ids);
          return out;
        };
        const normalizeOrder = (s) => {
          const pinned = new Set(s.pinned);
          const tabs = [...s.tabs.filter((id) => pinned.has(id)), ...s.tabs.filter((id) => !pinned.has(id))];
          const groupOf = {};
          for (const id of tabs) if (!pinned.has(id) && s.groupOf && s.groupOf[id]) groupOf[id] = s.groupOf[id];
          return contiguous({ ...s, tabs, pinned: tabs.filter((id) => pinned.has(id)), groups: s.groups || [], groupOf });
        };
        const newGroupId = () => `g${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
        // the next colour not already used by a group (cycling when all are)
        const nextColor = (s) => {
          const used = s.groups.map((g) => g.color);
          return (GROUP_COLORS.find((c) => !used.includes(c.id)) || GROUP_COLORS[s.groups.length % GROUP_COLORS.length]).id;
        };
        // the [start, end] tab index range a group occupies
        const groupRange = (s, gid) => {
          let a = -1; let b = -1;
          s.tabs.forEach((id, i) => { if (s.groupOf[id] === gid) { if (a < 0) a = i; b = i; } });
          return [a, b];
        };

        const workspaceOf = (sessionId) => {
          const ws = optional('workspaces');
          try {
            const items = ws && ws.list && ws.list.getSnapshot().items;
            const hit = items && items.find((w) => w.sessionIds && w.sessionIds.includes(sessionId));
            if (hit) return hit.workspaceId;
          } catch (_) { /* fall through */ }
          return undefined;
        };

        const pendingGroupJoin = { gid: null, before: null, at: 0 };
        // A fork, or a batch restore, wants its new tab right next to the tab it came from.
        const pendingPlace = { after: null, at: 0 };
        const wsFsSep = /[\\/]+/;
        const baseName = (p) => { const parts = String(p || '').split(wsFsSep).filter(Boolean); return parts.length ? parts[parts.length - 1] : ''; };
        const wsHash = (s) => { let n = 2166136261; for (let i = 0; i < s.length; i++) { n ^= s.charCodeAt(i); n = Math.imul(n, 16777619) >>> 0; } return n; };
        // Workspace colours stay out of the semantic end of the palette: amber means "waiting for you"
        // and red means "failed", so a band never borrows their hue. A user can still pick any colour.
        // Six slots, so two Workspaces that share a folder name still end up visibly different.
        const WS_COLORS = ['blue', 'teal', 'violet', 'green', 'rose', 'slate'];
        // One place decides how a Session is attributed to a Workspace and how that Workspace is drawn:
        // the Workspace catalog first, the Session's own cwd second, a neutral bucket last.
        const wsView = (list, st) => {
          let index = new Map();
          try {
            const ws = optional('workspaces');
            const items = (ws && ws.list && ws.list.getSnapshot().items) || [];
            for (const item of items) if (item && typeof item.workspaceId === 'string') index.set(item.workspaceId, item);
          } catch (_) { /* the catalog is optional */ }
          const keyOf = (id) => {
            for (const [wid, item] of index) if (item.sessionIds && item.sessionIds.indexOf(id) >= 0) return `w:${wid}`;
            const summary = list && list.byId ? list.byId[id] : undefined;
            if (summary && summary.cwd) return `c:${summary.cwd}`;
            return '';
          };
          const meta = (key) => {
            const pick = (st && st.wsColor && st.wsColor[key]) || WS_COLORS[wsHash(key || '-') % WS_COLORS.length];
            if (!key) return { title: t('wsOther'), color: colorOf('slate'), colorId: 'slate' };
            if (key.slice(0, 2) === 'w:') {
              const item = index.get(key.slice(2));
              const path = item ? item.path : '';
              return { title: (item && item.title) || baseName(path) || t('wsOther'), color: colorOf(pick), colorId: pick, path };
            }
            const path = key.slice(2);
            return { title: baseName(path) || path, color: colorOf(pick), colorId: pick, path };
          };
          return { keyOf, meta, index };
        };
        const wsCollapsedOf = (st, key) => !!(st && st.wsCollapsed && st.wsCollapsed[key]);
        // what "needs you" means, strongest first: an approval or question, a failed run, then an unread finish
        const ATTENTION_RANK = { awaiting: 3, error: 2, unread: 1 };
        store.subscribe(() => {
          if (!pendingGroupJoin.gid) return;
          const s = store.get();
          if (Date.now() - pendingGroupJoin.at > 20000) { pendingGroupJoin.gid = null; return; }
          const fresh = s.tabs.find((id) => !pendingGroupJoin.before.has(id));
          if (!fresh) return;
          const gid = pendingGroupJoin.gid;
          pendingGroupJoin.gid = null;
          if (s.groups.some((g) => g.id === gid)) queueMicrotask(() => actions.dropToGroup(fresh, gid));
        });

        // Open a fresh Session after the last tab closed, so the main view leaves the Session that was closed.
        // `startSession` abandons the switch when a later navigation supersedes it and only logs the failure,
        // which is how a closed tab's Session could stay on screen; connecting first and then opening cannot be
        // superseded, because openSession replaces the main view under the owner's own signal.
        const openReplacement = (closedId) => {
          const ws = workspaceOf(closedId);
          const api = ctx.uiWorkspace;
          if (ws && api && typeof api.connectWorkspace === 'function' && typeof api.openSession === 'function') {
            let done = false;
            const fallback = () => {
              if (done) return;
              done = true;
              actions.newSession(closedId);
            };
            Promise.resolve(api.connectWorkspace(ws)).then((id) => {
              if (done) return;
              if (!id) { fallback(); return; }
              done = true;
              api.openSession(id);
            }, fallback);
            return;
          }
          actions.newSession(closedId);
        };

        // ---------------- actions
        const actions = {
          current: () => currentOf(listSnap()),
          activate(id) {
            try {
              const panel = ctx.layout.panelInfo && ctx.layout.panelInfo.getSnapshot();
              if (panel && panel.activePanelId !== null) ctx.layout.selectPanel(null);
            } catch (_) { /* layout optional */ }
            // looking at a tab is answering its call for attention: remember what it was, so the bell stops
            // counting this exact state (a later change to its state counts again)
            const called = stateFacts.map.get(id);
            if (called && ATTENTION_RANK[called] > 0) stateFacts.seen.set(id, called);
            // opening a tab acknowledges its failure, and unfolds the band it lives in
            const bad = errors.get();
            if (bad.has(id)) { const m = new Map(bad); m.delete(id); errors.set(m); }
            const st = store.get();
            const key = wsView(listSnap(), st).keyOf(id);
            if (key && wsCollapsedOf(st, key)) actions.setWsCollapsed(key, false);
            if (actions.current() === id) return;
            // the view is about to be replaced: note where it was being read while its DOM is still there
            rememberChat(actions.current());
            ctx.uiWorkspace.openSession(id);
          },
          newSession(fromId) {
            const base = fromId || actions.current();
            const ws = base ? workspaceOf(base) : undefined;
            try { ctx.layout.selectPanel(null); } catch (_) { /* ignore */ }
            rememberChat(actions.current());
            ctx.uiWorkspace.startSession(ws);
          },
          close(ids) {
            const list = listSnap();
            const cur = currentOf(list);
            const s0 = store.get();
            const closing = new Set(ids.filter((id) => s0.tabs.includes(id)));
            if (!closing.size) return;
            let fallback;
            if (cur && closing.has(cur)) {
              // go back to the most recently activated tab that survives
              const pool = visibleTabs(list, s0).filter((id) => !closing.has(id));
              let best = -1;
              for (const id of pool) {
                const at = s0.seen[id] || 0;
                if (at > best) { best = at; fallback = id; }
              }
              // The last tab is an empty New Session: DSH's New Session would open this very blank again,
              // so the tab would vanish while its view stays. Keep it, like closing a browser's last blank tab.
              const summary = list && list.byId && list.byId[cur];
              if (!fallback && summary && summary.blank) {
                closing.delete(cur);
                if (!closing.size) return;
              }
            }
            const now = Date.now();
            const wsv = wsView(list, s0);
            const records = [...closing].map((id) => {
              const key = wsv.keyOf(id);
              return { id, title: titleOf(list && list.byId && list.byId[id], t), index: s0.tabs.indexOf(id), at: now, pinned: s0.pinned.includes(id), group: s0.groupOf[id] || undefined, ws: key || undefined, wsTitle: key ? wsv.meta(key).title : undefined };
            });
            store.set((s) => {
              const seen = { ...s.seen };
              for (const id of closing) delete seen[id];
              const closed = [...records.reverse(), ...s.closed.filter((c) => !closing.has(c.id))].slice(0, MAX_CLOSED);
              const groupOf = { ...s.groupOf };
              for (const id of closing) delete groupOf[id];
              return normalizeOrder({ ...s, tabs: s.tabs.filter((id) => !closing.has(id)), pinned: s.pinned.filter((id) => !closing.has(id)), seen, closed, groupOf });
            });
            // the pill that offers the batch back, like a browser's "tab closed — undo"
            undoCell.set({ ids: [...closing], at: now });
            if (cur && closing.has(cur)) {
              if (fallback) actions.activate(fallback);
              else {
                // The tab stays closed: open a fresh Session so the main view leaves this one.
                openReplacement(cur);
              }
            }
          },
          closeOthers(id) { const s = store.get(); actions.close(s.tabs.filter((x) => x !== id && !s.pinned.includes(x))); },
          closeRight(id) { const s = store.get(); actions.close(s.tabs.slice(s.tabs.indexOf(id) + 1).filter((x) => !s.pinned.includes(x))); },
          reopen(targetId, opts) {
            const list = listSnap();
            const s0 = store.get();
            const pool = targetId ? s0.closed.filter((c) => c.id === targetId) : s0.closed;
            const rec = pool.find((c) => list && list.byId && list.byId[c.id]);
            if (!rec) {
              if (pool.length) store.set((s) => ({ ...s, closed: s.closed.filter((c) => !pool.includes(c)) }));
              return false;
            }
            const skipped = new Set();
            for (const c of pool) { if (c === rec) break; skipped.add(c); }
            store.set((s) => {
              const tabs = s.tabs.filter((x) => x !== rec.id);
              tabs.splice(Math.min(rec.index, tabs.length), 0, rec.id);
              const pinned = rec.pinned ? [...s.pinned, rec.id] : s.pinned;
              const groupOf = { ...s.groupOf };
              if (!rec.pinned && rec.group && s.groups.some((g) => g.id === rec.group)) groupOf[rec.id] = rec.group;
              return normalizeOrder({ ...s, tabs, pinned, groupOf, seen: { ...s.seen, [rec.id]: Date.now() }, closed: s.closed.filter((c) => c.id !== rec.id && !skipped.has(c)) });
            });
            // a background restore puts the tab back without moving the main view
            if (!(opts && opts.background)) actions.activate(rec.id);
            return true;
          },
          /** Undo the last close: bring back every tab of that batch; the first one in front. */
          undoClose() {
            const batch = undoCell.get();
            undoCell.set(null);
            if (!batch || !batch.ids.length) return actions.reopen();
            const order = [...batch.ids];
            let any = false;
            for (let i = order.length - 1; i >= 0; i--) any = actions.reopen(order[i], { background: i > 0 }) || any;
            return any;
          },
          forgetClosed(id) { store.set((s) => ({ ...s, closed: s.closed.filter((c) => c.id !== id) })); },
          openStack() { snapOpen.set(false); allOpenCell.set(false); allDragCell.set(null); stackCell.set(true); },
          closeStack() { stackCell.set(false); },
          clearClosed() { store.set((s) => ({ ...s, closed: [] })); },
          reorder(id, toIndex) {
            store.set((s) => {
              const from = s.tabs.indexOf(id);
              if (from < 0) return s;
              const pc = pinnedCount(s);
              const isPinned = s.pinned.includes(id);
              // pinned tabs stay among the pinned; a grouped tab stays in its group
              let lo = isPinned ? 0 : pc;
              let hi = isPinned ? pc - 1 : s.tabs.length - 1;
              const g = !isPinned && s.groupOf[id];
              if (g) [lo, hi] = groupRange(s, g);
              const to = Math.max(lo, Math.min(hi, toIndex));
              if (to === from) return s;
              const tabs = move(s.tabs, from, to);
              return { ...s, tabs, pinned: tabs.filter((x) => s.pinned.includes(x)) };
            });
          },
          /** Drag and drop: put `id` before / after `target`, joining the
           * target's group (or leaving any group when the target has none).
           * With `merge`, dropping on the middle of an ungrouped tab makes a
           * new group of the two. */
          dropTo(id, target, side, merge) {
            store.set((s) => {
              if (id === target || !s.tabs.includes(id) || !s.tabs.includes(target)) return s;
              if (s.pinned.includes(id) !== s.pinned.includes(target)) return s;
              if (s.pinned.includes(id)) {
                const tabs = s.tabs.filter((x) => x !== id);
                tabs.splice(tabs.indexOf(target) + (side === 'after' ? 1 : 0), 0, id);
                return normalizeOrder({ ...s, tabs, pinned: tabs.filter((x) => s.pinned.includes(x)) });
              }
              const groupOf = { ...s.groupOf };
              let groups = s.groups;
              const tg = s.groupOf[target];
              if (merge && !tg) {
                const gid = newGroupId();
                groups = [...groups, { id: gid, name: '', color: nextColor(s), collapsed: false }];
                groupOf[target] = gid; groupOf[id] = gid;
              } else if (tg) groupOf[id] = tg;
              else delete groupOf[id];
              const tabs = s.tabs.filter((x) => x !== id);
              tabs.splice(tabs.indexOf(target) + (side === 'after' ? 1 : 0), 0, id);
              return normalizeOrder({ ...s, tabs, groups, groupOf });
            });
          },
          /** Drop onto a group's chip: join that group at its end. */
          dropToGroup(id, gid) {
            store.set((s) => {
              if (!s.tabs.includes(id) || s.pinned.includes(id) || !s.groups.some((g) => g.id === gid)) return s;
              const groupOf = { ...s.groupOf, [id]: gid };
              const [, b] = groupRange(s, gid);
              const tabs = s.tabs.filter((x) => x !== id);
              tabs.splice(Math.min(tabs.length, b + (s.tabs.indexOf(id) < b ? 0 : 1)), 0, id);
              const groups = s.groups.map((g) => (g.id === gid ? { ...g, collapsed: false } : g));
              return normalizeOrder({ ...s, tabs, groups, groupOf });
            });
          },
          /** Drop just before a group, outside it. */
          dropBeforeGroup(id, gid) {
            store.set((s) => {
              if (!s.tabs.includes(id) || s.pinned.includes(id)) return s;
              const groupOf = { ...s.groupOf };
              delete groupOf[id];
              const tabs = s.tabs.filter((x) => x !== id);
              const first = tabs.findIndex((x) => s.groupOf[x] === gid);
              tabs.splice(first < 0 ? tabs.length : first, 0, id);
              return normalizeOrder({ ...s, tabs, groupOf });
            });
          },
          /** Drop on the empty end of the strip: last, in no group. */
          dropToEnd(id) {
            store.set((s) => {
              if (!s.tabs.includes(id)) return s;
              const groupOf = { ...s.groupOf };
              delete groupOf[id];
              const pinned = s.pinned.filter((x) => x !== id);
              return normalizeOrder({ ...s, tabs: [...s.tabs.filter((x) => x !== id), id], pinned, groupOf });
            });
          },
          /** Move a whole group before / after the unit (a loose tab or a group) holding `target`. */
          groupMoveTo(gid, target, side) {
            store.set((s) => {
              if (s.pinned.includes(target) || s.groupOf[target] === gid) return s;
              const mine = s.tabs.filter((x) => s.groupOf[x] === gid);
              if (!mine.length) return s;
              const rest = s.tabs.filter((x) => s.groupOf[x] !== gid);
              const tg = s.groupOf[target];
              const unit = tg ? rest.filter((x) => s.groupOf[x] === tg) : [target];
              const at = side === 'after' ? rest.indexOf(unit[unit.length - 1]) + 1 : rest.indexOf(unit[0]);
              rest.splice(at, 0, ...mine);
              return normalizeOrder({ ...s, tabs: rest });
            });
          },
          // ---- groups
          groupNew(ids) {
            let gid = null;
            store.set((s) => {
              const pick = ids.filter((id) => s.tabs.includes(id) && !s.pinned.includes(id));
              if (!pick.length) return s;
              gid = newGroupId();
              const groupOf = { ...s.groupOf };
              // the new group sits where the first chosen tab was
              const first = s.tabs.find((x) => pick.includes(x));
              for (const id of pick) groupOf[id] = gid;
              const rest = s.tabs.filter((x) => !pick.includes(x));
              const at = Math.max(0, s.tabs.indexOf(first) - s.tabs.slice(0, s.tabs.indexOf(first)).filter((x) => pick.includes(x)).length);
              rest.splice(at, 0, ...s.tabs.filter((x) => pick.includes(x)));
              return normalizeOrder({ ...s, tabs: rest, groups: [...s.groups, { id: gid, name: '', color: nextColor(s), collapsed: false }], groupOf });
            });
            return gid;
          },
          groupAdd(id, gid) { actions.dropToGroup(id, gid); },
          groupRemove(id) {
            store.set((s) => {
              const g = s.groupOf[id];
              if (!g) return s;
              const groupOf = { ...s.groupOf };
              delete groupOf[id];
              // the tab lands right after its former group
              const [, b] = groupRange(s, g);
              const tabs = s.tabs.filter((x) => x !== id);
              tabs.splice(Math.min(tabs.length, b), 0, id);
              return normalizeOrder({ ...s, tabs, groupOf });
            });
          },
          ungroup(gid) {
            store.set((s) => {
              const groupOf = {};
              for (const [k, v] of Object.entries(s.groupOf)) if (v !== gid) groupOf[k] = v;
              return normalizeOrder({ ...s, groupOf, groups: s.groups.filter((g) => g.id !== gid) });
            });
          },
          groupSet(gid, patch) {
            store.set((s) => (s.groups.some((g) => g.id === gid)
              ? { ...s, groups: s.groups.map((g) => (g.id === gid ? { ...g, ...patch, name: patch.name != null ? String(patch.name).trim().slice(0, 40) : g.name } : g)) }
              : s));
          },
          groupToggle(gid) {
            const g = store.get().groups.find((x) => x.id === gid);
            if (!g) return;
            const collapsing = !g.collapsed;
            actions.groupSet(gid, { collapsed: collapsing });
            // collapsing the group that holds the current tab moves to the nearest tab outside it
            const cur = actions.current();
            const s = store.get();
            if (collapsing && cur && s.groupOf[cur] === gid) {
              const vis = visibleTabs(listSnap(), s).filter((id) => s.groupOf[id] !== gid && !(s.groups.find((x) => x.id === s.groupOf[id]) || {}).collapsed);
              const i = s.tabs.indexOf(cur);
              const next = vis.find((id) => s.tabs.indexOf(id) > i) || vis[vis.length - 1];
              if (next) actions.activate(next);
            }
          },
          groupClose(gid) { const s = store.get(); actions.close(s.tabs.filter((id) => s.groupOf[id] === gid)); },
          closeGroupOthers(id) {
            const s = store.get();
            const gid = s.groupOf[id];
            if (!gid) return;
            actions.close(s.tabs.filter((x) => x !== id && s.groupOf[x] === gid && !s.pinned.includes(x)));
          },
          // ---- workspace bands
          setWsCollapsed(key, v) {
            if (!key) return;
            store.set((s) => {
              const wsCollapsed = { ...s.wsCollapsed };
              if (v) wsCollapsed[key] = true; else delete wsCollapsed[key];
              return { ...s, wsCollapsed };
            });
          },
          wsSet(key, patch) {
            if (!key || !patch) return;
            store.set((s) => {
              const next = { ...s };
              if (patch.color) next.wsColor = { ...s.wsColor, [key]: patch.color };
              if ('collapsed' in patch) {
                const wsCollapsed = { ...s.wsCollapsed };
                if (patch.collapsed) wsCollapsed[key] = true; else delete wsCollapsed[key];
                next.wsCollapsed = wsCollapsed;
              }
              return next;
            });
          },
          setWsBands(v) { store.set((s) => ({ ...s, wsBands: !!v })); },
          setAllWsCollapsed(key, v) {
            if (typeof key !== 'string') return;
            store.set((s) => {
              const allCollapsed = { ...(s.allCollapsed || {}) };
              if (v) allCollapsed[key] = true; else delete allCollapsed[key];
              return { ...s, allCollapsed };
            });
          },
          setWsOrder(order) {
            const clean = cleanWsOrder(order);
            store.set((s) => (JSON.stringify(s.wsOrder || []) === JSON.stringify(clean) ? s : { ...s, wsOrder: clean }));
          },
          newSessionIn(key) {
            try { ctx.layout.selectPanel(null); } catch (_) { /* ignore */ }
            const wsId = key && key.slice(0, 2) === 'w:' ? key.slice(2) : undefined;
            if (wsId) { rememberChat(actions.current()); ctx.uiWorkspace.startSession(wsId); return; }
            const list = listSnap();
            const s = store.get();
            const wsv = wsView(list, s);
            actions.newSession(s.tabs.find((id) => wsv.keyOf(id) === key));
          },
          closeWs(key) {
            const s = store.get();
            const wsv = wsView(listSnap(), s);
            actions.close(s.tabs.filter((id) => wsv.keyOf(id) === key));
          },
          /** Jump to the next (or previous) tab that needs an answer, an approval, or a look. */
          attention(dir) {
            const list = listSnap();
            const st = store.get();
            const order = shownTabs(list, st);
            const pool = order.filter((id) => {
              const s = stateFacts.map.get(id);
              return ATTENTION_RANK[s] > 0 && stateFacts.seen.get(id) !== s;
            });
            if (!pool.length) return false;
            const cur = actions.current();
            const i = pool.indexOf(cur);
            let next;
            if (i >= 0) next = pool[(i + dir + pool.length) % pool.length];
            else {
              const at = order.indexOf(cur);
              next = dir > 0
                ? (pool.find((id) => order.indexOf(id) > at) || pool[0])
                : ([...pool].reverse().find((id) => order.indexOf(id) < at) || pool[pool.length - 1]);
            }
            if (next) actions.activate(next);
            return !!next;
          },
          /** Fork the conversation behind a tab; the copy lands right next to it. */
          async fork(id) {
            const api = ctx.uiWorkspace;
            if (!api || typeof api.forkSession !== 'function') return false;
            pendingPlace.after = id;
            pendingPlace.at = Date.now();
            try { await api.forkSession(id); return true; } catch (_) { pendingPlace.after = null; return false; }
          },
          groupShift(gid, delta) {
            store.set((s) => {
              const [a, b] = groupRange(s, gid);
              if (a < 0) return s;
              const pc = pinnedCount(s);
              // the neighbouring unit: a whole group or a single loose tab
              const ni = delta < 0 ? a - 1 : b + 1;
              if (ni < pc || ni >= s.tabs.length) return s;
              const ng = s.groupOf[s.tabs[ni]];
              const [na, nb] = ng ? groupRange(s, ng) : [ni, ni];
              const mine = s.tabs.slice(a, b + 1);
              const theirs = s.tabs.slice(na, nb + 1);
              const before = s.tabs.slice(0, Math.min(a, na));
              const after = s.tabs.slice(Math.max(b, nb) + 1);
              const tabs = delta < 0 ? [...before, ...mine, ...theirs, ...after] : [...before, ...theirs, ...mine, ...after];
              return { ...s, tabs };
            });
          },
          async groupNewTab(gid) {
            // a new session started from the group's last tab joins the group once it appears
            const s = store.get();
            const members = s.tabs.filter((id) => s.groupOf[id] === gid);
            pendingGroupJoin.gid = gid; pendingGroupJoin.before = new Set(s.tabs); pendingGroupJoin.at = Date.now();
            actions.newSession(members[members.length - 1]);
          },
          // move by one visible neighbour (hidden tabs of offline workspaces are skipped)
          shiftTab(id, delta) {
            const list = listSnap();
            const s = store.get();
            const vis = visibleTabs(list, s);
            const i = vis.indexOf(id);
            const neighbour = vis[i + delta];
            if (i < 0 || !neighbour) return;
            if (s.pinned.includes(id) !== s.pinned.includes(neighbour)) return;
            const g = s.groupOf[id]; const ng = s.groupOf[neighbour];
            if (g && ng !== g) { actions.groupRemove(id); if (delta < 0) { const s2 = store.get(); const [a] = groupRange(s2, g); actions.reorder(id, a); } return; }
            if (!g && ng) { actions.dropTo(id, neighbour, delta < 0 ? 'after' : 'before', false); return; }
            actions.reorder(id, s.tabs.indexOf(neighbour));
          },
          togglePin(id) {
            store.set((s) => {
              if (!s.tabs.includes(id)) return s;
              const isPinned = s.pinned.includes(id);
              const rest = s.tabs.filter((x) => x !== id);
              const pinned = isPinned ? s.pinned.filter((x) => x !== id) : [...s.pinned, id];
              const pc = pinned.length;
              // pinning appends to the pinned group; unpinning puts the tab right after it
              rest.splice(isPinned ? pc : pc - 1, 0, id);
              const groupOf = { ...s.groupOf };
              delete groupOf[id];
              return normalizeOrder({ ...s, tabs: rest, pinned, groupOf });
            });
          },
          step(delta) {
            const vis = shownTabs(listSnap());
            if (!vis.length) return;
            const i = vis.indexOf(actions.current());
            actions.activate(vis[((i < 0 ? 0 : i + delta) % vis.length + vis.length) % vis.length]);
          },
          jump(n) {
            const vis = shownTabs(listSnap());
            const id = n >= 9 ? vis[vis.length - 1] : vis[n - 1];
            if (id) actions.activate(id);
          },
          async rename(id, title) {
            const value = title.trim();
            if (!value) return { ok: true };
            const result = await sessions.using(id, { source: 'workspaceOperation' }, (reference) => reference.binding.session.rename(value));
            if (result && result.ok === false) return { ok: false, error: result.error };
            return { ok: true };
          },
          setPlacement(p) { const r = runtimeOf(); store.set((s) => ({ ...s, placement: { ...s.placement, [r]: p } })); },
          setLayout(v) { store.set((s) => ({ ...s, layout: v === 'stacked' ? 'stacked' : 'top' })); },
          setTitlebarHeight(v) { store.set((s) => ({ ...s, titlebarHeight: v == null ? null : clampTb(v) })); },
          setBarHeight(v) { store.set((s) => ({ ...s, barHeight: v == null ? null : clampBar(v) })); },
          setSnapHeight(v) { store.set((s) => ({ ...s, snapHeight: v == null ? null : clampSnapH(v) })); },
          setOverflow(v) { store.set((s) => ({ ...s, overflow: v === 'shrink' ? 'shrink' : 'scroll' })); },
          toggleBottom() { store.set((s) => ({ ...s, bottomHidden: !s.bottomHidden })); },
          toggleRightbar() {
            const rs = optional('sidebarRight');
            if (!rs) return;
            try { rs.toggleExpanded(); } catch (_) { /* ignore */ }
            probe();
          },
        };

        // ---------------- tab snapshots: the whole strip (every Workspace, order, pins, groups) saved as versions
        // Automatic ones record each page's strip as it changes: every change to the strip (a tab opened,
        // closed, moved, pinned or grouped) adds a version, and the same strip with only a new title or another
        // current tab refreshes the newest one, so a timeline survives a browser crash or a shutdown that never
        // ran pagehide. Everything lives in localStorage, shared by every page of this browser profile.
        const loadedSnaps = readSnaps();
        // an older profile may still hold more automatic versions than are kept now: fold it down on load
        if (local) {
          const rawSnaps = readJson(local, SNAPS_KEY);
          if (rawSnaps && Array.isArray(rawSnaps.auto) && rawSnaps.auto.length > MAX_AUTO) writeSnaps(loadedSnaps);
        }
        const snapCell = createCell(loadedSnaps);
        const snapOpen = createCell(false);   // the snapshot panel is open
        const snapSel = createCell(-1);       // the version shown unfolded in the panel; -1 = every version folded
        const snapNote = createCell(null);    // { kind: 'restored' | 'saved' | 'offer' | 'empty', ... } — the corner pill
        const snapUndo = { backup: null };
        const snapTitleOf = (id, list) => {
          const summary = list && list.byId ? list.byId[id] : undefined;
          if (summary) return titleOf(summary, t);
          const all = snapCell.get();
          for (const sn of [...all.saved, ...all.auto]) { const hit = sn.tabs.find((x) => x.id === id && x.title); if (hit) return hit.title; }
          return '';
        };
        /** The strip as it is now, or null when there is nothing worth keeping (no tabs, one blank draft). */
        const captureSnap = (kind, reason) => {
          const s = store.get();
          const list = listSnap();
          if (!s.tabs.length) return null;
          if (s.tabs.length === 1) {
            const only = list && list.byId ? list.byId[s.tabs[0]] : undefined;
            if (!only || only.blank) return null;
          }
          const wsv = wsView(list, s);
          const tabs = s.tabs.map((id) => {
            const key = wsv.keyOf(id);
            const prior = (() => { for (const sn of [...snapCell.get().saved, ...snapCell.get().auto]) { const x = sn.tabs.find((y) => y.id === id); if (x) return x; } return null; })();
            const known = list && list.byId && list.byId[id];
            const meta = key ? wsv.meta(key) : null;
            return {
              id,
              title: snapTitleOf(id, list),
              ws: known ? key : (prior ? prior.ws : key),
              wsTitle: known ? (meta ? meta.title : '') : (prior ? prior.wsTitle : (meta ? meta.title : '')),
              wsColor: known ? (meta ? meta.colorId : '') : (prior ? prior.wsColor : (meta ? meta.colorId : '')),
            };
          });
          const now = Date.now();
          return sanitizeSnap({
            id: `s${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`, kind, reason, at: now, from: now, page: PAGE_ID,
            tabs, pinned: s.pinned, groups: s.groups, groupOf: s.groupOf, current: currentOf(list) || s.current,
            wsOrder: s.wsOrder || [],
          });
        };
        const commitSnaps = (next) => {
          const clean = sanitizeSnaps(next);
          writeSnaps(clean);
          snapCell.set(clean);
          return clean;
        };
        // Every change to the strip (a tab opened, closed, moved, pinned or grouped) records a version. The same
        // strip with only a new title or another current tab just refreshes the newest entry in place.
        let lastAutoSig = '';
        const autoSave = (reason) => {
          if (!local) return;
          const snap = captureSnap('auto', reason);
          if (!snap) return;
          const quick = `${reason === 'close' ? 'c' : ''}${snapSig(snap)}#${snap.current || ''}#${snap.tabs.map((x) => x.title).join('\u0001')}`;
          if (quick === lastAutoSig) return;
          lastAutoSig = quick;
          const all = readSnaps();
          const auto = all.auto.slice();
          const sig = snapSig(snap);
          const now = snap.at;
          const top = auto[0];
          if (top && snapSig(top) === sig) {
            // same strip: refresh titles and the current tab in place; a page closing confirms it as of now
            auto[0] = { ...top, tabs: snap.tabs, current: snap.current, ...(reason === 'close' ? { at: now, reason: 'close', page: PAGE_ID } : {}) };
          } else {
            auto.unshift(snap);
          }
          auto.sort((a, b) => b.at - a.at);
          commitSnaps({ saved: all.saved, auto: auto.slice(0, MAX_AUTO) });
        };
        const findSnap = (id) => {
          const all = snapCell.get();
          return all.saved.find((x) => x.id === id) || all.auto.find((x) => x.id === id) || null;
        };
        const snapStamp = (at) => {
          const d = new Date(at);
          const zh = t('groupUnnamed') === ZH.groupUnnamed;
          const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
          const day = new Date(); day.setHours(0, 0, 0, 0);
          if (at >= day.getTime()) return `${t('snapToday')} ${hm}`;
          if (at >= day.getTime() - 86400000) return `${t('snapYesterday')} ${hm}`;
          return zh ? `${d.getMonth() + 1}月${d.getDate()}日 ${hm}` : `${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} ${hm}`;
        };
        const snapActions = {
          open() { stackCell.set(false); allOpenCell.set(false); snapSel.set(-1); snapOpen.set(true); },
          close() { snapOpen.set(false); },
          toggle() { if (snapOpen.get()) snapOpen.set(false); else snapActions.open(); },
          /** Save without opening the panel (menu, Alt+Shift+S): the corner pill confirms it. */
          quickSave() {
            const id = snapActions.save();
            const sn = id ? findSnap(id) : null;
            if (sn) snapNote.set({ kind: 'saved', name: sn.name, at: Date.now() });
          },
          /** Save the strip as a named snapshot; returns its id (the panel then offers to rename it). */
          save(name) {
            const snap = captureSnap('saved', 'manual');
            if (!snap) { snapNote.set({ kind: 'empty', at: Date.now() }); return null; }
            snap.name = String(name || '').trim().slice(0, 60) || snapStamp(snap.at);
            const all = readSnaps();
            commitSnaps({ saved: [snap, ...all.saved].slice(0, MAX_SAVED), auto: all.auto });
            return snap.id;
          },
          rename(id, name) {
            const value = String(name || '').trim().slice(0, 60);
            if (!value) return;
            const all = readSnaps();
            commitSnaps({ ...all, saved: all.saved.map((x) => (x.id === id ? { ...x, name: value } : x)) });
          },
          remove(id) {
            const all = readSnaps();
            commitSnaps({ saved: all.saved.filter((x) => x.id !== id), auto: all.auto.filter((x) => x.id !== id) });
          },
          /** Keep an automatic snapshot for good: it becomes a saved one, named after its time. */
          keep(id) {
            const all = readSnaps();
            const hit = all.auto.find((x) => x.id === id);
            if (!hit) return null;
            const kept = { ...hit, kind: 'saved', reason: 'manual', name: snapStamp(hit.at) };
            commitSnaps({ saved: [kept, ...all.saved].slice(0, MAX_SAVED), auto: all.auto.filter((x) => x.id !== id) });
            return id;
          },
          /**
           * Bring a snapshot back. `replace` swaps the whole strip (the strip before it is kept as an automatic
           * "before restoring" entry, and the corner pill can undo); `append` adds the tabs that are not open yet.
           */
          restore(id, mode, opts) {
            const snap = findSnap(id);
            if (!snap) return false;
            const list = listSnap();
            // no catalog yet (a fresh page that has not opened a session): keep every saved id; the strip shows
            // the ones that still exist once the catalog arrives
            const known = (list && list.byId && Object.keys(list.byId).length) ? (x) => !!list.byId[x] : () => true;
            const avail = known;
            const ids = snap.tabs.map((x) => x.id).filter((x) => avail(x));
            if (!ids.length) { snapNote.set({ kind: 'gone', at: Date.now() }); return false; }
            snapOpen.set(false);
            if (mode === 'append') {
              store.set((s) => {
                const have = new Set(s.tabs);
                const fresh = ids.filter((x) => !have.has(x) && avail(x));
                if (!fresh.length) return s;
                const remap = {};
                const groups = s.groups.slice();
                for (const g of snap.groups) if (fresh.some((x) => snap.groupOf[x] === g.id)) { remap[g.id] = newGroupId(); groups.push({ ...g, id: remap[g.id] }); }
                const groupOf = { ...s.groupOf };
                for (const x of fresh) if (snap.groupOf[x] && remap[snap.groupOf[x]]) groupOf[x] = remap[snap.groupOf[x]];
                const pinned = [...s.pinned, ...fresh.filter((x) => snap.pinned.includes(x))];
                const tabs = [...s.tabs, ...fresh].slice(0, MAX_TABS);
                return normalizeOrder({ ...s, tabs, pinned: pinned.filter((x) => tabs.includes(x)), groups, groupOf });
              });
              snapNote.set({ kind: 'appended', name: snap.name || snapStamp(snap.at), at: Date.now() });
              return true;
            }
            let backupId = null;
            if (!(opts && opts.noBackup)) {
              const before = captureSnap('auto', 'restore');
              if (before && snapSig(before) !== snapSig(snap)) {
                const all = readSnaps();
                const top = all.auto[0];
                if (top && snapSig(top) === snapSig(before)) backupId = top.id;
                else { commitSnaps({ saved: all.saved, auto: [before, ...all.auto].slice(0, MAX_AUTO) }); backupId = before.id; }
              }
            }
            store.set((s) => normalizeOrder({
              ...s,
              tabs: ids.slice(0, MAX_TABS),
              pinned: snap.pinned.filter((x) => ids.includes(x)),
              groups: snap.groups.map((g) => ({ ...g })),
              groupOf: { ...snap.groupOf },
              wsOrder: Array.isArray(snap.wsOrder) ? cleanWsOrder(snap.wsOrder) : s.wsOrder,
            }));
            lastAutoSig = '';
            undoCell.set(null); // a "closed tabs — undo" pill from before no longer describes this strip
            const target = avail(snap.current) ? snap.current : ids.find(avail);
            if (target) actions.activate(target);
            snapUndo.backup = backupId;
            snapNote.set(opts && opts.noBackup ? null : { kind: 'restored', name: snap.name || snapStamp(snap.at), undo: !!backupId, at: Date.now() });
            return true;
          },
          undo() {
            const id = snapUndo.backup;
            snapUndo.backup = null;
            snapNote.set(null);
            if (id) snapActions.restore(id, 'replace', { noBackup: true });
          },
        };
        // ---------------- tab list: every open workspace, its tabs and their live status; click one to switch
        const allActions = {
          open() { stackCell.set(false); snapOpen.set(false); allQueryCell.set(''); allDragCell.set(null); allSelCell.set(-1); allFoldDismissCell.set(null); allMenuCell.set(null); allOpenCell.set(true); },
          close() { allDragCell.set(null); allSelCell.set(-1); allFoldDismissCell.set(null); allMenuCell.set(null); allOpenCell.set(false); },
          toggle() { if (allOpenCell.get()) allOpenCell.set(false); else allActions.open(); },
        };
        // auto-record the strip; titles arrive with the catalog, so the list counts as a change too
        ctx.effect(() => {
          if (!local) return undefined;
          let timer = null;
          const later = () => { if (timer === null) timer = setTimeout(() => { timer = null; autoSave('auto'); }, SNAP_DEBOUNCE_MS); };
          const unStore = store.subscribe(later);
          let unList = () => {};
          try { unList = sessions.list.subscribe(later); } catch (_) { /* no list */ }
          const onHide = () => { if (timer !== null) { clearTimeout(timer); timer = null; } autoSave('close'); };
          const onStorage = (e) => { if (e.storageArea === local && e.key === SNAPS_KEY) snapCell.set(readSnaps()); };
          window.addEventListener('pagehide', onHide);
          window.addEventListener('storage', onStorage);
          later();
          return () => {
            unStore(); unList();
            if (timer !== null) clearTimeout(timer);
            window.removeEventListener('pagehide', onHide);
            window.removeEventListener('storage', onStorage);
          };
        }, 'multi-session: tab snapshots');
        // A page that starts empty while the newest record belongs to a page that is gone (the browser was
        // closed, crashed or the machine shut down) offers that strip back, once, like a browser's
        // "restore pages" bar. A page whose owner is still alive is a second window, and is left alone.
        ctx.effect(() => {
          if (!local || store.source === 'session') return undefined;
          let tries = 0;
          let timer = null;
          const check = () => {
            timer = null;
            if (snapNote.get()) return;
            const s = store.get();
            const alive = alivePages();
            // another live window is open: this is a second window, not a restart
            if ([...alive].some((x) => x !== PAGE_ID)) return;
            const list = listSnap();
            const mine = stripSig(s, list);
            const known = (list && list.byId && Object.keys(list.byId).length) ? (x) => !!list.byId[x] : () => true;
            // the newest record of a page that is gone and whose tabs are not all open here
            const offer = readSnaps().auto.find((a) => {
              if (a.page === PAGE_ID || alive.has(a.page) || a.tabs.length < 2) return false;
              if (Date.now() - a.at > OFFER_TTL_MS || snapSig(a) === mine) return false;
              return a.tabs.some((x) => !s.tabs.includes(x.id) && known(x.id));
            });
            if (offer) {
              const wsCount = new Set(offer.tabs.map((x) => x.ws)).size;
              snapNote.set({ kind: 'offer', id: offer.id, n: offer.tabs.length, ws: wsCount, at: Date.now() });
              return;
            }
            // the catalog may still be loading; try a few more times, then give up for this load
            tries++;
            if (tries < 6) timer = setTimeout(check, 2500);
          };
          timer = setTimeout(check, OFFER_DELAY_MS);
          return () => { if (timer !== null) clearTimeout(timer); };
        }, 'multi-session: offer last strip');

        // ---------------- sync: follow the main view and keep tabs warm
        let lastCurrent;
        let lastActiveTab;
        const refs = new Map();
        const faceOffs = new Map(); // id -> unsubscribe from that Session's lifecycle snapshot (error tracking)
        const failed = new Map(); // id -> time of failure
        let scheduled = false;
        let disposed = false;

        // Where a Session lives: its Workspace when the catalog knows it, else its working directory.
        const placeOf = (id, summary) => {
          const ws = workspaceOf(id);
          if (ws !== undefined) return `w:${ws}`;
          return summary && summary.cwd ? `c:${summary.cwd}` : undefined;
        };

        // A New Session tab is an unsent draft, not a document. Switching Workspace makes the main view
        // land on another unsent draft in another Workspace, and appending that as a tab would leave the
        // old draft behind as a dead tab next to it. So the draft tab follows the switch instead: the same
        // tab now shows the new Workspace's draft. A second blank in the *same* Workspace is a second New
        // Session and keeps its own tab, and any Session that has content is never taken over.
        const draftFollow = (s, list, cur) => {
          const from = s.current;
          if (!from || from === cur || !s.tabs.includes(from)) return undefined;
          const leaving = list.byId[from];
          const arriving = list.byId[cur];
          if (!leaving || !arriving || !leaving.blank || !arriving.blank) return undefined;
          const a = placeOf(from, leaving);
          const b = placeOf(cur, arriving);
          if (a === undefined || b === undefined || a === b) return undefined;
          return from;
        };

        // ---------------- reading position per tab
        // DSH remembers where a Session was being read as an anchor — one transcript row and where that row
        // sat in the scrollport — but a long Session is shown again with only its latest turns loaded. An
        // anchor in the older history then has no row to land on, and the view falls back to a pixel offset
        // clamped to the short window: switching tabs lands somewhere else. So the tab bar remembers the
        // anchor itself, and when its tab comes back asks the Session for the history the anchor needs and
        // puts the row back exactly where it was.
        const TAIL_SLACK = 28;           // within this of the bottom a tab counts as "at the bottom"
        const chatMemo = new Map();      // sessionId -> { key, at } | { tail: true }
        const chatPending = new Map();   // sessionId -> token of a restore in flight
        const chatTouched = new Map();   // sessionId -> debounced sample already queued
        const chatGrowing = new Set();   // sessions whose history is being paged in by a restore
        let chatToken = 0;
        const chatHost = (id) => {
          if (!id || typeof document.querySelectorAll !== 'function') return null;
          let main = null;
          let other = null;
          for (const host of document.querySelectorAll('[data-conversation-session]')) {
            if (host.getAttribute('data-conversation-session') !== id) continue;
            const sc = host.querySelector('[data-conversation-scroll]');
            if (!sc || !(sc.clientHeight > 0) || !(sc.getBoundingClientRect().height > 0)) continue;
            if (host.getAttribute('data-conversation-variant') === 'main') { if (!main || sc.clientHeight > main.clientHeight) main = sc; }
            else if (!other || sc.clientHeight > other.clientHeight) other = sc;
          }
          return main || other;
        };
        // the plain transcript rows (user message, assistant step, tool call, …): their anchor keys name the
        // row itself, so they come back identically whenever the turn is loaded
        const chatRows = (sc) => [...sc.querySelectorAll('[data-chat-flow-key]:not([data-chat-group-key])')].filter((row) => {
          if (row.getAttribute('data-chat-flow-kind') === 'turn-process') return false;
          if (!/^\d+:/.test(row.getAttribute('data-chat-anchor-key') || '')) return false;
          const b = row.getBoundingClientRect();
          return b.height > 0 && b.width > 0;
        });
        const rememberChat = (id) => {
          if (!id || chatPending.has(id)) return;
          try {
            const sc = chatHost(id);
            if (!sc) return;
            const floor = sc.scrollHeight - sc.clientHeight;
            if (floor - sc.scrollTop <= TAIL_SLACK) { chatMemo.set(id, { tail: true }); return; }
            const vr = sc.getBoundingClientRect();
            const rows = chatRows(sc);
            let row = null;
            for (const r of rows) { if (r.getBoundingClientRect().bottom > vr.top + 1) { row = r; break; } }
            if (!row) row = rows[rows.length - 1] || null;
            if (!row) return;
            const key = row.getAttribute('data-chat-anchor-key');
            // the oldest event this view had loaded: asking for it again brings back the same history
            let from = null;
            try {
              const b = sessions.binding && sessions.binding(id);
              const win = b && b.eventSource && b.eventSource.getSnapshot && b.eventSource.getSnapshot();
              const first = win && win.entries && win.entries[0];
              if (first && first.event && typeof first.event.seq === 'number') from = first.event.seq;
            } catch (_) { from = null; }
            chatMemo.set(id, { key, at: row.getBoundingClientRect().top - vr.top, from });
          } catch (_) { /* no DOM to read: nothing to remember */ }
        };
        // The row an anchor names is in older history than the view loaded: ask the Session for one more page
        // (and merge it) until the anchor's row shows up. The Session's own history requests are respected:
        // when it is already loading or has nothing older we simply wait / stop.
        const chatFace = (id) => { try { const b = sessions.binding && sessions.binding(id); return b && b.session; } catch (_) { return undefined; } };
        const chatSnapshot = (face) => { try { return (face && face.getSnapshot && face.getSnapshot()) || {}; } catch (_) { return {}; } };
        const growChat = (id) => {
          if (chatGrowing.has(id)) return false;
          const face = chatFace(id);
          if (!face || typeof face.loadOlder !== 'function') return false;
          const snap = chatSnapshot(face);
          if (snap.historyLoadStatus === 'pendingConsumption') {
            if (typeof face.consumeOlder === 'function') { try { face.consumeOlder(); } catch (_) { /* the next pass will see it again */ } }
            return true;
          }
          if (snap.loadingOlder || snap.hasMore === false) return false;
          chatGrowing.add(id);
          const fin = () => { chatGrowing.delete(id); };
          Promise.resolve(face.loadOlder({ deferConsumption: true })).then(() => {
            try { if (typeof face.consumeOlder === 'function') face.consumeOlder(); } catch (_) { /* stale page: give up quietly */ }
            fin();
          }, fin);
          return true;
        };
        const restoreChat = (id) => {
          const rec = chatMemo.get(id);
          if (!rec || rec.tail || !rec.key || typeof requestAnimationFrame !== 'function') return;
          const token = ++chatToken;
          chatPending.set(id, token);
          let tries = 0;
          let hold = 0;
          let pages = 0;
          let cooling = 0;
          let asking = false;
          const started = Date.now();
          const done = (keep) => {
            if (chatPending.get(id) === token) chatPending.delete(id);
            if (keep) rememberChat(id);
          };
          const step = () => {
            if (chatPending.get(id) !== token) return;
            if (currentOf(listSnap()) !== id) { done(false); return; }
            const sc = chatHost(id);
            const rows = sc ? chatRows(sc) : [];
            if (!sc || !rows.length) { if (++tries < 300) requestAnimationFrame(step); else done(false); return; }
            const row = rows.find((r) => r.getAttribute('data-chat-anchor-key') === rec.key) || null;
            if (!row) {
              hold = 0;
              if (asking) { requestAnimationFrame(step); return; }
              if (cooling > 0) { cooling--; requestAnimationFrame(step); return; }
              // first try the whole history at once: page back to the oldest event the view had loaded
              if (!pages && rec.from !== null && rec.from !== undefined) {
                const face = chatFace(id);
                if (face && typeof face.loadThrough === 'function') {
                  asking = true;
                  const settle = () => { asking = false; pages++; cooling = 2; requestAnimationFrame(step); };
                  Promise.resolve(face.loadThrough(rec.from)).then(settle, settle);
                  return;
                }
              }
              if (pages < 90 && growChat(id)) { pages++; cooling = 6; requestAnimationFrame(step); return; }
              const snap = chatSnapshot(chatFace(id));
              if (snap.hasMore === false && snap.historyLoadStatus !== 'pendingConsumption' && snap.historyLoadStatus !== 'loading') { done(false); return; }
              if (Date.now() - started > 30000 || ++tries > 900) { done(false); return; }
              requestAnimationFrame(step);
              return;
            }
            const vr = sc.getBoundingClientRect();
            const delta = (row.getBoundingClientRect().top - rec.at) - vr.top;
            if (Math.abs(delta) > 0.75) sc.scrollTop = sc.scrollTop + delta;
            // keep it pinned while the view settles (fonts, lazy images, folding), then let go
            if (++hold < 90) requestAnimationFrame(step); else done(true);
          };
          requestAnimationFrame(step);
        };

        const followMainView = () => {
          const list = listSnap();
          if (!list) return;
          const cur = currentOf(list);
          if (cur === lastCurrent) return;
          const prev = lastActiveTab;
          if (lastCurrent && lastCurrent !== cur) rememberChat(lastCurrent);
          lastCurrent = cur;
          if (!cur) return;
          lastActiveTab = cur;
          store.set((s) => {
            const seen = { ...s.seen, [cur]: Date.now() };
            if (s.tabs.includes(cur)) return { ...s, seen, current: cur };
            const slot = draftFollow(s, list, cur);
            if (slot) {
              const groupOf = { ...s.groupOf };
              if (groupOf[slot] !== undefined) groupOf[cur] = groupOf[slot];
              delete groupOf[slot];
              delete seen[slot];
              return {
                ...s,
                tabs: s.tabs.map((id) => (id === slot ? cur : id)),
                pinned: s.pinned.map((id) => (id === slot ? cur : id)),
                groupOf,
                seen,
                current: cur,
                closed: s.closed.filter((c) => c.id !== cur),
              };
            }
            const tabs = s.tabs.slice();
            let at = prev ? tabs.indexOf(prev) : -1;
            // a fork (or a restored batch) asked to land next to a particular tab
            if (pendingPlace.after && Date.now() - pendingPlace.at < 20000) {
              const near = tabs.indexOf(pendingPlace.after);
              if (near >= 0) at = near;
            }
            const minIndex = pinnedCount(s); // new tabs never land inside the pinned group
            tabs.splice(Math.max(minIndex, at + 1), 0, cur);
            // cap remembered tabs: drop the stalest non-pinned, non-current ones
            while (tabs.length > MAX_TABS) {
              let victim; let oldest = Infinity;
              for (const id of tabs) {
                if (id === cur || s.pinned.includes(id)) continue;
                const v = seen[id] || 0;
                if (v < oldest) { oldest = v; victim = id; }
              }
              if (!victim) break;
              tabs.splice(tabs.indexOf(victim), 1);
              delete seen[victim];
            }
            return { ...s, tabs, seen, current: cur, closed: s.closed.filter((c) => c.id !== cur) };
          });
          if (prev !== cur) restoreChat(cur);
        };

        const reconcile = () => {
          scheduled = false;
          if (disposed) return;
          const list = listSnap();
          if (!list || !list.byId) return;
          const s = store.get();
          const cur = currentOf(list);
          const now = Date.now();
          for (const [id, at] of [...failed]) if (now - at > RETRY_FAILED_MS || !s.tabs.includes(id)) failed.delete(id);
          const busy = (id) => (list.byId[id] && list.byId[id].running ? 1 : 0);
          const want = new Set();
          if (cur && list.byId[cur]) want.add(cur); // bridges the hand-off when switching away
          const cands = [];
          for (const id of s.tabs) {
            if (id === cur || !list.byId[id] || failed.has(id)) continue;
            if (busy(id) || s.pinned.includes(id)) want.add(id); // running work and pinned tabs are always warm
            else cands.push(id);
          }
          cands.sort((a, b) => (s.seen[b] || 0) - (s.seen[a] || 0));
          for (const id of cands.slice(0, MAX_WARM)) want.add(id);
          let changed = false;
          const nextWarm = new Map(warm.get());
          for (const [id, ref] of [...refs]) {
            if (want.has(id)) continue;
            refs.delete(id);
            nextWarm.delete(id);
            changed = true;
            const off = faceOffs.get(id);
            if (off) { faceOffs.delete(id); try { off(); } catch (_) { /* already gone */ } }
            try { ref.release(); } catch (_) { /* already released */ }
          }
          for (const id of want) {
            if (refs.has(id)) continue;
            let ref;
            try { ref = sessions.retain(id, { source: RETAIN_SOURCE }); } catch (_) { failed.set(id, now); continue; }
            refs.set(id, ref);
            // a retained Session exposes its lifecycle snapshot: that is where a failed run is visible at all
            try {
              const face = ref && ref.binding && ref.binding.session;
              if (face && typeof face.subscribe === 'function' && typeof face.getSnapshot === 'function') {
                const read = () => {
                  const snap = face.getSnapshot() || {};
                  const bad = !!(snap.lastAgentError || snap.promptError);
                  const cur = errors.get();
                  const has = cur.has(id);
                  if (bad && !snap.running) {
                    if (!has) { const m = new Map(cur); m.set(id, Date.now()); errors.set(m); }
                  } else if (!bad && has) { const m = new Map(cur); m.delete(id); errors.set(m); }
                };
                const off = face.subscribe(read);
                faceOffs.set(id, typeof off === 'function' ? off : () => {});
                read();
              }
            } catch (_) { /* a Session without a readable face simply shows no error state */ }
            nextWarm.set(id, 'pending');
            changed = true;
            Promise.resolve(ref.ready).then(() => {
              if (disposed || refs.get(id) !== ref) return;
              const m = new Map(warm.get()); m.set(id, 'ready'); warm.set(m);
            }, () => {
              if (disposed || refs.get(id) !== ref) return;
              failed.set(id, Date.now());
              refs.delete(id);
              try { ref.release(); } catch (_) { /* ignore */ }
              const m = new Map(warm.get()); m.delete(id); warm.set(m);
            });
          }
          if (changed) warm.set(nextWarm);
        };
        const schedule = () => { if (!scheduled && !disposed) { scheduled = true; queueMicrotask(reconcile); } };

        ctx.effect(() => {
          // Only membership/running/current matter for warmth; skip reconcile for unrelated churn (e.g. updatedAt ticks).
          let lastSig = '';
          const signature = () => {
            const list = listSnap();
            if (!list || !list.byId) return '';
            const s = store.get();
            let sig = `${currentOf(list) || ''}|`;
            for (const id of s.tabs) { const x = list.byId[id]; sig += x ? (x.running ? 'r' : 'i') : '-'; }
            return sig;
          };
          // After a reload the host may reopen whichever session was opened last in *any* browser
          // tab; put this tab back on the session it was showing. One attempt, early in the run only.
          let restoreId = store.source === 'session' ? store.get().current : null;
          const restoreDeadline = Date.now() + 8000;
          const tryRestore = () => {
            if (!restoreId) return false;
            if (Date.now() > restoreDeadline) { restoreId = null; return false; }
            const list = listSnap();
            if (!list || !list.byId) return true; // still loading: hold followMainView
            if (!list.byId[restoreId]) {
              // catalog not loaded yet, or the session is gone
              if (list.phase === 'ready' || (list.ids && list.ids.length)) restoreId = null;
              return !!restoreId;
            }
            const cur = currentOf(list);
            if (cur === restoreId) { restoreId = null; return false; }
            if (!cur) return true; // wait for the host to settle its own choice first
            const id = restoreId;
            restoreId = null;
            actions.activate(id);
            return true;
          };
          const onList = () => {
            if (tryRestore()) return;
            followMainView();
            const sig = signature();
            if (sig !== lastSig) { lastSig = sig; schedule(); }
          };
          let un1 = () => {};
          try { un1 = sessions.list.subscribe(onList); } catch (_) { /* no list */ }
          const un2 = store.subscribe(() => { lastSig = ''; onList(); });
          const retry = setInterval(() => { if (failed.size) schedule(); }, RETRY_FAILED_MS);
          const restoreTimeout = restoreId ? setTimeout(onList, 8100) : null;
          onList();
          return () => {
            disposed = true;
            un1(); un2(); clearInterval(retry); if (restoreTimeout) clearTimeout(restoreTimeout);
            store.flush();
            for (const off of faceOffs.values()) { try { off(); } catch (_) { /* ignore */ } }
            faceOffs.clear();
            for (const ref of refs.values()) { try { ref.release(); } catch (_) { /* ignore */ } }
            refs.clear();
          };
        }, 'multi-session: follow main view and keep tabs warm');

        // ---------------- several browser tabs: presence heartbeat + live preference sync
        ctx.effect(() => {
          if (!local) return undefined;
          let predecessor = store.inherited; // this same browser tab's previous document, if it never said goodbye
          const beat = (remove) => {
            const map = readJson(local, ALIVE_KEY);
            const next = {};
            const now = Date.now();
            if (isObj(map)) for (const id of Object.keys(map)) if (typeof map[id] === 'number' && now - map[id] < OPEN_KEEP_MS) next[id] = map[id];
            if (predecessor) { delete next[predecessor]; predecessor = null; }
            if (remove) delete next[PAGE_ID]; else next[PAGE_ID] = now;
            writeJson(local, ALIVE_KEY, next);
          };
          const onStorage = (e) => {
            if (e.storageArea !== local || e.key !== PREFS_KEY || !e.newValue) return;
            try { store.adoptPrefs(JSON.parse(e.newValue)); } catch (_) { /* ignore malformed */ }
          };
          const onHide = () => { store.flush(); beat(true); };
          const onShow = () => beat(false);
          beat(false);
          const timer = setInterval(() => beat(false), ALIVE_BEAT_MS);
          window.addEventListener('storage', onStorage);
          window.addEventListener('pagehide', onHide);
          window.addEventListener('pageshow', onShow);
          return () => {
            clearInterval(timer);
            window.removeEventListener('storage', onStorage);
            window.removeEventListener('pagehide', onHide);
            window.removeEventListener('pageshow', onShow);
            beat(true);
          };
        }, 'multi-session: browser tab presence');

        // Keep track of where each open tab is being read, and let a wheel or key scroll cancel a restore
        // that is still settling (the reader has taken over).
        ctx.effect(() => {
          if (typeof document.addEventListener !== 'function') return undefined;
          const owner = (node) => {
            const sc = node && node.closest ? node.closest('[data-conversation-scroll]') : null;
            const host = sc && sc.closest ? sc.closest('[data-conversation-session]') : null;
            return host ? host.getAttribute('data-conversation-session') : null;
          };
          const onScroll = (e) => {
            const id = owner(e.target);
            if (!id || chatPending.has(id) || chatTouched.has(id)) return;
            chatTouched.set(id, true);
            setTimeout(() => { chatTouched.delete(id); rememberChat(id); }, 120);
          };
          const onReader = (e) => {
            const id = owner(e.target);
            if (id) chatPending.delete(id);
          };
          document.addEventListener('scroll', onScroll, { capture: true, passive: true });
          document.addEventListener('wheel', onReader, { capture: true, passive: true });
          document.addEventListener('pointerdown', onReader, true);
          document.addEventListener('keydown', onReader, true);
          document.addEventListener('touchstart', onReader, { capture: true, passive: true });
          const onHide = () => { try { rememberChat(currentOf(listSnap())); } catch (_) { /* keep the last note */ } };
          window.addEventListener('pagehide', onHide);
          return () => {
            document.removeEventListener('scroll', onScroll, { capture: true });
            document.removeEventListener('wheel', onReader, { capture: true });
            document.removeEventListener('pointerdown', onReader, true);
            document.removeEventListener('keydown', onReader, true);
            document.removeEventListener('touchstart', onReader, { capture: true });
            window.removeEventListener('pagehide', onHide);
          };
        }, 'multi-session: conversation reading position');

        // ---------------- keyboard
        // Fixed keys handled locally: the shortcut registry rejects Alt+Shift defaults on Web and
        // drops every default of a command when any profile is rejected, so these never fired.
        ctx.effect(() => {
          let holdTimer = null;
          const onKey = (e) => {
            if (e.defaultPrevented || e.isComposing || e.repeat && !/^Arrow/.test(e.code)) return;
            if (e.ctrlKey || e.metaKey) return;
            const target = e.target;
            const inStrip = target && target.closest && target.closest('.dms-strip,.dms-menu');
            if (inStrip) return; // the strip handles its own keys
            if (modalOpen()) return;
            const code = e.code;
            if (e.altKey && e.shiftKey) {
              let run = null;
              if (code === 'ArrowRight') run = () => actions.step(1);
              else if (code === 'ArrowLeft') run = () => actions.step(-1);
              else if (/^Digit[1-9]$/.test(code)) { const n = Number(code.slice(5)); run = () => actions.jump(n); }
              else if (code === 'KeyW') run = () => { const c = actions.current(); if (c) actions.close([c]); };
              else if (code === 'KeyN') run = () => actions.newSession();
              else if (code === 'KeyG') run = () => { const c = actions.current(); if (c) actions.groupNew([c]); };
              else if (code === 'KeyU') run = () => { const c = actions.current(); if (c) actions.groupRemove(c); };
              else if (code === 'KeyC') run = () => { const c = actions.current(); const g = c && store.get().groupOf[c]; if (g) actions.groupToggle(g); };
              else if (code === 'KeyJ') run = () => actions.attention(1);
              else if (code === 'KeyK') run = () => actions.attention(-1);
              else if (code === 'KeyS') run = () => snapActions.quickSave();
              else if (code === 'KeyT') {
                // tap = undo the last close, hold = open the closed-tab stack
                e.preventDefault();
                e.stopPropagation();
                if (holdTimer !== null) { clearTimeout(holdTimer); holdTimer = null; actions.openStack(); return; }
                holdTimer = setTimeout(() => { holdTimer = null; actions.openStack(); }, HOLD_MS);
                return;
              }
              if (!run) return;
              e.preventDefault();
              e.stopPropagation();
              run();
              return;
            }
            if (e.shiftKey && !e.altKey && (code === 'ArrowRight' || code === 'ArrowLeft')) {
              if (isTypingTarget(target) || isTypingTarget(document.activeElement)) return;
              const sel = window.getSelection && window.getSelection();
              if (sel && sel.type === 'Range') return; // let Shift+Arrow extend a text selection
              if (target && target.closest && target.closest('[role=listbox],[role=menu],[role=tree],[role=grid],[role=slider],[role=tablist],[role=radiogroup]')) return;
              const c = actions.current();
              if (!c || !store.get().tabs.includes(c)) return;
              e.preventDefault();
              e.stopPropagation();
              actions.shiftTab(c, code === 'ArrowRight' ? 1 : -1);
            }
          };
          // Alt+Shift+T: released before the hold threshold means "bring the last close back"
          const onKeyUp = (e) => {
            if (e.code !== 'KeyT' || holdTimer === null) return;
            clearTimeout(holdTimer);
            holdTimer = null;
            actions.reopen();
          };
          window.addEventListener('keydown', onKey, true);
          window.addEventListener('keyup', onKeyUp, true);
          return () => {
            if (holdTimer !== null) { clearTimeout(holdTimer); holdTimer = null; }
            window.removeEventListener('keydown', onKey, true);
            window.removeEventListener('keyup', onKeyUp, true);
          };
        }, 'multi-session: keyboard');

        // ---------------- React glue
        const useCell = (cell) => useSyncExternalStore(cell.subscribe, cell.get, cell.get);
        const useStoreState = () => useSyncExternalStore(store.subscribe, store.get, store.get);
        const localeSub = typeof ctx.locale.subscribe === 'function' ? (f) => ctx.locale.subscribe(f) : () => () => {};
        const localeGet = typeof ctx.locale.getSnapshot === 'function' ? () => ctx.locale.getSnapshot() : () => 0;
        const useLocaleTick = () => useSyncExternalStore(localeSub, localeGet, localeGet);

        function Menu({ x, y, onClose, children, label }) {
          const ref = useRef(null);
          const [pos, setPos] = useState({ left: x, top: y, visibility: 'hidden' });
          useLayoutEffect(() => {
            const el = ref.current;
            if (!el) return;
            const r = el.getBoundingClientRect();
            // A transformed/contained ancestor becomes the containing block of a fixed element and
            // shifts it away from the pointer; measure that offset and compensate for it.
            const dx = r.left - x;
            const dy = r.top - y;
            const flipX = x + r.width > window.innerWidth - 6;
            const flipY = y + r.height > window.innerHeight - 6;
            const vx = flipX ? Math.max(6, window.innerWidth - r.width - 6) : x;
            const vy = flipY ? Math.max(6, y - r.height) : y;
            setPos({ left: vx - dx, top: vy - dy, '--dms-origin': `${flipY ? 'bottom' : 'top'} ${flipX ? 'right' : 'left'}` });
            const first = el.querySelector('.dms-mi:not(:disabled), .dms-sw');
            if (first) first.focus({ preventScroll: true });
          }, [x, y]);
          useEffect(() => {
            const down = (e) => { if (ref.current && !ref.current.contains(e.target)) onClose(); };
            const key = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
            const blur = () => onClose();
            window.addEventListener('pointerdown', down, true);
            window.addEventListener('keydown', key, true);
            window.addEventListener('blur', blur);
            window.addEventListener('resize', blur);
            return () => {
              window.removeEventListener('pointerdown', down, true);
              window.removeEventListener('keydown', key, true);
              window.removeEventListener('blur', blur);
              window.removeEventListener('resize', blur);
            };
          }, [onClose]);
          const onKeyDown = (e) => {
            const items = [...ref.current.querySelectorAll('.dms-mi:not(:disabled), .dms-sw')];
            const i = items.indexOf(document.activeElement);
            if (e.key === 'ArrowDown') { e.preventDefault(); (items[i + 1] || items[0]).focus(); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); (items[i - 1] || items[items.length - 1]).focus(); }
            else if (e.key === 'Home') { e.preventDefault(); if (items[0]) items[0].focus(); }
            else if (e.key === 'End') { e.preventDefault(); if (items.length) items[items.length - 1].focus(); }
            else if (e.key === 'Tab') { e.preventDefault(); onClose(); }
          };
          // Rendered in place (not portalled) so theme tokens scoped to the app container still apply.
          return h('div', { ref, className: 'dms-menu', role: 'menu', 'aria-label': label, style: pos, onKeyDown, onContextMenu: (e) => e.preventDefault() }, children);
        }
        const MenuItem = ({ label, hint, onSelect, disabled, checked, close, role, dot, act }) => h('button', {
          type: 'button', className: 'dms-mi', role: role || 'menuitem', disabled: !!disabled,
          'aria-checked': role === 'menuitemradio' ? !!checked : undefined,
          'data-act': act,
          onClick: () => { close(); if (!disabled) onSelect(); },
        }, role === 'menuitemradio' ? h('span', { className: 'dms-mi-c' }, checked ? h(Icon.check) : null) : null,
        dot ? h('span', { className: 'dms-mi-dot', style: { '--dot': dot }, 'aria-hidden': true }) : null,
        h('span', { className: 'dms-mi-l' }, label), hint ? h('span', { className: 'dms-mi-k' }, hint) : null);
        // a row of colour swatches; arrow keys move through them with the other items
        const Swatches = ({ value, onPick, close, zh }) => h('div', { className: 'dms-sws', role: 'group' },
          GROUP_COLORS.map((c) => h('button', {
            key: c.id, type: 'button', className: 'dms-sw', role: 'menuitemradio', 'aria-checked': value === c.id,
            'aria-label': zh ? c.zh : c.en, title: zh ? c.zh : c.en, style: { '--sw': colorOf(c.id) },
            onClick: () => { onPick(c.id); close(); },
          })));
        const Sep = () => h('div', { className: 'dms-ms', role: 'separator' });
        const Head = ({ children }) => h('div', { className: 'dms-mh', role: 'presentation' }, children);

        // Hover preview of a workspace band or a manual group: what is inside, newest first, one click away.
        function Preview({ x, y, title, ids, list, states, onPick, onNew, newLabel, hint, onStay, onLeave, tr }) {
          const rows = ids.slice(0, 14);
          return h('div', {
            className: 'dms-prev', style: { left: x, top: y }, role: 'menu', 'aria-label': title,
            onMouseEnter: onStay, onMouseLeave: onLeave, onContextMenu: (e) => e.preventDefault(),
          },
          h('div', { className: 'dms-prev-h' }, h('span', { className: 'dms-prev-t' }, title), h('span', { className: 'dms-prev-n' }, String(ids.length))),
          rows.length
            ? h('div', { className: 'dms-prev-l' }, rows.map((id) => {
              const summary = list && list.byId ? list.byId[id] : undefined;
              const state = (states && states.get(id)) || 'idle';
              return h('button', {
                key: id, type: 'button', className: 'dms-prev-i', onClick: () => onPick(id), title: titleOf(summary, tr), 'data-state': state,
              },
              h('span', { className: 'dms-sig', 'data-state': state, 'aria-hidden': true }, h('i'), h('i'), h('i')),
              h('span', { className: 'dms-prev-lb' }, titleOf(summary, tr)));
            }))
            : h('div', { className: 'dms-prev-e' }, hint),
          h('button', { type: 'button', className: 'dms-prev-new', onClick: onNew }, h(Icon.plus), h('span', null, newLabel)));
        }

        // The closed-tab stack: explicit, searchable, keyboard-driven.
        function StackPanel({ items, list, t: tr, onRestore, onForget, onClear, onClose }) {
          const [filter, setFilter] = useState('');
          const [sel, setSel] = useState(0);
          const boxRef = useRef(null);
          const titleOfRow = (c) => {
            const live = list && list.byId ? list.byId[c.id] : undefined;
            return titleOf(live, tr) || c.title || tr('untitled');
          };
          const rows = items.filter((c) => {
            if (!filter) return true;
            const q = filter.toLowerCase();
            return titleOfRow(c).toLowerCase().includes(q) || String(c.wsTitle || '').toLowerCase().includes(q);
          });
          const at = Math.min(sel, Math.max(0, rows.length - 1));
          useEffect(() => {
            const el = boxRef.current && boxRef.current.querySelector('[data-sel]');
            if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' });
          });
          const onKeyDown = (e) => {
            if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); return; }
            if (e.key === 'ArrowDown') { e.preventDefault(); setSel(Math.min(rows.length - 1, at + 1)); return; }
            if (e.key === 'ArrowUp') { e.preventDefault(); setSel(Math.max(0, at - 1)); return; }
            if (e.key === 'Enter') {
              e.preventDefault();
              const rec = rows[at];
              if (rec) onRestore(rec.id, e.shiftKey);
              return;
            }
            if (e.key === 'Delete' || e.key === 'Backspace') {
              e.preventDefault();
              const rec = rows[at];
              if (rec) onForget(rec.id);
            }
          };
          return h('div', {
            ref: boxRef, className: 'dms-menu dms-stack', role: 'dialog', 'aria-label': tr('stackTitle'),
            onKeyDown, onContextMenu: (e) => e.preventDefault(),
          },
          h('div', { className: 'dms-stack-h' }, h('span', null, tr('stackTitle')), h('span', { className: 'dms-stack-n' }, String(items.length))),
          h('input', {
            className: 'dms-stack-q', value: filter, placeholder: tr('stackSearch'), autoFocus: true, spellCheck: false, 'aria-label': tr('stackSearch'),
            onChange: (e) => { setFilter(e.target.value); setSel(0); },
          }),
          rows.length
            ? h('div', { className: 'dms-stack-l' }, rows.map((c, i) => {
              const live = list && list.byId ? list.byId[c.id] : undefined;
              return h('button', {
                key: c.id, type: 'button', className: 'dms-stack-i', 'data-sel': i === at ? '' : undefined,
                'aria-current': i === at, disabled: !live,
                onMouseEnter: () => setSel(i),
                onClick: (e) => onRestore(c.id, e.shiftKey),
                title: live ? `${tr('reopen')} · ${tr('stackHint')}` : tr('untitled'),
              },
              h('span', { className: 'dms-stack-k' }, i < STACK_SHOW ? String(i + 1) : ''),
              h('span', { className: 'dms-stack-t' }, titleOfRow(c)),
              c.wsTitle ? h('span', { className: 'dms-stack-w' }, c.wsTitle) : null,
              h('span', { className: 'dms-stack-d' }, relTime(c.at, tr)));
            }))
            : h('div', { className: 'dms-stack-e' }, tr('stackEmpty')),
          h('div', { className: 'dms-stack-f' },
            h('span', { className: 'dms-stack-hint' }, tr('stackHint')),
            items.length ? h('button', { type: 'button', className: 'dms-stack-clr', onClick: onClear }, tr('clearRecent')) : null));
        }

        const relTime = (at, tr) => {
          if (!at) return '';
          const d = Date.now() - at;
          if (d < 60000) return tr('justNow');
          if (d < 3600000) return `${Math.round(d / 60000)}${tr('minShort')}`;
          if (d < 86400000) return `${Math.round(d / 3600000)}${tr('hourShort')}`;
          return `${Math.round(d / 86400000)}${tr('dayShort')}`;
        };

        // "Closed — undo": the same affordance a browser gives you, in the strip's own corner.
        function UndoPill({ batch, onUndo, onDismiss, tr }) {
          if (!batch || !batch.ids.length) return null;
          const n = batch.ids.length;
          return h('div', { className: 'dms-undo', role: 'status' },
            h('span', { className: 'dms-undo-t' }, n > 1 ? tr('undoMany').replace('{n}', String(n)) : tr('undoOne')),
            h('button', { type: 'button', className: 'dms-undo-b', onClick: onUndo }, tr('undo')),
            h('button', { type: 'button', className: 'dms-undo-x', 'aria-label': tr('close'), onClick: onDismiss }, h(Icon.close)));
        }

        const fmt = (s, v) => String(s).replace(/\{(\w+)\}/g, (_, k) => (v && v[k] != null ? String(v[k]) : ''));
        const stripSig = (st, list) => {
          const wsv = wsView(list, st);
          return snapSig({ tabs: st.tabs.map((id) => ({ id, ws: wsv.keyOf(id) })), pinned: st.pinned, groups: st.groups, groupOf: st.groupOf, wsOrder: st.wsOrder });
        };

        // The tab list: one card per open Workspace (the strip's order, the Workspace's colour), each tab a
        // row with its live status; clicking a row switches to that tab. A filter narrows by tab or Workspace.
        // Unlike the snapshot panel this never persists anything: it is a live index of what the strip holds.
        const ALL_STATE_KEY = { running: 'allStRunning', awaiting: 'allStAwaiting', unread: 'allStUnread', error: 'allStError', connecting: 'allStConnecting', idle: 'allStIdle', cold: 'allStCold' };
        const ALL_NEED = new Set(['awaiting', 'error', 'unread']);
        // last-conversation time for a row: the same short stamps as the snapshot panel (Today / Yesterday / date),
        // with the year once it is not this year; the full date-time is the tooltip.
        const talkPad = (n) => String(n).padStart(2, '0');
        const talkFull = (at) => { const d = new Date(at); return `${d.getFullYear()}-${talkPad(d.getMonth() + 1)}-${talkPad(d.getDate())} ${talkPad(d.getHours())}:${talkPad(d.getMinutes())}`; };
        const talkStamp = (at) => {
          const d = new Date(at);
          const now = new Date();
          const hm = `${talkPad(d.getHours())}:${talkPad(d.getMinutes())}`;
          const day0 = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
          if (at >= day0) return `${t('snapToday')} ${hm}`;
          if (at >= day0 - 86400000) return `${t('snapYesterday')} ${hm}`;
          const zh = t('groupUnnamed') === ZH.groupUnnamed;
          const sameYear = d.getFullYear() === now.getFullYear();
          if (zh) return `${sameYear ? '' : `${d.getFullYear()}年`}${d.getMonth() + 1}月${d.getDate()}日 ${hm}`;
          return `${d.toLocaleDateString('en-US', sameYear ? { month: 'short', day: 'numeric' } : { year: 'numeric', month: 'short', day: 'numeric' })} ${hm}`;
        };
        function AllTabsPanel({ list, st, states, tr, query, onQuery, onPick, onClose }) {
          const boxRef = useRef(null);
          const listRef = useRef(null);
          const keyMove = useRef(false);
          const sel = useCell(allSelCell);
          const setSel = (v) => allSelCell.set(v);
          const drag = useCell(allDragCell);   // { kind: 'ws' | 'tab', key / id + ws, over, side }
          const setDrag = (v) => allDragCell.set(v);
          const foldDismiss = useCell(allFoldDismissCell);
          const setFoldDismiss = (v) => allFoldDismissCell.set(v);
          const menu = useCell(allMenuCell);
          const setMenu = (v) => allMenuCell.set(v);
          const cur = currentOf(list);
          const allIds = visibleTabs(list, st);
          const pinned = new Set(st.pinned);
          const groupById = new Map((st.groups || []).map((g) => [g.id, g]));
          const wsv = wsView(list, st);
          // every open tab under its Workspace, in the order that Workspace first shows up in the strip
          const groups = [];
          const byKey = new Map();
          for (const id of allIds) {
            const key = wsv.keyOf(id);
            if (!byKey.has(key)) { const g = { key, meta: wsv.meta(key), ids: [] }; byKey.set(key, g); groups.push(g); }
            byKey.get(key).ids.push(id);
          }
          // the workspace order chosen by dragging in this list wins; new workspaces follow in strip order
          if (st.wsOrder && st.wsOrder.length) {
            const rank = new Map(st.wsOrder.map((k, i) => [k, i]));
            groups.sort((a, b) => (rank.has(a.key) ? rank.get(a.key) : 1e9) - (rank.has(b.key) ? rank.get(b.key) : 1e9));
          }
          // two Workspaces can share a folder name and therefore a hashed colour; step collisions on, like the strip
          const usedColors = new Set();
          for (const g of groups) {
            const own = st.wsColor && st.wsColor[g.key];
            if (own) { usedColors.add(g.meta.colorId); continue; }
            let pick = g.meta.colorId;
            if (usedColors.has(pick)) { const free = WS_COLORS.find((c) => !usedColors.has(c)); if (free) { pick = free; g.meta = { ...g.meta, colorId: free, color: colorOf(free) }; } }
            usedColors.add(pick);
          }
          const stateOf = (id) => (states && states.get ? states.get(id) : undefined) || 'idle';
          const q = String(query || '').trim().toLowerCase();
          const hit = (text) => !q || String(text || '').toLowerCase().indexOf(q) >= 0;
          const cards = [];
          const rows = [];
          const curKey = cur ? wsv.keyOf(cur) : null;
          for (const g of groups) {
            const groupHit = hit(g.meta.title) || hit(g.key);
            const ids = q && !groupHit ? g.ids.filter((id) => hit(titleOf(list.byId[id], tr))) : g.ids;
            if (!ids.length) continue;
            // folded only while not filtering: a search always reveals matching rows inside every workspace
            const storedCollapsed = !!(st.allCollapsed && st.allCollapsed[g.key]);
            const autoUnfold = g.key === curKey && foldDismiss !== g.key;
            const collapsed = !q && storedCollapsed && !autoUnfold;
            const card = { key: g.key, meta: g.meta, rows: [], collapsed };
            for (const id of ids) {
              const grp = st.groupOf[id] ? groupById.get(st.groupOf[id]) : null;
              const summary = list.byId[id];
              const at = summary && typeof summary.updatedAt === 'number' && Number.isFinite(summary.updatedAt) && summary.updatedAt > 0 ? summary.updatedAt : 0;
              const row = {
                id, index: collapsed ? -1 : rows.length, title: titleOf(summary, tr), state: stateOf(id), cur: id === cur, pinned: pinned.has(id),
                time: at ? talkStamp(at) : '', timeFull: at ? talkFull(at) : '',
                group: grp ? { name: grp.name || tr('groupUnnamed'), color: colorOf(grp.color) } : null,
              };
              if (!collapsed) rows.push(row);
              card.rows.push(row);
            }
            cards.push(card);
          }
          const need = allIds.filter((id) => ALL_NEED.has(stateOf(id))).length;
          const summary = [tr('allWsCount').replace('{n}', String(groups.length)), tr('allTabCount').replace('{n}', String(allIds.length))];
          if (need) summary.push(tr('allNeedCount').replace('{n}', String(need)));
          useLayoutEffect(() => { const el = boxRef.current; if (el && el.focus) el.focus({ preventScroll: true }); }, []);
          // opening the list brings the current tab into view (a filtered or folded list still shows it)
          useLayoutEffect(() => {
            const box = listRef.current;
            const el = boxRef.current && boxRef.current.querySelector('.dms-all-r[data-cur]');
            if (!box || !el) return;
            const lr = box.getBoundingClientRect();
            const er = el.getBoundingClientRect();
            if (er.top < lr.top) box.scrollTop -= lr.top - er.top;
            else if (er.bottom > lr.bottom) box.scrollTop += er.bottom - lr.bottom;
          }, []);
          // open right under the list button: its left edge lines up with the button's, kept on screen
          useLayoutEffect(() => {
            const el = boxRef.current;
            const strip = el && el.parentElement;
            const btn = strip && strip.querySelector && strip.querySelector('[data-all-toggle]');
            if (!el || !strip || !btn || !btn.getBoundingClientRect) return;
            const s = strip.getBoundingClientRect();
            const b = btn.getBoundingClientRect();
            const w = el.getBoundingClientRect().width || 0;
            const vw = typeof window !== 'undefined' && window.innerWidth ? window.innerWidth : b.left + w + 12;
            const x = Math.max(8, Math.min(b.left, vw - w - 12));
            el.style.left = `${Math.round(x - s.left)}px`;
          }, []);
          useEffect(() => {
            const down = (e) => {
              const el = boxRef.current;
              if (!el || el.contains(e.target)) return;
              if (e.target && e.target.closest && e.target.closest('[data-all-toggle]')) return; // the toolbar button toggles itself
              onClose();
            };
            window.addEventListener('pointerdown', down, true);
            return () => window.removeEventListener('pointerdown', down, true);
          }, []);
          // keyboard moves: put focus on the row and scroll only the list, and only as far as needed
          useEffect(() => {
            if (!keyMove.current) return;
            keyMove.current = false;
            const box = listRef.current;
            const el = boxRef.current && boxRef.current.querySelector('[data-all-sel]');
            if (!el) return;
            if (el.focus) el.focus({ preventScroll: true });
            if (!box) return;
            const lr = box.getBoundingClientRect();
            const er = el.getBoundingClientRect();
            if (er.top < lr.top) box.scrollTop -= lr.top - er.top;
            else if (er.bottom > lr.bottom) box.scrollTop += er.bottom - lr.bottom;
          }, [sel]);
          const onKeyDown = (e) => {
            if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); return; }
            if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Enter') return;
            if (!rows.length) return;
            const at = sel >= 0 && sel < rows.length ? sel : rows.findIndex((r) => r.cur);
            if (e.key === 'Enter') { if (at >= 0) { e.preventDefault(); onPick(rows[at].id); } return; }
            e.preventDefault();
            const next = at < 0 ? (e.key === 'ArrowDown' ? 0 : rows.length - 1) : Math.max(0, Math.min(rows.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1)));
            keyMove.current = true;
            setSel(next);
          };
          // HTML drag-and-drop: workspaces move as whole cards; tabs move inside their own card, staying in
          // the same lane (pinned stays among pinned, a manual group stays together, loose tabs stay loose).
          const sameLane = (a, b) => pinned.has(a) === pinned.has(b) && (st.groupOf[a] || '') === (st.groupOf[b] || '');
          const startDrag = (e, data) => {
            if (q) { e.preventDefault(); return; }
            if (e.dataTransfer) {
              e.dataTransfer.effectAllowed = 'move';
              try { e.dataTransfer.setData('text/plain', data.kind === 'tab' ? titleOf(list.byId[data.id], tr) : data.key); } catch (_) { /* ignore */ }
            }
            setDrag({ ...data, over: null, side: null });
          };
          const wsDragOver = (e, key) => {
            const d = allDragCell.get();
            if (!d || d.kind !== 'ws') return;
            if (d.key === key) { if (d.over) setDrag({ ...d, over: null, side: null }); return; }
            const r = e.currentTarget.getBoundingClientRect();
            const side = e.clientY < r.top + r.height / 2 ? 'before' : 'after';
            e.preventDefault(); e.stopPropagation();
            if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
            if (d.over !== key || d.side !== side) setDrag({ ...d, over: key, side });
          };
          const wsDrop = (e, key) => {
            const d = allDragCell.get();
            if (!d || d.kind !== 'ws') return;
            e.preventDefault(); e.stopPropagation();
            if (d.key !== key) {
              const order = groups.map((g) => g.key).filter((k) => k !== d.key);
              const at = order.indexOf(key);
              if (at >= 0) order.splice((d.side || 'before') === 'after' ? at + 1 : at, 0, d.key);
              actions.setWsOrder(order);
            }
            setDrag(null);
          };
          const tabDragOver = (e, id, key) => {
            const d = allDragCell.get();
            if (!d || d.kind !== 'tab') return;
            if (d.ws !== key || d.id === id || !sameLane(d.id, id)) {
              if (d.over) setDrag({ ...d, over: null, side: null });
              return;
            }
            const r = e.currentTarget.getBoundingClientRect();
            const side = e.clientY < r.top + r.height / 2 ? 'before' : 'after';
            e.preventDefault(); e.stopPropagation();
            if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
            if (d.over !== id || d.side !== side) setDrag({ ...d, over: id, side });
          };
          const tabDrop = (e, id, key) => {
            const d = allDragCell.get();
            if (!d || d.kind !== 'tab' || d.ws !== key || d.id === id || !sameLane(d.id, id)) return;
            e.preventDefault(); e.stopPropagation();
            const from = st.tabs.indexOf(d.id);
            if (from >= 0) {
              const rest = st.tabs.slice();
              rest.splice(from, 1);
              const at = rest.indexOf(id) + (d.side === 'after' ? 1 : 0);
              if (rest.indexOf(id) >= 0) actions.reorder(d.id, at);
            }
            setDrag(null);
          };
          const endDrag = () => setDrag(null);
          const toggleWsFold = (key, collapsed) => {
            setSel(-1);
            if (collapsed) {
              if (foldDismiss === key) setFoldDismiss(null);
              actions.setAllWsCollapsed(key, false);
            } else {
              // a current workspace that was only auto-unfolded is hidden again by remembering the manual fold
              if (key === curKey) setFoldDismiss(key);
              actions.setAllWsCollapsed(key, true);
            }
          };
          const openAllMenu = (kind, id, ev) => {
            ev.preventDefault(); ev.stopPropagation();
            const r = ev.currentTarget.getBoundingClientRect();
            const inside = ev.clientX >= r.left - 1 && ev.clientX <= r.right + 1 && ev.clientY >= r.top - 1 && ev.clientY <= r.bottom + 1;
            const x = inside ? ev.clientX + 2 : r.left;
            const y = inside ? Math.max(ev.clientY + 2, r.bottom + 2) : r.bottom + 4;
            setMenu({ kind, id, x, y });
          };
          const closeMenu = () => setMenu(null);
          const zh = tr('groupUnnamed') === ZH.groupUnnamed;
          let menuEl = null;
          if (menu) {
            const close = closeMenu;
            let items = [];
            if (menu.kind === 'tab' && st.tabs.includes(menu.id)) {
              const id = menu.id;
              const i = st.tabs.indexOf(id);
              const isPinned = pinned.has(id);
              const pc = st.pinned.length;
              const groupStart = isPinned ? 0 : pc;
              const groupEnd = isPinned ? pc - 1 : st.tabs.length - 1;
              const gid = st.groupOf[id];
              const othersClosable = st.tabs.some((x) => x !== id && !pinned.has(x));
              const rightClosable = st.tabs.slice(i + 1).some((x) => !pinned.has(x));
              const others = st.groups.filter((g) => g.id !== gid);
              items = [
                h(MenuItem, { key: 'o', act: 'open', label: tr('open'), disabled: id === cur, onSelect: () => onPick(id), close }),
                h(MenuItem, { key: 'p', act: 'pin', label: isPinned ? tr('unpin') : tr('pin'), onSelect: () => actions.togglePin(id), close }),
                h(MenuItem, { key: 'n', act: 'new', label: tr('newTab'), onSelect: () => actions.newSession(id), close }),
                h(MenuItem, { key: 'f', act: 'fork', label: tr('fork'), onSelect: () => actions.fork(id), close }),
                h(Sep, { key: 's0' }),
                h(MenuItem, { key: 'gn', act: 'group-new', label: tr('groupNew'), disabled: isPinned, onSelect: () => actions.groupNew([id]), close }),
                ...(isPinned ? [] : others.length ? [h(Head, { key: 'gh' }, tr('groupAddTo')),
                  ...others.slice(0, 8).map((g) => h(MenuItem, {
                    key: `ga${g.id}`, act: 'group-add', dot: colorOf(g.color),
                    label: g.name || `${tr('groupUnnamed')} · ${st.tabs.filter((x) => st.groupOf[x] === g.id).length}`,
                    onSelect: () => actions.groupAdd(id, g.id), close,
                  }))] : []),
                gid ? h(MenuItem, { key: 'gr', act: 'group-remove', label: tr('groupRemove'), onSelect: () => actions.groupRemove(id), close }) : null,
                h(Sep, { key: 's1' }),
                h(MenuItem, { key: 'ml', act: 'left', label: tr('moveLeft'), disabled: i <= groupStart, onSelect: () => actions.shiftTab(id, -1), close }),
                h(MenuItem, { key: 'mr', act: 'right', label: tr('moveRight'), disabled: i < 0 || i >= groupEnd, onSelect: () => actions.shiftTab(id, 1), close }),
                h(Sep, { key: 's2' }),
                h(MenuItem, { key: 'c', act: 'close', label: tr('close'), onSelect: () => actions.close([id]), close }),
                h(MenuItem, { key: 'co', act: 'close-others', label: tr('closeOthers'), disabled: !othersClosable, onSelect: () => actions.closeOthers(id), close }),
                gid ? h(MenuItem, { key: 'cgo', act: 'close-group-others', label: tr('closeGroupOthers'), onSelect: () => actions.closeGroupOthers(id), close }) : null,
                h(MenuItem, { key: 'cr', act: 'close-right', label: tr('closeRight'), disabled: !rightClosable, onSelect: () => actions.closeRight(id), close }),
              ];
            } else if (menu.kind === 'ws') {
              const key = menu.id;
              const card = cards.find((c) => c.key === key);
              const meta = card ? card.meta : wsv.meta(key);
              const collapsed = !!(card && card.collapsed);
              items = [
                h(Head, { key: 'wh' }, `${tr('wsScope')} · ${meta.title}`),
                h(MenuItem, { key: 'wn', act: 'ws-new', label: tr('wsNewSession'), onSelect: () => actions.newSessionIn(key), close }),
                h(MenuItem, { key: 'wf', act: 'ws-fold', label: collapsed ? tr('allUnfold') : tr('allFold'), onSelect: () => toggleWsFold(key, collapsed), close }),
                h(Sep, { key: 's0' }),
                h(Head, { key: 'ch' }, tr('wsColor')),
                h(Swatches, { key: 'sw', value: st.wsColor[key] || meta.colorId, zh, onPick: (c) => actions.wsSet(key, { color: c }), close }),
                h(Sep, { key: 's1' }),
                h(MenuItem, { key: 'wcl', act: 'ws-close-all', label: tr('wsCloseAll'), onSelect: () => actions.closeWs(key), close }),
              ];
            }
            if (items.length) menuEl = h(Menu, { x: menu.x, y: menu.y, onClose: closeMenu, label: tr('allTitle') }, items);
          }
          return h('div', {
            ref: boxRef, className: 'dms-menu dms-all', role: 'dialog', 'aria-label': tr('allTitle'), tabIndex: -1,
            onKeyDown, onContextMenu: (e) => e.preventDefault(),
          },
            h('div', { className: 'dms-all-h' },
              h('span', { className: 'dms-all-badge', 'aria-hidden': true }, h(Icon.list)),
              h('div', { className: 'dms-all-ttl' }, h('b', null, tr('allTitle')), h('small', null, summary.join('  ·  ')))),
            h('label', { className: 'dms-all-q' },
              h('span', { className: 'dms-all-q-ico', 'aria-hidden': true }, h(Icon.find)),
              h('input', {
                type: 'text', className: 'dms-all-in', value: query || '', placeholder: tr('allFilter'), 'aria-label': tr('allFilter'),
                spellCheck: false, autoComplete: 'off', onChange: (e) => onQuery(e.target.value),
              })),
            h('div', { ref: listRef, className: 'dms-all-l', role: 'listbox', 'aria-label': tr('allTitle') },
              cards.length ? cards.map((card) => {
                const wsDragging = drag && drag.kind === 'ws' && drag.key === card.key;
                const wsDropSide = drag && drag.kind === 'ws' && drag.over === card.key && drag.key !== card.key ? drag.side : undefined;
                const canDragWs = !q && groups.length > 1;
                return h('section', {
                  key: card.key || '__other', className: 'dms-all-ws', style: { '--c': card.meta.color },
                  'data-dragging': wsDragging ? '' : undefined, 'data-drop': wsDropSide || undefined,
                  onDragEnter: (e) => wsDragOver(e, card.key), onDragOver: (e) => wsDragOver(e, card.key), onDrop: (e) => wsDrop(e, card.key),
                },
                  h('div', {
                    className: 'dms-all-wsh', draggable: canDragWs, title: tr('allDragHint'),
                    onDragStart: (e) => startDrag(e, { kind: 'ws', key: card.key }), onDragEnd: endDrag,
                    onContextMenu: (e) => openAllMenu('ws', card.key, e),
                  },
                    h('button', {
                      type: 'button', className: 'dms-all-fold', 'aria-expanded': !card.collapsed,
                      title: card.collapsed ? tr('allUnfold') : tr('allFold'),
                      onClick: (e) => { e.stopPropagation(); toggleWsFold(card.key, card.collapsed); },
                    },
                      h('span', { className: 'dms-all-caret', 'data-open': card.collapsed ? undefined : '', 'aria-hidden': true }, h(Icon.chevron)),
                      h('i', { className: 'dms-all-sw', 'aria-hidden': true }),
                      h('span', { className: 'dms-all-wn' }, card.meta.title)),
                    h('b', { className: 'dms-all-wc' }, String(card.rows.length)),
                    h('span', { className: 'dms-all-grip', 'data-off': canDragWs ? undefined : '', 'aria-hidden': true }, h(Icon.grip))),
                  card.collapsed ? null : h('div', { className: 'dms-all-rows' }, card.rows.map((r) => {
                    const tabDragging = drag && drag.kind === 'tab' && drag.id === r.id;
                    const dropSide = drag && drag.kind === 'tab' && drag.ws === card.key && drag.over === r.id && drag.id !== r.id ? drag.side : undefined;
                    return h('button', {
                      key: r.id, type: 'button', role: 'option', className: 'dms-all-r', 'data-id': r.id, 'data-state': r.state,
                      'data-cur': r.cur ? '' : undefined, 'data-all-sel': r.index === sel ? '' : undefined,
                      'data-dragging': tabDragging ? '' : undefined, 'data-drop': dropSide || undefined,
                      'aria-selected': r.cur, title: r.title, draggable: !q,
                      onMouseEnter: () => { keyMove.current = false; setSel(r.index); },
                      onMouseLeave: () => { if (!keyMove.current && allSelCell.get() === r.index) setSel(-1); },
                      onFocus: () => { if (!keyMove.current) setSel(r.index); },
                      onClick: () => onPick(r.id),
                      onContextMenu: (e) => openAllMenu('tab', r.id, e),
                      onDragStart: (e) => startDrag(e, { kind: 'tab', id: r.id, ws: card.key }),
                      onDragEnter: (e) => tabDragOver(e, r.id, card.key),
                      onDragOver: (e) => tabDragOver(e, r.id, card.key),
                      onDrop: (e) => tabDrop(e, r.id, card.key),
                      onDragEnd: endDrag,
                    },
                      h('span', { className: 'dms-sig', 'data-state': r.state, 'aria-hidden': true }, h('i'), h('i'), h('i')),
                      h('span', { className: 'dms-all-main' },
                        h('span', { className: 'dms-all-top' },
                          h('span', { className: 'dms-all-t' }, r.title),
                          r.cur ? h('span', { className: 'dms-all-cur' }, tr('allCurrent')) : null,
                          r.pinned ? h('span', { className: 'dms-all-pin', title: tr('allPinned'), 'aria-hidden': true }, h(Icon.pin)) : null),
                        h('span', { className: 'dms-all-sub' },
                          r.group ? h('span', { className: 'dms-all-grp', style: { '--gc': r.group.color } }, r.group.name) : null,
                          h('span', { className: 'dms-all-st', 'data-state': r.state }, tr(ALL_STATE_KEY[r.state] || 'allStIdle')),
                          r.time ? h('span', { className: 'dms-all-time', title: `${tr('allLastTalk')} ${r.timeFull}` }, h(Icon.clock), h('span', null, r.time)) : null)),
                      h('span', { className: 'dms-all-grip', 'data-off': q ? '' : undefined, 'aria-hidden': true }, h(Icon.grip)));
                  })));
              }) :
                h('div', { className: 'dms-all-e' }, allIds.length ? tr('allNoMatch').replace('{q}', String(query || '').trim()) : tr('allEmpty'))),
            h('div', { className: 'dms-stack-f' }, h('span', { className: 'dms-stack-hint' }, tr('allHint'))),
            menuEl);
        }

        // The snapshot panel: saved snapshots first (named, never expire), then the automatic timeline.
        // A row restores on click (Shift adds instead of replacing); the selected row unfolds into its tab list.
        function SnapPanel({ snaps, list, st, tr }) {
          const boxRef = useRef(null);
          // every version starts folded; hovering (or ↑/↓) unfolds one at a time
          const sel = useCell(snapSel);
          const setSel = (v) => snapSel.set(v);
          const [renaming, setRenaming] = useState(null);
          const [draft, setDraft] = useState('');
          // panel height: null = fit the content (up to the viewport), otherwise the height the user dragged to
          const [liveH, setLiveH] = useState(null);
          const liveRef = useRef(null);
          const dragRef = useRef(null);
          const storedH = st && st.snapHeight != null ? clampSnapH(st.snapHeight) : null;
          const shownH = liveH != null ? liveH : storedH;
          const maxH = () => {
            const vh = typeof window !== 'undefined' && window.innerHeight ? window.innerHeight : SNAP_H_MAX + 64;
            return Math.min(SNAP_H_MAX, Math.max(SNAP_H_MIN, Math.round(vh - 64)));
          };
          const endDrag = () => {
            if (!dragRef.current) return;
            dragRef.current = null;
            if (liveRef.current != null) { actions.setSnapHeight(liveRef.current); liveRef.current = null; }
            setLiveH(null);
          };
          const grip = {
            onPointerDown: (e) => {
              if (e.button !== 0) return;
              e.preventDefault();
              const el = boxRef.current;
              const rect = el && el.getBoundingClientRect ? el.getBoundingClientRect() : null;
              dragRef.current = { y: e.clientY, h: rect && rect.height ? rect.height : (storedH || 480) };
              if (e.currentTarget && e.currentTarget.setPointerCapture) e.currentTarget.setPointerCapture(e.pointerId);
            },
            onPointerMove: (e) => {
              const d = dragRef.current;
              if (!d) return;
              const v = Math.round(Math.max(SNAP_H_MIN, Math.min(maxH(), d.h + (e.clientY - d.y))));
              liveRef.current = v;
              setLiveH(v);
            },
            onPointerUp: endDrag, onPointerCancel: endDrag, onLostPointerCapture: endDrag,
            onDoubleClick: (e) => { e.preventDefault(); e.stopPropagation(); liveRef.current = null; setLiveH(null); actions.setSnapHeight(null); },
            onKeyDown: (e) => {
              if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
              e.preventDefault(); e.stopPropagation();
              const el = boxRef.current;
              const rect = el && el.getBoundingClientRect ? el.getBoundingClientRect() : null;
              const h0 = liveRef.current != null ? liveRef.current : (rect && rect.height ? rect.height : 480);
              const v = Math.round(Math.max(SNAP_H_MIN, Math.min(maxH(), h0 + (e.key === 'ArrowDown' ? 24 : -24))));
              liveRef.current = v;
              setLiveH(v);
              actions.setSnapHeight(v);
            },
          };
          const rows = [...snaps.saved, ...snaps.auto];
          const at = Math.min(sel, Math.max(0, rows.length - 1));
          const curSig = stripSig(st, list);
          // a page that has not loaded the catalog yet shows every saved tab as present
          const live = list && list.byId && Object.keys(list.byId).length ? (id) => !!list.byId[id] : () => true;
          useLayoutEffect(() => { const el = boxRef.current; if (el && el.focus) el.focus({ preventScroll: true }); }, []);
          useEffect(() => {
            const down = (e) => {
              const el = boxRef.current;
              if (!el || el.contains(e.target)) return;
              if (e.target && e.target.closest && e.target.closest('[data-snap-toggle]')) return; // the toolbar button toggles itself
              snapActions.close();
            };
            window.addEventListener('pointerdown', down, true);
            return () => window.removeEventListener('pointerdown', down, true);
          }, []);
          // Only keyboard selection reveals the row, and it scrolls the list itself (never the page). Hovering
          // a row also selects it, but its details simply open downward in place: the list keeps its scroll
          // position (and CSS scroll anchoring is off, so the browser cannot slide the view either).
          const [reveal, setReveal] = useState(0);
          const revealRow = () => setReveal((n) => n + 1);
          const revealSeq = useRef(0);
          useEffect(() => {
            if (!reveal || !boxRef.current) return;
            // the details grow over the transition, so keep the selected row (title and opened details) in view
            // for the whole flight instead of measuring only the first frame
            const seq = ++revealSeq.current;
            const t0 = performance.now();
            let raf = 0;
            let stop = false;
            const halt = () => { stop = true; };
            const box0 = boxRef.current.querySelector('.dms-snap-l');
            if (box0) {
              box0.addEventListener('wheel', halt, { passive: true });
              box0.addEventListener('pointerdown', halt, { passive: true });
              box0.addEventListener('touchstart', halt, { passive: true });
            }
            const step = () => {
              if (stop || seq !== revealSeq.current || !boxRef.current) return;
              const box = boxRef.current.querySelector('.dms-snap-l');
              const el = boxRef.current.querySelector('[data-sel]');
              if (box && el) {
                const lr = box.getBoundingClientRect();
                const er = el.getBoundingClientRect();
                if (er.top < lr.top) box.scrollTop -= lr.top - er.top;
                else if (er.bottom > lr.bottom) box.scrollTop += er.bottom - lr.bottom;
              }
              if (performance.now() - t0 < SNAP_SPRING_MS) raf = requestAnimationFrame(step);
            };
            raf = requestAnimationFrame(step);
            return () => {
              cancelAnimationFrame(raf);
              if (box0) {
                box0.removeEventListener('wheel', halt);
                box0.removeEventListener('pointerdown', halt);
                box0.removeEventListener('touchstart', halt);
              }
            };
          }, [reveal]);
          // A version unfolds / folds on a critically damped spring. Its height is the spring's position
          // (clamped to the target so even an interrupted flight never visibly overshoots). Rows that are
          // folding stay mounted until the spring reaches zero.
          const keepRef = useRef(new Set());
          const openIdRef = useRef(null);
          const foldRef = useRef(new Map());
          const foldRaf = useRef(0);
          const foldLast = useRef(0);
          const [, setSweep] = useState(0);
          const openedId = rows[at] ? rows[at].id : null;
          openIdRef.current = openedId;
          if (openedId) keepRef.current.add(openedId);
          const drawFold = (st) => {
            const shown = st.target > 0 ? Math.max(0, Math.min(st.value, st.target)) : Math.max(0, st.value);
            st.el.style.height = shown.toFixed(2) + 'px';
            st.content.style.opacity = Math.min(1, shown / 56).toFixed(3);
          };
          const runFolds = () => {
            if (foldRaf.current) return;
            foldLast.current = performance.now();
            const tick = (now) => {
              foldRaf.current = 0;
              const map = foldRef.current;
              const dt = Math.min(0.05, Math.max(0.001, (now - foldLast.current) / 1000));
              foldLast.current = now;
              let alive = false;
              for (const [id, st] of [...map]) {
                if (!st.moving) continue;
                let value = st.value;
                let vel = st.vel;
                let rem = dt;
                while (rem > 0) {
                  const step = Math.min(rem, 1 / 240);
                  vel += (-SNAP_SPRING_K * (value - st.target) - SNAP_SPRING_C * vel) * step;
                  value += vel * step;
                  rem -= step;
                }
                st.value = value;
                st.vel = vel;
                const closing = st.target === 0;
                if (closing && value <= 0) {
                  st.el.style.height = '0px';
                  st.content.style.opacity = '0';
                  map.delete(id);
                  if (id !== openIdRef.current) { keepRef.current.delete(id); setSweep((n) => n + 1); }
                  continue;
                }
                if (Math.abs(value - st.target) < 0.35 && Math.abs(vel) < 5) {
                  st.value = st.target;
                  st.vel = 0;
                  st.moving = false;
                  if (st.target > 0) {
                    st.el.style.height = st.target + 'px';
                    st.content.style.opacity = '1';
                  }
                  continue;
                }
                drawFold(st);
                alive = true;
              }
              if (alive) foldRaf.current = requestAnimationFrame(tick);
            };
            foldRaf.current = requestAnimationFrame(tick);
          };
          useLayoutEffect(() => {
            const box = boxRef.current;
            if (!box) return;
            const map = foldRef.current;
            const seen = new Set();
            for (const el of box.querySelectorAll('.dms-snap-x')) {
              const id = el.getAttribute('data-fold-id');
              const content = el.querySelector('.dms-snap-xc');
              if (!id || !content) continue;
              seen.add(id);
              const open = el.hasAttribute('data-open');
              const natural = Math.max(1, content.offsetHeight);
              let st = map.get(id);
              if (!st) {
                st = { el, content, natural, value: 0, vel: 0, target: 0, moving: false };
                map.set(id, st);
              }
              st.el = el;
              st.content = content;
              const prevTarget = st.target;
              st.natural = natural;
              st.target = open ? natural : 0;
              if (!st.moving && st.value === 0 && st.target === 0) continue;
              if (st.target !== prevTarget || st.value !== st.target || Math.abs(st.vel) > 5) st.moving = true;
              if (st.moving) drawFold(st);
            }
            for (const id of [...map.keys()]) if (!seen.has(id)) map.delete(id);
            for (const id of [...keepRef.current]) if (id !== openIdRef.current && !seen.has(id)) keepRef.current.delete(id);
            runFolds();
          });
          useEffect(() => () => {
            if (foldRaf.current) cancelAnimationFrame(foldRaf.current);
            foldRaf.current = 0;
            foldRef.current.clear();
          }, []);
          // Hovering a row selects it, which also folds the row that was open before. When that row sits
          // above, folding it pulls everything below upward, so the hovered row would slide away from the
          // pointer (and the pointer would land on, and open, the next row). Keep the hovered row's top
          // exactly where it was: it opens downward in place.
          const hoverAnchor = useRef(null);
          // where the pointer was when a hover opened a row: content moving under a still pointer is not a
          // new hover, so rows it slides over are not opened until the pointer itself moves
          const stillAt = useRef(null);
          const hoverRow = (i, e) => {
            if (i === at) return;
            const s = stillAt.current;
            if (s && e && e.clientX === s.x && e.clientY === s.y) return;
            const r = e && e.currentTarget && e.currentTarget.getBoundingClientRect ? e.currentTarget.getBoundingClientRect() : null;
            hoverAnchor.current = r ? { i, top: r.top } : null;
            stillAt.current = e && typeof e.clientX === 'number' ? { x: e.clientX, y: e.clientY } : null;
            setSel(i);
          };
          const onPanelMove = (e) => {
            const s = stillAt.current;
            if (s && (e.clientX !== s.x || e.clientY !== s.y)) stillAt.current = null;
          };
          useLayoutEffect(() => {
            const a = hoverAnchor.current;
            hoverAnchor.current = null;
            if (!a || a.i !== at || !boxRef.current) return;
            const list = boxRef.current.querySelector('.dms-snap-l');
            const el = boxRef.current.querySelector('[data-sel]');
            if (!list || !el) return;
            // the row above folds shut gradually, so hold the hovered row's top for the whole flight: every
            // frame that the shrinking row above pulls it upward, the list scrolls by the same amount
            const t0 = performance.now();
            let raf = 0;
            let stop = false;
            const halt = () => { stop = true; };
            list.addEventListener('wheel', halt, { passive: true });
            list.addEventListener('pointerdown', halt, { passive: true });
            list.addEventListener('touchstart', halt, { passive: true });
            const step = () => {
              if (stop) return;
              const delta = el.getBoundingClientRect().top - a.top;
              if (Math.abs(delta) > .25) list.scrollTop += delta;
              if (performance.now() - t0 < SNAP_SPRING_MS) raf = requestAnimationFrame(step);
            };
            raf = requestAnimationFrame(step);
            return () => {
              cancelAnimationFrame(raf);
              list.removeEventListener('wheel', halt);
              list.removeEventListener('pointerdown', halt);
              list.removeEventListener('touchstart', halt);
            };
          }, [at]);
          const startRename = (id, name) => { setRenaming(id); setDraft(name || ''); };
          const commitRename = () => { if (renaming) snapActions.rename(renaming, draft); setRenaming(null); };
          const restore = (sn, append) => snapActions.restore(sn.id, append ? 'append' : 'replace');
          const saveNow = () => {
            const id = snapActions.save();
            const sn = id ? findSnap(id) : null;
            if (sn) { setSel(0); revealRow(); startRename(id, sn.name); }
          };
          const onKeyDown = (e) => {
            if (e.target && e.target.tagName === 'INPUT') return;
            if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); snapActions.close(); return; }
            if (e.key === 'ArrowDown') { e.preventDefault(); setSel(Math.min(rows.length - 1, at + 1)); revealRow(); return; }
            if (e.key === 'ArrowUp') { e.preventDefault(); setSel(Math.max(0, at - 1)); revealRow(); return; }
            const sn = rows[at];
            if (!sn) return;
            if (e.key === 'Enter') { e.preventDefault(); restore(sn, e.shiftKey); return; }
            if (e.key === 'Delete') { e.preventDefault(); snapActions.remove(sn.id); return; }
            if (e.key === 'F2' && sn.kind === 'saved') { e.preventDefault(); startRename(sn.id, sn.name); }
          };
          const stop = (fn) => (e) => { e.stopPropagation(); fn(e); };
          const row = (sn, i) => {
            const isSel = i === at;
            const avail = sn.tabs.filter((x) => live(x.id)).length;
            // the strip's own order: one block per workspace, in the order the strip shows them
            const bands = [];
            const byKey = new Map();
            for (const x of sn.tabs) {
              const k = x.ws || '';
              if (!byKey.has(k)) { const b = { key: k, title: x.wsTitle || tr('wsOther'), color: x.wsColor || 'slate', tabs: [] }; byKey.set(k, b); bands.push(b); }
              byKey.get(k).tabs.push(x);
            }
            // workspace order recorded with the snapshot (same rule as the live strip)
            const order = Array.isArray(sn.wsOrder) ? cleanWsOrder(sn.wsOrder) : cleanWsOrder(st.wsOrder);
            if (order.length) {
              const rank = new Map(order.map((k, i) => [k, i]));
              bands.sort((a, b) => (rank.has(a.key) ? rank.get(a.key) : 1e9) - (rank.has(b.key) ? rank.get(b.key) : 1e9));
            }
            const same = snapSig(sn) === curSig;
            const label = sn.kind === 'saved' ? (sn.name || snapStamp(sn.at)) : tr('snapAuto');
            const tags = [];
            if (sn.kind === 'auto' && sn.reason === 'close') tags.push(tr('snapReasonClose'));
            if (sn.kind === 'auto' && sn.reason === 'restore') tags.push(tr('snapReasonRestore'));
            if (sn.kind === 'auto' && sn.page === PAGE_ID) tags.push(tr('snapThisPage'));
            if (same) tags.push(tr('snapSame'));
            return h('div', {
              key: sn.id, className: 'dms-snap-i', role: 'option', 'aria-selected': isSel,
              'data-sel': isSel ? '' : undefined, 'data-kind': sn.kind,
              title: tr('snapHint'),
              onMouseEnter: (e) => hoverRow(i, e),
            },
            h('div', { className: 'dms-snap-r1' },
              renaming === sn.id
                ? h('input', {
                  className: 'dms-snap-in', value: draft, autoFocus: true, spellCheck: false, maxLength: 60,
                  placeholder: tr('snapNamePh'), 'aria-label': tr('snapNamePh'),
                  onFocus: (e) => e.target.select(),
                  onClick: (e) => e.stopPropagation(),
                  onChange: (e) => setDraft(e.target.value),
                  onBlur: commitRename,
                  onKeyDown: (e) => {
                    e.stopPropagation();
                    if (e.key === 'Enter') { e.preventDefault(); commitRename(); if (boxRef.current) boxRef.current.focus({ preventScroll: true }); }
                    else if (e.key === 'Escape') { e.preventDefault(); setRenaming(null); if (boxRef.current) boxRef.current.focus({ preventScroll: true }); }
                  },
                })
                : h('span', { className: 'dms-snap-n' }, label),
              ...tags.map((tg) => h('span', { key: tg, className: 'dms-snap-tag', 'data-same': tg === tr('snapSame') ? '' : undefined }, tg)),
              h('span', { className: 'dms-snap-d' }, snapStamp(sn.at))),
            h('div', { className: 'dms-snap-r2' },
              h('span', { className: 'dms-snap-c' }, fmt(tr('snapTabsN'), { n: sn.tabs.length }),
                bands.length ? ` · ${fmt(tr('snapWsN'), { n: bands.length })}` : null,
                avail < sn.tabs.length ? h('em', null, ` · ${fmt(tr('snapOffN'), { n: sn.tabs.length - avail })}`) : null)),
            (isSel || keepRef.current.has(sn.id)) ? h('div', {
              className: 'dms-snap-x', 'data-fold-id': sn.id, 'data-open': isSel ? '' : undefined,
              'aria-hidden': isSel ? undefined : 'true',
            },
              h('div', { className: 'dms-snap-xin' },
                h('div', { className: 'dms-snap-xc' },
                  h('div', { className: 'dms-snap-tree' },
                    bands.map((b) => h('div', { key: b.key || '-', className: 'dms-snap-ws', style: { '--c': colorOf(b.color) } },
                      h('div', { className: 'dms-snap-wsh' },
                        h('i', { 'aria-hidden': true }),
                        h('span', { className: 'dms-snap-wn', title: b.title }, b.title),
                        h('b', null, String(b.tabs.length))),
                      h('div', { className: 'dms-snap-ts' },
                        b.tabs.map((x) => {
                          const ok = live(x.id);
                          const sum = list && list.byId ? list.byId[x.id] : undefined;
                          return h('div', { key: x.id, className: 'dms-snap-t', 'data-off': ok ? undefined : '' },
                            h('span', { className: 'dms-snap-tn' }, ok && sum ? titleOf(sum, tr) : (x.title || tr('untitled'))),
                            sn.pinned.includes(x.id) ? h('span', { className: 'dms-snap-pin', 'aria-hidden': true }, h(Icon.pin)) : null,
                            ok ? null : h('em', null, tr('snapOff')));
                        }))))),
                  h('div', { className: 'dms-snap-acts' },
                    h('button', { type: 'button', className: 'dms-snap-b', 'data-primary': '', disabled: !avail, onClick: stop(() => restore(sn, false)) }, tr('snapReplace')),
                    h('button', { type: 'button', className: 'dms-snap-b', 'data-append': '', disabled: !avail, onClick: stop(() => restore(sn, true)) }, tr('snapAppend')),
                    h('span', { className: 'dms-snap-sp' }),
                    sn.kind === 'saved'
                      ? h('button', { type: 'button', className: 'dms-snap-b', 'data-ghost': '', onClick: stop(() => startRename(sn.id, sn.name)) }, tr('rename'))
                      : h('button', {
                        type: 'button', className: 'dms-snap-b', 'data-ghost': '', title: tr('snapKeepHint'),
                        onClick: stop(() => { const id = snapActions.keep(sn.id); const kept = id ? findSnap(id) : null; if (kept) { setSel(0); startRename(id, kept.name); } }),
                      }, tr('snapKeep')),
                    h('button', { type: 'button', className: 'dms-snap-b', 'data-ghost': '', 'data-danger': '', onClick: stop(() => snapActions.remove(sn.id)) }, tr('snapDelete'))))))
              : null);
          };
          return h('div', {
            ref: boxRef, className: 'dms-menu dms-snap', role: 'dialog', 'aria-label': tr('snapTitle'), tabIndex: -1,
            style: shownH != null ? { height: shownH + 'px' } : undefined,
            onKeyDown, onMouseMove: onPanelMove, onContextMenu: (e) => e.preventDefault(),
          },
          h('div', { className: 'dms-snap-h' },
            h('span', { className: 'dms-snap-badge', 'aria-hidden': true }, h(Icon.snap)),
            h('span', { className: 'dms-snap-ttl' }, h('b', null, tr('snapTitle')), h('small', null, tr('snapSub'))),
            h('button', { type: 'button', className: 'dms-snap-save', onClick: saveNow, title: `${tr('snapSave')}  Alt+Shift+S` }, h(Icon.plus), h('span', null, tr('snapSave')))),
          h('div', { className: 'dms-snap-l', role: 'listbox', 'aria-label': tr('snapTitle') },
            h('div', { className: 'dms-snap-sec', 'data-sec': 'saved' }, h('b', null, tr('snapSaved')), h('span', { className: 'dms-snap-cnt' }, String(snaps.saved.length))),
            snaps.saved.length
              ? h('div', { className: 'dms-snap-grid' }, snaps.saved.map((sn, i) => row(sn, i)))
              : h('div', { className: 'dms-snap-e' }, tr('snapEmptySaved')),
            h('div', { className: 'dms-snap-sec', 'data-sec': 'auto', title: tr('snapAutoHint') }, h('b', null, tr('snapAuto')), h('span', { className: 'dms-snap-cnt' }, String(snaps.auto.length))),
            h('div', { className: 'dms-snap-note' }, tr('snapAutoHint')),
            snaps.auto.length
              ? h('div', { className: 'dms-snap-tl' }, snaps.auto.map((sn, i) => row(sn, snaps.saved.length + i)))
              : h('div', { className: 'dms-snap-e' }, tr('snapEmptyAuto'))),
          h('div', { className: 'dms-stack-f' }, h('span', { className: 'dms-stack-hint' }, tr('snapHint'))),
          h('div', {
            className: 'dms-snap-grip', role: 'separator', 'aria-orientation': 'horizontal', 'aria-label': tr('snapResize'),
            'aria-valuemin': SNAP_H_MIN, 'aria-valuemax': SNAP_H_MAX, 'aria-valuenow': shownH != null ? shownH : undefined,
            tabIndex: 0, title: tr('snapResizeHint'), 'data-active': liveH != null ? '' : undefined, ...grip,
          }));
        }

        // The corner pill for snapshots: confirms a save or a restore (with undo), and offers the last strip back.
        function SnapNote({ note, tr, below }) {
          const dismiss = () => snapNote.set(null);
          let text = '';
          const buttons = [];
          if (note.kind === 'offer') {
            text = fmt(tr('snapOffer'), { n: note.n });
            buttons.push(h('button', { key: 'go', type: 'button', className: 'dms-undo-b', onClick: () => { snapNote.set(null); snapActions.restore(note.id, 'replace'); } }, tr('snapOfferGo')));
            buttons.push(h('button', { key: 'view', type: 'button', className: 'dms-note-l', onClick: () => { snapNote.set(null); snapActions.open(); } }, tr('snapOfferView')));
          } else if (note.kind === 'restored') {
            text = fmt(tr('snapRestored'), { name: note.name });
            if (note.undo) buttons.push(h('button', { key: 'undo', type: 'button', className: 'dms-undo-b', onClick: () => snapActions.undo() }, tr('undo')));
          } else if (note.kind === 'appended') {
            text = fmt(tr('snapAppended'), { name: note.name });
          } else if (note.kind === 'saved') {
            text = fmt(tr('snapNoted'), { name: note.name });
            buttons.push(h('button', { key: 'view', type: 'button', className: 'dms-note-l', onClick: () => { snapNote.set(null); snapActions.open(); } }, tr('snapView')));
          } else if (note.kind === 'empty') text = tr('snapNothing');
          else if (note.kind === 'gone') text = tr('snapGone');
          return h('div', { className: 'dms-undo dms-note', role: 'status', 'data-kind': note.kind, 'data-below': below ? '' : undefined },
            note.kind === 'offer' ? h('span', { className: 'dms-note-i', 'aria-hidden': true }, h(Icon.snap)) : null,
            h('span', { className: 'dms-undo-t' }, text),
            ...buttons,
            h('button', { type: 'button', className: 'dms-undo-x', 'aria-label': tr('close'), onClick: dismiss }, h(Icon.close)));
        }

        function statusOf(id, summary, st, warmMap, isCurrent, ignoreUnread) {
          if (st && st.pendingInteraction) return 'awaiting';
          const running = st && st.running !== undefined ? st.running : (summary && summary.running);
          if (running) return 'running';
          if (st && st.completionUnread && !ignoreUnread) return 'unread';
          const w = warmMap.get(id);
          if ((isCurrent || w === 'pending') && st && st.running === undefined && w !== 'ready') return 'connecting';
          if (!isCurrent && !w) return 'cold';
          return 'idle';
        }
        // A run that ended in an error outranks "finished, unread" until its tab is opened again.
        const stateWithError = (id, base, errors) => (errors.has(id) && (base === 'unread' || base === 'idle') ? 'error' : base);
        const statusLabel = { awaiting: 'stAwaiting', running: 'stRunning', unread: 'stUnread', error: 'stError', connecting: 'stConnecting', idle: 'stIdle', cold: 'stCold' };

        // marquee: reveal the full title on hover by scrolling the text, only when it overflows
        const startMarquee = (tabEl) => {
          const label = tabEl.querySelector('.dms-label');
          const inner = label && label.firstElementChild;
          if (!inner) return;
          if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
          // The inner span is inline, whose scrollWidth is always 0; measure the clipping box instead.
          const overflow = label.scrollWidth - label.clientWidth;
          if (overflow <= 2) return;
          const shift = overflow + 10;
          tabEl.style.setProperty('--dms-shift', `${-shift}px`);
          tabEl.style.setProperty('--dms-dur', `${Math.max(1.6, shift / 38).toFixed(2)}s`);
          tabEl.setAttribute('data-marquee', '');
        };
        const stopMarquee = (tabEl) => { tabEl.removeAttribute('data-marquee'); };

        // One foot of the selected tab, drawn left-to-right: a short run along the floor line, a quarter
        // arc, then a short run up the side line. Both ends sit on the centre line of the line they meet
        // (the floor line's centre is half its width above the floor; the side line's is half its width in
        // from the tab's edge) and overlap it, so foot and line read as one stroke. The tab itself starts
        // on a whole pixel — the name tags are rounded up to one — which is what keeps a 2px rail and a
        // 2px arc on the same device columns instead of a pixel apart.
        //   box: `wing + stroke` wide (the tab's edge is at x = wing), `foot` tall (the side line stops there)
        // Each side is drawn in its own coordinates (no mirroring: a flipped box moves the side line
        // across its centre and lands it one column off the real one).
        // The paper is one box (the sheet, down to the floor) plus the two corners the feet turn out of.
        // The corner fills stop exactly at the tab's edge, so no two of them overlap: a translucent paper
        // colour then composites once everywhere. Splitting the box into a body and a band instead leaves a
        // seam, because each part's backdrop-filter sees a different piece of what is behind it.
        const footOf = (grouped, side) => {
          const s = grouped ? 2 : 1;
          const wing = grouped ? 14 : 11;
          const foot = grouped ? 12 : 9;
          const r = grouped ? 9 : 7; // a little under the foot height, so a crisp vertical run continues the side line first
          const y = foot - s / 2;
          const w = wing + s;
          if (side === 'r') {
            const x = s / 2; // the right side line's centre, half a stroke in from the tab's right edge
            const d = `M${w} ${y}H${x + r}A${r} ${r} 0 0 1 ${x} ${y - r}V0`;
            return { w, h: foot, d };
          }
          // The arc's centre has to be (x - r, y - r): that is the only one of the two the endpoints allow
          // that leaves the rail horizontally and arrives at the side line vertically, i.e. that hugs the
          // tab. The other centre bulges outward and reads as a shelf a few pixels above the floor.
          // Travelling from below the centre to right of it is a decreasing angle, hence sweep 0.
          const x = wing + s / 2;
          const d = `M0 ${y}H${x - r}A${r} ${r} 0 0 0 ${x} ${y - r}V0`;
          return { w, h: foot, d };
        };
        // The paper outline, in the surface's own coordinates (width W = tab + 2 wings, height H):
        // up the left side, round the two top corners, down the right side, and into each foot along the
        // centre line of its curve (same centres and radii as the feet, so paper and stroke cannot part).
        const paperPath = (W, H, grouped, R) => {
          const s = grouped ? 2 : 1;
          const wing = grouped ? 14 : 11;
          const r = grouped ? 9 : 7;
          const yA = H - s / 2;                 // rail centre line
          const xl = wing + s / 2;              // left side line centre
          const xr = W - wing - s / 2;          // right side line centre
          const n = (v) => Math.round(v * 100) / 100;
          return `M${n(xl - r)} ${n(H)}V${n(yA)}A${r} ${r} 0 0 0 ${n(xl)} ${n(yA - r)}H${wing}V${R}`
            + `A${R} ${R} 0 0 1 ${wing + R} 0H${n(W - wing - R)}A${R} ${R} 0 0 1 ${n(W - wing)} ${R}`
            + `V${n(yA - r)}H${n(xr)}A${r} ${r} 0 0 0 ${n(xr + r)} ${n(yA)}V${n(H)}Z`;
        };
        function Paper(p) {
          const ref = useRef(null);
          useLayoutEffect(() => {
            const el = ref.current;
            const box = el && el.parentElement;
            if (!el || !box || typeof getComputedStyle !== 'function' || !('offsetWidth' in box)) return undefined;
            const shape = () => {
              const W = box.offsetWidth, H = box.offsetHeight;
              if (!(W > 0 && H > 0)) return;
              const R = parseFloat(getComputedStyle(el).getPropertyValue('--dms-R')) || (p.grouped ? 10 : 8);
              el.style.clipPath = `path('${paperPath(W, H, !!p.grouped, R)}')`;
              el.setAttribute('data-shaped', '');
            };
            shape();
            if (typeof ResizeObserver !== 'function') return undefined;
            const ro = new ResizeObserver(shape);
            ro.observe(box);
            return () => ro.disconnect();
          }, [p.grouped]);
          return h('span', { ref, className: 'dms-surface-c', 'data-dms-sheet': '' });
        }
        function Shoulder(p) {
          const f = footOf(!!p.grouped, p.side);
          return h('svg', { width: f.w, height: f.h, viewBox: `0 0 ${f.w} ${f.h}`, 'aria-hidden': true, focusable: 'false' },
            h('path', { key: 1, d: f.d, style: { fill: 'none', stroke: 'var(--dms-o)', strokeWidth: 'var(--dms-ow)' } }));
        }

        const Tab = memo(function Tab(p) {
          const { id, index, title, state, selected, focusable, pinned, renaming, draft, dropSide, dragging, renameError, cwd, api, gcolor, wsColor, inGroup } = p;
          const tip = [title, p.pinnedLabel, p.stateLabel, cwd].filter(Boolean).join('\n');
          return h('div', {
            'data-id': id,
            className: 'dms-tab',
            role: 'tab',
            'aria-selected': selected,
            'aria-label': `${title}, ${p.stateLabel}`,
            tabIndex: focusable ? 0 : -1,
            title: renameError ? `${p.renameFailedLabel}\n${tip}` : tip,
            'data-state': state,
            'data-cold': state === 'cold',
            'data-pinned': pinned || undefined,
            'data-dragging': dragging || undefined,
            'data-drop': dropSide,
            'data-grouped': gcolor ? true : undefined,
            'data-renaming': renaming || undefined,
            style: wsColor ? { '--dms-w': wsColor, ...(gcolor ? { '--dms-g': gcolor } : {}) } : (gcolor ? { '--dms-g': gcolor } : undefined),
            onClick: () => { if (!renaming) api.current.activate(id); },
            onDoubleClick: (e) => { e.preventDefault(); api.current.startRename(id); },
            onAuxClick: (e) => { if (e.button === 1) { e.preventDefault(); if (!pinned) api.current.close(id); } },
            onMouseDown: (e) => { if (e.button === 1) e.preventDefault(); },
            onMouseEnter: (e) => { if (!renaming) startMarquee(e.currentTarget); },
            onMouseLeave: (e) => stopMarquee(e.currentTarget),
            onContextMenu: (e) => api.current.openMenuAt('tab', id, e.currentTarget, e),
            onKeyDown: (e) => api.current.onTabKeyDown(e, id),
            draggable: !renaming,
            onDragStart: (e) => api.current.dragStart(e, id),
            onDragOver: (e) => api.current.dragOver(e, id),
            onDrop: (e) => api.current.drop(e, id),
            onDragEnd: () => api.current.dragEnd(),
          },
          h('span', { className: 'dms-sig', 'data-state': state, 'aria-hidden': true }, h('i'), h('i'), h('i')),
          wsColor ? h('span', { className: 'dms-wsbar', 'aria-hidden': true }) : null,
          renaming
            ? h('input', {
              className: 'dms-input', value: draft, autoFocus: true, 'aria-label': p.renameLabel, spellCheck: false,
              onChange: (e) => api.current.setDraft(e.target.value),
              onFocus: (e) => e.target.select(),
              onBlur: () => api.current.commitRename(),
              onClick: (e) => e.stopPropagation(),
              onDoubleClick: (e) => e.stopPropagation(),
              onKeyDown: (e) => {
                e.stopPropagation();
                if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); }
                else if (e.key === 'Escape') { e.preventDefault(); api.current.cancelRename(id); }
              },
            })
            : h('span', { className: 'dms-label' }, h('span', null, title)),
          index < 9 && !renaming ? h('span', { className: 'dms-key', 'aria-hidden': true }, String(index + 1)) : null,
          pinned
            ? h('button', {
              type: 'button', className: 'dms-x dms-unpin', tabIndex: -1, 'aria-label': p.unpinLabel, title: p.unpinLabel, draggable: false,
              onClick: (e) => { e.stopPropagation(); api.current.togglePin(id); },
              onDoubleClick: (e) => e.stopPropagation(),
            }, h(Icon.pin))
            : null,
          h('button', {
            type: 'button', className: 'dms-x', tabIndex: -1, 'aria-label': p.closeLabel, title: p.closeLabel, draggable: false,
            onClick: (e) => { e.stopPropagation(); api.current.close(id); },
            onDoubleClick: (e) => e.stopPropagation(),
          }, h(Icon.close)),
          // the selected tab's sheet and its two feet live inside the tab, so they can never drift from it
          selected ? h('span', { className: 'dms-surface', 'data-grouped': inGroup ? '' : undefined, 'aria-hidden': true },
            h(Paper, { key: 'c', grouped: !!inGroup }),
            h(Shoulder, { key: 'l', side: 'l', grouped: !!inGroup }),
            h(Shoulder, { key: 'r', side: 'r', grouped: !!inGroup })) : null);
        });

        // left edge in the title bar: after the Desktop-owned menu, measured by hit-testing the caption row
        // The Desktop preload mounts its menubar (应用 / 编辑 in DSH NEXT) as a shadow host `[data-windows-menu]`.
        const desktopMenu = () => document.querySelector('[data-windows-menu]');
        function measureMenuEnd(stripEl) {
          const menuHost = desktopMenu();
          if (menuHost) {
            const r = menuHost.getBoundingClientRect();
            if (r.width > 0 && r.right > 0) return Math.round(r.right) + 12;
          }
          const rootStyle = getComputedStyle(document.documentElement);
          const tbH = parseFloat(rootStyle.getPropertyValue('--dsh-windows-titlebar-height')) || 40;
          const start = parseFloat(rootStyle.getPropertyValue('--dsh-windows-menu-start')) || 48;
          const y = Math.round(tbH / 2);
          let end = start;
          const limit = Math.min(window.innerWidth / 2, start + 520);
          for (let x = start; x < limit; x += 10) {
            for (const el of document.elementsFromPoint(x, y)) {
              if (el === document.documentElement || el === document.body) continue;
              if (stripEl && stripEl.contains(el)) continue;
              const r = el.getBoundingClientRect();
              if (r.height > tbH + 1 || r.top < -1 || r.width > 320) continue; // columns, frame, large layers
              if (r.right > end) end = r.right;
              break;
            }
          }
          return Math.round(end) + 12;
        }

        // bottom-edge resize handle; drives the title bar in the caption row, the bar itself below the header
        function HeightGrip({ host }) {
          const [active, setActive] = useState(false);
          const startRef = useRef(null);
          const titlebar = host === 'overlay';
          const onPointerDown = (e) => {
            if (e.button !== 0) return;
            e.preventDefault();
            const st = store.get();
            const cur = titlebar
              ? (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--dsh-windows-titlebar-height')) || TB_DEFAULT)
              : (st.barHeight != null ? st.barHeight : BAR_DEFAULT);
            startRef.current = { y: e.clientY, h: cur };
            e.currentTarget.setPointerCapture(e.pointerId);
            setActive(true);
          };
          const onPointerMove = (e) => {
            if (!startRef.current) return;
            const v = startRef.current.h + (e.clientY - startRef.current.y);
            if (titlebar) liveHeight.set(clampTb(v)); else liveBar.set(clampBar(v));
          };
          const end = () => {
            if (!startRef.current) return;
            startRef.current = null;
            setActive(false);
            const cell = titlebar ? liveHeight : liveBar;
            const v = cell.get();
            if (v != null) { if (titlebar) actions.setTitlebarHeight(v); else actions.setBarHeight(v); }
            cell.set(null);
          };
          return h('div', {
            className: 'dms-grip', 'data-active': active ? '' : undefined, title: t(titlebar ? 'tbDragHint' : 'barDragHint'), 'aria-hidden': true,
            onPointerDown, onPointerMove, onPointerUp: end, onPointerCancel: end, onLostPointerCapture: end,
            onDoubleClick: () => (titlebar ? actions.setTitlebarHeight(null) : actions.setBarHeight(null)),
          });
        }

        // Switching Session remounts the tab bar, and a fresh strip starts scrolled to the left. Keep the
        // last horizontal scroll per host so the new strip starts where the old one was; revealing the
        // newly selected tab then scrolls only as far as that tab needs, not to the start of its Workspace.
        const stripScroll = new Map();
        function TabBar({ host, list, statusMap, panelNull, placement, hasTitlebar }) {
          const st = useStoreState();
          const warmMap = useCell(warm);
          const liveBarH = useCell(liveBar);
          const barH = liveBarH != null ? liveBarH : (st.barHeight != null ? st.barHeight : BAR_DEFAULT);
          const rightbarExpanded = useCell(rightbarCell);
          const bottomPresent = useCell(bottomCell);
          const rs = optional('sidebarRight');
          const rsSub = useCallback((f) => (rs && rs.mounted && rs.mounted.subscribe ? rs.mounted.subscribe(f) : () => {}), [rs]);
          const rsGet = useCallback(() => (rs && rs.mounted && rs.mounted.getSnapshot ? rs.mounted.getSnapshot() : undefined), [rs]);
          const rightbarMounted = useSyncExternalStore(rsSub, rsGet, rsGet);
          const [menu, setMenu] = useState(null);
          const [renaming, setRenaming] = useState(null);
          const [draft, setDraft] = useState('');
          const [overrides, setOverrides] = useState({});
          const [renameError, setRenameError] = useState(null);
          const [drag, setDrag] = useState(null); // { id | gid, over, side }
          const [gRenaming, setGRenaming] = useState(null);
          const [gDraft, setGDraft] = useState('');
          const [tip, setTip] = useState(null); // { kind: 'ws' | 'group', key, x, y }
          const tipShow = useRef(0);
          const tipHide = useRef(0);
          const undoBatch = useCell(undoCell);
          const stackOpen = useCell(stackCell);
          const snaps = useCell(snapCell);
          const snapIsOpen = useCell(snapOpen);
          const allOpen = useCell(allOpenCell);
          const allQuery = useCell(allQueryCell);
          const note = useCell(snapNote);
          useEffect(() => {
            if (!note) return undefined;
            const at = note.at;
            const ms = note.kind === 'offer' ? 30000 : note.kind === 'restored' && note.undo ? 9000 : 5000;
            const timer = setTimeout(() => { const now = snapNote.get(); if (now && now.at === at) snapNote.set(null); }, ms);
            return () => clearTimeout(timer);
          }, [note && note.at]);
          useEffect(() => {
            if (!undoBatch) return undefined;
            const at = undoBatch.at;
            const timer = setTimeout(() => {
              const now = undoCell.get();
              if (now && now.at === at) undoCell.set(null);
            }, UNDO_MS);
            return () => clearTimeout(timer);
          }, [undoBatch && undoBatch.at]);
          const zh = t('groupUnnamed') === ZH.groupUnnamed;
          const stripRef = useRef(null);
          const scrollRef = useRef(null);
          const tabsRef = useRef(null);
          const closeMenu = useCallback(() => setMenu(null), []);

          const cur = currentOf(list);
          const tabs = visibleTabs(list, st);
          const shown = shownTabs(list, st);
          const pinnedSet = new Set(st.pinned);
          const groupById = new Map(st.groups.map((g) => [g.id, g]));
          const activeId = panelNull ? cur : undefined;
          // publish the most urgent status across the whole tab bar for the browser tab icon
          const unseen = useCell(unseenDone);
          const readMap = useCell(readShared);
          const pendingMap = useCell(pendingShared);
          const errSet = useCell(errors);
          const RANK = { awaiting: 5, error: 4, running: 3, unread: 2, connecting: 1 };
          const states = new Map();
          const unreadCandidates = new Set(); // shown as unread before cross-page read facts are applied
          const readElsewhere = new Set();    // unread here, but some page has shown it since the run ended
          let curState = null;
          if (list.byId) {
            const nowMs = Date.now();
            // pending interactions published by other live pages (this page's own come from the host directly)
            let remotePending = null;
            const pendingIds = Object.keys(pendingMap);
            if (pendingIds.length) {
              const alive = alivePages();
              remotePending = new Set(pendingIds.filter((pid) => {
                const e = pendingMap[pid];
                return isObj(e) && e.page !== PAGE_ID && alive.has(e.page);
              }));
            }
            for (const id of tabs) {
              const summary = list.byId[id];
              const status = statusMap.get(id);
              let s = statusOf(id, summary, status, warmMap, id === cur);
              s = stateWithError(id, s, errSet);
              const running = status && status.running !== undefined ? status.running : (summary && summary.running);
              // a tab this page has not loaded yet cannot see its pending interaction; another page may
              if (s !== 'awaiting' && running && remotePending && remotePending.has(id)) s = 'awaiting';
              if (unseen.has(id) && s !== 'awaiting' && s !== 'running') s = 'unread';
              if (s === 'unread') {
                unreadCandidates.add(id);
                const since = unreadSince.has(id) ? unreadSince.get(id) : nowMs;
                if ((readMap[id] || 0) >= since - READ_SKEW_MS) {
                  readElsewhere.add(id);
                  s = statusOf(id, summary, status, warmMap, id === cur, true);
                }
              }
              s = stateWithError(id, s, errSet);
              states.set(id, s);
              if ((RANK[s] || 0) > (RANK[curState] || 0)) curState = s;
            }
          }
          // attention routing and the toolbar count read the states this render produced
          stateFacts.map = states;
          // a state the user has now seen is no longer a call for attention; a state that *changed* is
          for (const [id, acked] of stateFacts.seen) {
            const now = states.get(id);
            if (now === undefined || now !== acked) stateFacts.seen.delete(id);
          }
          const curGroup = activeId && st.groupOf[activeId] ? groupById.get(st.groupOf[activeId]) : null;
          useEffect(() => { if (curGroup && curGroup.collapsed) actions.groupSet(curGroup.id, { collapsed: false }); }, [curGroup && curGroup.id, curGroup && curGroup.collapsed]);
          const readShowKey = useRef(null);
          useEffect(() => {
            const prev = lastStates.map;
            lastStates.map = new Map([...prev, ...states]);
            for (const id of [...lastStates.map.keys()]) if (!list.byId || !list.byId[id]) lastStates.map.delete(id);
            const hidden = typeof document !== 'undefined' && document.hidden;
            let next = null;
            for (const [id, s] of states) {
              const was = prev.get(id);
              const busy = s === 'running' || s === 'awaiting';
              if ((busy || readElsewhere.has(id)) && unseen.has(id)) { next = next || new Set(unseen); next.delete(id); }
              else if (hidden && !busy && (was === 'running' || was === 'awaiting') && !unseen.has(id)) { next = next || new Set(unseen); next.add(id); }
            }
            if (next) unseenDone.set(next);
            const now = Date.now();
            for (const id of unreadCandidates) if (!unreadSince.has(id)) unreadSince.set(id, now);
            for (const id of [...unreadSince.keys()]) if (!unreadCandidates.has(id)) unreadSince.delete(id);
            // looking at the current session in a visible page counts as reading it, for every page
            const curWas = cur ? prev.get(cur) : undefined;
            const curNow = cur ? states.get(cur) : undefined;
            const curEnded = (curWas === 'running' || curWas === 'awaiting') && curNow !== 'running' && curNow !== 'awaiting';
            if (cur && !hidden && panelNull && (curEnded || readShowKey.current !== cur)) { readShowKey.current = cur; noteRead(cur); }
            if (hidden) readShowKey.current = null;
          });
          useEffect(() => {
            if (typeof document.addEventListener !== 'function') return undefined;
            const onVis = () => {
              if (document.hidden) return;
              const c = currentOf(listSnap());
              if (c) { readShowKey.current = c; noteRead(c); }
            };
            document.addEventListener('visibilitychange', onVis);
            return () => document.removeEventListener('visibilitychange', onVis);
          }, []);
          // publish the sessions this page knows are waiting for an answer
          const pendingKey = [...statusMap].filter(([, v]) => v && v.pendingInteraction).map(([k]) => k).sort().join('|');
          useEffect(() => { writePendingFacts(pendingKey ? pendingKey.split('|') : []); }, [pendingKey]);
          useEffect(() => {
            const cs = stripRef.current ? getComputedStyle(stripRef.current) : null;
            const accent = cs ? cs.getPropertyValue('--dms-accent').trim() : '';
            const warn = cs ? cs.getPropertyValue('--dms-warn').trim() : '';
            const prev = tabSignal.get();
            if (!curState) { if (prev) tabSignal.set(null); return; }
            if (!prev || prev.state !== curState || prev.accent !== accent || prev.warn !== warn) tabSignal.set({ state: curState, accent, warn });
          });
          useEffect(() => () => tabSignal.set(null), []);

          // Name tags are as wide as their text, which is a fractional width, and every tab after a tag
          // inherits that fraction. A selected tab's side line and its feet are drawn by different boxes,
          // and on a fractional x the browser can snap them to neighbouring device pixels — a visible one-
          // pixel step. Pinning each tag to the next whole pixel keeps the tabs on integer x. A tag that is
          // being squeezed (shrink mode) is left alone: its width is the bar's to decide, and pinning the
          // squeezed width would make the squeeze permanent.
          useLayoutEffect(() => {
            const root = stripRef.current;
            if (!root || typeof root.querySelectorAll !== 'function') return;
            for (const tag of root.querySelectorAll('.dms-gchip,.dms-wchip')) {
              tag.style.width = '';
              const w = tag.getBoundingClientRect().width;
              const name = tag.querySelector('.dms-gname');
              const squeezed = name ? name.scrollWidth > name.clientWidth + 1 : false;
              if (!squeezed && w > 0 && Math.abs(w - Math.round(w)) > 0.01) tag.style.width = `${Math.ceil(w)}px`;
            }
            syncCuts();
          });

          // title-bar placement: start after the native menu
          useLayoutEffect(() => {
            if (host !== 'overlay') return undefined;
            let raf = 0;
            const measure = () => {
              cancelAnimationFrame(raf);
              raf = requestAnimationFrame(() => {
                const el = stripRef.current;
                if (el) el.style.setProperty('--dms-menu-end', `${measureMenuEnd(el)}px`);
              });
            };
            // the menu mounts after us, and its width changes with the language and once the font loads
            let ro = null; let watched = null;
            const watchMenu = () => {
              const m = desktopMenu();
              if (m === watched) return;
              if (ro) ro.disconnect();
              watched = m;
              if (m && typeof ResizeObserver === 'function') { ro = new ResizeObserver(measure); ro.observe(m); }
              measure();
            };
            measure();
            watchMenu();
            const late = setTimeout(watchMenu, 600);
            const mo = new MutationObserver(measure);
            mo.observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'class', 'data-fullscreen', 'lang'] });
            const mount = new MutationObserver(watchMenu);
            if (document.body) mount.observe(document.body, { childList: true });
            mount.observe(document.documentElement, { childList: true });
            // collapsing the sidebar moves the menu right (--dsh-windows-menu-start via :has), without a size change
            const side = new MutationObserver(measure);
            if (document.body) side.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['data-sidebar-collapsed'] });
            window.addEventListener('resize', measure);
            let fontsOff = () => {};
            try { const f = document.fonts; if (f && f.addEventListener) { f.addEventListener('loadingdone', measure); fontsOff = () => f.removeEventListener('loadingdone', measure); } } catch (_) { /* no font events */ }
            return () => { cancelAnimationFrame(raf); clearTimeout(late); mo.disconnect(); mount.disconnect(); side.disconnect(); if (ro) ro.disconnect(); fontsOff(); window.removeEventListener('resize', measure); };
          }, [host]);

          // Where the selected tab cuts the floor line: its sheet's box (the tab plus both feet), in the
          // coordinates of the strip (the hairline, clipped to the visible part of the tab row) and of each
          // group / band it sits in (their rails). Written straight to the DOM, like the fades.
          const syncCuts = () => {
            const strip = stripRef.current;
            if (!strip || typeof strip.querySelectorAll !== 'function') return;
            const set = (el, a, b) => {
              if (b > a) { el.style.setProperty('--dms-cut-a', `${a}px`); el.style.setProperty('--dms-cut-b', `${b}px`); el.setAttribute('data-cut', ''); }
              else if (el.hasAttribute('data-cut')) { el.style.removeProperty('--dms-cut-a'); el.style.removeProperty('--dms-cut-b'); el.removeAttribute('data-cut'); }
            };
            const sheet = strip.querySelector('.dms-tab[aria-selected="true"] > .dms-surface');
            const r = sheet ? sheet.getBoundingClientRect() : null;
            const owners = r ? [sheet.closest('.dms-group'), sheet.closest('.dms-band')].filter(Boolean) : [];
            for (const el of strip.querySelectorAll('[data-cut]')) if (!owners.includes(el)) set(el, 0, 0);
            if (!r) { set(strip, 0, 0); return; }
            const s = strip.getBoundingClientRect();
            const sc = scrollRef.current;
            const v = sc ? sc.getBoundingClientRect() : s;
            set(strip, Math.max(r.left, v.left) - s.left, Math.min(r.right, v.right) - s.left);
            for (const el of owners) { const b = el.getBoundingClientRect(); set(el, r.left - b.left, r.right - b.left); }
          };
          // overflow fades; written straight to the DOM to avoid re-rendering on scroll
          const syncGeometry = useCallback(() => {
            syncCuts();
            const sc = scrollRef.current;
            if (sc) {
              stripScroll.set(host, sc.scrollLeft);
              const f = [];
              if (sc.scrollLeft > 2) f.push('l');
              if (sc.scrollLeft + sc.clientWidth < sc.scrollWidth - 2) f.push('r');
              const v = f.join(' ');
              if ((sc.getAttribute('data-fade') || '') !== v) { if (v) sc.setAttribute('data-fade', v); else sc.removeAttribute('data-fade'); }
            }
          }, [host]);
          // A tab is as wide as its title wants, so the width it asks for has to be measured, not declared:
          // lay the tab out unconstrained, read the width, hand it back as --dms-nat (the cap that keeps a
          // short title from growing to fill the bar), then drop from a narrow tab what no longer fits. All
          // of it happens in one synchronous pass, so a narrower bar never paints half-measured tabs.
          const measureTabs = useCallback(() => {
            const tabsEl = tabsRef.current;
            if (!tabsEl || typeof tabsEl.querySelectorAll !== 'function') return;
            const tabs = [];
            for (const el of tabsEl.querySelectorAll('.dms-tab')) {
              if (el.hasAttribute('data-renaming')) { el.style.removeProperty('--dms-nat'); continue; }
              el.removeAttribute('data-nokey'); el.removeAttribute('data-nolabel'); el.removeAttribute('data-noclose');
              tabs.push(el);
            }
            if (!tabs.length) return;
            // three passes over the whole row (write, read, write) instead of a write-and-read per tab: one
            // forced layout for the lot rather than two per tab
            const kept = tabs.map((el) => [el.style.flex, el.style.width]);
            for (const el of tabs) { el.style.flex = '0 0 auto'; el.style.width = 'auto'; }
            const nat = tabs.map((el) => Math.ceil(el.getBoundingClientRect().width));
            tabs.forEach((el, i) => {
              el.style.flex = kept[i][0]; el.style.width = kept[i][1];
              const v = `${nat[i]}px`;
              if (el.style.getPropertyValue('--dms-nat') !== v) el.style.setProperty('--dms-nat', v);
            });
            // now that every cap is in place, a tab that had to give up width drops its number key, then its
            // title, then its close button — the same order the shrink mode always used
            const used = tabs.map((el) => el.getBoundingClientRect().width);
            tabs.forEach((el, i) => {
              if (used[i] < 96) el.setAttribute('data-nokey', '');
              if (used[i] < 64) el.setAttribute('data-nolabel', '');
              if (used[i] < 48) el.setAttribute('data-noclose', '');
            });
          }, []);
          // Titles matter to the layout: a tab is measured against its own text, so a renamed Session (or a
          // language switch) has to be measured again.
          const titleKey = shown.map((id) => overrides[id] || titleOf(list.byId[id], t)).join('|');
          const layoutKey = `${shown.join('|')}#${st.pinned.join('|')}#${renaming || ''}#${gRenaming || ''}#${JSON.stringify(st.groups)}#${titleKey}`;
          // Restore the strip's position before anything is revealed, so a remount does not start from the left.
          useLayoutEffect(() => {
            const sc = scrollRef.current;
            const kept = stripScroll.get(host);
            if (sc && kept > 0 && Math.abs(sc.scrollLeft - kept) > 0.5) sc.scrollLeft = kept;
          }, [host]);
          useLayoutEffect(() => { measureTabs(); syncGeometry(); }, [measureTabs, syncGeometry, layoutKey]);
          useEffect(() => {
            const el = activeId && tabsRef.current ? tabsRef.current.querySelector(`[data-id="${cssEscape(activeId)}"]`) : null;
            const sc = scrollRef.current;
            if (!el || !sc) return;
            // The smallest move that brings the selected tab fully into view; its Workspace may stay cropped.
            const v = sc.getBoundingClientRect();
            const r = el.getBoundingClientRect();
            if (r.left < v.left) sc.scrollLeft -= v.left - r.left;
            else if (r.right > v.right) sc.scrollLeft += r.right - v.right;
          }, [activeId]);
          useEffect(() => {
            if (typeof ResizeObserver !== 'function') return undefined;
            let raf = 0;
            const ro = new ResizeObserver(() => {
              cancelAnimationFrame(raf);
              raf = requestAnimationFrame(() => { measureTabs(); syncGeometry(); });
            });
            if (scrollRef.current) ro.observe(scrollRef.current);
            if (tabsRef.current) ro.observe(tabsRef.current);
            return () => { cancelAnimationFrame(raf); ro.disconnect(); };
          }, [measureTabs, syncGeometry]);
          // drop optimistic titles once the catalog catches up
          useEffect(() => {
            const keys = Object.keys(overrides);
            if (!keys.length) return;
            const stale = keys.filter((id) => { const s = list.byId[id]; return !s || (s.title && s.title.trim() === overrides[id]); });
            if (stale.length) setOverrides((o) => { const n = { ...o }; for (const id of stale) delete n[id]; return n; });
          }, [list, overrides]);
          useEffect(() => {
            if (!renameError) return undefined;
            const tm = setTimeout(() => setRenameError(null), 2400);
            return () => clearTimeout(tm);
          }, [renameError]);

          const focusTab = (id) => {
            const el = tabsRef.current && tabsRef.current.querySelector(`[data-id="${cssEscape(id)}"]`);
            if (el) el.focus();
          };
          const openMenuAt = (kind, id, el, ev) => {
            let x; let y;
            if (ev) {
              ev.preventDefault(); ev.stopPropagation();
            }
            const r = el.getBoundingClientRect();
            // trust pointer coordinates only when they land on the anchor; otherwise anchor below it
            const inside = ev && ev.type === 'contextmenu' && ev.clientX >= r.left - 1 && ev.clientX <= r.right + 1 && ev.clientY >= r.top - 1 && ev.clientY <= r.bottom + 1;
            if (inside) { x = ev.clientX + 2; y = Math.max(ev.clientY + 2, r.bottom + 2); }
            else { x = r.left; y = r.bottom + 4; }
            setMenu({ kind, id, x, y });
          };
          const startRename = (id) => {
            setMenu(null);
            setRenameError(null);
            setRenaming(id);
            setDraft(overrides[id] || titleOf(list.byId[id], t));
          };

          // stable callback bag for memoised tabs
          const api = useRef(null);
          api.current = {
            activate: actions.activate,
            close: (id) => actions.close([id]),
            togglePin: actions.togglePin,
            startRename,
            setDraft,
            openMenuAt,
            cancelRename: (id) => { setRenaming(null); requestAnimationFrame(() => focusTab(id)); },
            commitRename: async () => {
              const id = renaming;
              const value = draft.trim();
              setRenaming(null);
              if (!id || !value || value === titleOf(list.byId[id], t)) return;
              setOverrides((o) => ({ ...o, [id]: value }));
              try {
                const r = await actions.rename(id, value);
                if (!r.ok) throw new Error('rename');
              } catch (_) {
                setOverrides((o) => { const n = { ...o }; delete n[id]; return n; });
                setRenameError(id);
              }
            },
            onTabKeyDown: (e, id) => {
              if (renaming) return;
              const k = e.key;
              const index = shown.indexOf(id);
              if (e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey && (e.code === 'KeyG' || e.code === 'KeyU' || e.code === 'KeyC')) {
                e.preventDefault();
                if (e.code === 'KeyG') actions.groupNew([id]);
                else if (e.code === 'KeyU') actions.groupRemove(id);
                else if (st.groupOf[id]) actions.groupToggle(st.groupOf[id]);
                requestAnimationFrame(() => focusTab(id));
                return;
              }
              if ((k === 'ArrowRight' || k === 'ArrowLeft') && e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
                e.preventDefault();
                actions.shiftTab(id, k === 'ArrowRight' ? 1 : -1);
                requestAnimationFrame(() => focusTab(id));
                return;
              }
              if ((k === 'ArrowRight' || k === 'ArrowLeft') && e.altKey && e.shiftKey) {
                e.preventDefault();
                actions.step(k === 'ArrowRight' ? 1 : -1);
                return;
              }
              if ((k === 'ArrowRight' || k === 'ArrowLeft') && !e.altKey && !e.shiftKey) {
                e.preventDefault();
                const n = shown[(index + (k === 'ArrowRight' ? 1 : -1) + shown.length) % shown.length];
                if (n) focusTab(n);
                return;
              }
              if (k === 'Home' || k === 'End') { e.preventDefault(); focusTab(k === 'Home' ? shown[0] : shown[shown.length - 1]); return; }
              if (k === 'Enter' || k === ' ') { e.preventDefault(); actions.activate(id); return; }
              if (k === 'Delete' || k === 'Backspace') { e.preventDefault(); if (!pinnedSet.has(id)) actions.close([id]); return; }
              if (k === 'F2') { e.preventDefault(); startRename(id); return; }
              if (k === 'ContextMenu' || (k === 'F10' && e.shiftKey)) { e.preventDefault(); openMenuAt('tab', id, e.currentTarget, null); }
            },
            dragStart: (e, id) => {
              e.dataTransfer.effectAllowed = 'move';
              try { e.dataTransfer.setData('application/x-dsh-session-tab', id); e.dataTransfer.setData('text/plain', titleOf(list.byId[id], t)); } catch (_) { /* ignore */ }
              stopMarquee(e.currentTarget);
              setDrag({ id, over: null, side: null });
            },
            dragOver: (e, id) => {
              if (!drag) return;
              const r = e.currentTarget.getBoundingClientRect();
              const x = e.clientX - r.left;
              let side = x < r.width / 2 ? 'before' : 'after';
              if (drag.gid) {
                // a whole group: lands between units, never on the pinned or inside itself
                if (pinnedSet.has(id) || st.groupOf[id] === drag.gid) return;
              } else if (drag.id === id) return;
              else if (!pinnedSet.has(drag.id) && !pinnedSet.has(id) && !st.groupOf[id] && x > r.width * 0.3 && x < r.width * 0.7) side = 'merge'; // onto a loose tab: a new group of the two
              e.preventDefault();
              e.stopPropagation();
              e.dataTransfer.dropEffect = 'move';
              if (drag.over !== id || drag.side !== side) setDrag({ ...drag, over: id, side });
            },
            drop: (e, id) => {
              if (!drag) return;
              e.preventDefault();
              e.stopPropagation();
              if (drag.gid) actions.groupMoveTo(drag.gid, id, drag.side);
              else {
                if (pinnedSet.has(drag.id) !== pinnedSet.has(id)) actions.togglePin(drag.id);
                if (drag.side === 'merge') actions.dropTo(drag.id, id, 'after', true);
                else actions.dropTo(drag.id, id, drag.side, false);
              }
              setDrag(null);
            },
            dragEnd: () => setDrag(null),
            // group chips
            chipDragStart: (e, gid) => {
              e.dataTransfer.effectAllowed = 'move';
              try { e.dataTransfer.setData('application/x-dsh-session-group', gid); } catch (_) { /* ignore */ }
              setDrag({ gid, over: null, side: null });
            },
            chipDragOver: (e, gid) => {
              if (!drag) return;
              const r = e.currentTarget.getBoundingClientRect();
              let side;
              if (drag.gid) { if (drag.gid === gid) return; side = e.clientX < r.left + r.width / 2 ? 'before' : 'after'; }
              else side = e.clientX < r.left + r.width * 0.35 ? 'before' : 'into';
              e.preventDefault(); e.stopPropagation();
              e.dataTransfer.dropEffect = 'move';
              const over = `g:${gid}`;
              if (drag.over !== over || drag.side !== side) setDrag({ ...drag, over, side });
            },
            chipDrop: (e, gid) => {
              if (!drag) return;
              e.preventDefault(); e.stopPropagation();
              const members = st.tabs.filter((x) => st.groupOf[x] === gid);
              if (drag.gid) { if (members.length) actions.groupMoveTo(drag.gid, drag.side === 'before' ? members[0] : members[members.length - 1], drag.side); }
              else {
                if (pinnedSet.has(drag.id)) actions.togglePin(drag.id);
                if (drag.side === 'into') actions.dropToGroup(drag.id, gid);
                else actions.dropBeforeGroup(drag.id, gid);
              }
              setDrag(null);
            },
            pinDragOver: (e) => {
              if (!drag || drag.gid || pinnedSet.has(drag.id)) return;
              e.preventDefault(); e.stopPropagation();
              if (drag.over !== 'pin') setDrag({ ...drag, over: 'pin', side: 'into' });
            },
            pinDrop: (e) => {
              if (!drag || drag.gid) return;
              e.preventDefault(); e.stopPropagation();
              if (!pinnedSet.has(drag.id)) actions.togglePin(drag.id);
              setDrag(null);
            },
            endDragOver: (e) => {
              if (!drag || e.target !== e.currentTarget) return;
              e.preventDefault();
              if (drag.over !== 'end') setDrag({ ...drag, over: 'end', side: 'after' });
            },
            endDrop: (e) => {
              if (!drag || e.target !== e.currentTarget) return;
              e.preventDefault();
              if (drag.gid) { const last = [...st.tabs].reverse().find((x) => !pinnedSet.has(x) && st.groupOf[x] !== drag.gid); if (last) actions.groupMoveTo(drag.gid, last, 'after'); }
              else actions.dropToEnd(drag.id);
              setDrag(null);
            },
            startGroupRename: (gid) => { setMenu(null); setGRenaming(gid); setGDraft((groupById.get(gid) || {}).name || ''); },
            commitGroupRename: () => { const gid = gRenaming; setGRenaming(null); if (gid) actions.groupSet(gid, { name: gDraft }); },
            cancelGroupRename: () => setGRenaming(null),
            // hover preview: a short delay in, a longer one out so the pointer can travel into the card
            hoverTip: (kind, key, el) => {
              clearTimeout(tipShow.current);
              clearTimeout(tipHide.current);
              tipShow.current = setTimeout(() => {
                const r = el.getBoundingClientRect();
                setTip({ kind, key, x: Math.round(r.left), y: Math.round(r.bottom + 6) });
              }, 220);
            },
            keepTip: () => { clearTimeout(tipHide.current); },
            leaveTip: () => {
              clearTimeout(tipShow.current);
              clearTimeout(tipHide.current);
              tipHide.current = setTimeout(() => setTip(null), 260);
            },
          };

          const labels = {
            closeLabel: t('close'), unpinLabel: t('unpin'), renameLabel: t('rename'), renameFailedLabel: t('renameFailed'), pinnedLabel: t('pinned'),
          };
          const firstFocusable = activeId && shown.includes(activeId) ? activeId : shown[0];
          const pc = tabs.filter((id) => pinnedSet.has(id)).length;
          const tabNodes = [];
          const wsMeta = new Map();
          // before tabEl: pinned tabs are drawn first and already need the workspace view
          const { bands, multi, wsv } = layoutBands(list, st);
          const tabEl = (id) => {
            const summary = list.byId[id];
            const isPinned = pinnedSet.has(id);
            const g = st.groupOf[id] ? groupById.get(st.groupOf[id]) : null;
            const state = states.get(id) || statusOf(id, summary, statusMap.get(id), warmMap, id === cur);
            const i = shown.indexOf(id);
            const wkey = wsv.keyOf(id);
            if (!wsMeta.has(wkey)) wsMeta.set(wkey, wsv.meta(wkey));
            return h(Tab, {
              key: id, id, api,
              index: i,
              gcolor: g ? colorOf(g.color) : undefined,
              wsColor: multi && !isPinned ? undefined : wsMeta.get(wkey).color,
              inGroup: multi || isPinned || !!g,
              title: overrides[id] || titleOf(summary, t),
              state, stateLabel: t(statusLabel[state]),
              selected: id === activeId,
              focusable: id === firstFocusable,
              pinned: isPinned,
              renaming: renaming === id,
              draft: renaming === id ? draft : '',
              dropSide: drag && drag.over === id && drag.id !== id ? drag.side : undefined,
              dragging: !!(drag && drag.id === id),
              renameError: renameError === id,
              cwd: summary && summary.cwd,
              closeLabel: labels.closeLabel, unpinLabel: labels.unpinLabel, renameLabel: labels.renameLabel,
              renameFailedLabel: labels.renameFailedLabel, pinnedLabel: isPinned ? labels.pinnedLabel : '',
            });
          };
          // pinned tabs: a special group at the front, a pin for its chip
          const pinnedIds = tabs.filter((id) => pinnedSet.has(id));
          if (pinnedIds.length) {
            tabNodes.push(h('div', {
              key: '__pinned', className: 'dms-group', 'data-kind': 'pinned', role: 'group', 'aria-label': t('pinned'),
              'data-drop': drag && drag.over === 'pin' ? 'into' : undefined,
            },
            h('span', {
              className: 'dms-gchip', 'data-kind': 'pinned', title: t('pinned'), 'aria-hidden': true,
              onDragOver: (e) => api.current.pinDragOver(e), onDrop: (e) => api.current.pinDrop(e),
            }, h(Icon.pin)),
            ...pinnedIds.map(tabEl)));
          }
          const RANKG = { awaiting: 4, error: 3, running: 2, unread: 1 };
          const urgentOf = (ids) => { let u = null; for (const id of ids) { const s = states.get(id); if ((RANKG[s] || 0) > (RANKG[u] || 0)) u = s; } return u; };
          // one manual group as it appears inside one container (a band, or the whole strip)
          const groupNode = (gid, members) => {
            const g = groupById.get(gid);
            if (!g) return null;
            const urgent = urgentOf(members);
            const name = g.name;
            const label = name || t('groupUnnamed');
            const tip = `${label} · ${members.length} ${t('groupTabs')}\n${g.collapsed ? t('groupExpand') : t('groupCollapse')}  Alt+Shift+C`;
            const overChip = drag && drag.over === `g:${gid}`;
            return h('div', {
              key: `g:${gid}`, className: 'dms-group', role: 'group', 'aria-label': label,
              'data-collapsed': g.collapsed || undefined, 'data-dragging': drag && drag.gid === gid ? true : undefined,
              'data-drop': overChip && drag.side === 'before' ? 'before' : overChip && drag.side === 'after' ? 'after' : undefined,
              style: { '--dms-g': colorOf(g.color), '--dms-gink': inkOf(g.color) },
            },
            gRenaming === gid
              ? h('input', {
                className: 'dms-ginput', value: gDraft, autoFocus: true, spellCheck: false, 'aria-label': t('groupRename'), placeholder: t('groupUnnamed'),
                onChange: (e) => setGDraft(e.target.value), onFocus: (e) => e.target.select(),
                onBlur: () => api.current.commitGroupRename(),
                onKeyDown: (e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); } else if (e.key === 'Escape') { e.preventDefault(); api.current.cancelGroupRename(); } },
              })
              : h('div', {
                className: 'dms-gchip', role: 'button', tabIndex: 0, 'aria-expanded': !g.collapsed, title: tip,
                'data-named': name ? true : undefined, 'data-drop': overChip && drag.side === 'into' ? 'into' : undefined,
                draggable: true,
                onClick: () => actions.groupToggle(gid),
                onDoubleClick: (e) => { e.preventDefault(); api.current.startGroupRename(gid); },
                onContextMenu: (e) => openMenuAt('group', gid, e.currentTarget, e),
                onMouseEnter: (e) => api.current.hoverTip('group', gid, e.currentTarget),
                onMouseLeave: () => api.current.leaveTip(),
                onKeyDown: (e) => {
                  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); actions.groupToggle(gid); }
                  else if (e.key === 'F2') { e.preventDefault(); api.current.startGroupRename(gid); }
                  else if (e.key === 'ArrowDown') { e.preventDefault(); api.current.hoverTip('group', gid, e.currentTarget); }
                  else if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) { e.preventDefault(); openMenuAt('group', gid, e.currentTarget, null); }
                },
                onDragStart: (e) => api.current.chipDragStart(e, gid),
                onDragOver: (e) => api.current.chipDragOver(e, gid),
                onDrop: (e) => api.current.chipDrop(e, gid),
                onDragEnd: () => api.current.dragEnd(),
              },
              name ? h('span', { className: 'dms-gname' }, name) : null,
              g.collapsed || !name ? h('span', { className: 'dms-gcount' }, String(members.length)) : null,
              g.collapsed && urgent ? h('span', { className: 'dms-gsig', 'data-state': urgent, 'aria-hidden': true }) : null),
            ...(g.collapsed ? [] : members.map(tabEl)));
          };
          // loose tabs and manual groups of one container, in tab order
          const containerUnits = (ids) => {
            const out = [];
            const seen = new Set();
            for (const id of ids) {
              const gid = st.groupOf[id];
              if (!gid) { out.push(tabEl(id)); continue; }
              if (seen.has(gid)) continue;
              seen.add(gid);
              const node = groupNode(gid, ids.filter((x) => st.groupOf[x] === gid));
              if (node) out.push(node);
            }
            return out;
          };
          if (multi) {
            for (const band of bands) {
              const meta = band.meta;
              const urgent = urgentOf(band.all);
              const overBand = drag && drag.over === `w:${band.key}`;
              tabNodes.push(h('div', {
                key: `w:${band.key}`, className: 'dms-band', role: 'group', 'aria-label': `${t('wsScope')} · ${meta.title}`,
                'data-collapsed': band.collapsed || undefined, 'data-state': urgent || undefined,
                'data-has-active': band.ids.indexOf(activeId) >= 0 || undefined,
                'data-drop': overBand ? 'into' : undefined,
                style: { '--dms-w': meta.color, '--dms-wink': inkOf(meta.colorId) },
              },
              h('div', {
                className: 'dms-wchip', role: 'button', tabIndex: 0, 'aria-expanded': !band.collapsed,
                title: `${meta.title}${meta.path ? `\n${meta.path}` : ''}\n${band.all.length} ${t('groupTabs')} · ${band.collapsed ? t('groupExpand') : t('groupCollapse')}`,
                onClick: () => actions.setWsCollapsed(band.key, !band.collapsed),
                onContextMenu: (e) => openMenuAt('ws', band.key, e.currentTarget, e),
                onMouseEnter: (e) => api.current.hoverTip('ws', band.key, e.currentTarget),
                onMouseLeave: () => api.current.leaveTip(),
                onKeyDown: (e) => {
                  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); actions.setWsCollapsed(band.key, !band.collapsed); }
                  else if (e.key === 'ArrowDown') { e.preventDefault(); api.current.hoverTip('ws', band.key, e.currentTarget); }
                  else if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) { e.preventDefault(); openMenuAt('ws', band.key, e.currentTarget, null); }
                },
              },
              h('span', { className: 'dms-wdot', 'aria-hidden': true }),
              h('span', { className: 'dms-gname' }, meta.title),
              h('span', { className: 'dms-gcount' }, String(band.all.length)),
              band.collapsed && urgent ? h('span', { className: 'dms-gsig', 'data-state': urgent, 'aria-hidden': true }) : null,
              band.collapsed ? h('span', { className: 'dms-wchev', 'aria-hidden': true }) : null),
              ...containerUnits(band.ids)));
            }
          } else if (bands.length) {
            tabNodes.push(...containerUnits(bands[0].ids));
          }

          const placementItems = (close) => {
            const items = [
              h(Head, { key: 'ph' }, t('placement')),
              h(MenuItem, { key: 'pt', role: 'menuitemradio', checked: placement === 'titlebar', disabled: !hasTitlebar, label: t('placeTitlebar'), hint: hasTitlebar ? null : t('titlebarOnly'), onSelect: () => actions.setPlacement('titlebar'), close }),
              h(MenuItem, { key: 'pb', role: 'menuitemradio', checked: placement === 'below', label: t('placeBelow'), onSelect: () => actions.setPlacement('below'), close }),
            ];
            if (placement === 'titlebar' && hasTitlebar) {
              const curH = st.titlebarHeight != null ? st.titlebarHeight : TB_DEFAULT;
              const names = { 32: 'tbCompact', 36: 'tbDefault', 40: 'tbStandard', 44: 'tbRoomy' };
              items.push(h(Sep, { key: 'hs' }), h(Head, { key: 'hh' }, `${t('tbHeight')} · ${curH}px`));
              for (const v of TB_PRESETS) {
                items.push(h(MenuItem, { key: `h${v}`, role: 'menuitemradio', checked: curH === v, label: t(names[v]), hint: `${v}px`, onSelect: () => actions.setTitlebarHeight(v === TB_DEFAULT ? null : v), close }));
              }
            } else {
              const curH = st.barHeight != null ? st.barHeight : BAR_DEFAULT;
              const names = { 32: 'tbCompact', 38: 'tbDefault', 44: 'tbRoomy', 50: 'tbXL' };
              items.push(h(Sep, { key: 'hs' }), h(Head, { key: 'hh' }, `${t('barHeight')} · ${curH}px`));
              for (const v of BAR_PRESETS) {
                items.push(h(MenuItem, { key: `h${v}`, role: 'menuitemradio', checked: curH === v, label: t(names[v]), hint: `${v}px`, onSelect: () => actions.setBarHeight(v === BAR_DEFAULT ? null : v), close }));
              }
            }
            // only the in-pane bar has a row to move: the Desktop title bar has its own place
            if (host === 'leading') {
              items.push(
                h(Sep, { key: 'ls' }), h(Head, { key: 'lh' }, t('layoutHead')),
                h(MenuItem, { key: 'l-top', role: 'menuitemradio', checked: st.layout !== 'stacked', label: t('layoutTop'), onSelect: () => actions.setLayout('top'), close }),
                h(MenuItem, { key: 'l-stacked', role: 'menuitemradio', checked: st.layout === 'stacked', label: t('layoutStacked'), onSelect: () => actions.setLayout('stacked'), close }),
              );
            }
            items.push(
              h(Sep, { key: 'os' }), h(Head, { key: 'oh' }, t('overflowHead')),
              h(MenuItem, { key: 'o-scroll', role: 'menuitemradio', checked: st.overflow !== 'shrink', label: t('overflowScroll'), onSelect: () => actions.setOverflow('scroll'), close }),
              h(MenuItem, { key: 'o-shrink', role: 'menuitemradio', checked: st.overflow === 'shrink', label: t('overflowShrink'), onSelect: () => actions.setOverflow('shrink'), close }),
              // which build is live, so a problem report can name it without opening devtools
              h(Sep, { key: 'vs' }), h(Head, { key: 'vh' }, `v${BUILD}`),
            );
            return items;
          };

          let menuEl = null;
          if (menu) {
            const close = closeMenu;
            let items;
            if (menu.kind === 'tab') {
              const id = menu.id;
              const i = tabs.indexOf(id);
              const isPinned = pinnedSet.has(id);
              const groupStart = isPinned ? 0 : pc;
              const groupEnd = isPinned ? pc - 1 : tabs.length - 1;
              const othersClosable = tabs.some((x) => x !== id && !pinnedSet.has(x));
              const rightClosable = tabs.slice(i + 1).some((x) => !pinnedSet.has(x));
              items = [
                h(MenuItem, { key: 'o', label: t('open'), disabled: id === activeId, onSelect: () => actions.activate(id), close }),
                h(MenuItem, { key: 'p', label: isPinned ? t('unpin') : t('pin'), onSelect: () => actions.togglePin(id), close }),
                h(MenuItem, { key: 'r', label: t('rename'), hint: 'F2', onSelect: () => startRename(id), close }),
                h(MenuItem, { key: 'n', label: t('newTab'), hint: 'Alt+Shift+N', onSelect: () => actions.newSession(id), close }),
                h(MenuItem, { key: 'f', label: t('fork'), hint: 'Fork', onSelect: () => actions.fork(id), close }),
                h(Sep, { key: 'sg' }),
                h(MenuItem, { key: 'gn', label: t('groupNew'), hint: 'Alt+Shift+G', disabled: isPinned, onSelect: () => actions.groupNew([id]), close }),
                ...(isPinned ? [] : (() => {
                  const others = st.groups.filter((g) => g.id !== st.groupOf[id]);
                  return others.length ? [h(Head, { key: 'gh' }, t('groupAddTo')),
                    ...others.slice(0, 8).map((g) => h(MenuItem, { key: `ga${g.id}`, dot: colorOf(g.color), label: g.name || `${t('groupUnnamed')} · ${st.tabs.filter((x) => st.groupOf[x] === g.id).length}`, onSelect: () => actions.groupAdd(id, g.id), close }))] : [];
                })()),
                st.groupOf[id] ? h(MenuItem, { key: 'gr', label: t('groupRemove'), hint: 'Alt+Shift+U', onSelect: () => actions.groupRemove(id), close }) : null,
                h(Sep, { key: 's1' }),
                h(MenuItem, { key: 'ml', label: t('moveLeft'), hint: 'Shift+←', disabled: i <= groupStart, onSelect: () => actions.shiftTab(id, -1), close }),
                h(MenuItem, { key: 'mr', label: t('moveRight'), hint: 'Shift+→', disabled: i < 0 || i >= groupEnd, onSelect: () => actions.shiftTab(id, 1), close }),
                h(Sep, { key: 's2' }),
                h(MenuItem, { key: 'c', label: t('close'), hint: 'Alt+Shift+W', onSelect: () => actions.close([id]), close }),
                h(MenuItem, { key: 'co', label: t('closeOthers'), disabled: !othersClosable, onSelect: () => actions.closeOthers(id), close }),
                st.groupOf[id] ? h(MenuItem, { key: 'cgo', label: t('closeGroupOthers'), onSelect: () => actions.closeGroupOthers(id), close }) : null,
                h(MenuItem, { key: 'cr', label: t('closeRight'), disabled: !rightClosable, onSelect: () => actions.closeRight(id), close }),
                h(MenuItem, { key: 'ro', label: t('reopen'), hint: 'Alt+Shift+T', disabled: !st.closed.length, onSelect: () => actions.reopen(), close }),
                h(Sep, { key: 's3' }),
                ...placementItems(close),
              ];
            } else if (menu.kind === 'ws') {
              const key = menu.id;
              const band = bands.find((b) => b.key === key);
              const meta = band ? band.meta : wsv.meta(key);
              const collapsed = !!(band && band.collapsed);
              items = [
                h(Head, { key: 'wh' }, `${t('wsScope')} · ${meta.title}`),
                h(MenuItem, { key: 'wn', label: t('wsNewSession'), hint: 'Alt+Shift+N', onSelect: () => actions.newSessionIn(key), close }),
                h(MenuItem, { key: 'wc', label: collapsed ? t('groupExpand') : t('groupCollapse'), onSelect: () => actions.setWsCollapsed(key, !collapsed), close }),
                h(Sep, { key: 's0' }),
                h(Head, { key: 'ch' }, t('wsColor')),
                h(Swatches, { key: 'sw', value: st.wsColor[key] || meta.colorId, zh, onPick: (c) => actions.wsSet(key, { color: c }), close }),
                h(Sep, { key: 's1' }),
                h(MenuItem, { key: 'wcl', label: t('wsCloseAll'), onSelect: () => actions.closeWs(key), close }),
                h(MenuItem, { key: 'woff', label: t('wsHide'), onSelect: () => actions.setWsBands(false), close }),
              ];
            } else if (menu.kind === 'group') {
              const gid = menu.id;
              const g = groupById.get(gid);
              if (g) {
                const [a, b] = (() => { let x = -1; let y = -1; st.tabs.forEach((id, k) => { if (st.groupOf[id] === gid) { if (x < 0) x = k; y = k; } }); return [x, y]; })();
                items = [
                  h(MenuItem, { key: 'rn', label: t('groupRename'), hint: 'F2', onSelect: () => api.current.startGroupRename(gid), close }),
                  h(Head, { key: 'ch' }, t('groupColor')),
                  h(Swatches, { key: 'sw', value: g.color, zh, onPick: (c) => actions.groupSet(gid, { color: c }), close }),
                  h(Sep, { key: 's0' }),
                  h(MenuItem, { key: 'tg', label: g.collapsed ? t('groupExpand') : t('groupCollapse'), hint: 'Alt+Shift+C', onSelect: () => actions.groupToggle(gid), close }),
                  h(MenuItem, { key: 'nt', label: t('groupNewTab'), onSelect: () => actions.groupNewTab(gid), close }),
                  h(Sep, { key: 's1' }),
                  h(MenuItem, { key: 'ml', label: t('groupMoveLeft'), disabled: a <= pc, onSelect: () => actions.groupShift(gid, -1), close }),
                  h(MenuItem, { key: 'mr', label: t('groupMoveRight'), disabled: b < 0 || b >= st.tabs.length - 1, onSelect: () => actions.groupShift(gid, 1), close }),
                  h(Sep, { key: 's2' }),
                  h(MenuItem, { key: 'ug', label: t('groupUngroup'), onSelect: () => actions.ungroup(gid), close }),
                  h(MenuItem, { key: 'cl', label: t('groupClose'), onSelect: () => actions.groupClose(gid), close }),
                ];
              } else items = [];
            } else if (menu.kind === 'history') {
              items = [h(Head, { key: 'h' }, t('recent'))];
              if (!st.closed.length) items.push(h(MenuItem, { key: 'e', label: t('recentEmpty'), disabled: true, onSelect: () => {}, close }));
              st.closed.slice(0, 12).forEach((c, k) => {
                const live = list.byId[c.id];
                items.push(h(MenuItem, { key: c.id, label: live ? titleOf(live, t) : (c.title || t('untitled')), hint: k === 0 ? 'Alt+Shift+T' : null, disabled: !live, onSelect: () => actions.reopen(c.id), close }));
              });
              if (st.closed.length) items.push(h(Sep, { key: 's' }), h(MenuItem, { key: 'clr', label: t('clearRecent'), onSelect: actions.clearClosed, close }));
            } else {
              items = [
                h(MenuItem, { key: 'n', label: t('newTab'), hint: 'Alt+Shift+N', onSelect: () => actions.newSession(), close }),
                h(MenuItem, { key: 'ro', label: t('reopen'), hint: 'Alt+Shift+T', disabled: !st.closed.length, onSelect: () => actions.reopen(), close }),
                h(MenuItem, { key: 'stk', label: t('stackTitle'), hint: 'Alt+Shift+T', disabled: !st.closed.length, onSelect: () => actions.openStack(), close }),
                h(Sep, { key: 'sn' }),
                h(MenuItem, { key: 'snap-save', label: t('snapSaveMenu'), hint: 'Alt+Shift+S', onSelect: () => snapActions.quickSave(), close }),
                h(MenuItem, { key: 'snap-open', label: t('snapOpenMenu'), onSelect: () => snapActions.open(), close }),
                h(Sep, { key: 's' }),
                h(MenuItem, { key: 'wb', role: 'menuitemradio', checked: st.wsBands !== false, label: t('wsHide'), onSelect: () => actions.setWsBands(st.wsBands === false), close }),
                h(Sep, { key: 's2' }),
                ...placementItems(close),
              ];
            }
            menuEl = h(Menu, { x: menu.x, y: menu.y, onClose: closeMenu, label: t('tablist') }, items);
          }

          // the new-session screen has no tabs to show: leave the strip out
          // entirely rather than drawing an empty bar with a placeholder
          if (!tabs.length) return null;
          const otherPlacement = placement === 'titlebar' ? 'below' : 'titlebar';
          const rightbarDisabled = !rs || !rightbarMounted;
          const attentionIds = [...states.entries()].filter(([id, s]) => ATTENTION_RANK[s] > 0 && stateFacts.seen.get(id) !== s).map(([id]) => id);
          const isBackground = (target) => target === stripRef.current || (target.classList && (target.classList.contains('dms-tabs') || target.classList.contains('dms-scroll') || target.classList.contains('dms-tools')));

          // hover preview of the chip under the pointer
          let previewEl = null;
          if (tip) {
            const band = tip.kind === 'ws' ? bands.find((b) => b.key === tip.key) : null;
            const g = tip.kind === 'group' ? groupById.get(tip.key) : null;
            const ids = band ? band.all : bands.reduce((acc, b) => acc.concat(b.all.filter((id) => st.groupOf[id] === tip.key)), []);
            if (band || g) {
              previewEl = h(Preview, {
                x: tip.x, y: tip.y, tr: t, list, states, ids,
                title: band ? band.meta.title : (g.name || t('groupUnnamed')),
                hint: t('previewHint'),
                newLabel: band ? t('wsNewSession') : t('groupNewTab'),
                onStay: () => api.current.keepTip(),
                onLeave: () => api.current.leaveTip(),
                onPick: (id) => { setTip(null); actions.activate(id); },
                onNew: () => {
                  setTip(null);
                  if (band) actions.newSessionIn(tip.key); else actions.groupNewTab(tip.key);
                },
              });
            }
          }
          const stackEl = stackOpen ? h(StackPanel, {
            items: st.closed,
            list,
            t,
            onRestore: (id, background) => { stackCell.set(false); actions.reopen(id, { background }); },
            onForget: (id) => actions.forgetClosed(id),
            onClear: () => actions.clearClosed(),
            onClose: () => stackCell.set(false),
          }) : null;
          const snapEl = snapIsOpen ? h(SnapPanel, { key: 'snap', snaps, list, st, tr: t }) : null;
          const allEl = allOpen ? h(AllTabsPanel, {
            list, st, states, tr: t, query: allQuery, onQuery: (v) => allQueryCell.set(v),
            onPick: (id) => { allDragCell.set(null); allSelCell.set(-1); allFoldDismissCell.set(null); allMenuCell.set(null); allOpenCell.set(false); actions.activate(id); },
            onClose: () => { allDragCell.set(null); allSelCell.set(-1); allFoldDismissCell.set(null); allMenuCell.set(null); allOpenCell.set(false); },
          }) : null;
          const noteEl = note ? h(SnapNote, { note, tr: t, below: !!undoBatch }) : null;

          return h('div', {
            ref: stripRef, className: 'dms-strip', 'data-host': host, 'data-placement': placement,
            // which build is live: one glance in the inspector, instead of guessing from the shape on screen
            'data-version': BUILD,
            'data-layout': host === 'leading' ? (st.layout === 'stacked' ? 'stacked' : 'top') : undefined,
            'data-overflow': st.overflow === 'shrink' ? 'shrink' : 'scroll', 'data-bands': multi ? '' : undefined,
            style: host === 'leading' ? { '--dms-bar': `${barH}px` } : undefined,
            onContextMenu: (e) => { if (isBackground(e.target)) openMenuAt('strip', null, e.currentTarget, e); },
            onDoubleClick: (e) => { if (e.target.classList && (e.target.classList.contains('dms-tabs') || e.target.classList.contains('dms-scroll'))) actions.newSession(); },
          },
          // the tab list sits in a fixed cell at the very start of the bar, as tall as the bar, outside the
          // scrolling tabs so it never moves
          h('div', { className: 'dms-lead' },
            h('button', {
              type: 'button', className: 'dms-btn dms-lead-b', 'data-all-toggle': '', 'aria-label': t('allTitle'), 'aria-haspopup': 'dialog', 'aria-expanded': allOpen,
              'aria-pressed': allOpen, title: `${t('allTitle')} · ${t('allButton')}`, onClick: () => allActions.toggle(),
            }, h(Icon.list))),
          h('div', {
            ref: scrollRef, className: 'dms-scroll',
            onScroll: syncGeometry,
            onWheel: (e) => { const sc = scrollRef.current; if (sc && Math.abs(e.deltaY) > Math.abs(e.deltaX) && sc.scrollWidth > sc.clientWidth) sc.scrollLeft += e.deltaY; },
          },
          h('div', {
            ref: tabsRef, className: 'dms-tabs', role: 'tablist', 'aria-label': t('tablist'), 'aria-orientation': 'horizontal',
            'data-drop-end': drag && drag.over === 'end' ? true : undefined,
            onDragOver: (e) => api.current.endDragOver(e), onDrop: (e) => api.current.endDrop(e),
          },
            tabs.length ? tabNodes : h('span', { className: 'dms-empty' }, t('noTabs')))),
          h('div', { className: 'dms-tools' },
            h('button', { type: 'button', className: 'dms-btn', 'aria-label': t('newTab'), title: `${t('newTab')}  Alt+Shift+N`, onClick: () => actions.newSession(), onContextMenu: (e) => openMenuAt('strip', null, e.currentTarget, e) }, h(Icon.plus)),
            h('button', {
              type: 'button', className: 'dms-btn', 'aria-label': t('stackTitle'), 'aria-haspopup': 'dialog', 'aria-expanded': stackOpen,
              title: `${t('stackTitle')}  Alt+Shift+T`, onClick: () => (stackOpen ? stackCell.set(false) : actions.openStack()),
            }, h(Icon.history)),
            h('button', {
              type: 'button', className: 'dms-btn', 'data-snap-toggle': '', 'aria-label': t('snapTitle'), 'aria-haspopup': 'dialog', 'aria-expanded': snapIsOpen,
              title: `${t('snapTitle')} · ${t('snapButton')}`, onClick: () => snapActions.toggle(),
            }, h(Icon.snap)),
            attentionIds.length ? h('button', {
              type: 'button', className: 'dms-attn', 'aria-label': t('attnJump'), title: `${attentionIds.length} ${t('attnMany')}  Alt+Shift+J`,
              onClick: () => actions.attention(1),
            }, h(Icon.bell), h('span', null, String(attentionIds.length))) : null),
          h('div', { className: 'dms-tools', 'data-end': '' },
            // shown only where a title bar exists: in the browser the bar can
            // only sit under the conversation header, so the switch has nothing
            // to switch to
            hasTitlebar ? h('button', {
              type: 'button', className: 'dms-btn', 'aria-label': t('swapPlacement'),
              title: `${t('swapPlacement')} → ${t(otherPlacement === 'titlebar' ? 'placeTitlebar' : 'placeBelow')}`,
              onClick: () => actions.setPlacement(otherPlacement),
            }, h(Icon.swap)) : null,
            // in the browser the bar lives in the pane, so it has two rows to choose from
            host === 'leading' ? h('button', {
              type: 'button', className: 'dms-btn', 'aria-pressed': st.layout !== 'stacked',
              'aria-label': t('swapLayout'),
              title: `${t('swapLayout')} → ${st.layout === 'stacked' ? t('layoutHintTop') : t('layoutHintStacked')}`,
              onClick: () => actions.setLayout(st.layout === 'stacked' ? 'top' : 'stacked'),
            }, (st.layout === 'stacked' ? Icon.layoutStacked : Icon.layoutTop)()) : null,
            h('span', { className: 'dms-sep', 'aria-hidden': true }),
            h('button', {
              type: 'button', className: 'dms-btn', disabled: rightbarDisabled, 'aria-pressed': !rightbarDisabled && rightbarExpanded,
              'aria-label': t('rightbar'), title: rightbarDisabled ? t('rightbarNone') : t('rightbar'), onClick: actions.toggleRightbar,
            }, h(Icon.rightbar)),
            h('button', {
              type: 'button', className: 'dms-btn', disabled: !bottomPresent && !st.bottomHidden, 'aria-pressed': bottomPresent && !st.bottomHidden,
              'aria-label': t('bottom'), title: bottomPresent || st.bottomHidden ? t('bottom') : t('bottomNone'), onClick: actions.toggleBottom,
            }, h(Icon.bottom))),
          host === 'overlay' || host === 'leading' ? h(HeightGrip, { host }) : null,
          h(UndoPill, { batch: undoBatch, tr: t, onUndo: () => actions.undoClose(), onDismiss: () => undoCell.set(null) }),
          previewEl,
          stackEl,
          snapEl,
          allEl,
          noteEl,
          menuEl);
        }

        const makeSeat = (host) => function MultiSessionSeat(props) {
          useLocaleTick();
          const hasTitlebar = useCell(titlebarCell);
          const st = useStoreState();
          const list = props.useSessions ? props.useSessions((s) => s) : listSnap();
          const statusMap = props.useSessionStatus ? props.useSessionStatus((s) => s) : EMPTY_MAP;
          const panelNull = props.usePanelInfo ? props.usePanelInfo((i) => i.activePanelId === null) : true;
          const placement = effectivePlacement(st, hasTitlebar);
          const wanted = placement === 'titlebar' ? 'overlay' : 'leading';
          if (host !== wanted || !list) return null;
          return h(TabBar, { host, list, statusMap: statusMap || EMPTY_MAP, panelNull, placement, hasTitlebar });
        };
        // The strip is not drawn without tabs (the new-session screen), so an offer to bring the last
        // strip back lives in the shell's overlay layer instead, where it is visible on any screen.
        function SnapOfferSeat() {
          useLocaleTick();
          const note = useCell(snapNote);
          const noteAt = note && note.at;
          useStoreState();
          useEffect(() => {
            if (!note || note.kind !== 'offer') return undefined;
            const ms = 30000;
            const timer = setTimeout(() => { const now = snapNote.get(); if (now && now.at === noteAt) snapNote.set(null); }, ms);
            return () => clearTimeout(timer);
          }, [noteAt]);
          if (!note || note.kind !== 'offer') return null;
          const st = store.get();
          const list = listSnap();
          if (visibleTabs(list, st).length > 0) return null;
          return h('div', { className: 'dms-offer-seat' }, h(SnapNote, { note, tr: t }));
        }

        ctx.slots.inject('shell.overlay', () => ctx.slots.register({ name: 'shell.overlay', id: 'multi-session-tabs', order: 10, label: () => t('tablist') }, makeSeat('overlay')));
        ctx.slots.inject('shell.overlay', () => ctx.slots.register({ name: 'shell.overlay', id: 'multi-session-snap-offer', order: 11, label: () => t('snapTitle') }, SnapOfferSeat));
        ctx.slots.inject('conversation.header.leading', () => ctx.slots.register({ name: 'conversation.header.leading' }, makeSeat('leading')));
      },
    };
  },
});
