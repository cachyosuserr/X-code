import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  buildAcpPromptBlocks,
  detectRateLimit,
  executeWithProtocolNegotiation,
  extractStreamJsonChunk,
  resolveProtocolOrder,
  runAcpSession
} from '../packages/protocols/dist/index.js';

test('ACP JSON-RPC client completes initialize, session/new, streaming chunks, and permission callbacks', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'xcode-acp-test-'));
  const mockServer = path.join(tmpDir, 'mock-acp.mjs');

  await fs.writeFile(
    mockServer,
    `#!/usr/bin/env node
import readline from 'node:readline';
const rl = readline.createInterface({ input: process.stdin });
const send = (obj) => process.stdout.write(JSON.stringify(obj) + '\\n');

rl.on('line', (line) => {
  const msg = JSON.parse(line);
  if (msg.method === 'initialize') {
    send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1, agentCapabilities: {} } });
  } else if (msg.method === 'session/new') {
    send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 'sess-test-123' } });
  } else if (msg.method === 'session/prompt') {
    send({
      jsonrpc: '2.0',
      method: 'session/update',
      params: { update: { sessionUpdate: 'tool_call', title: 'read_file', status: 'in_progress' } }
    });
    send({
      jsonrpc: '2.0',
      method: 'session/update',
      params: { update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Merhaba ' } } }
    });
    send({
      jsonrpc: '2.0',
      method: 'session/update',
      params: { update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Orkestra!' } } }
    });
    send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
  }
});
`,
    { mode: 0o755 }
  );

  const chunks = [];
  const tools = [];
  const res = await runAcpSession({
    agent: {
      id: 'mock-acp',
      name: 'Mock ACP',
      vendor: 'Test',
      description: '',
      accentColor: '#fff',
      enabled: true,
      role: 'chief_worker',
      preferredProtocol: 'acp',
      availableProtocols: ['acp'],
      status: 'installed',
      authStatus: 'authenticated',
      acpBinaryPath: mockServer,
      updateAvailable: false,
      models: ['default'],
      modelOptions: [{ id: 'default', label: 'Default' }],
      selectedModel: 'default',
      selectedEffort: 'default',
      supportsEffort: false,
      specialties: [],
      fallbackPriority: 1,
      installSpec: { kind: 'info_only', docsUrl: 'https://example.com' }
    },
    prompt: 'Selam ver',
    cwd: tmpDir,
    approvalMode: 'safe',
    onChunk: (c) => chunks.push(c),
    onToolCall: (t) => tools.push(t)
  });

  assert.equal(res.ok, true);
  assert.equal(res.protocol, 'acp');
  assert.equal(res.text, 'Merhaba Orkestra!');
  assert.deepEqual(chunks, ['Merhaba ', 'Orkestra!']);
  assert.deepEqual(tools, ['read_file']);

  await fs.rm(tmpDir, { recursive: true, force: true });
});

test('Protocol router prioritizes ACP -> CLI -> MCP and falls back cleanly', async () => {
  const order = resolveProtocolOrder({
    agent: {
      id: 'devin',
      name: 'Devin',
      vendor: 'Cognition',
      description: '',
      accentColor: '#fff',
      enabled: true,
      role: 'chief_worker',
      preferredProtocol: 'acp',
      availableProtocols: ['mcp', 'cli', 'acp'],
      status: 'installed',
      authStatus: 'authenticated',
      updateAvailable: false,
      models: ['default'],
      modelOptions: [{ id: 'default', label: 'Default' }],
      selectedModel: 'default',
      selectedEffort: 'default',
      supportsEffort: false,
      specialties: [],
      fallbackPriority: 1,
      installSpec: { kind: 'info_only', docsUrl: 'https://example.com' }
    },
    prompt: 'test',
    cwd: process.cwd(),
    approvalMode: 'safe'
  });

  assert.deepEqual(order, ['acp', 'cli', 'mcp']);

  const emptyRes = await executeWithProtocolNegotiation({
    agent: {
      id: 'missing',
      name: 'Missing',
      vendor: 'Test',
      description: '',
      accentColor: '#fff',
      enabled: false,
      role: 'disabled',
      preferredProtocol: 'acp',
      availableProtocols: [],
      status: 'not_installed',
      authStatus: 'unknown',
      updateAvailable: false,
      models: [],
      modelOptions: [],
      selectedModel: 'default',
      selectedEffort: 'default',
      supportsEffort: false,
      specialties: [],
      fallbackPriority: 9,
      installSpec: { kind: 'info_only', docsUrl: 'https://example.com' }
    },
    prompt: 'hi',
    cwd: process.cwd(),
    approvalMode: 'safe'
  });
  assert.equal(emptyRes.ok, false);
});

