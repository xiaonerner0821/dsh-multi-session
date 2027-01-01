// Behaviour test for the tab list button: every open Workspace and its tabs with live status; click a
// row to switch to that tab; filter by tab or Workspace. Run: node test/alltabs.test.mjs
import { check, makePage, report } from './harness.mjs';

const WA = { ws: 'wA', wsTitle: '工作区A', wsPath: 'D:\\a' };
const WB = { ws: 'wB', wsTitle: '工作区B', wsPath: 'D:\\b' };
const NOW = Date.now();
const rows = [
  { id: 'a1', title: 'A 一', updatedAt: NOW - 5 * 60_000, ...WA },
  { id: 'a2', title: 'A 二', updatedAt: NOW - 86_400_000 - 5 * 60_000, ...WA },
  { id: 'b1', title: 'B 一', updatedAt: NOW - 3 * 86_400_000, ...WB },
  { id: 'b2', title: 'B 二', ...WB },
];
const btnOf = (p) => p.nodes('dms-btn').find((b) => b.props['data-all-toggle'] !== undefined);
const openList = (p) => { if (!p.node('dms-all')) p.clickNode(btnOf(p)); };

// 1. The button sits in the strip's left tools and opens the live list.
{
  const p = makePage({ sessions: rows, current: 'a1', tabs: ['a1', 'a2', 'b1'] });
  check('1 list button exists', !!btnOf(p), true);
  check('1 it is the fixed lead cell at the very start of the strip', [p.nodes('dms-lead').length, btnOf(p).props.className.includes('dms-lead-b')], [1, true]);
  check('1 it is closed by default', p.node('dms-all'), undefined);
  openList(p);
  check('1 clicking opens the list', !!p.node('dms-all'), true);
  check('1 the button reports it is open', btnOf(p).props['aria-expanded'], true);
  p.clickNode(btnOf(p));
  check('1 clicking again closes it', p.node('dms-all'), undefined);
}

// 2. It groups every open tab by Workspace, in strip order, with its live status.
{
  const p = makePage({
    sessions: rows, current: 'a1', tabs: ['a1', 'a2', 'b1'],
    status: { a2: { pendingInteraction: { kind: 'question' } }, b1: { running: true } },
  });
  p.now = NOW;
  openList(p);
  check('2 one card per workspace', p.nodes('dms-all-ws').length, 2);
  check('2 workspace names', p.nodes('dms-all-wn').map((n) => p.textOf(n)), ['工作区A', '工作区B']);
  check('2 workspace counts', p.nodes('dms-all-wc').map((n) => p.textOf(n)), ['2', '1']);
  const rs = p.nodes('dms-all-r');
  check('2 every open tab is listed', rs.map((r) => r.props['data-id']), ['a1', 'a2', 'b1']);
  check('2 title text', rs.map((r) => p.textOf(r).slice(0, 3)), ['A 一', 'A 二', 'B 一'].map((s) => s.slice(0, 3)));
  check('2 live states', rs.map((r) => r.props['data-state']), ['idle', 'awaiting', 'running']);
  check('2 status marks use the strip dots', rs.map((r) => r.props.children[0].props['data-state']), ['idle', 'awaiting', 'running']);
  check('2 the current tab is marked', rs.map((r) => r.props['data-cur'] !== undefined), [true, false, false]);
  check('2 summary names the count that needs you', p.textOf(p.nodes('dms-all-ttl')[0]).includes('1 need you'), true);
  // last conversation time: Today / Yesterday / date, from the session's updatedAt; the full stamp is the tooltip
  const times = p.nodes('dms-all-time');
  check('2 every row with an updatedAt shows its last conversation time', times.length, 3);
  check('2 today is stamped Today HH:mm', /^Today \d{2}:\d{2}$/.test(p.textOf(times[0])), true);
  check('2 yesterday is stamped Yesterday HH:mm', /^Yesterday \d{2}:\d{2}$/.test(p.textOf(times[1])), true);
  // a date in a previous year also carries the year, so this stays true on either side of New Year
  check('2 older is stamped with a date', /^[A-Z][a-z]{2} \d{1,2}(, \d{4})? \d{2}:\d{2}$/.test(p.textOf(times[2])), true);
  check('2 the tooltip carries the full date-time', /^Last conversation \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(times[0].props.title), true);
  check('2 a row without updatedAt shows no time', p.nodes('dms-all-r').find((r) => r.props['data-id'] === 'b2') === undefined, true);
}

