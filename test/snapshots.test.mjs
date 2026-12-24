// Behaviour test for tab snapshots: the automatic timeline, saving from the panel, restoring (replace,
// append, undo) and the "restore last time's tabs" offer. Run: node test/snapshots.test.mjs
import { check, makePage, report, walk } from './harness.mjs';

const KEY = 'dsh-multi-session.snapshots.v1';
const WA = { ws: 'wA', wsTitle: '工作区A', wsPath: 'D:\\a' };
const WB = { ws: 'wB', wsTitle: '工作区B', wsPath: 'D:\\b' };
const rows = [
  { id: 'a1', title: 'A 一', ...WA },
  { id: 'a2', title: 'A 二', ...WA },
  { id: 'b1', title: 'B 一', ...WB },
  { id: 'b2', title: 'B 二', ...WB },
];
const snaps = (p) => p.local(KEY) || { saved: [], auto: [] };
const idsOf = (sn) => sn.tabs.map((x) => x.id);
const ev = (extra) => ({ stopPropagation() {}, preventDefault() {}, shiftKey: false, ...(extra || {}) });
const openPanel = (p) => { if (!p.node('dms-snap')) p.clickNode(p.nodes('dms-btn').find((b) => b.props['data-snap-toggle'] !== undefined)); };
// the main button of the snapshot pill (not the close-undo pill that may sit next to it)
const noteButton = (p) => walk(p.node('dms-note').props.children).find((n) => n.props && String(n.props.className || '') === 'dms-undo-b');

// 1. The strip is recorded on its own, with every workspace, titles and order.
{
  const p = makePage({ sessions: rows, current: 'a1', tabs: ['a1', 'a2', 'b1'] });
  p.advance(3000);
  const auto = snaps(p).auto;
  check('1 one automatic entry', auto.length, 1);
  check('1 it keeps the order', idsOf(auto[0]), ['a1', 'a2', 'b1']);
  check('1 it keeps titles and workspaces', auto[0].tabs.map((x) => `${x.title}@${x.wsTitle}`), ['A 一@工作区A', 'A 二@工作区A', 'B 一@工作区B']);
  check('1 it remembers the current tab', auto[0].current, 'a1');
  // a change to the strip records a new version at once; switching the current tab does not
  p.clickClose('a2');
  p.advance(3000);
  check('1 a change records a new version', snaps(p).auto.map(idsOf), [['a1', 'b1'], ['a1', 'a2', 'b1']]);
  p.show('b1');
  p.advance(3000);
  check('1 switching the current tab records nothing', snaps(p).auto.length, 2);
  check('1 but the newest version remembers it', snaps(p).auto[0].current, 'b1');
}

// 2. Every change is its own version: closing, adding, moving; waiting alone records nothing.
{
  const p = makePage({ sessions: rows, current: 'a1', tabs: ['a1', 'a2', 'b1', 'b2'] });
  p.advance(3000);
  check('2 first version recorded', snaps(p).auto.length, 1);
  p.clickClose('b2');
  p.advance(3000);
  check('2 closing a tab records a new version', snaps(p).auto.map(idsOf), [['a1', 'a2', 'b1'], ['a1', 'a2', 'b1', 'b2']]);
  p.advance(11 * 60 * 1000);
  check('2 waiting records nothing', snaps(p).auto.length, 2);
}
{
  const p = makePage({ sessions: rows, current: 'a1', tabs: ['a1', 'a2', 'b1', 'b2'] });
  p.advance(3000);
  for (const id of ['a2', 'b1', 'b2']) p.clickClose(id);
  p.advance(3000);
  check('2 closing several tabs in a burst is one version', snaps(p).auto.map((s) => s.tabs.length), [1, 4]);
}

