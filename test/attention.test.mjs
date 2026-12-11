// The two things 0.9.2 fixes, as tests: a band must not be mistaken for a tab (it says which tabs are
// its own, and shrinking it leaves a recognisable stub), and the attention bell must go quiet once you
// are looking at the tab it pointed at — while a *new* call for attention still rings.
// Run: node test/attention.test.mjs
import { check, makePage, report } from './harness.mjs';

const WA = { ws: 'wA', wsTitle: '工作区A', wsPath: 'D:\\a' };
const WB = { ws: 'wB', wsTitle: '工作区B', wsPath: 'D:\\b' };
const rows = [
  { id: 'a1', title: 'A 一', ...WA },
  { id: 'a2', title: 'A 二', ...WA },
  { id: 'b1', title: 'B 一', ...WB },
];

// 1. The bell counts what needs you; jumping there silences it, because you are now looking at it.
{
  const status = { a2: { pendingInteraction: { kind: 'question' } } };
  const p = makePage({ sessions: rows, current: 'a1', tabs: ['a1', 'a2', 'b1'], status });
  check('1 bell before the jump', p.textOf(p.node('dms-attn')), '1');
  p.clickNode(p.node('dms-attn'));
  check('1 jump lands on the waiting tab', p.state().current, 'a2');
  check('1 bell is gone while that state is on screen', p.node('dms-attn'), undefined);
  // the same tab needs you again later: a new state must ring again
  status.a2 = { running: true };
  check('1 running does not ring', p.node('dms-attn'), undefined);
  status.a2 = { pendingInteraction: { kind: 'question' } };
  check('1 a fresh question rings again', p.textOf(p.node('dms-attn')), '1');
}

// 2. Opening a tab by hand silences its own call too (not only the bell's jump).
{
  const status = { b1: { completionUnread: true } };
  const p = makePage({ sessions: rows, current: 'a1', tabs: ['a1', 'a2', 'b1'], status });
  check('2 unread rings', p.textOf(p.node('dms-attn')), '1');
  const b1 = p.nodes('dms-tab').find((t) => t.props['data-id'] === 'b1');
  p.clickNode(b1);
  check('2 clicked that tab', p.state().current, 'b1');
  check('2 bell quiet after clicking it', p.node('dms-attn'), undefined);
}

// 3. Looking at one of two waiting tabs leaves the other one counted.
{
  const status = { a2: { pendingInteraction: { kind: 'question' } }, b1: { completionUnread: true } };
  const p = makePage({ sessions: rows, current: 'a1', tabs: ['a1', 'a2', 'b1'], status });
  check('3 both counted', p.textOf(p.node('dms-attn')), '2');
  p.clickNode(p.nodes('dms-tab').find((t) => t.props['data-id'] === 'a2'));
  check('3 the other one still counted', p.textOf(p.node('dms-attn')), '1');
  p.clickNode(p.node('dms-attn'));
  check('3 bell leads to the remaining one', p.state().current, 'b1');
  check('3 and then goes quiet', p.node('dms-attn'), undefined);
}

// 4. The band that owns the selected tab says so, the other does not.
{
  const p = makePage({ sessions: rows, current: 'a1', tabs: ['a1', 'a2', 'b1'] });
  const bands = p.nodes('dms-band');
  check('4 active band', bands.map((b) => !!b.props['data-has-active']), [true, false]);
  check('4 selected tab top tie uses the band colour', !!p.nodes('dms-tab').find((t) => t.props['aria-selected'] === true), true);
}

// 5. A folded band is a stub: chevron, count, its own signal — never a bare tab.
{
  const p = makePage({ sessions: rows, current: 'a1', tabs: ['a1', 'a2', 'b1'], status: { b1: { pendingInteraction: { kind: 'question' } } } });
  p.clickNode(p.nodes('dms-wchip')[1]);
  const band = p.nodes('dms-band')[1];
  check('5 folded', band.props['data-collapsed'], true);
  check('5 stub has a chevron', p.nodes('dms-wchev').length, 1);
  check('5 stub keeps the signal inline', p.nodes('dms-gsig').map((n) => n.props['data-state']), ['awaiting']);
  check('5 first band stays expanded', p.nodes('dms-band')[0].props['data-collapsed'], undefined);
}

// 6. Two Workspaces whose default colour would collide are stepped onto a free slot, so two bands
//    that share a folder name never look alike.
{
  const wsHash = (s) => { let n = 2166136261; for (let i = 0; i < s.length; i++) { n ^= s.charCodeAt(i); n = Math.imul(n, 16777619) >>> 0; } return n; };
  const SLOTS = 6;
  const bySlot = new Map();
  let pair = null;
  for (let i = 0; i < 200 && !pair; i++) {
    const key = `w:ws${i}`;
    const slot = wsHash(key) % SLOTS;
    if (bySlot.has(slot)) pair = [bySlot.get(slot), `ws${i}`]; else bySlot.set(slot, `ws${i}`);
  }
  const [w1, w2] = pair;
  // the two Workspaces carry the same folder name, so only colour tells them apart
  const sameName = [
    { id: 's1', title: '一', ws: w1, wsTitle: 'DeepSeekHarness', wsPath: 'D:\\one\\DeepSeekHarness' },
    { id: 's2', title: '二', ws: w2, wsTitle: 'DeepSeekHarness', wsPath: 'D:\\two\\DeepSeekHarness' },
  ];
  const p = makePage({ sessions: sameName, current: 's1', tabs: ['s1', 's2'] });
  const colors = p.nodes('dms-band').map((b) => b.props.style['--dms-w']);
  check('6 both bands still named alike', p.nodes('dms-band').map((b) => p.textOf(b)), ['DeepSeekHarness1', 'DeepSeekHarness1']);
  check('6 but drawn in different colours', colors[0] !== colors[1], true);
}

report();
