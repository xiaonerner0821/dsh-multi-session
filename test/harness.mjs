// Shared test scaffold: boots client.js in a vm with a fake DSH page (session catalog, Workspace
// catalog, uiWorkspace, DOM-less React), and gives the tests a tiny PASS/FAIL reporter.
// Not a test on its own — run the *.test.mjs files next to it.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const SRC = readFileSync(fileURLToPath(new URL('../client.js', import.meta.url)), 'utf8');
const TABS = 'dsh-multi-session.tabs.v3';

const storage = (map) => ({ getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, String(v)), removeItem: (k) => map.delete(k) });
const React = {
  createElement: (type, props, ...children) => ({ type, props: { ...(props || {}), children } }),
  Fragment: 'F', memo: (f) => f,
  useState: (i) => [typeof i === 'function' ? i() : i, () => {}], useRef: (i) => ({ current: i }), useCallback: (f) => f,
  useSyncExternalStore: (s, g) => g(), useEffect() {}, useLayoutEffect() {},
};

/**
 * A page with a session catalog. `connect` scripts what connectWorkspace does; `onStart` what
 * startSession does. Rows may carry `ws` (Workspace id, default `w1`) and `cwd`.
 */
export function makePage({ sessions, current, tabs, groups, groupOf, connect = 'ok', blankId = 'blank1', onStart = () => {} }) {
  const timers = [];
  const page = { now: 1_000_000, started: 0, connected: 0, opened: [], rows: sessions.map((r) => ({ ...r })), current };
  const byId = () => Object.fromEntries(page.rows.map((r) => [r.id, { id: r.id, title: r.title || '', blank: !!r.blank, cwd: r.cwd, running: false, retainedBy: r.id === page.current ? { mainView: 1 } : {}, updatedAt: 0 }]));
  const subs = new Set();
  page.list = () => ({ phase: 'ready', ids: page.rows.map((r) => r.id), byId: byId() });
  page.emit = () => { for (const f of [...subs]) f(); };
  page.show = (id) => { page.current = id; page.emit(); };
  page.advance = (ms) => {
    page.now += ms;
    for (const t of timers.splice(0)) { if (t.at <= page.now) t.fn(); else timers.push(t); }
  };
  const session = new Map([[TABS, JSON.stringify({ tabs, pinned: [], seen: {}, current, groups: groups || [], groupOf: groupOf || {} })]]);
  const window = {
    localStorage: storage(new Map()), sessionStorage: storage(session),
    addEventListener() {}, removeEventListener() {},
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), CSS: { escape: (s) => s },
  };
  const document = {
    hidden: false, head: null,
    documentElement: { hasAttribute: () => false, style: { setProperty() {}, removeProperty() {}, getPropertyValue: () => '' } },
    addEventListener() {}, removeEventListener() {}, querySelector: () => null, querySelectorAll: () => [], createElement: () => ({ style: {} }), baseURI: 'http://x/',
  };
  window.document = document;
  let factory;
  window.__ModuleLoader__ = { load: (m) => { factory = m.factory; } };
  const FakeDate = class extends Date { static now() { return page.now; } };
  const sandbox = {
    window, document, navigator: { userAgent: 'Mozilla/5.0 Chrome/140' }, performance: { getEntriesByType: () => [{ type: 'reload' }] },
    console, setTimeout: (fn, ms) => { timers.push({ fn, at: page.now + (ms || 0) }); return timers.length; }, clearTimeout() {},
    setInterval: () => 0, clearInterval() {}, queueMicrotask, Promise, Date: FakeDate, Math, JSON, URL,
    getComputedStyle: () => ({ getPropertyValue: () => '' }), requestAnimationFrame: () => 0, cancelAnimationFrame() {},
  };
  vm.createContext(sandbox);
  vm.runInContext(SRC, sandbox);
  const seats = {};
  const ctx = {
    effect: (fn, label) => { try { fn(); } catch (e) { if (process.env.DEBUG) console.log('effect failed', label, e); } },
    slots: { inject: (n, f) => f(), register: (meta, comp) => { seats[meta.name] = comp; return () => {}; } },
    locale: { register: () => () => {}, bind: () => (k) => k, subscribe: () => () => {}, getSnapshot: () => 0 },
    sessions: {
      list: { getSnapshot: () => page.list(), subscribe: (f) => { subs.add(f); return () => subs.delete(f); } },
      retain: () => ({ ready: new Promise(() => {}), release() {} }),
      retainInfo: () => ({ getSnapshot: () => ({ retainedBy: {} }), subscribe: () => () => {} }),
    },
    workspaces: { list: { getSnapshot: () => ({ items: workspacesOf(page) }) } },
    uiWorkspace: {
      openSession: (id) => { page.opened.push(id); page.show(id); },
      connectWorkspace: () => {
        page.connected++;
        if (connect === 'reject') return Promise.reject(new Error('connect failed'));
        if (connect === 'empty') return Promise.resolve(undefined);
        return Promise.resolve(blankId);
      },
      startSession: () => { page.started++; onStart(page); },
    },
    layout: { panelInfo: { getSnapshot: () => ({ activePanelId: null }) }, selectPanel() {} },
  };
  ctx.get = (name) => (name === 'workspaces' ? ctx.workspaces : undefined);
  factory((n) => (n === 'react' ? React : {})).apply(ctx);
  page.tabs = () => { page.advance(200); return JSON.parse(session.get(TABS)).tabs; }; // store writes coalesce for 120 ms
  page.state = () => { page.advance(200); return JSON.parse(session.get(TABS)); };
  const seat = seats['conversation.header.leading'];
  page.clickClose = (id) => {
    const root = seat({ useSessions: (s) => s(page.list()), useSessionStatus: (s) => s(new Map()), usePanelInfo: (s) => s({ activePanelId: null }) });
    let btn = null;
    const render = (n) => {
      if (!n || btn) return;
      if (Array.isArray(n)) { n.forEach(render); return; }
      if (typeof n !== 'object') return;
      if (typeof n.type === 'function') { render(n.type(n.props)); return; }
      if (n.props && n.props['data-id'] === id) {
        btn = [].concat(n.props.children || []).flat(Infinity).find((k) => k && k.props && k.props.className === 'dms-x');
        return;
      }
      if (n.props) render(n.props.children);
    };
    render(root);
    if (!btn) throw new Error(`close button for ${id} not found`);
    btn.props.onClick({ stopPropagation() {} });
  };
  return page;
}

// the Workspace catalog: one entry per `ws` seen among the rows, listing that Workspace's Sessions
function workspacesOf(page) {
  const out = new Map();
  for (const r of page.rows) {
    const ws = r.ws || 'w1';
    if (!out.has(ws)) out.set(ws, { workspaceId: ws, sessionIds: [] });
    out.get(ws).sessionIds.push(r.id);
  }
  return [...out.values()];
}

let failures = 0;
export const check = (label, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}: ${JSON.stringify(got)}${ok ? '' : `  (want ${JSON.stringify(want)})`}`);
};
export const report = () => {
  console.log(failures ? `${failures} failed` : 'all passed');
  process.exit(failures ? 1 : 0);
};
