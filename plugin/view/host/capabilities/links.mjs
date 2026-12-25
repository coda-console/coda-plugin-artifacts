// 链接去哪开（OA 契约之外，我们加的）。写成什么样归哪一类、相对路径是哪个文件，编辑器已经认好了
// （vendor/…/protocol/src/link-target.ts），这里只按类别去开；`coda` 的名字只出现在这一层。
// - 网页、`coda://`：经桥的 window.coda.open，设备的浏览器打开、在 Coda 里跳过去；
// - 邮箱：复制地址，不调系统的邮件程序；
// - 文件：问模块在不在、能不能开。打得开的在本页换过去（follow，走换文件那一条：没存完、存不下它都管）；就是开着的这个，只回那一处让编辑器滚过去；
//   别的交 window.coda.open('file://绝对路径#L12')，由人在 Coda 里选的打开方式来开。
import { ArtifactError, rewrap } from '../errors.mjs';
import { call } from '../service.mjs';

/** 绝对路径 → `file://` 地址，逐段编码；`#…` 原样带上（客户端只认行号，别的它当没有）。 */
export function fileAddress(absolute, fragment) {
  const path = absolute.split('/').map((part) => encodeURIComponent(part)).join('/');
  return `file://${path}${fragment === undefined ? '' : `#${encodeURI(fragment).replaceAll('#', '%23')}`}`;
}

/**
 * `path`：开着的文件（相对工作目录），相对链接从它的文件夹算起；`follow(path, fragment)`：换到另一个文件；
 * `arrival`：这一页是点链接换过来的、要到的那一处（`#` 之后那段），只给一次。
 */
export function createLinks({ session, path, signal, follow, arrival }) {
  let pending = arrival;
  return {
    path,
    arrival() {
      const at = pending;
      pending = undefined;
      return at;
    },
    /** `target` 是认好的链接。回答 { notice?（要对人说的一句）, here?（就在开着的文件里，滚到这一处） }；打不开就抛出原因。 */
    async open(target) {
      switch (target?.kind) {
        case 'web':
        case 'coda':
          await window.coda.open(target.url);
          return {};
        case 'mail':
          await window.coda.copy(target.address);
          return { notice: '已复制邮箱' };
        case 'file': {
          const found = await call('boards/link', { session, path: target.path }, { signal }).catch((error) => Promise.reject(rewrap('unavailable', error)));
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