// 3. Clicking a row switches to that tab and closes the list.
{
  const p = makePage({ sessions: rows, current: 'a1', tabs: ['a1', 'a2', 'b1'] });
  openList(p);
  const b1 = p.nodes('dms-all-r').find((r) => r.props['data-id'] === 'b1');
  p.clickNode(b1);
  check('3 it switched to the clicked tab', p.state().current, 'b1');
  check('3 and the list closed', p.node('dms-all'), undefined);
  openList(p);
  check('3 reopened: the new current tab is marked', p.nodes('dms-all-r').filter((r) => r.props['data-cur'] !== undefined).map((r) => r.props['data-id']), ['b1']);
}

// 4. The filter narrows by tab name or by Workspace name; a miss says so.
{
  const p = makePage({ sessions: rows, current: 'a1', tabs: ['a1', 'a2', 'b1'] });
  openList(p);
  const type = (v) => p.node('dms-all-in').props.onChange({ target: { value: v } });
  type('B 一');
  p.advance(200);
  check('4 filtering by tab keeps its Workspace', p.nodes('dms-all-ws').length, 1);
  check('4 and only that tab', p.nodes('dms-all-r').map((r) => r.props['data-id']), ['b1']);
  type('工作区A');
  p.advance(200);
  check('4 filtering by Workspace keeps all its tabs', p.nodes('dms-all-r').map((r) => r.props['data-id']), ['a1', 'a2']);
  type('没有这个');
  p.advance(200);
  check('4 no match shows an empty note', [p.nodes('dms-all-r').length, p.nodes('dms-all-e').length], [0, 1]);
  type('');
  p.advance(200);
  check('4 clearing restores every tab', p.nodes('dms-all-r').length, 3);
}

// 5. Pinned and grouped tabs keep their marks; tab list and snapshot panel close each other; Escape closes.
{
  const p = makePage({ sessions: rows, current: 'a1', tabs: ['a1', 'a2', 'b1'], groups: [{ id: 'g1', name: '一组', color: 'violet', collapsed: false }], groupOf: { a2: 'g1' } });
  p.clickClose('b1');
  p.advance(200);
  const q = makePage({ sessions: rows, current: 'a1', tabs: ['a1', 'a2', 'b1', 'b2'], groups: [{ id: 'g1', name: '一组', color: 'violet', collapsed: true }], groupOf: { a2: 'g1' } });
  openList(q);
  check('5 a folded manual group is still listed', q.nodes('dms-all-r').map((r) => r.props['data-id']), ['a1', 'a2', 'b1', 'b2']);
  check('5 grouped tab keeps its group name', q.nodes('dms-all-grp').map((n) => q.textOf(n)), ['一组']);
  // snapshots and this list are exclusive
  q.clickNode(q.nodes('dms-btn').find((b) => b.props['data-snap-toggle'] !== undefined));
  check('5 opening snapshots closes the list', [q.node('dms-all'), !!q.node('dms-snap')], [undefined, true]);
  openList(q);
  check('5 opening the list closes snapshots', [q.node('dms-all') !== undefined, q.node('dms-snap')], [true, undefined]);
  // clicking the stack button closes it too (the stack itself may be empty here)
  q.clickNode(q.nodes('dms-btn').find((b) => b.props['aria-label'] === 'Recently closed'));
  check('5 opening recently closed closes the list', q.node('dms-all'), undefined);
  openList(q);
  q.node('dms-all-in').props.onChange({ target: { value: 'B 一' } });
  q.advance(200);
  check('5 the filter is applied', q.nodes('dms-all-r').length, 1);
  q.node('dms-all').props.onKeyDown({ key: 'Escape', preventDefault() {}, stopPropagation() {} });
  check('5 Escape closes the list', q.node('dms-all'), undefined);
  openList(q);
  check('5 reopening starts with a cleared filter', [q.nodes('dms-all-r').length, q.node('dms-all-in').props.value], [4, '']);
}

const dt = () => ({ effectAllowed: '', dropEffect: '', setData() {} });
const pd = () => ({ preventDefault() {}, stopPropagation() {} });
const atRect = (top, height) => ({ currentTarget: { getBoundingClientRect: () => ({ top, height }) } });

