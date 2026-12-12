// 已修改（Coda Artifacts）：去掉 canSaveToHost（经 downloads 能力存文件，只给整板导出用，导出已裁掉）。将白板编辑器文案改为中文。见 vendor/open-artifacts/CHANGES.md。
/**
 * What each role may do in an artifact, the way the host's sharing rules
 * allow it, so an editor only offers what the server will accept:
 *
 * - owner: everything, including sending requests to the agent and calling
 *   its connectors (`mcp`);
 * - editor (a guest who may edit): changes the artifact, removes comments
 *   and restores versions, but cannot reach the owner's agent;
 * - commenter: comments (add, reply, resolve, move) on a read-only artifact;
 * - viewer: reads only.
 *
 * Pure.
 */

import type { Role } from '@openartifactsai/runtime';

/** What a viewer may do. */
export interface RoleAbilities {
  /** Change the artifact (owner or editor). */
  canEdit: boolean;
  /** Add, reply to, resolve and move comments (anyone but a plain viewer). */
  canComment: boolean;
  /** Delete comment threads (owner or editor). */
  canRemoveComments: boolean;
  /** Restore a past version (owner or editor). */
  canRestore: boolean;
  /** Send requests to the agent: Ask, "Send to agent" on a comment (the owner alone). */
  canAsk: boolean;
  /** Call the connectors (MCP servers) set up on the sharing computer (the owner alone). */
  canUseConnectors: boolean;
}

/** The abilities of a role. An unknown role reads only. */
export function roleAbilities(role: Role | string): RoleAbilities {
  const owner = role === 'owner';
  const edits = owner || role === 'editor';
  const comments = edits || role === 'commenter';
  return { canEdit: edits, canComment: comments, canRemoveComments: edits, canRestore: edits, canAsk: owner, canUseConnectors: owner };
}

/** How the chrome names a read-only role (`null`: the viewer can edit). */
export function readOnlyLabel(role: Role | string): string | null {
  if (roleAbilities(role).canEdit) return null;
  return role === 'commenter' ? '仅可批注' : '只读';
}