// 3. The panel saves the current tabs, and a click on a snapshot puts them back (with undo).
{
  const p = makePage({ sessions: rows, current: 'a1', tabs: ['a1', 'a2', 'b1'] });
  openPanel(p);
  check('3 panel opens', !!p.node('dms-snap'), true);
  check('3 empty saved section explains itself', !!p.node('dms-snap-e'), true);
  p.clickNode(p.node('dms-snap-save'));
  const saved = snaps(p).saved;
  check('3 saved one snapshot', saved.length, 1);
  check('3 with a default name', typeof saved[0].name === 'string' && saved[0].name.length > 0, true);
  check('3 saved order', idsOf(saved[0]), ['a1', 'a2', 'b1']);
  // the selected version shows one block per workspace, each with its tabs under it (nothing cut off)
  openPanel(p);
  check('3 expanded version has workspace blocks', p.nodes('dms-snap-ws').length, 2);
  check('3 workspace headings and counts', p.nodes('dms-snap-wsh').map((n) => p.textOf(n)), ['工作区A2', '工作区B1']);
  check('3 every tab of every workspace is listed', p.nodes('dms-snap-t').map((n) => p.textOf(n)), ['A 一', 'A 二', 'B 一']);
  // change the strip, then restore the saved snapshot
  p.clickClose('a2');
  p.clickClose('b1');
  check('3 strip changed', p.tabs(), ['a1']);
  openPanel(p);
  const row = p.nodes('dms-snap-i').find((n) => n.props['data-kind'] === 'saved');
  check('3 the card itself has no click-to-restore handler', row.props.onClick, undefined);
  p.clickNode(p.nodes('dms-snap-b').find((b) => b.props['data-primary'] !== undefined));
  check('3 restored the saved strip', p.tabs(), ['a1', 'a2', 'b1']);
  check('3 the strip before it is kept', snaps(p).auto.some((s) => idsOf(s).join() === 'a1'), true);
  const pill = p.node('dms-note');
  check('3 a pill confirms it', pill && pill.props['data-kind'], 'restored');
  p.clickNode(noteButton(p));
  check('3 undo brings the previous strip back', p.tabs(), ['a1']);
}

// 4. Shift+click adds the snapshot's tabs to the open ones, keeping its group.
{
  const snap = {
    id: 'sx', kind: 'saved', name: 'B 两个', at: 1, from: 1, page: 'old', reason: 'manual',
    tabs: [{ id: 'b1', title: 'B 一', ws: 'w:wB', wsTitle: '工作区B' }, { id: 'b2', title: 'B 二', ws: 'w:wB', wsTitle: '工作区B' }],
    pinned: [], groups: [{ id: 'g1', name: '后端', color: 'teal', collapsed: false }], groupOf: { b1: 'g1', b2: 'g1' }, current: 'b1',
  };
  const p = makePage({ sessions: rows, current: 'a1', tabs: ['a1'], local: { [KEY]: { saved: [snap], auto: [] } } });
  openPanel(p);
  check('4 the row has no shift-click-to-append handler', p.nodes('dms-snap-i')[0].props.onClick, undefined);
  p.nodes('dms-snap-i')[0].props.onMouseEnter({ clientX: 10, clientY: 20, currentTarget: { getBoundingClientRect: () => ({ top: 20 }) } });
  const add = p.nodes('dms-snap-b').find((b) => b.props['data-append'] !== undefined);
  check('4 the explicit add button is present', !!add, true);
  p.clickNode(add);
  const st = p.state();
  check('4 appended after the open tab', st.tabs, ['a1', 'b1', 'b2']);
  check('4 the group came along', st.groups.map((g) => [g.name, g.color]), [['后端', 'teal']]);
  check('4 both tabs are in it', [st.groupOf.b1, st.groupOf.b2].every((g) => g && g === st.groups[0].id), true);
  check('4 the main view stays', p.current, 'a1');
}

// 5. A page that starts without its own tabs offers the strip of a page that is gone.
{
  const dead = {
    id: 'sd', kind: 'auto', at: 999_000, from: 990_000, page: 'gone-page', reason: 'auto',
    tabs: [{ id: 'a1', title: 'A 一', ws: 'w:wA' }, { id: 'a2', title: 'A 二', ws: 'w:wA' }, { id: 'b1', title: 'B 一', ws: 'w:wB' }],
    pinned: [], groups: [], groupOf: {}, current: 'a2',
  };
  const small = { ...dead, id: 'ss', page: 'gone-2', at: 999_500, tabs: [{ id: 'b1', title: 'B 一', ws: 'w:wB' }] };
  const p = makePage({ sessions: rows, current: 'a1', tabs: null, local: { [KEY]: { saved: [], auto: [small, dead] } } });
  p.advance(4500);
  const pill = p.node('dms-note');
  check('5 the offer appears (skipping a newer single-tab record)', pill && pill.props['data-kind'], 'offer');
  check('5 and names the multi-tab strip', p.textOf(pill).includes('3'), true);
  p.clickNode(noteButton(p));
  check('5 accepting restores that strip', p.tabs(), ['a1', 'a2', 'b1']);
  check('5 and opens its current tab', p.current, 'a2');
}