// 6. Dragging a workspace card reorders workspaces everywhere and is remembered.
{
  const p = makePage({ sessions: rows, current: 'a1', tabs: ['a1', 'a2', 'b1'] });
  openList(p);
  check('6 workspaces start in strip order', p.nodes('dms-all-wn').map((n) => p.textOf(n)), ['工作区A', '工作区B']);
  const heads = p.nodes('dms-all-wsh');
  check('6 the workspace header is a drag source', heads[0].props.draggable, true);
  heads[0].props.onDragStart({ dataTransfer: dt(), ...pd() });
  let secs = p.nodes('dms-all-ws');
  check('6 the dragged card says so', [secs[0].props['data-dragging'], secs[1].props['data-dragging']], ['', undefined]);
  secs[1].props.onDragOver({ dataTransfer: { dropEffect: '' }, clientY: 80, ...atRect(0, 100), ...pd() });
  secs = p.nodes('dms-all-ws');
  check('6 the target card shows an after marker', [secs[0].props['data-drop'], secs[1].props['data-drop']], [undefined, 'after']);
  secs[1].props.onDrop({ dataTransfer: dt(), ...pd() });
  check('6 dropping after B puts B first', p.nodes('dms-all-wn').map((n) => p.textOf(n)), ['工作区B', '工作区A']);
  check('6 the new workspace order is stored', p.prefs().wsOrder, ['w:wB', 'w:wA']);
  check('6 rows stay with their workspace', p.nodes('dms-all-r').map((r) => r.props['data-id']), ['b1', 'a1', 'a2']);
  // a stored order is used after reload
  const q = makePage({ sessions: rows, current: 'a1', tabs: ['a1', 'a2', 'b1'], prefs: { wsOrder: ['w:wB', 'w:wA'] } });
  openList(q);
  check('6 a stored workspace order is restored', q.nodes('dms-all-wn').map((n) => q.textOf(n)), ['工作区B', '工作区A']);
}

// 7. Dragging a tab row reorders it inside its workspace; other workspaces and the filter do not accept drops.
{
  const p = makePage({ sessions: rows, current: 'a1', tabs: ['a1', 'a2', 'b1'] });
  openList(p);
  const first = p.nodes('dms-all-r').find((r) => r.props['data-id'] === 'a1');
  check('7 a tab row is draggable', first.props.draggable, true);
  first.props.onDragStart({ dataTransfer: dt(), ...pd() });
  let rs = p.nodes('dms-all-r');
  check('7 the dragged row says so', rs.find((r) => r.props['data-id'] === 'a1').props['data-dragging'], '');
  // a row in another workspace refuses the drop
  let refused = false;
  rs.find((r) => r.props['data-id'] === 'b1').props.onDragOver({ dataTransfer: { dropEffect: '' }, clientY: 15, ...atRect(0, 40), preventDefault() { refused = true; }, stopPropagation() {} });
  check('7 another workspace does not accept the tab', refused, false);
  // the next row in the same workspace accepts it after its midpoint
  rs = p.nodes('dms-all-r');
  rs.find((r) => r.props['data-id'] === 'a2').props.onDragOver({ dataTransfer: { dropEffect: '' }, clientY: 35, ...atRect(0, 40), ...pd() });
  rs = p.nodes('dms-all-r');
  check('7 the after marker appears on the hovered row', rs.find((r) => r.props['data-id'] === 'a2').props['data-drop'], 'after');
  rs.find((r) => r.props['data-id'] === 'a2').props.onDrop({ dataTransfer: dt(), ...pd() });
  check('7 dropping it moves the dragged tab after its neighbour', p.state().tabs, ['a2', 'a1', 'b1']);
  check('7 the drag state cleared', p.nodes('dms-all-r').every((r) => r.props['data-dragging'] === undefined && r.props['data-drop'] === undefined), true);
  // filtering turns dragging off so hidden rows cannot become surprising drop targets
  p.node('dms-all-in').props.onChange({ target: { value: 'A' } });
  p.advance(200);
  check('7 filtering disables dragging', [p.nodes('dms-all-wsh')[0].props.draggable, p.nodes('dms-all-r')[0].props.draggable], [false, false]);
}

