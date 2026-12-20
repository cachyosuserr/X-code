#!/usr/bin/env node
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../..');
const home = os.homedir();
const localBin = path.join(home, '.local', 'bin');
const appsDir = path.join(home, '.local', 'share', 'applications');
const iconsDir = path.join(home, '.local', 'share', 'icons', 'hicolor', 'scalable', 'apps');

await fs.mkdir(localBin, { recursive: true });
await fs.mkdir(appsDir, { recursive: true });
await fs.mkdir(iconsDir, { recursive: true });

// Remove legacy symlinks/launchers from old v1 prototype
for (const oldPath of [
  path.join(localBin, 'x-code'),
  path.join(localBin, 'x-code-desktop'),
  path.join(appsDir, 'x-code.desktop')
]) {
  await fs.rm(oldPath, { force: true }).catch(() => undefined);
}

// Install clean SVG icon
const svgIcon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
  <rect width="128" height="128" rx="28" fill="#0d0d0f"/>
  <path d="M36 92 L58 34 C61 27 67 27 70 34 L92 92 L78 92 L64 53 L50 92 Z" fill="#f4f4f5"/>
  <circle cx="64" cy="82" r="7" fill="#258cf4"/>
</svg>`;
await fs.writeFile(path.join(iconsDir, 'x-code.svg'), svgIcon, 'utf8');

// CLI symlink
const cliEntry = path.join(repoRoot, 'apps', 'cli', 'dist', 'cli.js');
await fs.chmod(cliEntry, 0o755).catch(() => undefined);
await fs.symlink(cliEntry, path.join(localBin, 'x-code'));

// Desktop launcher script
const desktopLauncher = `#!/usr/bin/env bash
set -euo pipefail
cd "${path.join(repoRoot, 'apps', 'desktop')}"
exec "${path.join(repoRoot, 'node_modules', '.bin', 'electron')}" "${path.join(repoRoot, 'apps', 'desktop')}" "$@"
`;
const desktopBinPath = path.join(localBin, 'x-code-desktop');
await fs.writeFile(desktopBinPath, desktopLauncher, { mode: 0o755 });

// .desktop entry
const desktopEntry = `[Desktop Entry]
Type=Application
Name=X-code
GenericName=Multi-AI Agent Orchestrator
Comment=Linux Multi-AI Agent Coding & Orchestration Desktop App (ACP / CLI / MCP)
Exec=${desktopBinPath} %U
Icon=x-code
Terminal=false
Categories=Development;IDE;
StartupWMClass=X-code
`;
await fs.writeFile(path.join(appsDir, 'x-code.desktop'), desktopEntry, 'utf8');

console.log('X-code v2 yerel CLI ve Linux masaüstü başlatıcısı kuruldu:');
console.log('  CLI:     ', path.join(localBin, 'x-code'));
console.log('  Desktop: ', desktopBinPath);
console.log('  Menu:    ', path.join(appsDir, 'x-code.desktop'));
