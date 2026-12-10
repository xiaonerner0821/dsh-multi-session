// Behaviour test: switching Workspace while sitting on an unsent New Session retargets that tab,
// instead of leaving the old draft behind and opening one more tab.
// Run: node test/workspace-switch.test.mjs
import { check, makePage, report } from './harness.mjs';

const A = { id: 'a', title: 'A 里的会话', ws: 'wA', cwd: 'D:\\a' };
const BLANK_A = { id: 'blankA', blank: true, ws: 'wA', cwd: 'D:\\a' };
const BLANK_A2 = { id: 'blankA2', blank: true, ws: 'wA', cwd: 'D:\\a' };
const BLANK_B = { id: 'blankB', blank: true, ws: 'wB', cwd: 'D:\\b' };
const B = { id: 'b', title: 'B 里的会话', ws: 'wB', cwd: 'D:\\b' };

// 1. The reported bug: New Session in 工作区A, then switch to 工作区B — the tab bar must not grow a third tab.
{
  const p = makePage({ sessions: [A, BLANK_A, BLANK_B], current: 'blankA', tabs: ['a', 'blankA'] });
  check('1 the blank tab is where the view is', p.tabs(), ['a', 'blankA']);
  p.show('blankB');
  check('1 workspace switch takes over the draft tab', p.tabs(), ['a', 'blankB']);
  check('1 the view is on the new draft', p.state().current, 'blankB');
  check('1 the old draft is forgotten', p.state().seen.blankA, undefined);
}

// 2. Switching back and forth keeps exactly one draft tab, in place.
{
  const p = makePage({ sessions: [A, BLANK_A, BLANK_B], current: 'blankA', tabs: ['a', 'blankA'] });
  p.show('blankB');
  p.show('blankA');
  check('2 back in 工作区A', p.tabs(), ['a', 'blankA']);
  p.show('blankB');
  check('2 and out again, still two tabs', p.tabs(), ['a', 'blankB']);
}

// 3. A second New Session in the *same* Workspace is a second draft: it gets its own tab.
{
  const p = makePage({ sessions: [A, BLANK_A, BLANK_A2], current: 'blankA', tabs: ['a', 'blankA'] });
  p.show('blankA2');
  check('3 same workspace keeps both drafts', p.tabs(), ['a', 'blankA', 'blankA2']);
}

// 4. A Session that has content is never taken over by a workspace switch.
{
  const p = makePage({ sessions: [A, BLANK_A, B], current: 'blankA', tabs: ['a', 'blankA'] });
  p.show('b');
  check('4 a real session opens its own tab', p.tabs(), ['a', 'blankA', 'b']);
}

// 5. Leaving a Session that has content: the new draft still gets its own tab.
{
  const p = makePage({ sessions: [A, BLANK_B], current: 'a', tabs: ['a'] });
  p.show('blankB');
  check('5 a conversation is not replaced', p.tabs(), ['a', 'blankB']);
}

// 6. The draft tab keeps its group when it follows the switch.
{
  const p = makePage({ sessions: [A, BLANK_A, BLANK_B], current: 'blankA', tabs: ['a', 'blankA'],
    groups: [{ id: 'g1', name: '组 1', color: 'blue' }], groupOf: { blankA: 'g1' } });
  p.show('blankB');
  check('6 tab', p.tabs(), ['a', 'blankB']);
  check('6 group follows the draft', p.state().groupOf.blankB, 'g1');
  check('6 group survives', p.state().groups.map((g) => g.id), ['g1']);
}

report();
