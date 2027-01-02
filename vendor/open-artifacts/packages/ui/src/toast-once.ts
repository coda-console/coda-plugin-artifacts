// 已修改（Coda Artifacts）：新增文件。同一句提示屏上只留一张。见 vendor/open-artifacts/CHANGES.md。
/** What of a toast decides whether it is the same notice again. */
interface ToastOptions {
  id?: string;
  title?: unknown;
  description?: unknown;
  type?: string;
  timeout?: number;
  actionProps?: unknown;
}

/**
 * The id a notice goes by: its words. None for one that is a card of its own
 * every time: it has a button, stays until dismissed, or is not plain text.
 */
function idOf({ title, description, timeout, actionProps }: ToastOptions): string | undefined {
  if (actionProps || timeout === 0 || typeof title !== 'string') return undefined;
  if (description !== undefined && typeof description !== 'string') return undefined;
  return `same:${JSON.stringify([title, description ?? ''])}`;
}

/**
 * The manager, showing the same words once: said again while still on screen,
 * no second toast is added and the one there gets its full time again. The
 * manager does that itself for a toast added under an id it is showing.
 */
export function onceEach<O extends object, M extends { add(options: O): string }>(manager: M): M {
  return {
    ...manager,
    add(options: O) {
      const given: ToastOptions = options;
      const id = given.id === undefined ? idOf(given) : undefined;
      // The sign and the time are this one's, not left over from the last time it was said.
      return manager.add(id === undefined ? options : { type: undefined, timeout: undefined, ...options, id });
    },
  };
}