// 6. A page reloaded in place keeps its own tabs and is not offered anything.
{
  const other = {
    id: 'so', kind: 'auto', at: 999_000, from: 990_000, page: 'gone-page', reason: 'auto',
    tabs: [{ id: 'b1', title: 'B 一' }, { id: 'b2', title: 'B 二' }], pinned: [], groups: [], groupOf: {}, current: 'b1',
  };
  const p = makePage({ sessions: rows, current: 'a1', tabs: ['a1', 'a2'], local: { [KEY]: { saved: [], auto: [other] } } });
  p.advance(4500);
  check('6 no offer after a reload', p.node('dms-note'), undefined);
}

// 7. Saved snapshots can be removed; a single blank draft is never recorded.
{
  const p = makePage({ sessions: rows, current: 'a1', tabs: ['a1', 'b1'] });
  openPanel(p);
  p.clickNode(p.node('dms-snap-save'));
  openPanel(p);
  const del = p.nodes('dms-snap-b').find((b) => b.props['data-danger'] !== undefined);
  del.props.onClick(ev());
  check('7 deleted', snaps(p).saved.length, 0);
}
{
  const p = makePage({ sessions: [{ id: 'n1', blank: true }], current: 'n1', tabs: ['n1'] });
  p.advance(3000);
  check('7 a lone blank draft is not recorded', snaps(p).auto.length, 0);
}

// 8. The panel height: fits the content by default, can be dragged taller or shorter, remembers it, and a
//    double-click on the grip goes back to automatic.
{
  const p = makePage({ sessions: rows, current: 'a1', tabs: ['a1', 'b1'] });
  openPanel(p);
  check('8 no fixed height by default', p.node('dms-snap').props.style, undefined);
  const grip = p.node('dms-snap-grip');
  check('8 grip is a focusable separator', [!!grip, grip.props.role, grip.props['aria-orientation'], grip.props.tabIndex], [true, 'separator', 'horizontal', 0]);
  grip.props.onPointerDown({ button: 0, preventDefault() {}, clientY: 100, currentTarget: { setPointerCapture() {} }, pointerId: 1 });
  grip.props.onPointerMove({ clientY: 220 });
  grip.props.onPointerUp({});
  p.advance(300);
  check('8 dragging down stores the taller height', p.prefs().snapHeight, 600);
  check('8 and the panel uses it', p.node('dms-snap').props.style, { height: '600px' });
  // a stored height survives a reload
  const q = makePage({ sessions: rows, current: 'a1', tabs: ['a1', 'b1'], prefs: { snapHeight: 740 } });
  openPanel(q);
  check('8 a stored height is restored', q.node('dms-snap').props.style, { height: '740px' });
  // the grip clamps to its limits, and double-click resets to fit the content
  const g2 = q.node('dms-snap-grip');
  g2.props.onPointerDown({ button: 0, preventDefault() {}, clientY: 100, currentTarget: { setPointerCapture() {} }, pointerId: 1 });
  g2.props.onPointerMove({ clientY: 1500 });
  g2.props.onPointerUp({});
  q.advance(300);
  check('8 the height is capped at its maximum', q.prefs().snapHeight, 900);
  q.node('dms-snap-grip').props.onKeyDown({ key: 'ArrowDown', preventDefault() {}, stopPropagation() {} });
  q.advance(300);
  check('8 a keyboard step lowers it', q.prefs().snapHeight < 900, true);
  q.node('dms-snap-grip').props.onDoubleClick({ preventDefault() {}, stopPropagation() {} });
  q.advance(300);
  check('8 double-click resets to automatic', q.prefs().snapHeight, null);
  check('8 and no fixed height remains', q.node('dms-snap').props.style, undefined);
}

