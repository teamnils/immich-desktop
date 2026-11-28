const TEXT = {
  de: {
    url: 'Server-Adresse',
    auth: 'Anmelde-Server (optional)',
    authHint: 'Leer lassen: wird automatisch vom Immich-Server ermittelt (OAuth).',
    autostart: 'Mit Windows starten (im Infobereich)',
    test: 'Verbindung testen',
    save: 'Speichern',
    testing: 'Verbindung wird geprüft …',
    ok: (c) => `Verbunden: Immich ${c.version}` + (c.auth_url ? ` · Anmeldung über ${c.auth_url}` : ''),
    empty: 'Bitte eine Server-Adresse eingeben.',
    invalid: 'Das ist keine gültige Adresse.',
    scheme: 'Nur http:// und https:// sind erlaubt.',
    credentials: 'Bitte keine Zugangsdaten in die Adresse schreiben.',
    unreachable: 'Server nicht erreichbar.',
    not_immich: 'Unter dieser Adresse antwortet kein Immich-Server.',
    autostart_error: 'Autostart konnte nicht geändert werden.',
    other: 'Fehler beim Speichern.',
  },
  en: {
    url: 'Server address',
    auth: 'Login server (optional)',
    authHint: 'Leave empty to detect it from the Immich server (OAuth).',
    autostart: 'Start with Windows (in the notification area)',
    test: 'Test connection',
    save: 'Save',
    testing: 'Checking connection …',
    ok: (c) => `Connected: Immich ${c.version}` + (c.auth_url ? ` · login via ${c.auth_url}` : ''),
    empty: 'Please enter a server address.',
    invalid: 'This is not a valid address.',
    scheme: 'Only http:// and https:// are allowed.',
    credentials: 'Please do not put credentials into the address.',
    unreachable: 'Server not reachable.',
    not_immich: 'There is no Immich server at this address.',
    autostart_error: 'Could not change autostart.',
    other: 'Could not save.',
  },
};

const lang = navigator.language.startsWith('de') ? 'de' : 'en';
const t = TEXT[lang];
const invoke = (command, args) => window.__TAURI_INTERNALS__.invoke(command, args);
const $ = (id) => document.getElementById(id);

document.documentElement.lang = lang;
for (const element of document.querySelectorAll('[data-i18n]')) {
  element.textContent = t[element.dataset.i18n];
}

function show(message, kind = '') {
  $('status').textContent = message;
  $('status').className = kind;
}

function showError(error) {
  const key = error?.code === 'autostart' ? 'autostart_error' : error?.code;
  const message = typeof t[key] === 'string' ? t[key] : t.other;
  const detail = error?.detail ?? String(error);
  show(detail ? `${message}\n${detail}` : message, 'error');
}

async function run(action) {
  const buttons = [$('test'), $('save')];
  buttons.forEach((b) => (b.disabled = true));
  show(t.testing);
  try {
    await action();
  } catch (error) {
    showError(error);
  } finally {
    buttons.forEach((b) => (b.disabled = false));
  }
}

$('test').addEventListener('click', () =>
  run(async () => {
    const connection = await invoke('test_connection', { url: $('url').value });
    $('url').value = connection.server_url;
    show(t.ok(connection), 'ok');
  }),
);

$('form').addEventListener('submit', (event) => {
  event.preventDefault();
  run(() =>
    invoke('save', { url: $('url').value, auth: $('auth').value, autostart: $('autostart').checked }),
  );
});

// A login server belongs to one Immich server; re-detect after changing it.
$('url').addEventListener('input', () => ($('auth').value = ''));

invoke('get_settings').then((settings) => {
  $('url').value = settings.server_url;
  $('auth').value = settings.auth_url;
  $('autostart').checked = settings.autostart;
}, showError);
