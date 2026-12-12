// 已修改（Coda Artifacts）：将白板编辑器文案改为中文。见 vendor/open-artifacts/CHANGES.md。
/**
 * The agent's side of every editor: following its status, and telling the
 * person how the host took a request ("Send to agent", "Ask agent to fix").
 * Pure; the editor shows the message (a toast).
 */

import type { AgentCapability, AgentSendResult, AgentStatus, SelectionSnapshot } from '@openartifactsai/runtime';

/** What {@link selectionSnapshotOf} takes: the selection as the request's `text` names it, taken when Send is pressed. */
export interface SelectionSnapshotInput {
  /** What is selected, e.g. `elements`, `slides`, `area` ({@link SelectionSnapshot}`.kind`). */
  kind: string;
  /** How many are selected; at least `items.length`. */
  count?: number;
  /** The selected things, first ones first; more than the limit are left out (`count` still says how many). */
  items?: ReadonlyArray<{ id: string; kind?: string; label?: string }>;
  /** The noun for `label` (`element` → `3 selected elements`); ignored when `label` is given. */
  noun?: string;
  /** The one-line chip text, when the noun form does not fit (a cell range, a data pick). */
  label?: string;
  where?: string;
  text?: string;
}

/** Most items a snapshot lists (as `SELECTION_SNAPSHOT_LIMITS.items` of `@openartifactsai/protocol`). */
const SNAPSHOT_ITEMS = 20;

/**
 * A request's `selectionSnapshot`: what was selected when the person pressed Send, for the app that shows the request
 * to put beside their words (`3 selected elements`, opened to list them). `null` when nothing is selected. The type
 * server and the daemon check it again; this only shapes it.
 */
export function selectionSnapshotOf(input: SelectionSnapshotInput): SelectionSnapshot | null {
  const items = (input.items ?? [])
    .filter((item) => typeof item.id === 'string' && item.id !== '')
    .slice(0, SNAPSHOT_ITEMS)
    .map((item) => ({ id: item.id, ...(item.kind ? { kind: item.kind } : {}), ...(item.label ? { label: item.label } : {}) }));
  const count = Math.max(Math.floor(input.count ?? 0), items.length);
  if (count < 1) return null;
  const noun = input.noun ?? '元素';
  const label = input.label?.trim() || `已选 ${count} 个${noun}`;
  return {
    kind: input.kind,
    label,
    count,
    ...(items.length ? { items } : {}),
    ...(input.where ? { where: input.where } : {}),
    ...(input.text ? { text: input.text } : {}),
  };
}

/** A message for the person. */
export interface AgentResultMessage {
  title: string;
  description?: string;
}

/**
 * How the host took a request, for a toast. `subject` names what the agent
 * checks next ("this design", "this deck", "this board"). `agent` is its
 * status: one that is not woken while it idles (`wakesIdle: false`) gets a
 * queued request on its next turn, which the person starts.
 */
export function agentResultMessage(
  result: Pick<AgentSendResult, 'status' | 'reason' | 'drafted'>,
  subject: string,
  agent?: Pick<AgentStatus, 'name' | 'wakesIdle'>,
): AgentResultMessage {
  switch (result.status) {
    case 'delivered':
      return result.drafted ? { title: draftedText(agent?.name).sent } : { title: '已发给助手' };
    case 'queued':
      if (agent?.wakesIdle === false) {
        const name = agent.name || '助手';
        return { title: `已为${name}排队`, description: `${name} 会在下一轮读到。若会话空闲，请到该会话发条消息。` };
      }
      return { title: '已加入助手的队列', description: `助手下次查看${subject}时会读到提问。` };
    case 'staged':
      return { title: '提问已准备好', description: '助手会在操作前请你确认。' };
    default:
      return { title: '无法连接助手', description: result.reason ?? '请重试，或将提问复制到会话中。' };
  }
}

// Coda 的提问和批注即使在非中文系统上也使用中文。
export function draftedText(agentName?: string | null): { sent: string; via: string; label: string } {
  const name = agentName?.trim() || '助手';
  return { sent: `已放进${name}的会话，请到那里发出。`, via: '在会话里，等你发出', label: '在会话里，等你发出' };
}


/**
 * Longest Ask a person can send from an editor, in UTF-8 bytes of the trimmed words: what the Shell's Ask and
 * claude.ai's take (`MAX_ASK_BYTES` of `@openartifactsai/protocol`). Longer words are refused when sent, with
 * {@link ASK_TOO_LONG} and the draft kept, never cut. What the editor adds after them (the selection, the slide) does
 * not count: the type server keeps room for it.
 */
export const ASK_TEXT_BYTES = 8000;

/** What an editor says when an Ask is over {@link ASK_TEXT_BYTES} (as the Shell's Ask says it). */
export const ASK_TOO_LONG = '内容过长，无法发送。';

const utf8 = new TextEncoder();

/** Whether the person's words are over {@link ASK_TEXT_BYTES} once trimmed. */
export function askTooLong(words: string): boolean {
  return utf8.encode(words.trim()).length > ASK_TEXT_BYTES;
}

/** A failed send result for an error thrown while sending. */
export function sendFailure(error: unknown): AgentSendResult {
  return { status: 'failed', reason: error instanceof Error ? error.message : String(error) };
}

/** Follows the agent's status (none without an agent); returns a function that stops. */
export function watchAgentStatus(agent: AgentCapability | null | undefined, onStatus: (status: AgentStatus) => void, onUnavailable?: () => void): () => void {
  if (!agent) return () => {};
  let stopped = false;
  let received = false;
  agent.status().then(
    (status) => {
      if (!stopped && !received) onStatus(status);
    },
    () => { if (!stopped && !received) onUnavailable?.(); },
  );
  const off = agent.onStatus(status => {
    if (!stopped) { received = true; onStatus(status); }
  });
  return () => {
    stopped = true;
    off();
  };
}