// 8. The hover outline belongs to the hovered row only and goes away when the pointer leaves it.
{
  const p = makePage({ sessions: rows, current: 'a1', tabs: ['a1', 'a2', 'b1'] });
  openList(p);
  const row = (id) => p.nodes('dms-all-r').find((r) => r.props['data-id'] === id);
  check('8 no row is highlighted before hover', p.nodes('dms-all-r').filter((r) => r.props['data-all-sel'] !== undefined).length, 0);
  row('a2').props.onMouseEnter();
  check('8 hovering another tab outlines it', row('a2').props['data-all-sel'], '');
  check('8 the current tab keeps its own mark', [row('a1').props['data-all-sel'], row('a1').props['data-cur']], [undefined, '']);
  row('a2').props.onMouseLeave();
  check('8 leaving that tab removes the outline', p.nodes('dms-all-r').filter((r) => r.props['data-all-sel'] !== undefined).length, 0);
  // moving directly between rows keeps only the new one highlighted
  row('a2').props.onMouseEnter();
  row('a2').props.onMouseLeave();
  row('b1').props.onMouseEnter();
  check('8 only the currently hovered row is outlined', p.nodes('dms-all-r').filter((r) => r.props['data-all-sel'] !== undefined).map((r) => r.props['data-id']), ['b1']);
  row('b1').props.onMouseLeave();
  check('8 and nothing stays outlined afterwards', p.nodes('dms-all-r').filter((r) => r.props['data-all-sel'] !== undefined).length, 0);
}

// 9. Workspace handles sit on the right like tab handles, and each workspace can fold and unfold.
{
  const p = makePage({ sessions: rows, current: 'a1', tabs: ['a1', 'a2', 'b1'] });
  openList(p);
  const head = p.nodes('dms-all-wsh')[0];
  check('9 the workspace handle is the last thing on the header', String(head.props.children[head.props.children.length - 1].props.className).includes('dms-all-grip'), true);
  let folds = p.nodes('dms-all-fold');
  check('9 every workspace starts expanded', folds.map((f) => f.props['aria-expanded']), [true, true]);
  p.clickNode(folds[0]);
  check('9 folding hides only that workspace rows', [p.nodes('dms-all-r').map((r) => r.props['data-id']), p.nodes('dms-all-wc').map((n) => p.textOf(n))], [['b1'], ['2', '1']]);
  folds = p.nodes('dms-all-fold');
  check('9 the folded workspace says so', [folds[0].props['aria-expanded'], folds[1].props['aria-expanded']], [false, true]);
  check('9 the folded state is remembered', p.prefs().allCollapsed, { 'w:wA': true });
  p.clickNode(folds[0]);
  check('9 unfolding brings its rows back', p.nodes('dms-all-r').map((r) => r.props['data-id']), ['a1', 'a2', 'b1']);
  check('9 the remembered state is cleared', p.prefs().allCollapsed, {});
  // filtering reveals matching rows inside a folded workspace, and clearing the filter folds it again
  p.clickNode(p.nodes('dms-all-fold')[0]);
  p.node('dms-all-in').props.onChange({ target: { value: 'A 一' } });
  p.advance(200);
  check('9 a filter reveals the folded workspace matches', p.nodes('dms-all-r').map((r) => r.props['data-id']), ['a1']);
  check('9 while filtering it reads as expanded', p.nodes('dms-all-fold')[0].props['aria-expanded'], true);
  p.node('dms-all-in').props.onChange({ target: { value: '' } });
  p.advance(200);
  check('9 clearing the filter folds it again', [p.nodes('dms-all-r').map((r) => r.props['data-id']), p.nodes('dms-all-fold')[0].props['aria-expanded']], [['b1'], false]);
  // a stored folded state is restored after reload (for a workspace that does not hold the current tab)
  const q = makePage({ sessions: rows, current: 'a1', tabs: ['a1', 'a2', 'b1'], prefs: { allCollapsed: { 'w:wB': true } } });
  openList(q);
  check('9 a stored folded workspace is restored', [q.nodes('dms-all-r').map((r) => r.props['data-id']), q.nodes('dms-all-fold').map((f) => f.props['aria-expanded'])], [['a1', 'a2'], [true, false]]);
}

