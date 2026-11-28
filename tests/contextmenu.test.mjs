// Right-click menu, tested against a small fake of the Immich grid.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const script = readFileSync(new URL('../src-tauri/src/contextmenu.js', import.meta.url), 'utf8');

const A = 'aaaaaaaa-0000-4000-8000-000000000001';
const B = 'bbbbbbbb-0000-4000-8000-000000000002';
const HIDDEN = 'cccccccc-0000-4000-8000-000000000003'; // selected but scrolled out of the DOM

const tick = () => new Promise((r) => setTimeout(r, 30));

class Element {
  constructor() {
    this.children = [];
    this.listeners = {};
    this.style = {};
    this.textContent = '';
    this.parent = null;
  }
  addEventListener(type, fn) {
    (this.listeners[type] ??= []).push(fn);
  }
  setAttribute() {}
  appendChild(child) {
    child.parent = this;
    this.children.push(child);
    return child;
  }
  remove() {
    this.parent?.children.splice(this.parent.children.indexOf(this), 1);
    this.parent = null;
  }
  contains(other) {
    return other === this || this.children.some((c) => c.contains?.(other));
  }
  getBoundingClientRect() {
    return { width: 160, height: 40 };
  }
  focus() {}
}

function setup({ path = '/photos', selected = [], trash = true, countReadable = true, apiRemovesTile = true } = {}) {
  const state = {
    visible: new Set([A, B]),
    selected: new Set(selected),
    trashed: [],
    api: [],
    keys: [],
    reloads: 0,
    trash,
  };
  const doTrash = (ids, removeTile) => {
    for (const id of ids) {
      state.trashed.push(id);
      if (removeTile) state.visible.delete(id);
      state.selected.delete(id);
    }
  };
  const tile = (id) => {
    const t = {
      dataset: {
        asset: id,
        get selected() {
          return state.selected.has(id) ? 'true' : undefined;
        },
      },
      closest: () => t,
      dispatchEvent: () => true,
      querySelector: () => ({
        click: () => (state.selected.has(id) ? state.selected.delete(id) : state.selected.add(id)),
      }),
    };
    return t;
  };
  const listeners = {};
  const listen = (type, fn) => (listeners[type] ??= []).push(fn);
  const body = new Element();
  body.dispatchEvent = (event) => {
    state.keys.push(event.key);
    if (event.key === 'Delete') doTrash([...state.selected], true);
    return true;
  };
  const document = {
    body,
    addEventListener: listen,
    createElement: () => new Element(),
    querySelector: (selector) => {
      const id = selector.match(/data-asset="([^"]+)"/)?.[1];
      return id && state.visible.has(id) ? tile(id) : null;
    },
    querySelectorAll: (selector) => {
      if (selector !== 'p' || !state.selected.size || !countReadable) return [];
      const n = state.selected.size;
      return [{ textContent: `${n}`, nextElementSibling: { textContent: `${n} ausgewählt` } }];
    },
  };
  const location = { pathname: path, reload: () => state.reloads++ };
  const fetch = async (url, options) => {
    if (url === '/api/server/features') return { ok: true, json: async () => ({ trash: state.trash }) };
    assert.equal(url, '/api/assets');
    assert.equal(options.method, 'DELETE');
    const sent = JSON.parse(options.body);
    state.api.push(sent);
    doTrash(sent.ids, apiRemovesTile);
    return { ok: true };
  };
  class FakeEvent {
    constructor(type, init) {
      Object.assign(this, { type }, init);
    }
  }
  const context = {
    document,
    location,
    fetch,
    navigator: { language: 'de-DE' },
    addEventListener: listen,
    setTimeout: (fn) => setImmediate(fn), // no real waiting in tests
    KeyboardEvent: FakeEvent,
    MouseEvent: FakeEvent,
    innerWidth: 1000,
    innerHeight: 800,
    console,
  };
  context.window = context;
  vm.runInNewContext(script, context);

  const fire = (type, event) => {
    const e = {
      prevented: false,
      stopped: false,
      preventDefault() {
        this.prevented = true;
      },
      stopPropagation() {
        this.stopped = true;
      },
      stopImmediatePropagation() {
        this.stopped = true;
      },
      ...event,
    };
    for (const fn of listeners[type] ?? []) fn(e);
    return e;
  };
  const menu = () => body.children[0];
  return {
    state,
    menu,
    fire,
    window: vm.runInContext('window', context), // as the script sees it
    async rightClick(target) {
      await tick(); // initial settings request
      return fire('contextmenu', { target, clientX: 10, clientY: 10 });
    },
    async chooseDelete() {
      const item = menu().children[0];
      for (const fn of item.listeners.click) fn({ preventDefault() {}, stopPropagation() {} });
      await tick();
    },
    tile,
  };
}

