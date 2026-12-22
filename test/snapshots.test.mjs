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
  // a small change soon after updates that entry instead of piling up versions
  p.clickClose('a2');
  p.advance(3000);
  check('1 still one entry after a small change', snaps(p).auto.length, 1);
  check('1 which follows the strip', idsOf(snaps(p).auto[0]), ['a1', 'b1']);
}

// 2. Ten minutes later a change starts a new version; losing several tabs at once does too.
{
  const p = makePage({ sessions: rows, current: 'a1', tabs: ['a1', 'a2', 'b1', 'b2'] });
  p.advance(3000);
  p.advance(11 * 60 * 1000);
  p.clickClose('b2');
  p.advance(3000);
  check('2 a new version after ten minutes', snaps(p).auto.map(idsOf), [['a1', 'a2', 'b1'], ['a1', 'a2', 'b1', 'b2']]);
}
{
  const p = makePage({ sessions: rows, current: 'a1', tabs: ['a1', 'a2', 'b1', 'b2'] });
  p.advance(3000);
  for (const id of ['a2', 'b1', 'b2']) p.clickClose(id);
  p.advance(3000);
  check('2 a big shrink keeps the larger strip', snaps(p).auto.map((s) => s.tabs.length), [1, 4]);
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
  // change the strip, then restore the saved snapshot
  p.clickClose('a2');
  p.clickClose('b1');
  check('3 strip changed', p.tabs(), ['a1']);
  openPanel(p);
  const row = p.nodes('dms-snap-i').find((n) => n.props['data-kind'] === 'saved');
  row.props.onClick(ev());
  check('3 restored the saved strip', p.tabs(), ['a1', 'a2', 'b1']);
  check('3 the strip before it is kept', snaps(p).auto.some((s) => s.reason === 'restore' && idsOf(s).join() === 'a1'), true);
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
  p.nodes('dms-snap-i')[0].props.onClick(ev({ shiftKey: true }));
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

report();
