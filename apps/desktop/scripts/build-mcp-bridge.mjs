import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const desktopDir = path.resolve(__dirname, '..');

await build({
  entryPoints: [path.join(desktopDir, 'src', 'main', 'mcp-bridge.ts')],
  outfile: path.join(desktopDir, 'dist', 'main', 'mcp-bridge.cjs'),
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  logLevel: 'silent'
});