test('right-click on a thumbnail opens a menu with Löschen', async () => {
  const page = setup();
  const e = await page.rightClick(page.tile(A));
  assert.equal(e.prevented, true);
  assert.equal(page.menu().children[0].textContent, 'Löschen');
  assert.deepEqual(page.state.trashed, [], 'opening the menu deletes nothing');
});

test('right-click elsewhere or on a tile without asset id keeps the normal menu', async () => {
  const page = setup();
  for (const target of [{ closest: () => null }, { closest: () => ({ dataset: { asset: '' } }) }, { closest: () => ({ dataset: { asset: 'x"]' } }) }, {}]) {
    const e = await page.rightClick(target);
    assert.equal(e.prevented, false);
    assert.equal(page.menu(), undefined);
  }
});

test('only timeline, albums and search get the menu (never trash or locked folder)', async () => {
  for (const [path, expected] of [
    ['/photos', true],
    ['/albums/123', true],
    ['/search', true],
    ['/trash', false],
    ['/locked', false],
    [`/photos/${A}`, false],
    ['/albums', false],
  ]) {
    const page = setup({ path });
    assert.equal((await page.rightClick(page.tile(A))).prevented, expected, path);
  }
});

test('without server trash there is no menu, because deleting would be permanent', async () => {
  const page = setup({ trash: false });
  assert.equal((await page.rightClick(page.tile(A))).prevented, false);
});

test('trash switched off while the menu is open deletes nothing', async () => {
  const page = setup();
  await page.rightClick(page.tile(A));
  page.state.trash = false;
  await page.chooseDelete();
  assert.deepEqual(page.state.trashed, []);
  assert.deepEqual(page.state.keys, []);
});

test('clicked photo is selected: Immich deletes the whole selection', async () => {
  const page = setup({ selected: [A, B, HIDDEN] });
  await page.rightClick(page.tile(A));
  await page.chooseDelete();
  assert.deepEqual(page.state.trashed.sort(), [A, B, HIDDEN].sort());
  assert.deepEqual(page.state.keys, ['Delete']);
  assert.deepEqual(page.state.api, []);
  assert.equal(page.menu(), undefined);
});

test('nothing selected: selects the photo and uses Immich delete', async () => {
  const page = setup();
  await page.rightClick(page.tile(A));
  await page.chooseDelete();
  assert.deepEqual(page.state.trashed, [A]);
  assert.deepEqual(page.state.keys, ['Delete']);
  assert.deepEqual(page.state.api, []);
});

test('other photos selected: only the clicked one is trashed, selection stays', async () => {
  const page = setup({ selected: [B, HIDDEN] });
  await page.rightClick(page.tile(A));
  await page.chooseDelete();
  assert.deepEqual(page.state.trashed, [A]);
  assert.equal(JSON.stringify(page.state.api), JSON.stringify([{ ids: [A], force: false }]));
  assert.deepEqual(page.state.keys, []);
  assert.deepEqual([...page.state.selected].sort(), [B, HIDDEN].sort());
});

test('unreadable selection count (UI changed): never presses Delete', async () => {
  const page = setup({ selected: [HIDDEN], countReadable: false });
  await page.rightClick(page.tile(A));
  await page.chooseDelete();
  assert.deepEqual(page.state.trashed, [A]);
  assert.deepEqual(page.state.keys, []);
  assert.deepEqual([...page.state.selected], [HIDDEN]);
});

test('reloads when the grid did not drop the tile after an API delete', async () => {
  const page = setup({ selected: [B], apiRemovesTile: false });
  await page.rightClick(page.tile(A));
  await page.chooseDelete();
  assert.equal(page.state.reloads, 1);
});

test('a thumbnail losing focus keeps the menu, the window losing focus closes it', async () => {
  const page = setup();
  await page.rightClick(page.tile(A));
  // Moving the mouse to the menu blurs the focused thumbnail link.
  page.fire('blur', { target: new Element() });
  assert.notEqual(page.menu(), undefined);
  page.fire('blur', { target: page.window });
  assert.equal(page.menu(), undefined);
});

test('Escape closes only the menu and does not reach Immich', async () => {
  const page = setup({ selected: [A] });
  await page.rightClick(page.tile(A));
  const e = page.fire('keydown', { key: 'Escape' });
  assert.equal(e.stopped, true);
  assert.equal(page.menu(), undefined);
  assert.equal(page.fire('keydown', { key: 'Escape' }).stopped, false);
});
