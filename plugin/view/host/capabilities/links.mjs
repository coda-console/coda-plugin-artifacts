// 链接去哪开（OA 契约之外，我们加的）。写成什么样归哪一类、相对路径是哪个文件，编辑器已经认好了
// （vendor/…/protocol/src/link-target.ts），这里只按类别去开；`coda` 的名字只出现在这一层。
// - 网页、`coda://`：经桥的 window.coda.open，设备的浏览器打开、在 Coda 里跳过去；
// - 邮箱：复制地址，不调系统的邮件程序；
// - 文件：问模块在不在、能不能开。打得开的交 follow（换文件那一条：在这一页里换，或请宿主另开一个标签；没存完、存不下它都管）；就是开着的这个，只回那一处让编辑器滚过去；
//   别的交 window.coda.open('file://绝对路径#L12')，由人在 Coda 里选的打开方式来开。
import { ArtifactError, rewrap } from '../errors.mjs';
import { call } from '../service.mjs';

/** 绝对路径 → `file://` 地址，逐段编码；`#…` 原样带上（客户端只认行号，别的它当没有）。 */
export function fileAddress(absolute, fragment) {
  const path = absolute.split('/').map((part) => encodeURIComponent(part)).join('/');
  return `file://${path}${fragment === undefined ? '' : `#${encodeURI(fragment).replaceAll('#', '%23')}`}`;
}

/**
 * `path`、`id`：开着的文件对外的名字和编号，相对链接从它的文件夹算起（上传目录里的名字是绝对路径，拼出来的也是）；
 * `follow(path, fragment, made)`：去看另一个文件，`made`：它是刚建好的；`arrival`：这一页是点链接过来的、要到的那一处（`#` 之后那段），只给一次。
 * arrive(at)：开着的这一份又被人从外面点到某一处（不经链接）；编辑器经 onArrival 订，还没订上就当作打开时要到的。
 */
export function createLinks({ session, path, id, signal, follow, arrival }) {
  let pending = arrival;
  let go = null;
  return {
    path,
    arrival() {
      const at = pending;
      pending = undefined;
      return at;
    },
    onArrival(run) {
      go = run;
      return () => {
        if (go === run) go = null;
      };
    },
    arrive(at) {
      if (go) go(at);
      else pending = at;
    },
    /** `target` 是认好的链接，或刚建好的一份 { kind: 'made', path }。回答 { notice?（要对人说的一句）, here?（就在开着的文件里，滚到这一处） }；打不开就抛出原因。 */
    async open(target) {
      switch (target?.kind) {
        case 'web':
        case 'coda':
          await window.coda.open(target.url);
          return {};
        case 'mail':
          await window.coda.copy(target.address);
          return { notice: '已复制邮箱' };
        // 我们自己刚建好的一份（对外的名字）：一定认得，不先问；没能打开时说清它已经建好了。
        case 'made':
          follow(target.path, undefined, true);
          return {};
        case 'file': {
          const from = target.path.startsWith('/') ? id : undefined; // 绝对路径只认点它的那份所在的上传目录
          const found = await call('boards/link', { session, path: target.path, from }, { signal }).catch((error) => Promise.reject(rewrap('unavailable', error)));
          if (!found.format) {
            await window.coda.open(fileAddress(found.absolute, target.fragment));
            return {};
          }
          if (found.path === path) return target.fragment === undefined ? {} : { here: target.fragment };
          follow(found.path, target.fragment);
          return {};
        }
        default:
          throw new ArtifactError('invalid', '只能打开网页地址');
      }
    },
  };
}
