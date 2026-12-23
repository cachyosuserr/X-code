#!/usr/bin/env node
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { connectMcpBridge, startStdioMcpServer } from '@x-code/protocols';
import { XCodeEngine } from '@x-code/core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function printHelp(): void {
  console.log(`X-code v2 — Çoklu AI Ajan Orkestrasyon CLI

Kullanım:
  x-code                  Masaüstü uygulamasını başlatır
  x-code desktop          Masaüstü uygulamasını başlatır
  x-code discover         Cihazdaki tüm AI ajanlarını (ACP/CLI/MCP) güvenli şekilde listeler
  x-code install <id> [cli|acp]  Belirli bir AI ajanının CLI veya ACP köprüsünü izole dizine kurar
  x-code mcp [--project] [--no-merge]  Orkestra Şefi için MCP sunucusunu stdio üzerinden başlatır
  x-code toggle <id> <on|off>  Belirli bir AI ajanını etkinleştirir veya devre dışı bırakır
  x-code --help           Yardım metnini gösterir
`);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const cmd = args[0] ?? 'desktop';

  if (cmd === '--help' || cmd === '-h' || cmd === 'help') {
    printHelp();
    return;
  }

  if (cmd === 'desktop') {
    const repoRoot = path.resolve(__dirname, '../../..');
    const desktopDir = path.join(repoRoot, 'apps', 'desktop');
    const electronBin = path.join(repoRoot, 'node_modules', '.bin', 'electron');
    const child = spawn(electronBin, [desktopDir], {
      cwd: desktopDir,
      detached: true,
      stdio: 'ignore'
    });
    child.unref();
    return;
  }

  const connectIdx = args.indexOf('--connect');
  if (cmd === 'mcp' && connectIdx !== -1) {
    await startStdioMcpServer(connectMcpBridge(args[connectIdx + 1]));
    process.stdin.once('end', () => process.exit(0));
    return;
  }

  const engine = new XCodeEngine();
  await engine.init();

  if (cmd === 'discover') {
    const agents = engine.getAgents();
    for (const a of agents) {
      const protos = a.availableProtocols.length > 0 ? a.availableProtocols.join(',').toUpperCase() : '-';
      const state =
        a.status === 'installed'
          ? a.enabled
            ? 'AKTİF'
            : 'DEVRE DIŞI'
          : a.status === 'gui_only'
            ? 'SADECE GUI (CLI Kurulabilir)'
            : 'KURULU DEĞİL';
      console.log(
        `${a.id.padEnd(13)} | ${state.padEnd(28)} | Protokol: ${protos.padEnd(12)} | Sürüm: ${(a.version ?? '-').padEnd(12)} | ${a.binaryPath ?? ''}`
      );
    }
    engine.close();
    return;
  }

  if (cmd === 'install') {
    const agentId = args[1];
    const target = args[2] === 'acp' ? 'acp' : 'cli';
    if (!agentId) {
      console.error('Kullanım: x-code install <agentId> [cli|acp]');
      process.exit(1);
    }
    engine.on('event', (ev) => {
      if (ev.type === 'install_log' && ev.text) console.log(ev.text);
    });
    const res = await engine.installAgent(agentId, target);
    if (!res.ok) {
      console.error('Kurulum hatası:', res.error);
      process.exit(1);
    }
    console.log(`${agentId} (${target.toUpperCase()}) kurulumu tamamlandı.`);
    engine.close();
    return;
  }

  if (cmd === 'toggle') {
    const agentId = args[1];
    const flag = args[2];
    if (!agentId || (flag !== 'on' && flag !== 'off')) {
      console.error('Kullanım: x-code toggle <agentId> <on|off>');
      process.exit(1);
    }
    await engine.toggleAgent(agentId, flag === 'on');
    console.log(`${agentId}: ${flag === 'on' ? 'ETKİNLEŞTİRİLDİ' : 'DEVRE DIŞI BIRAKILDI'}`);
    engine.close();
    return;
  }

  if (cmd === 'mcp') {
    const projIdx = args.indexOf('--project');
    const projectPath = projIdx !== -1 && args[projIdx + 1] ? args[projIdx + 1] : process.cwd();
    const project = await engine.addProject(projectPath);
    const conv = engine.createConversation({ projectId: project.id, title: 'MCP Orkestra Oturumu' });
    const bridge = engine.createMcpBridge(project.id, conv.id, {
      allowMerge: !args.includes('--no-merge')
    });
    await startStdioMcpServer(bridge);
    return;
  }

  printHelp();
  engine.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
