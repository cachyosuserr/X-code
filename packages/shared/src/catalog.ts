import type { AgentCatalogEntry } from './types.js';

export const AGENT_CATALOG: AgentCatalogEntry[] = [
  {
    id: 'antigravity',
    name: 'Antigravity',
    vendor: 'Google DeepMind',
    description: 'Google Antigravity CLI (`agy`) — stream-json çok turlu akış, planlama ve MCP Şef orkestrasyonu.',
    binaryNames: ['agy'],
    extraBinaryPaths: ['/usr/bin/agy', '/opt/Antigravity/bin/agy'],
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
    id: 'codex',
    name: 'ChatGPT Codex',
    vendor: 'OpenAI',
    description: 'OpenAI Codex CLI (standalone veya ChatGPT Desktop içindeki yerleşik `codex`) + `@agentclientprotocol/codex-acp` desteği.',
    binaryNames: ['codex'],
    extraBinaryPaths: [
      '/usr/lib/chatgpt/resources/codex',
      '/opt/chatgpt/resources/codex',
      '/opt/ChatGPT/resources/codex',
      '/usr/lib/codex/codex'
    ],
    supportedProtocols: ['acp', 'cli', 'mcp'],
    defaultProtocol: 'acp',
    acpAdapterBin: 'codex-acp',
    defaultModels: ['default', 'gpt-5-codex', 'o4-mini', 'o3'],
    supportsMcpConfig: true,
    accentColor: '#06b6d4',
    installSpec: {
      kind: 'npm_local',
      packageName: '@openai/codex',
      binName: 'codex',
      acpPackageName: '@agentclientprotocol/codex-acp',
      acpBinName: 'codex-acp',
      docsUrl: 'https://github.com/openai/codex',
      notes: 'ChatGPT Desktop içindeki yerleşik Codex otomatik bulunur; ayrıca tek tıkla ACP köprüsü (`codex-acp`) kurulabilir.'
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
    id: 'kilo',
    name: 'Kilo Code',
    vendor: 'Kilo',
    description: 'Kilo CLI — yerleşik `kilo acp` (Agent Client Protocol), `kilo run` ve MCP sunucu desteği.',
    binaryNames: ['kilo', 'kilocode'],
    supportedProtocols: ['acp', 'cli', 'mcp'],
    defaultProtocol: 'acp',
    acpArgs: ['acp'],
    defaultModels: ['default', 'anthropic/claude-sonnet-4-5', 'openai/gpt-5'],
    supportsMcpConfig: true,
    accentColor: '#eab308',
    installSpec: {
      kind: 'command',
      installCommand: 'npm install -g @kilocode/cli',
      updateCommand: 'kilo upgrade',
      docsUrl: 'https://kilocode.ai',
      notes: 'Yerleşik `kilo acp` protokolü ile doğrudan bağlanır.'
    }
  },
  {
    id: 'claude',
    name: 'Claude Code',
    vendor: 'Anthropic',
    description: 'Claude Code CLI + resmi `@agentclientprotocol/claude-agent-acp` ACP köprüsü ve stream-json.',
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
      acpPackageName: '@agentclientprotocol/claude-agent-acp',
      acpBinName: 'claude-agent-acp',
      docsUrl: 'https://docs.anthropic.com/en/docs/claude-code',
      notes: 'CLI mevcutsa tek tıkla yalnızca ACP köprüsü (`claude-agent-acp`) kurulabilir.'
    }
  },
  {
    id: 'freebuff',
    name: 'Freebuff',
    vendor: 'Codebuff / Freebuff',
    description: 'Freebuff CLI (`npm: freebuff`) — etkileşimli terminal kodlama ajanı; komut satırından görev kabul etmediği için orkestrasyonda kullanılamaz.',
    binaryNames: ['freebuff'],
    guiMarkers: ['freebuff-desktop', 'Freebuff/freebuff'],
    headless: false,
    supportedProtocols: ['cli', 'mcp'],
    defaultProtocol: 'cli',
    defaultModels: ['default', 'max', 'lite'],
    supportsMcpConfig: false,
    accentColor: '#ec4899',
    installSpec: {
      kind: 'npm_local',
      packageName: 'freebuff',
      binName: 'freebuff',
      docsUrl: 'https://freebuff.com',
      notes: 'Cihazda yalnızca Freebuff Desktop GUI varsa, resmi başsız `freebuff` CLI izole araç dizinine kurulur.'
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
    id: 'cursor',
    name: 'Cursor Agent',
    vendor: 'Cursor',
    description: 'Cursor Agent CLI (`cursor-agent`) — başsız terminal kodlama ve düzenleme ajanı.',
    binaryNames: ['cursor-agent'],
    supportedProtocols: ['cli', 'mcp'],
    defaultProtocol: 'cli',
    defaultModels: ['auto', 'sonnet', 'gpt-5'],
    supportsMcpConfig: true,
    accentColor: '#14b8a6',
    installSpec: {
      kind: 'command',
      installCommand: 'curl https://cursor.com/install -fsS | bash',
      updateCommand: 'cursor-agent update',
      docsUrl: 'https://cursor.com/cli',
      notes: 'Resmi Cursor Agent CLI kurulumu.'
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
