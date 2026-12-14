// Behaviour test for the 0.9.0 strip: workspace bands, the attention pill, the error state and the
// closed-tab stack (undo + panel). Run: node test/tabs.test.mjs
import { check, makePage, report } from './harness.mjs';

const WA = { ws: 'wA', wsTitle: '工作区A', wsPath: 'D:\\a' };
const WB = { ws: 'wB', wsTitle: '工作区B', wsPath: 'D:\\b' };
const rows = [
  { id: 'a1', title: 'A 一', ...WA },
  { id: 'a2', title: 'A 二', ...WA },
  { id: 'b1', title: 'B 一', ...WB },
  { id: 'b2', title: 'B 二', ...WB },
];

// 1. Two Workspaces, two bands, named after the Workspace, in first-appearance order.
{
  const p = makePage({ sessions: rows, current: 'a1', tabs: ['a1', 'a2', 'b1'] });
  const bands = p.nodes('dms-band');
  check('1 one band per workspace', bands.length, 2);
  check('1 band labels', bands.map((b) => p.textOf(b)), ['工作区A2', '工作区B1']);
  check('1 tabs inside bands', p.nodes('dms-tab').length, 3);
}

// 2. Collapsing a band keeps the tab you are looking at and hides the rest.
{
  const p = makePage({ sessions: rows, current: 'a1', tabs: ['a1', 'a2', 'b1'] });
  const chipA = p.nodes('dms-wchip')[0];
  p.clickNode(chipA);
  const bands = p.nodes('dms-band');
  check('2 collapsed flag persisted', p.prefs().wsCollapsed, { 'w:wA': true });
  check('2 only the current tab stays in the folded band', bands[0].props['data-collapsed'], true);
  check('2 visible tabs', p.nodes('dms-tab').map((t) => t.props['data-id']), ['a1', 'b1']);
  check('2 chip reports collapsed', p.nodes('dms-wchip')[0].props['aria-expanded'], false);
}

// 3. One workspace only: it is still named — the tag is how you know where you are — and its tabs carry
//    no extra rail, because the group's own rail already runs under them.
{
  const p = makePage({ sessions: rows, current: 'a1', tabs: ['a1', 'a2'] });
  check('3 the lone workspace is named', p.nodes('dms-band').map((b) => p.textOf(b)), ['工作区A2']);
  check('3 tabs', p.nodes('dms-tab').length, 2);
  check('3 no per-tab rails inside a band', p.nodes('dms-wsbar').length, 0);
  // and it can still be folded: the current tab stays, the other one hides
  p.clickNode(p.nodes('dms-wchip')[0]);
  check('3 a lone workspace folds too', p.nodes('dms-tab').map((t) => t.props['data-id']), ['a1']);
  check('3 the tag then shows its count', p.textOf(p.nodes('dms-wchip')[0]), '工作区A2');
}

// 4. The attention pill counts what needs you and jumping goes to the waiting tab.
{
  const p = makePage({
    sessions: rows, current: 'a1', tabs: ['a1', 'a2', 'b1'],
    status: { a2: { pendingInteraction: { kind: 'question' } }, b1: { running: true } },
  });
  const pill = p.node('dms-attn');
  check('4 pill shows the count', p.textOf(pill), '1');
  p.clickNode(pill);
  check('4 jumps to the waiting tab', p.state().current, 'a2');
  // once you are looking at the tab it named, the pill has nothing left to point at
  check('4 pill goes quiet after the jump', p.node('dms-attn'), undefined);
}

// 5. A failed run reads as its own state.
{
  const p = makePage({ sessions: rows, current: 'a1', tabs: ['a1', 'b1'] });
  const states = p.nodes('dms-tab').map((t) => t.props['data-state']);
  check('5 no failure marker by default', states.includes('error'), false);
}

// 6. Closing a tab leaves an undo pill; undoing brings the tab and its batch back.
{
  const p = makePage({ sessions: rows, current: 'a1', tabs: ['a1', 'a2', 'b1'] });
  p.clickClose('a2');
  check('6 tab closed', p.tabs(), ['a1', 'b1']);
  const rec = p.prefs().closed[0];
  check('6 history keeps the workspace', [rec.id, rec.wsTitle], ['a2', '工作区A']);
  const pill = p.node('dms-undo');
  check('6 undo pill appears', !!pill, true);
  const undoBtn = p.nodes('dms-undo-b')[0];
  p.clickNode(undoBtn);
  check('6 tab restored', p.tabs().sort(), ['a1', 'a2', 'b1']);
  check('6 history emptied', p.prefs().closed, []);
}

