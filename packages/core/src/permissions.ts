import { resolveInsideCwd, type AcpPermissionRequest } from '@x-code/protocols';
import type { ApprovalMode } from '@x-code/shared';

export type PermissionPolicy = 'allow' | 'reject' | 'ask';

export interface PermissionContext {
  approvalMode: ApprovalMode;
  workdir: string;
  isolated: boolean;
  sandboxed: boolean;
  interactive: boolean;
  orchestratorAttached: boolean;
  deniedPaths: string[];
}

// Only side effects confined to worktrees; merge_task and toggle_worker always need the user
const SAFE_TOOLS =
  '(?:list_workers|delegate_task|broadcast_task|get_task_status|inspect_task|review_task|revise_task|save_note|list_notes)';
const ORCHESTRATOR_TOOL = new RegExp(
  `^(?:(?:mcp__)?x-code-orchestrator(?:__|[_./: ])${SAFE_TOOLS}|Calling ${SAFE_TOOLS} from x-code-orchestrator)$`
);

export async function decidePermission(
  request: AcpPermissionRequest,
  ctx: PermissionContext
): Promise<PermissionPolicy> {
  if (ctx.approvalMode === 'plan') return 'reject';
  if (ctx.approvalMode === 'turbo') return 'allow';
  if (request.kind === 'think') return 'allow';
  if (ctx.orchestratorAttached && request.kind !== 'execute' && ORCHESTRATOR_TOOL.test(request.title)) {
    return 'allow';
  }

  const isRead = request.kind === 'read' || request.kind === 'search';
  if (isRead || (request.kind === 'edit' && ctx.isolated)) {
    const inside = await Promise.all(
      request.locations.map((target) =>
        resolveInsideCwd(ctx.workdir, target, ctx.deniedPaths).then(
          () => true,
          () => false
        )
      )
    );
    if (inside.length > 0 && inside.every(Boolean)) return 'allow';
  }

  if (ctx.interactive) return 'ask';
  return ctx.sandboxed ? 'allow' : 'reject';
}
