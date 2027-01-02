// 已修改（Coda Artifacts）：不再要 room 能力（多人协作已裁掉），会话里去掉 room 和 peerId；不再要 downloads 能力（整板导出已裁掉）；卸载时释放会话，忽略迟到的连接；多要一项 proposals（助手给的可调方案）。将白板编辑器文案改为中文。多要一项 recipients。多要一项 links（网页链接交给系统浏览器）。多要一项 words（部件里画出来的字）。多要一项 focus（人看着哪、助手指着哪）。多要一项 faces（别的文件是什么样子）。多一项 asking（说的是哪一类、外面一圈、词用不用得上）。见 vendor/open-artifacts/CHANGES.md。
/**
 * The page's connection to its host: installs `window.openartifacts` (unless
 * a host already did) and resolves every capability the board uses.
 *
 * Only `db` is required: a board is its document store. Everything else is
 * optional and its absence turns the matching feature off (no `comments`: no
 * comment mode; no `agent`: Ask is hidden; no `history`: no version history). What the viewer may do follows their role
 * (`roleAbilities`, `@openartifactsai/editor-kit`): guests never get the owner's agent or host downloads.
 */

import type {
  AgentCapability,
  AssetsCapability,
  CommentsCapability,
  DbCapability,
  FacesCapability,
  FocusCapability,
  HistoryCapability,
  LinksCapability,
  ProposalsCapability,
  RecipientsCapability,
  ShellConnection,
  TextTools,
  Viewer,
} from '@openartifactsai/runtime';
import { connectHost, sessionSlot, type RoleAbilities } from '@openartifactsai/editor-kit';
import type { Asking } from '../collab/ask-words.ts';

/** Everything the board talks to. Missing capabilities are `null`. */
export interface Session extends RoleAbilities {
  db: DbCapability;
  comments: CommentsCapability | null;
  assets: AssetsCapability | null;
  agent: AgentCapability | null;
  /** The board's version history, when the host keeps one. */
  history: HistoryCapability | null;
  /** Coda Artifacts: the agent's adjustable proposals, when the host keeps them. */
  proposals: ProposalsCapability | null;
  /** Coda Artifacts: which session comments and requests go to, when the host lets the page choose. */
  recipients: RecipientsCapability | null;
  /** Coda Artifacts: opens a web address in the system's browser, when the host can. */
  links: LinksCapability | null;
  /** Coda Artifacts: how words are pointed at (the host's one algorithm, shared with documents). */
  words: TextTools | null;
  /** Coda Artifacts: what this person looks at, and what the agent points at. */
  focus: FocusCapability | null;
  /** Coda Artifacts: how other files look, for big link cards. */
  faces: FacesCapability | null;
  /** Coda Artifacts: what the assistant's ready words ask of the board (the plugin's own functions, the module uses the same). Only boards have it, so it is not in the shared contract. */
  asking: Asking | null;
  viewer: Viewer;
  /** The Open Artifacts Shell framing this page, if any. */
  shell: ShellConnection | null;
}

let slot = sessionSlot<Session>();

export function stopSession(): void {
  slot = sessionSlot<Session>();
}

/** The session; throws before {@link startSession} resolved. */
export const session = () => slot.session();

/** The session, or `null` before it started (for code that may run early). */
export const maybeSession = () => slot.maybeSession();

/**
 * Connects to the host. Rejects when the document store is unavailable. `shell`: the Shell connection the boot
 * already opened (`null` outside a Shell), so the page keeps one connection; omitted, the session opens its own.
 */
export async function startSession(shell: ShellConnection | null, signal: AbortSignal): Promise<void> {
  const connected = await connectHost(['db', 'comments', 'assets', 'agent', 'history', 'proposals', 'recipients', 'links', 'words', 'focus', 'faces'], shell);
  const asking = (await (window.openartifacts!.use as (name: string) => Promise<unknown>)('asking')) as Asking | null;
  if (signal.aborted) return;
  const { caps, viewer, abilities } = connected;
  const { db, comments, assets, agent, history, proposals, recipients, links, words, focus, faces } = caps;
  if (!db) throw new Error('无法连接白板，请重新打开。');
  slot.set({ db, comments, assets, agent, history, proposals, recipients, links, words, focus, faces, asking, viewer, ...abilities, shell: connected.shell });
}
