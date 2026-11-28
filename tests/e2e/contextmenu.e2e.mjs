// End-to-end test of the right-click menu in the running, installed app.
//
// Start the app with WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222,
// log in, then: node tests/e2e/contextmenu.e2e.mjs
//
// Needs three images named app-test-1.png .. app-test-3.png and an album
// "app-test" containing 2 and 3. Only those images are trashed, and each case
// restores them again.
import { writeFileSync } from 'node:fs';

const pages = await (await fetch('http://127.0.0.1:9222/json/list')).json();
const page = pages.find((p) => p.type === 'page' && p.url.startsWith('http'));
const origin = new URL(page.url).origin;
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0;
const waiting = new Map();
ws.onmessage = (m) => {
  const d = JSON.parse(m.data);
  if (d.id) waiting.get(d.id)?.(d.result ?? d.error);
};
const send = (method, params = {}) =>
  new Promise((resolve) => {
    waiting.set(++id, resolve);
    ws.send(JSON.stringify({ id, method, params }));
  });
const run = async (fn, ...args) => {
  const expression = `(${fn})(...${JSON.stringify(args)})`;
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description);
  return r.result.value;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const goto = async (path) => {
  await send('Page.navigate', { url: origin + path });
  await sleep(5000);
};

// Server state
const assets = () =>
  run(async () => {
    const r = await fetch('/api/search/metadata', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ withDeleted: true, size: 1000 }),
    });
    return (await r.json()).assets.items.map((a) => ({ id: a.id, name: a.originalFileName, trashed: a.isTrashed }));
  });
const trashed = async () => (await assets()).filter((a) => a.trashed).map((a) => a.id).sort();
const restore = (ids) =>
  run(async (ids) => {
    const r = await fetch('/api/trash/restore/assets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids }),
    });
    return r.status;
  }, ids);

// Real mouse and keyboard input
const tile = (asset) => `[data-thumbnail-focus-container][data-asset="${asset}"]`;
const center = (selector) =>
  run((s) => {
    const r = document.querySelector(s)?.getBoundingClientRect();
    return r ? [r.x + r.width / 2, r.y + r.height / 2] : null;
  }, selector);
const click = async (selector, button = 'left') => {
  const point = await center(selector);
  if (!point) throw new Error(`not found: ${selector}`);
  const [x, y] = point;
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  await sleep(400);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button, clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button, clickCount: 1 });
  await sleep(600);
};
const select = async (asset) => {
  const [x, y] = await center(tile(asset));
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  await sleep(500);
  await click(`${tile(asset)} button[role="checkbox"]`);
};
const escape = async () => {
  for (const type of ['rawKeyDown', 'keyUp'])
    await send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await sleep(500);
};
const MENU = '[role="menu"] button[role="menuitem"]';
const menuText = () => run((s) => document.querySelector(s)?.textContent ?? null, MENU);
const selected = () =>
  run(() => [...document.querySelectorAll('[data-asset][data-selected="true"]')].map((e) => e.dataset.asset).sort());
const visible = (asset) => run((s) => !!document.querySelector(s), tile(asset));

// Test cases
let failures = 0;
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failures++;
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${label}${ok ? '' : `: got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`}`);
};

const all = await assets();
const [one, two, three] = [1, 2, 3].map((n) => all.find((a) => a.name === `app-test-${n}.png`)?.id);
if (!one || !two || !three) throw new Error('test images missing');
const testIds = new Set([one, two, three]);
const before = await trashed();
if (before.some((i) => testIds.has(i))) await restore([one, two, three]);
const baseline = (await trashed()).filter((i) => !testIds.has(i));
const expectTrashed = async (ids) => check('in trash exactly', await trashed(), [...baseline, ...ids].sort());
const restoreAndCheck = async (ids) => {
  check('restore request', await restore(ids), 200);
  await sleep(1500);
  await expectTrashed([]);
};
const album = await run(async () => (await (await fetch('/api/albums')).json()).find((a) => a.albumName === 'app-test')?.id);
const search = `/search?query=${encodeURIComponent(JSON.stringify({ originalFileName: 'app-test' }))}`;

console.log('timeline: single photo, nothing selected');
await goto('/photos');
await click(tile(one), 'right');
check('menu shows', await menuText(), 'Löschen');
const shot = await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: 1400, height: 600, scale: 0.6 } });
writeFileSync(new URL('./menu.png', import.meta.url), Buffer.from(shot.data, 'base64'));
await click(MENU);
await sleep(2500);
await expectTrashed([one]);
check('tile gone', await visible(one), false);
await restoreAndCheck([one]);

console.log('timeline: multi-selection, right-click on a selected photo');
await goto('/photos');
await select(two);
await select(three);
check('two selected', await selected(), [two, three].sort());
await click(tile(two), 'right');
await click(MENU);
await sleep(2500);
await expectTrashed([two, three]);
check('tiles gone', [await visible(two), await visible(three)], [false, false]);
await restoreAndCheck([two, three]);

console.log('timeline: right-click an unselected photo while another is selected');
await goto('/photos');
await select(three);
await click(tile(one), 'right');
await click(MENU);
await sleep(3500);
await expectTrashed([one]);
check('selection kept', await selected(), [three]);
await escape();
await restoreAndCheck([one]);

console.log('album: single photo');
await goto(`/albums/${album}`);
await click(tile(two), 'right');
check('menu shows', await menuText(), 'Löschen');
await click(MENU);
await sleep(3000);
await expectTrashed([two]);
check('tile gone', await visible(two), false);
await restoreAndCheck([two]);

console.log('album: unselected photo while another is selected (API path, reload)');
await goto(`/albums/${album}`);
await select(three);
await click(tile(two), 'right');
await click(MENU);
await sleep(8000);
await expectTrashed([two]);
check('tile gone', await visible(two), false);
await restoreAndCheck([two]);

console.log('search results: multi-selection');
await goto(search);
await select(one);
await select(two);
await click(tile(one), 'right');
await click(MENU);
await sleep(2500);
await expectTrashed([one, two]);
check('tiles gone', [await visible(one), await visible(two)], [false, false]);
await restoreAndCheck([one, two]);

console.log('Escape closes only the menu');
await goto('/photos');
await select(one);
await click(tile(one), 'right');
await escape();
check('menu closed', await menuText(), null);
check('selection kept', await selected(), [one]);
await escape();
await expectTrashed([]);

console.log('right-click elsewhere keeps the normal menu');
const prevented = await run(() =>
  ['header', 'nav', 'body'].map((s) => {
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    document.querySelector(s).dispatchEvent(event);
    return event.defaultPrevented;
  }),
);
check('not intercepted', prevented, [false, false, false]);

console.log('trash page: no menu (delete would be permanent)');
await run(async (ids) => {
  await fetch('/api/assets', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids, force: false }) });
}, [one]);
await goto('/trash');
const trashPrevented = await run((s) => {
  const el = document.querySelector(s);
  if (!el) return 'tile not found';
  const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
  el.dispatchEvent(event);
  return event.defaultPrevented;
}, tile(one));
check('not intercepted', trashPrevented, false);
await restoreAndCheck([one]);

console.log('native access from the page');
check(
  'IPC refused',
  await run(async () => {
    const invoke = window.__TAURI_INTERNALS__?.invoke;
    if (!invoke) return true;
    try {
      await invoke('get_settings');
      return false;
    } catch {
      return true;
    }
  }),
  true,
);

await goto('/photos');
console.log(failures ? `${failures} check(s) FAILED` : 'all checks passed');
ws.close();
process.exitCode = failures ? 1 : 0;
