// 页面那一头（/__tune/tune.js）。页面里两行接上：
//   <script src="/__tune/tune.js"></script>
//   window.tune?.(params, apply);
// 不经转发口打开时这个地址不存在，window.tune 没有，页面照常跑。

// pageClient 的源码原样送给页面，里面不能引用函数外的任何东西。
// `target`：发脚本时接着的是哪一个（null 是没有）。换接别的之后，旧页面收到 gone，不会拿到另一份文件的值。
function pageClient(target) {
  var listeners = [];
  var latest = null;
  var source = null;
  function give(listener) {
    var params = listener.params;
    for (var key in latest) {
      // 只改页面本来就有、类型也一样的。
      if (Object.prototype.hasOwnProperty.call(params, key) && typeof params[key] === typeof latest[key]) params[key] = latest[key];
    }
    if (listener.apply) listener.apply(params);
  }
  function again(wait) {
    source.close();
    source = null;
    setTimeout(connect, wait);
  }
  function connect() {
    if (source || target === null) return;
    source = new EventSource('/__tune/events?for=' + encodeURIComponent(target));
    source.onmessage = function (event) {
      latest = JSON.parse(event.data).values;
      listeners.forEach(give);
    };
    source.addEventListener('reload', function () { location.reload(); });
    // 参数页换接了别的：隔一会儿再问，换回来时接着用。
    source.addEventListener('gone', function () { latest = null; again(3000); });
    // 转发口重启时应用内预览回 502，EventSource 不会自己再连。
    source.onerror = function () { again(2000); };
  }
  window.tune = function (params, apply) {
    var listener = { params: params, apply: apply };
    listeners.push(listener);
    if (latest) give(listener);
    connect();
  };
  // 页面没有调 tune 也连着：参数页能看到画面接上了、能让它重新载入。
  connect();
}

export const clientScript = (target) => `(${pageClient.toString()})(${JSON.stringify(target).replace(/</g, '\\u003c')});\n`;
