// Release build that keeps local paths (and the user name) out of the executable.
// Paths are read at build time so that none is stored in the repository.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export function buildEnv(env, home, project) {
  const encoded = env.CARGO_ENCODED_RUSTFLAGS?.split('\x1f') ?? env.RUSTFLAGS?.split(/\s+/) ?? [];
  return {
    ...env,
    // Rust: panic locations of own code and of all dependencies.
    CARGO_ENCODED_RUSTFLAGS: [
      ...encoded.filter(Boolean),
      `--remap-path-prefix=${home}=~`,
      `--remap-path-prefix=${project}=.`,
    ].join('\x1f'),
    // C code (aws-lc) embeds __FILE__, which the Rust option does not cover.
    CFLAGS: [env.CFLAGS, `/d1trimfile:${home}\\`].filter(Boolean).join(' '),
  };
}

export function countMentions(binary, name) {
  const needle = new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
  // latin1 keeps every byte; the second pass reads UTF-16 at both alignments.
  const texts = [binary.toString('latin1'), binary.toString('utf16le'), binary.subarray(1).toString('utf16le')];
  return texts.reduce((sum, text) => sum + (text.match(needle)?.length ?? 0), 0);
}

function main() {
  const project = fileURLToPath(new URL('..', import.meta.url)).replace(/\\$/, '');
  const tauri = join(project, 'node_modules', '@tauri-apps', 'cli', 'tauri.js');
  const build = spawnSync(process.execPath, [tauri, 'build'], {
    cwd: project,
    env: buildEnv(process.env, homedir(), project),
    stdio: 'inherit',
  });
  if (build.status !== 0) process.exit(build.status ?? 1);

  const exe = join(project, 'src-tauri', 'target', 'release', 'Immich.exe');
  const user = basename(homedir());
  const hits = countMentions(readFileSync(exe), user);
  if (hits) {
    console.error(`\nFAILED: the user name appears ${hits} times in ${exe}. Do not publish this build.`);
    console.error('Run "cargo clean --release --manifest-path src-tauri/Cargo.toml" and build again.');
    process.exit(1);
  }
  console.log(`\nChecked: the user name does not appear in ${exe}.`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
