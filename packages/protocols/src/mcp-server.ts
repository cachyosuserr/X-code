import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { APP_VERSION } from '@x-code/shared';
import { z } from 'zod';

export interface McpOrchestratorBridge {
  listWorkers: () => Promise<unknown>;
  toggleWorker: (agentId: string, enabled: boolean) => Promise<unknown>;
  delegateTask: (args: {
    agentId: string;
    prompt: string;
    model?: string;
    conversationId?: string;
  }) => Promise<unknown>;
  broadcastTask: (args: {
    prompt: string;
    agentIds?: string[];
    conversationId?: string;
  }) => Promise<unknown>;
  getTaskStatus: (taskId: string) => Promise<unknown>;
  inspectTask: (taskId: string) => Promise<unknown>;
  reviewTask: (taskId: string, reviewerAgentId: string) => Promise<unknown>;
  reviseTask: (taskId: string, instructions: string) => Promise<unknown>;
  mergeTask: (taskId: string) => Promise<unknown>;
  cancelTask: (taskId: string) => Promise<unknown>;
  saveNote: (key: string, content: string, authorAgentId?: string) => Promise<unknown>;
  listNotes: () => Promise<unknown>;
}

function asText(data: unknown) {
  return {
    content: [
      {
        type: 'text' as const,
        text: typeof data === 'string' ? data : JSON.stringify(data, null, 2)
      }
    ]
  };
}

export function createOrchestratorMcpServer(bridge: McpOrchestratorBridge): McpServer {
  const server = new McpServer({
    name: 'x-code-orchestrator',
    version: APP_VERSION
  });

  server.tool(
    'list_workers',
    'List all currently enabled AI worker agents, their protocols (ACP/CLI/MCP), roles, and models.',
    {},
    async () => asText(await bridge.listWorkers())
  );

  server.tool(
    'toggle_worker',
    'Enable or disable a specific AI agent in the orchestration pool.',
    {
      agentId: z.string(),
      enabled: z.boolean()
    },
    async ({ agentId, enabled }) => asText(await bridge.toggleWorker(agentId, enabled))
  );

  server.tool(
    'delegate_task',
    'Delegate a coding task to a specific active AI worker inside an isolated git worktree + bwrap sandbox.',
    {
      agentId: z.string(),
      prompt: z.string(),
      model: z.string().optional(),
      conversationId: z.string().optional()
    },
    async (args) => asText(await bridge.delegateTask(args))
  );

  server.tool(
    'broadcast_task',
    'Send the same prompt in parallel to multiple active AI workers in isolated worktrees (Arena/Broadcast).',
    {
      prompt: z.string(),
      agentIds: z.array(z.string()).optional(),
      conversationId: z.string().optional()
    },
    async (args) => asText(await bridge.broadcastTask(args))
  );

  server.tool(
    'get_task_status',
    'Check the status, verification output, and error state of a delegated task.',
    { taskId: z.string() },
    async ({ taskId }) => asText(await bridge.getTaskStatus(taskId))
  );

  server.tool(
    'inspect_task',
    'Inspect a completed task diff, modified files, risk assessment, and verification results.',
    { taskId: z.string() },
    async ({ taskId }) => asText(await bridge.inspectTask(taskId))
  );

  server.tool(
    'review_task',
    'Run a read-only cross-agent peer code review on a task diff using a different active AI agent.',
    {
      taskId: z.string(),
      reviewerAgentId: z.string()
    },
    async ({ taskId, reviewerAgentId }) => asText(await bridge.reviewTask(taskId, reviewerAgentId))
  );

  server.tool(
    'revise_task',
    'Ask the worker to revise its changes in the same isolated worktree with follow-up feedback.',
    {
      taskId: z.string(),
      instructions: z.string()
    },
    async ({ taskId, instructions }) => asText(await bridge.reviseTask(taskId, instructions))
  );

  server.tool(
    'merge_task',
    'Merge a verified low-risk or approved task patch into the main workspace with post-merge verification and auto-rollback.',
    { taskId: z.string() },
    async ({ taskId }) => asText(await bridge.mergeTask(taskId))
  );

  server.tool(
    'cancel_task',
    'Cancel a running worker task and clean up its worktree.',
    { taskId: z.string() },
    async ({ taskId }) => asText(await bridge.cancelTask(taskId))
  );

  server.tool(
    'save_note',
    'Save a shared architectural note or contract for other AI agents in this project.',
    {
      key: z.string(),
      content: z.string(),
      authorAgentId: z.string().optional()
    },
    async ({ key, content, authorAgentId }) => asText(await bridge.saveNote(key, content, authorAgentId))
  );

  server.tool(
    'list_notes',
    'List shared architectural notes for this project.',
    {},
    async () => asText(await bridge.listNotes())
  );

  return server;
}

export async function startStdioMcpServer(bridge: McpOrchestratorBridge): Promise<McpServer> {
  const server = createOrchestratorMcpServer(bridge);
  const transport = new StdioServerTransport();
  await server.connect(transport);
  return server;
}
