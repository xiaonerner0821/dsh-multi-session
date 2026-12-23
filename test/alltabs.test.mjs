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
  check('2 older is stamped with a date', /^[A-Z][a-z]{2} \d{1,2} \d{2}:\d{2}$/.test(p.textOf(times[2])), true);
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

report();
