// The release build must not leak the builder's user name through file paths.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildEnv, countMentions } from '../scripts/build.mjs';

const home = 'C:\\Users\\alice';
const project = 'D:\\code\\immich app';

test('hides home and project paths from Rust and from C code', () => {
  const env = buildEnv({ PATH: 'x' }, home, project);
  assert.equal(env.PATH, 'x');
  // Separated by \x1f, so paths with spaces survive.
  assert.deepEqual(env.CARGO_ENCODED_RUSTFLAGS.split('\x1f'), [
    `--remap-path-prefix=${home}=~`,
    `--remap-path-prefix=${project}=.`,
  ]);
  assert.equal(env.CFLAGS, `/d1trimfile:${home}\\`);
});

test('keeps flags that were already set', () => {
  const env = buildEnv({ RUSTFLAGS: '-C debuginfo=0', CFLAGS: '/O2' }, home, project);
  assert.deepEqual(env.CARGO_ENCODED_RUSTFLAGS.split('\x1f').slice(0, 2), ['-C', 'debuginfo=0']);
  assert.equal(env.CFLAGS, `/O2 /d1trimfile:${home}\\`);
});

test('finds the user name as ASCII and as UTF-16, ignoring case', () => {
  const binary = Buffer.concat([
    Buffer.from('..C:\\Users\\Alice\\x..', 'latin1'),
    Buffer.from([0]),
    Buffer.from('ALICE', 'utf16le'),
  ]);
  assert.equal(countMentions(binary, 'alice'), 2);
  assert.equal(countMentions(Buffer.from('nothing here'), 'alice'), 0);
});
