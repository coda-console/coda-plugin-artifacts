// 已修改（Coda Artifacts）：新增文件（原在 whiteboard-editor，文档也要用）。同一时刻对同一个会话只读一次、读的当中又来请求就读完再读一次；在途标记跟着会话走，不共用。见 vendor/open-artifacts/CHANGES.md。
/**
 * Reads one at a time per owner. Asked again while a read is on its way, a reader reads once more when that one is
 * done. The "on its way" mark belongs to the owner (a board's session), so a read that finishes after the board was
 * switched cannot clear the mark of the new board's read. Pure: no stores, no DOM, no imports.
 */

interface Flight {
  loading: Promise<void> | null;
  again: boolean;
}

/** A reader of `read()` per owner; `apply` takes each answer; `alive()` says whether the owner is still the current one. */
export function createCoalescedReader(): <T>(owner: object, read: () => Promise<T>, apply: (value: T) => void, alive?: () => boolean) => Promise<void> {
  const flights = new WeakMap<object, Flight>();
  return (owner, read, apply, alive = () => true) => {
    let flight = flights.get(owner);
    if (flight === undefined) {
      flight = { loading: null, again: false };
      flights.set(owner, flight);
    }
    const mine = flight;
    if (mine.loading) {
      mine.again = true;
      return mine.loading;
    }
    mine.loading = (async () => {
      do {
        mine.again = false;
        try {
          const value = await read();
          if (alive()) apply(value);
        } catch {
          // The reader's own `read` does not reject; anything else leaves what was read.
        }
      } while (mine.again && alive());
      mine.loading = null;
      mine.again = false;
    })();
    return mine.loading;
  };
}