// 9. Every version starts folded when the panel opens; hovering one unfolds just that one.
{
  const snapA = { id: 'sa', kind: 'saved', name: 'A', at: 2, from: 2, page: 'old', reason: 'manual',
    tabs: [{ id: 'a1', title: 'A 一', ws: 'w:wA', wsTitle: '工作区A' }], pinned: [], groups: [], groupOf: {}, current: 'a1' };
  const snapB = { ...snapA, id: 'sb', name: 'B', tabs: [{ id: 'b1', title: 'B 一', ws: 'w:wB', wsTitle: '工作区B' }], current: 'b1' };
  const p = makePage({ sessions: rows, current: 'a1', tabs: ['a1'], local: { [KEY]: { saved: [snapA, snapB], auto: [] } } });
  openPanel(p);
  check('9 nothing is unfolded when the panel opens', [p.nodes('dms-snap-x').length, p.nodes('dms-snap-i').filter((n) => n.props['data-sel'] !== undefined).length], [0, 0]);
  const second = p.nodes('dms-snap-i')[1];
  second.props.onMouseEnter({ clientX: 10, clientY: 20, currentTarget: { getBoundingClientRect: () => ({ top: 20 }) } });
  check('9 hovering unfolds that version only', p.nodes('dms-snap-i').map((n) => n.props['data-sel'] !== undefined), [false, true]);
  check('9 and shows its tabs', p.nodes('dms-snap-t').map((n) => p.textOf(n)), ['B 一']);
  // closing and opening again folds everything back
  p.clickNode(p.nodes('dms-btn').find((b) => b.props['data-snap-toggle'] !== undefined));
  openPanel(p);
  check('9 reopening folds every version again', p.nodes('dms-snap-x').length, 0);
}

// 10. Automatic records are capped at the newest 20 versions; older ones drop off, saved ones stay.
{
  const many = Array.from({ length: 24 }, (_, i) => ({ id: 'm' + i, title: 'M' + i, ws: 'w', wsTitle: 'W' }));
  const saved = [{ id: 'keep-me', kind: 'saved', name: 'Keep', at: 1, from: 1, page: 'p', reason: 'manual',
    tabs: [many[0]], pinned: [], groups: [], groupOf: {}, current: 'm0' }];
  const p = makePage({ sessions: many, current: 'm0', tabs: many.map((x) => x.id), local: { [KEY]: { saved, auto: [] } } });
  p.advance(3000);
  for (let i = 23; i > 3; i--) {
    p.clickClose('m' + i);
    p.advance(3000);
  }
  const kept = snaps(p);
  check('10 automatic records stop at 20', kept.auto.length, 20);
  check('10 the newest versions are kept in order', kept.auto.map((s) => s.tabs.length), Array.from({ length: 20 }, (_, i) => 4 + i));
  check('10 older versions are dropped', kept.auto[kept.auto.length - 1].tabs.length, 23);
  check('10 saved snapshots are not trimmed', kept.saved.map((s) => s.id), ['keep-me']);
  // a profile that still carries more automatic versions from an older build is folded down on load
  const legacy = Array.from({ length: 25 }, (_, i) => ({ id: 'old' + i, kind: 'auto', at: 100 + i, from: 100 + i, page: 'p', reason: 'auto',
    tabs: [{ id: 'a1', title: 'A 一', ws: 'wA', wsTitle: '工作区A' }], pinned: [], groups: [], groupOf: {}, current: 'a1' }));
  const lp = makePage({ sessions: rows, current: 'a1', tabs: ['a1'], local: { [KEY]: { saved: [], auto: legacy } } });
  check('10 legacy automatic records are folded to 20 on load', [lp.local(KEY).auto.length, lp.local(KEY).auto[0].id], [20, 'old24']);
}

