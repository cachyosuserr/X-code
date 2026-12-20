import type { AgentCatalogEntry } from './types.js';

export const AGENT_CATALOG: AgentCatalogEntry[] = [
  {
    id: 'antigravity',
    name: 'Antigravity',
    vendor: 'Google DeepMind',
    description: 'Google Antigravity CLI (`agy`) — stream-json çok turlu akış, planlama ve MCP Şef orkestrasyonu.',
    binaryNames: ['agy'],
    supportedProtocols: ['cli', 'mcp'],
    defaultProtocol: 'cli',
    defaultModels: ['auto', 'gemini-pro', 'gemini-flash'],
    supportsMcpConfig: true,
    accentColor: '#3b82f6',
    installSpec: {
      kind: 'info_only',
      docsUrl: 'https://antigravity.google',
      notes: 'Resmi Antigravity masaüstü/CLI paketi ile kurulur (`/usr/bin/agy`).'
    }
  },
  {
    id: 'devin',
    name: 'Devin',
    vendor: 'Cognition',
    description: 'Devin CLI — yerleşik `devin acp` (Agent Client Protocol) sunucusu, yerel daemon ve MCP desteği.',
    binaryNames: ['devin'],
    supportedProtocols: ['acp', 'cli', 'mcp'],
    defaultProtocol: 'acp',
    acpArgs: ['acp'],
    defaultModels: ['default', 'sonnet', 'opus'],
    supportsMcpConfig: true,
    accentColor: '#10b981',
    installSpec: {
      kind: 'command',
      installCommand: 'curl -fsSL https://cli.devin.ai/install.sh | sh',
      updateCommand: 'devin update || curl -fsSL https://cli.devin.ai/install.sh | sh',
      docsUrl: 'https://docs.devin.ai',
      notes: 'Yerleşik `devin acp` sunucusu doğrudan JSON-RPC 2.0 üzerinden bağlanır.'
    }
  },
  {
    id: 'opencode',
    name: 'OpenCode',
    vendor: 'SST / OpenCode',
    description: 'OpenCode CLI — yerleşik `opencode acp`, çoklu sağlayıcı model desteği ve yerel sunucu.',
    binaryNames: ['opencode'],
    supportedProtocols: ['acp', 'cli', 'mcp'],
    defaultProtocol: 'acp',
    acpArgs: ['acp'],
    defaultModels: ['default', 'anthropic/claude-sonnet-4-5', 'openai/gpt-5', 'google/gemini-2.5-pro'],
    supportsMcpConfig: true,
    accentColor: '#a855f7',
    installSpec: {
      kind: 'command',
      installCommand: 'curl -fsSL https://opencode.ai/install | bash',
      updateCommand: 'opencode upgrade || curl -fsSL https://opencode.ai/install | bash',
      docsUrl: 'https://opencode.ai',
      notes: 'Yerleşik `opencode acp` protokolü ile anlık akış ve araç çağrıları destekler.'
    }
  },
  {
    id: 'claude',
    name: 'Claude Code',
    vendor: 'Anthropic',
    description: 'Claude Code CLI + resmi `@zed-industries/claude-agent-acp` ACP köprüsü ve stream-json.',
    binaryNames: ['claude'],
    supportedProtocols: ['acp', 'cli', 'mcp'],
    defaultProtocol: 'acp',
    acpAdapterBin: 'claude-agent-acp',
    defaultModels: ['sonnet', 'opus', 'haiku'],
    supportsMcpConfig: true,
    accentColor: '#f59e0b',
    installSpec: {
      kind: 'npm_local',
      packageName: '@anthropic-ai/claude-code',
      binName: 'claude',
      acpPackageName: '@zed-industries/claude-agent-acp',
      acpBinName: 'claude-agent-acp',
      docsUrl: 'https://docs.anthropic.com/en/docs/claude-code',
      notes: 'CLI mevcutsa tek tıkla yalnızca ACP köprüsü (`claude-agent-acp`) kurulabilir.'
    }
  },
  {
    id: 'freebuff',
    name: 'Freebuff / Codebuff',
    vendor: 'Codebuff',
    description: 'Freebuff masaüstü tespiti + başsız `codebuff` CLI sürümü ile güvenli otomasyon.',
    binaryNames: ['codebuff', 'freebuff'],
    guiMarkers: ['freebuff-desktop', 'electron', 'Freebuff/freebuff'],
    supportedProtocols: ['cli', 'mcp'],
    defaultProtocol: 'cli',
    defaultModels: ['default', 'max', 'lite'],
    supportsMcpConfig: false,
    accentColor: '#ec4899',
    installSpec: {
      kind: 'npm_local',
      packageName: 'codebuff',
      binName: 'codebuff',
      docsUrl: 'https://www.codebuff.com',
      notes: 'Cihazda yalnızca Freebuff Desktop GUI varsa, başsız `codebuff` CLI izole araç dizinine kurulur.'
    }
  },
  {
    id: 'codex',
    name: 'Codex CLI',
    vendor: 'OpenAI',
    description: 'OpenAI Codex CLI + `@zed-industries/codex-acp` ACP köprüsü ve JSON çıktı modu.',
    binaryNames: ['codex'],
    supportedProtocols: ['acp', 'cli', 'mcp'],
    defaultProtocol: 'acp',
    acpAdapterBin: 'codex-acp',
    defaultModels: ['o4-mini', 'gpt-5-codex', 'o3'],
    supportsMcpConfig: true,
    accentColor: '#06b6d4',
    installSpec: {
      kind: 'npm_local',
      packageName: '@openai/codex',
      binName: 'codex',
      acpPackageName: '@zed-industries/codex-acp',
      acpBinName: 'codex-acp',
      docsUrl: 'https://github.com/openai/codex',
      notes: 'Codex CLI ve ACP adaptörü tek tıkla izole dizine kurulur.'
    }
  },
  {
    id: 'gemini',
    name: 'Gemini CLI',
    vendor: 'Google',
    description: 'Google Gemini CLI — deneysel ACP modu (`--experimental-acp`), CLI akışı ve MCP desteği.',
    binaryNames: ['gemini'],
    supportedProtocols: ['acp', 'cli', 'mcp'],
    defaultProtocol: 'acp',
    acpArgs: ['--experimental-acp'],
    defaultModels: ['gemini-2.5-pro', 'gemini-2.5-flash'],
    supportsMcpConfig: true,
    accentColor: '#60a5fa',
    installSpec: {
      kind: 'npm_local',
      packageName: '@google/gemini-cli',
      binName: 'gemini',
      docsUrl: 'https://github.com/google-gemini/gemini-cli',
      notes: 'Node.js tabanlı açık kaynak Gemini CLI.'
    }
  },
  {
    id: 'aider',
    name: 'Aider',
    vendor: 'Aider',
    description: 'Git odaklı hafif AI çift programlama CLI aracı (`--message --yes-always`).',
    binaryNames: ['aider'],
    supportedProtocols: ['cli'],
    defaultProtocol: 'cli',
    defaultModels: ['default', 'sonnet', 'gpt-4o'],
    supportsMcpConfig: false,
    accentColor: '#84cc16',
    installSpec: {
      kind: 'command',
      installCommand: 'python3 -m pip install --user aider-chat',
      updateCommand: 'python3 -m pip install --user --upgrade aider-chat',
      docsUrl: 'https://aider.chat',
      notes: 'Python `pip` üzerinden kullanıcı dizinine kurulur.'
    }
  },
  {
    id: 'goose',
    name: 'Goose',
    vendor: 'Block',
    description: 'Açık kaynak yerel AI ajanı — yerleşik ACP ve MCP eklenti desteği.',
    binaryNames: ['goose'],
    supportedProtocols: ['acp', 'cli', 'mcp'],
    defaultProtocol: 'acp',
    acpArgs: ['acp'],
    defaultModels: ['default'],
    supportsMcpConfig: true,
    accentColor: '#f97316',
    installSpec: {
      kind: 'command',
      installCommand: 'curl -fsSL https://github.com/block/goose/releases/download/stable/download_cli.sh | bash',
      updateCommand: 'goose update',
      docsUrl: 'https://block.github.io/goose',
      notes: 'Yerleşik `goose acp` desteği bulunur.'
    }
  }
];

export function getCatalogEntry(id: string): AgentCatalogEntry | undefined {
  return AGENT_CATALOG.find((a) => a.id === id);
}
