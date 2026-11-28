// Tests the script injected into the Immich page (run: node --test tests/*.test.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const script = readFileSync(new URL('../src-tauri/src/downloads.js', import.meta.url), 'utf8');

function submitForm({ target, method, action }) {
  const sent = [];
  class HTMLFormElement {
    submit() {
      sent.push(this.target);
    }
  }
  const location = new URL('https://fotos.example.org/photos');
  vm.runInNewContext(script, { HTMLFormElement, location, URL });
  const form = Object.assign(new HTMLFormElement(), { target, method, action });
  form.submit();
  assert.equal(sent.length, 1, 'form must still be submitted exactly once');
  return sent[0];
}

const archive = 'https://fotos.example.org/api/download/archive?key=x';

test('zip download form to own server stays in the same window', () => {
  assert.equal(submitForm({ target: '_blank', method: 'post', action: archive }), '_self');
});

test('foreign, GET and normal forms are left alone', () => {
  assert.equal(submitForm({ target: '_blank', method: 'post', action: 'https://evil.test/x' }), '_blank');
  assert.equal(submitForm({ target: '_blank', method: 'get', action: archive }), '_blank');
  assert.equal(submitForm({ target: 'frame1', method: 'post', action: archive }), 'frame1');
});