// 11. Snapshots record, show and restore the workspace order instead of only deriving it from tab order.
{
  const p = makePage({ sessions: rows, current: 'a1', tabs: ['a1', 'a2', 'b1'], prefs: { wsOrder: ['w:wB', 'w:wA'] } });
  openPanel(p);
  p.clickNode(p.node('dms-snap-save'));
  check('11 a saved snapshot records the workspace order', snaps(p).saved[0].wsOrder, ['w:wB', 'w:wA']);
  check('11 the opened snapshot shows workspace blocks in that order', p.nodes('dms-snap-wsh').map((n) => p.textOf(n)), ['工作区B1', '工作区A2']);
  check('11 the tabs stay in their workspaces', p.nodes('dms-snap-t').map((n) => p.textOf(n)), ['B 一', 'A 一', 'A 二']);
}
{
  const p = makePage({ sessions: rows, current: 'a1', tabs: ['a1', 'a2', 'b1'] });
  p.advance(3000);
  const before = snaps(p).auto.length;
  p.clickNode(p.nodes('dms-btn').find((b) => b.props['data-all-toggle'] !== undefined));
  const dt = () => ({ effectAllowed: '', dropEffect: '', setData() {} });
  const pd = () => ({ preventDefault() {}, stopPropagation() {} });
  p.nodes('dms-all-wsh')[0].props.onDragStart({ dataTransfer: dt(), ...pd() });
  let secs = p.nodes('dms-all-ws');
  secs[1].props.onDragOver({ dataTransfer: { dropEffect: '' }, clientY: 80, currentTarget: { getBoundingClientRect: () => ({ top: 0, height: 100 }) }, ...pd() });
  secs = p.nodes('dms-all-ws');
  secs[1].props.onDrop({ dataTransfer: dt(), ...pd() });
  p.advance(3000);
  const auto = snaps(p).auto;
  check('11 reordering workspaces records a new automatic version', auto.length, before + 1);
  check('11 the automatic version carries the new workspace order', auto[0].wsOrder, ['w:wB', 'w:wA']);
}
{
  const snap = {
    id: 'ord', kind: 'saved', name: 'Ordered', at: 5, from: 5, page: 'old', reason: 'manual',
    tabs: [
      { id: 'a1', title: 'A 一', ws: 'w:wA', wsTitle: '工作区A', wsColor: 'blue' },
      { id: 'a2', title: 'A 二', ws: 'w:wA', wsTitle: '工作区A', wsColor: 'blue' },
      { id: 'b1', title: 'B 一', ws: 'w:wB', wsTitle: '工作区B', wsColor: 'teal' },
    ],
    pinned: [], groups: [], groupOf: {}, current: 'a1', wsOrder: ['w:wB', 'w:wA'],
  };
  const p = makePage({ sessions: rows, current: 'a1', tabs: ['a1', 'b1'], prefs: { wsOrder: ['w:wA', 'w:wB'] }, local: { [KEY]: { saved: [snap], auto: [] } } });
  openPanel(p);
  p.nodes('dms-snap-i')[0].props.onMouseEnter({ clientX: 10, clientY: 20, currentTarget: { getBoundingClientRect: () => ({ top: 20 }) } });
  p.clickNode(p.nodes('dms-snap-b').find((b) => b.props['data-primary'] !== undefined));
  check('11 restoring a snapshot restores its workspace order', p.prefs().wsOrder, ['w:wB', 'w:wA']);
  p.clickNode(noteButton(p));
  check('11 undo brings the workspace order from before the restore back', p.prefs().wsOrder, ['w:wA', 'w:wB']);
}
{
  // snapshots written before workspace order was recorded follow the live order
  const legacy = {
    id: 'leg', kind: 'saved', name: 'Legacy', at: 5, from: 5, page: 'old', reason: 'manual',
    tabs: [
      { id: 'a1', title: 'A 一', ws: 'w:wA', wsTitle: '工作区A', wsColor: 'blue' },
      { id: 'b1', title: 'B 一', ws: 'w:wB', wsTitle: '工作区B', wsColor: 'teal' },
    ],
    pinned: [], groups: [], groupOf: {}, current: 'a1',
  };
  const p = makePage({ sessions: rows, current: 'a1', tabs: ['a1', 'b1'], prefs: { wsOrder: ['w:wB', 'w:wA'] }, local: { [KEY]: { saved: [legacy], auto: [] } } });
  openPanel(p);
  p.nodes('dms-snap-i')[0].props.onMouseEnter({ clientX: 10, clientY: 20, currentTarget: { getBoundingClientRect: () => ({ top: 20 }) } });
  check('11 a legacy snapshot follows the live workspace order', p.nodes('dms-snap-wsh').map((n) => p.textOf(n)), ['工作区B1', '工作区A1']);
  p.clickNode(p.nodes('dms-snap-b').find((b) => b.props['data-primary'] !== undefined));
  check('11 restoring a legacy snapshot keeps the live workspace order', p.prefs().wsOrder, ['w:wB', 'w:wA']);
}

report();