test('Rate limit detector catches 429 and quota exhaustion errors', () => {
  assert.equal(detectRateLimit('HTTP 429 Too Many Requests'), true);
  assert.equal(detectRateLimit('Error: quota exceeded for model'), true);
  assert.equal(detectRateLimit('Build succeeded cleanly'), false);
});

test('Antigravity stream events yield text, tool calls, and a final result', () => {
  const step = (step_update) => extractStreamJsonChunk({ event: 'step_update', step_update });
  assert.equal(step({ state: 'DONE', step_type: 'agent_response', text_delta: 'OK' }).text, 'OK');
  assert.equal(step({ state: 'ACTIVE', step_type: 'tool', tool_name: 'write_file' }).toolName, 'write_file');
  assert.equal(step({ state: 'DONE', step_type: 'tool', tool_name: 'write_file' }).toolName, undefined);
  assert.deepEqual(extractStreamJsonChunk({ event: 'result', result: { response: 'OK' } }), { text: 'OK', final: true });
});

test('ACP sends multimodal image blocks only when agent advertises image prompt capability', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'xcode-acp-img-test-'));
  const imgPath = path.join(tmpDir, 'sample.png');
  const pngBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  await fs.writeFile(imgPath, pngBytes);

  const blocksSupported = await buildAcpPromptBlocks('Inspect UI', [imgPath], true);
  assert.equal(blocksSupported.length, 2);
  assert.equal(blocksSupported[1].type, 'image');
  assert.equal(blocksSupported[1].mimeType, 'image/png');
  assert.equal(blocksSupported[1].data, pngBytes.toString('base64'));

  const blocksUnsupported = await buildAcpPromptBlocks('Inspect UI', [imgPath], false);
  assert.equal(blocksUnsupported.length, 1);

  const mockServer = path.join(tmpDir, 'mock-vision-acp.mjs');
  await fs.writeFile(
    mockServer,
    `#!/usr/bin/env node
import readline from 'node:readline';
const send = (obj) => process.stdout.write(JSON.stringify(obj) + '\\n');
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const msg = JSON.parse(line);
  if (msg.method === 'initialize') {
    send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1, agentCapabilities: { promptCapabilities: { image: true } } } });
  } else if (msg.method === 'session/new') {
    send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 'sess-vision' } });
  } else if (msg.method === 'session/prompt') {
    const types = (msg.params.prompt || []).map((b) => b.type + (b.mimeType ? ':' + b.mimeType : '')).join(',');
    send({ jsonrpc: '2.0', method: 'session/update', params: { update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: types } } } });
    send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
  }
});
`,
    { mode: 0o755 }
  );

  const res = await runAcpSession({
    agent: {
      id: 'mock-vision',
      name: 'Mock Vision',
      vendor: 'Test',
      description: '',
      accentColor: '#fff',
      enabled: true,
      role: 'chief_worker',
      preferredProtocol: 'acp',
      availableProtocols: ['acp'],
      status: 'installed',
      authStatus: 'authenticated',
      acpBinaryPath: mockServer,
      updateAvailable: false,
      models: ['default'],
      modelOptions: [{ id: 'default', label: 'Default' }],
      selectedModel: 'default',
      selectedEffort: 'default',
      supportsEffort: false,
      specialties: [],
      fallbackPriority: 1,
      installSpec: { kind: 'info_only', docsUrl: 'https://example.com' }
    },
    prompt: 'Describe',
    attachedImages: [imgPath],
    cwd: tmpDir,
    approvalMode: 'safe'
  });

  assert.equal(res.ok, true);
  assert.equal(res.text, 'text,image:image/png');
  await fs.rm(tmpDir, { recursive: true, force: true });
});
