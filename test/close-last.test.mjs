// Behaviour test: closing the last tab must actually leave its Session — the main view has to move on,
// and the closed tab must never come back. Run: node test/close-last.test.mjs
import { setImmediate as tick } from 'node:timers/promises';
import { check, makePage, report } from './harness.mjs';

// 1. Last tab, an ordinary Session: a fresh blank is opened and shown, without the racy New Session path.
{
  const p = makePage({ sessions: [{ id: 'a', title: 'A' }, { id: 'blank1', blank: true }], current: 'a', tabs: ['a'] });
  p.clickClose('a');
  await tick();
  check('1 opens the fresh blank', p.opened, ['blank1']);
  check('1 leaves the race-prone startSession out', p.started, 0);
  check('1 tabs follow the view', p.tabs(), ['blank1']);
  check('1 the closed tab stays closed', p.tabs().includes('a'), false);
}

// 2. The reported bug: the last tab is itself the empty New Session, which DSH would just reopen.
{
  const p = makePage({ sessions: [{ id: 'blank1', blank: true }], current: 'blank1', tabs: ['blank1'] });
  p.clickClose('blank1');
  await tick();
  check('2 blank last tab is kept', p.tabs(), ['blank1']);
  check('2 no pointless work', [p.connected, p.started], [0, 0]);
}

// 3. Opening the replacement fails: the tab stays closed, and the closed Session is never shown as a tab again.
{
  const p = makePage({ sessions: [{ id: 'a', title: 'A' }], current: 'a', tabs: ['a'], connect: 'reject' });
  p.clickClose('a');
  await tick();
  check('3 falls back to New Session', p.started, 1);
  check('3 closed tab is not resurrected', p.tabs(), []);
  p.advance(10000); p.emit();
  check('3 still not resurrected later', p.tabs(), []);
}

// 4. connectWorkspace resolves without a Session: same fallback, still no resurrection.
{
  const p = makePage({ sessions: [{ id: 'a', title: 'A' }], current: 'a', tabs: ['a'], connect: 'empty' });
  p.clickClose('a');
  await tick();
  check('4 falls back when there is no Session', p.started, 1);
  check('4 closed tab is not resurrected', p.tabs(), []);
}

// 5. A slow replacement still ends on the new blank only.
{
  const p = makePage({ sessions: [{ id: 'a', title: 'A' }, { id: 'blank1', blank: true }], current: 'a', tabs: ['a'] });
  p.clickClose('a');
  p.advance(1500);
  check('5 nothing shown before the blank arrives', p.tabs(), []);
  await tick();
  p.advance(5000); p.emit();
  check('5 only the blank tab after', p.tabs(), ['blank1']);
}

// 6. Closing one of several tabs still switches to the most recent survivor (unchanged behaviour).
{
  const p = makePage({ sessions: [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }], current: 'b', tabs: ['a', 'b'] });
  p.clickClose('b');
  await tick();
  check('6 closes to the neighbour', p.current, 'a');
  check('6 no replacement requested', [p.connected, p.started], [0, 0]);
  check('6 tabs', p.tabs(), ['a']);
}

// 7. Closing a background tab never touches the main view, nor opens anything.
{
  const p = makePage({ sessions: [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }], current: 'b', tabs: ['a', 'b'] });
  p.clickClose('a');
  await tick();
  check('7 background close keeps view', p.current, 'b');
  check('7 nothing opened', [p.connected, p.started, p.opened], [0, 0, []]);
  check('7 tabs', p.tabs(), ['b']);
}

// 8. A grouped last tab: the group goes with it, and the replacement tab is not dragged into the group.
{
  const p = makePage({ sessions: [{ id: 'a', title: 'A' }, { id: 'blank1', blank: true }], current: 'a', tabs: ['a'],
    groups: [{ id: 'g1', name: '组 1', color: 'blue' }], groupOf: { a: 'g1' } });
  p.clickClose('a');
  await tick();
  check('8 replacement shown', p.tabs(), ['blank1']);
  check('8 empty group dropped', p.state().groups, []);
  check('8 replacement not in a group', p.state().groupOf.blank1, undefined);
}

report();
