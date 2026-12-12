// 已修改（Coda Artifacts）：只用宿主预先装好的运行时，不再自己装 OA 的页面提供者（本地类型服务、OA 外壳中转，Coda 里走不到）；去掉按 downloads 能力推导导出权限的 hostAbilities、mayExportHere（整板导出已裁掉）。将白板编辑器文案改为中文。见 vendor/open-artifacts/CHANGES.md。
/**
 * An editor's connection to its host: installs `window.openartifacts` (unless
 * a host already did), resolves the capabilities the editor names, reads the
 * viewer and their role, and connects to the Open Artifacts Shell framing the
 * page. Each editor keeps its own `Session` shape (which capabilities it
 * needs, which one it cannot work without) and builds it from
 * {@link connectHost}. Pure (no DOM until called).
 */

import { connectShell, installedRuntime, type CapabilityMap, type CapabilityName, type ShellConnection, type Viewer } from '@openartifactsai/runtime';
import { roleAbilities, type RoleAbilities } from './roles.ts';

/** The viewer a host that names no one gets: reads only. */
export const GUEST_VIEWER: Readonly<Viewer> = Object.freeze({ id: 'viewer', name: '访客', role: 'viewer' });

/** The named capabilities; a missing one is `null`. */
export type HostCapabilities<N extends CapabilityName> = { [K in N]: CapabilityMap[K] | null };

/** What {@link connectHost} resolves. */
export interface HostConnection<N extends CapabilityName> {
  caps: HostCapabilities<N>;
  viewer: Viewer;
  /** What the viewer's role allows. */
  abilities: RoleAbilities;
  /** The Open Artifacts Shell framing this page, if any. */
  shell: ShellConnection | null;
}

/**
 * Connects to the host and resolves `names` (plus `user`, for the viewer). The host installs `window.openartifacts`
 * before the editor loads (Coda Artifacts' view does); without it the page has no host and this rejects. `shell`: a Shell connection the page already
 * opened (`null` when it knows there is none); omitted, this connects to the Shell itself.
 */
export async function connectHost<const N extends Exclude<CapabilityName, 'user'>>(names: readonly N[], shell?: ShellConnection | null): Promise<HostConnection<N>> {
  const runtime = installedRuntime();
  if (!runtime) throw new Error('页面尚未接入白板宿主。');
  const [user, ...granted] = await Promise.all([runtime.use('user'), ...names.map((name) => runtime.use(name))]);
  const caps = Object.fromEntries(names.map((name, i) => [name, granted[i] ?? null])) as HostCapabilities<N>;
  const viewer: Viewer = (await user?.me()) ?? { ...GUEST_VIEWER };
  return { caps, viewer, abilities: roleAbilities(viewer.role), shell: shell === undefined ? connectShell() : shell };
}

/** Holds an editor's session once it started. */
export interface SessionSlot<S> {
  /** The session; throws before it started. */
  session(): S;
  /** The session, or `null` before it started (code that may run early). */
  maybeSession(): S | null;
  /** Stores the started session and returns it. */
  set(session: S): S;
}

/** A {@link SessionSlot}. */
export function sessionSlot<S>(): SessionSlot<S> {
  let current: S | null = null;
  return {
    session() {
      if (current === null) throw new Error('会话尚未启动。');
      return current;
    },
    maybeSession: () => current,
    set: (session) => (current = session),
  };
}

/** The artifact path of a project path. */
export const artifactPath = (path: string): string => `project/${path}`;

/** The project path of an artifact path, or `null` outside `project/`. */
export const projectPath = (path: string): string | null => (path.startsWith('project/') ? path.slice('project/'.length) : null);
