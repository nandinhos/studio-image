import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const CARGO_MANIFEST = path.join(REPO_ROOT, 'apps', 'desktop', 'src-tauri', 'Cargo.toml');

function hasCargoTool(args) {
  const probe = spawnSync('cargo', args, { stdio: 'ignore', shell: false });
  return probe.status === 0;
}

function runCargo(args) {
  const res = spawnSync('cargo', args, {
    cwd: REPO_ROOT,
    stdio: 'inherit',
    shell: false,
  });
  if (res.status !== 0) {
    process.exit(res.status ?? 1);
  }
}

function main() {
  if (!hasCargoTool(['--version'])) {
    if (process.env.CI === 'true') {
      process.stderr.write('[verify:desktop] Rust/Cargo is required in CI but was not found on PATH.\n');
      process.exit(1);
    }
    process.stdout.write('[verify:desktop] Cargo not found locally; skipping Rust desktop checks.\n');
    return;
  }

  runCargo(['test', '--manifest-path', CARGO_MANIFEST]);

  if (hasCargoTool(['clippy', '--version'])) {
    runCargo(['clippy', '--manifest-path', CARGO_MANIFEST, '--all-targets', '--', '-D', 'warnings']);
  } else if (process.env.CI === 'true') {
    process.stderr.write('[verify:desktop] cargo-clippy is required in CI.\n');
    process.exit(1);
  } else {
    process.stdout.write('[verify:desktop] cargo-clippy not found locally; skipping clippy.\n');
  }
}

main();