// 10. Every opening unfolds the current tab's workspace so the current tab is visible; it can still be folded by hand.
{
  const p = makePage({ sessions: rows, current: 'a1', tabs: ['a1', 'a2', 'b1'], prefs: { allCollapsed: { 'w:wA': true } } });
  openList(p);
  check('10 a folded current workspace opens unfolded', [p.nodes('dms-all-r').map((r) => r.props['data-id']), p.nodes('dms-all-fold').map((f) => f.props['aria-expanded'])], [['a1', 'a2', 'b1'], [true, true]]);
  check('10 the current row is marked for scrolling into view', p.nodes('dms-all-r').find((r) => r.props['data-cur'] !== undefined).props['data-id'], 'a1');
  p.clickNode(p.nodes('dms-all-fold')[0]);
  check('10 the current workspace can still be folded by hand', [p.nodes('dms-all-r').map((r) => r.props['data-id']), p.nodes('dms-all-fold')[0].props['aria-expanded']], [['b1'], false]);
  p.clickNode(btnOf(p));
  openList(p);
  check('10 opening the list again unfolds it and reveals the current tab', [p.nodes('dms-all-r').map((r) => r.props['data-id']), p.nodes('dms-all-fold')[0].props['aria-expanded']], [['a1', 'a2', 'b1'], true]);
}

// 11. Right-click menus: a tab row offers tab actions, a workspace header offers workspace actions.
{
  const p = makePage({ sessions: rows, current: 'a1', tabs: ['a1', 'a2', 'b1'], groups: [{ id: 'g1', name: '一组', color: 'violet', collapsed: false }], groupOf: { a2: 'g1' } });
  openList(p);
  const cm = (extra) => ({ preventDefault() {}, stopPropagation() {}, clientX: 30, clientY: 12, currentTarget: { getBoundingClientRect: () => ({ left: 0, right: 220, top: 0, bottom: 40 }) }, ...extra });
  const row = (id) => p.nodes('dms-all-r').find((r) => r.props['data-id'] === id);
  let prevented = false;
  row('a2').props.onContextMenu(cm({ preventDefault() { prevented = true; } }));
  check('11 right-clicking a tab opens its menu', [prevented, p.nodes('dms-mi').length > 0], [true, true]);
  const tabActs = p.nodes('dms-mi').map((n) => n.props['data-act']);
  check('11 the tab menu has the common actions', ['open', 'pin', 'new', 'fork', 'group-new', 'group-remove', 'left', 'right', 'close', 'close-others', 'close-group-others', 'close-right'].every((a) => tabActs.includes(a)), true);
  check('11 another tab can be switched to', p.nodes('dms-mi').find((n) => n.props['data-act'] === 'open').props.disabled, false);
  row('a1').props.onContextMenu(cm());
  check('11 the current tab cannot be switched to itself', p.nodes('dms-mi').find((n) => n.props['data-act'] === 'open').props.disabled, true);
  row('a2').props.onContextMenu(cm());
  p.clickNode(p.nodes('dms-mi').find((n) => n.props['data-act'] === 'pin'));
  check('11 choosing pin pins the tab and closes the menu', [p.state().pinned.includes('a2'), p.nodes('dms-mi').length], [true, 0]);
  // workspace header menu
  p.nodes('dms-all-wsh')[0].props.onContextMenu(cm());
  check('11 right-clicking a workspace opens its menu', p.nodes('dms-mi').map((n) => n.props['data-act']), ['ws-new', 'ws-fold', 'ws-close-all']);
  p.clickNode(p.nodes('dms-mi').find((n) => n.props['data-act'] === 'ws-fold'));
  check('11 folding from the menu hides the workspace rows', [p.nodes('dms-all-r').map((r) => r.props['data-id']), p.nodes('dms-all-fold')[0].props['aria-expanded']], [['b1'], false]);
  check('11 and the menu closed', p.nodes('dms-mi').length, 0);
  p.nodes('dms-all-wsh')[0].props.onContextMenu(cm());
  p.clickNode(p.nodes('dms-mi').find((n) => n.props['data-act'] === 'ws-fold'));
  check('11 expanding from the menu brings the rows back', p.nodes('dms-all-r').map((r) => r.props['data-id']), ['a2', 'a1', 'b1']);
}

report();
