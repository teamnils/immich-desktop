// Right-click "delete" for Immich's photo grid, without native access.
// Never delete permanently: no menu in the trash or locked folder, or when the
// server has the trash disabled. Never press Delete on an unknown selection:
// rows scrolled out of view stay selected without being in the DOM.
(() => {
  const TILE = '[data-thumbnail-focus-container][data-asset]';
  const CHECKBOX = 'button[role="checkbox"]';
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const ROUTES = [/^\/photos\/?$/, /^\/albums\/[^/]+\/?$/, /^\/search\/?$/];

  let trashEnabled = false;
  let menu = null;

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const allowedHere = () => ROUTES.some((route) => route.test(location.pathname));
  const findTile = (id) => document.querySelector(`[data-thumbnail-focus-container][data-asset="${id}"]`);
  const isSelected = (id) => findTile(id)?.dataset.selected === 'true';

  async function readTrashSetting() {
    try {
      const response = await fetch('/api/server/features');
      trashEnabled = response.ok && (await response.json()).trash === true;
    } catch {
      trashEnabled = false;
    }
    return trashEnabled;
  }

  // Immich's selection bar shows <p>N</p><p>N selected</p>.
  function selectionCounts() {
    return [...document.querySelectorAll('p')]
      .filter((p) => {
        const n = p.textContent.trim();
        return /^\d+$/.test(n) && p.nextElementSibling?.textContent.trim().startsWith(`${n} `);
      })
      .map((p) => Number(p.textContent));
  }

  // The checkbox only exists while the tile is hovered or a selection is active.
  async function toggleSelection(id) {
    const tile = findTile(id);
    if (!tile) return;
    tile.dispatchEvent(new MouseEvent('mouseenter'));
    await sleep(100);
    findTile(id)?.querySelector(CHECKBOX)?.click();
    await sleep(100);
  }

  function pressDelete() {
    document.body.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Delete', code: 'Delete', bubbles: true, cancelable: true }),
    );
  }

  // Moves exactly one asset to the trash without touching the selection.
  async function trashViaApi(id) {
    const response = await fetch('/api/assets', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: [id], force: false }),
    });
    if (!response.ok) {
      console.error('delete failed', response.status);
      return;
    }
    // Only the timeline updates itself; albums and search need a reload.
    await sleep(2000);
    if (findTile(id)) location.reload();
  }

  async function remove(id) {
    if (!(await readTrashSetting()) || !allowedHere() || !findTile(id)) return;
    // Like Immich's own button: a selected photo stands for the whole selection.
    if (isSelected(id)) return pressDelete();

    if (selectionCounts().length === 0) {
      await toggleSelection(id);
      const counts = selectionCounts();
      if (isSelected(id) && counts.length === 1 && counts[0] === 1) return pressDelete();
      if (isSelected(id)) await toggleSelection(id);
    }
    await trashViaApi(id);
  }

  function close() {
    menu?.remove();
    menu = null;
  }

  function open(x, y, id) {
    const german = navigator.language.startsWith('de');
    menu = document.createElement('div');
    menu.setAttribute('role', 'menu');
    menu.style.cssText =
      'position:fixed;z-index:2147483647;min-width:160px;padding:6px;border-radius:12px;' +
      'background:#212121;color:#fff;border:1px solid #3a3a3a;box-shadow:0 8px 24px rgba(0,0,0,.45);' +
      'font:14px/1.4 system-ui,sans-serif;user-select:none';

    const item = document.createElement('button');
    item.setAttribute('type', 'button');
    item.setAttribute('role', 'menuitem');
    item.textContent = german ? 'Löschen' : 'Delete';
    item.style.cssText =
      'display:block;width:100%;padding:8px 14px;border:0;border-radius:8px;background:transparent;' +
      'color:inherit;font:inherit;text-align:left;cursor:pointer';
    item.addEventListener('mouseenter', () => (item.style.background = '#3a3a3a'));
    item.addEventListener('mouseleave', () => (item.style.background = 'transparent'));
    item.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      close();
      remove(id).catch((error) => console.error('delete failed', error));
    });

    menu.appendChild(item);
    document.body.appendChild(menu);
    const size = menu.getBoundingClientRect();
    menu.style.left = `${Math.max(0, Math.min(x, innerWidth - size.width - 4))}px`;
    menu.style.top = `${Math.max(0, Math.min(y, innerHeight - size.height - 4))}px`;
  }

  document.addEventListener(
    'contextmenu',
    (event) => {
      if (menu?.contains(event.target)) return event.preventDefault();
      close();
      const id = event.target.closest?.(TILE)?.dataset.asset;
      if (!id || !UUID.test(id) || !allowedHere()) return;
      readTrashSetting(); // keep the cached value fresh
      if (!trashEnabled) return;
      event.preventDefault();
      event.stopPropagation();
      open(event.clientX, event.clientY, id);
    },
    true,
  );

  // Capture on window, so that Escape does not also clear Immich's selection.
  window.addEventListener(
    'keydown',
    (event) => {
      if (!menu || event.key !== 'Escape') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      close();
    },
    true,
  );
  window.addEventListener('pointerdown', (event) => menu && !menu.contains(event.target) && close(), true);
  for (const type of ['scroll', 'resize', 'popstate']) window.addEventListener(type, close, true);
  // Only when the window loses focus. In the capture phase this also sees every
  // element blur, e.g. the thumbnail link while the mouse moves to the menu.
  window.addEventListener('blur', (event) => event.target === window && close(), true);

  readTrashSetting();
})();