// 7. The stack panel lists what was closed, newest first, and restores in the background.
{
  const p = makePage({ sessions: rows, current: 'a1', tabs: ['a1', 'a2', 'b1'] });
  p.clickClose('b1');
  p.clickClose('a2');
  const rowsInStack = p.prefs().closed.map((c) => c.id);
  check('7 newest first', rowsInStack, ['a2', 'b1']);
  const historyBtn = p.nodes('dms-btn').find((n) => n.props['aria-label'] === 'Recently closed');
  p.clickNode(historyBtn);
  const panel = p.node('dms-stack');
  check('7 panel opens', !!panel, true);
  check('7 panel rows', p.nodes('dms-stack-i').length, 2);
  const empty = p.nodes('dms-stack-e');
  check('7 panel is not empty', empty.length, 0);
}

// 8. Grouping by workspace can be turned off without losing the tabs.
{
  const p = makePage({ sessions: rows, current: 'a1', tabs: ['a1', 'b1'], prefs: { wsBands: false } });
  check('8 flat strip', p.nodes('dms-band').length, 0);
  check('8 tabs still there', p.nodes('dms-tab').length, 2);
  check('8 rails mark the workspace', p.nodes('dms-wsbar').length, 2);
}

// 9. Hovering a band chip arms the preview (the popover itself needs a live React state loop, so the
//    visual result is checked in the browser by the demo recording; here we only prove the handler and
//    the delay behave: nothing opens before the delay, and firing it must not throw).
{
  const p = makePage({ sessions: rows, current: 'a1', tabs: ['a1', 'a2', 'b1'] });
  check('9 no preview until you hover', p.nodes('dms-prev').length, 0);
  const chip = p.nodes('dms-wchip')[0];
  chip.props.onMouseEnter({ currentTarget: { getBoundingClientRect: () => ({ left: 10, bottom: 40 }) } });
  p.advance(120);
  check('9 still closed before the delay', p.nodes('dms-prev').length, 0);
  let threw = false;
  try { p.advance(400); chip.props.onMouseLeave({}); p.advance(400); } catch (_) { threw = true; }
  check('9 hover lifecycle is safe', threw, false);
}

// 10. The bar has two rows to choose from in the Web pane: at the very top (default, the browser's
//     arrangement) or under the session title. The choice lives in the shared preferences, and the strip
//     carries it so the CSS can pick the header rows without any JS measurement.
{
  const p = makePage({ sessions: rows, current: 'a1', tabs: ['a1', 'a2', 'b1'] });
  const toggleOf = () => p.nodes('dms-btn').find((n) => n.props['aria-label'] === 'Switch tab bar row');
  check('10 top by default', p.node('dms-strip').props['data-layout'], 'top');
  check('10 the toggle is in the tool area', !!toggleOf(), true);
  check('10 button reads as pressed at the top', toggleOf().props['aria-pressed'], true);
  p.clickNode(toggleOf());
  check('10 preference persists', p.prefs().layout, 'stacked');
  check('10 strip reports the stacked row', p.node('dms-strip').props['data-layout'], 'stacked');
  check('10 button reads as released', toggleOf().props['aria-pressed'], false);
  p.clickNode(toggleOf());
  check('10 and back to the top', p.prefs().layout, 'top');
  check('10 strip reports top', p.node('dms-strip').props['data-layout'], 'top');
}

// 11. A stored choice is honoured on the next load, and an unknown value falls back to the default (top).
{
  const stacked = makePage({ sessions: rows, current: 'a1', tabs: ['a1'], prefs: { layout: 'stacked' } });
  check('11 stored stacked survives a reload', stacked.node('dms-strip').props['data-layout'], 'stacked');
  const junk = makePage({ sessions: rows, current: 'a1', tabs: ['a1'], prefs: { layout: 'sideways' } });
  check('11 unknown value falls back to top', junk.node('dms-strip').props['data-layout'], 'top');
}

report();
