// 页面那一头（/__tune/tune.js）。页面里两行接上，脚本放在页面自己的脚本前面：
//   <script src="/__tune/tune.js"></script>
//   window.tune?.(params, apply);
// 想让人能从画面里点到参数，再登记画面里的东西：
//   window.tune?.part('主角', { params: ['gravity'], on: canvas, box: () => ({ x, y, w, h }) });
// 不经转发口打开时这个地址不存在，window.tune 没有，页面照常跑。

// pageClient 的源码原样送给页面，里面不能引用函数外的任何东西。
// `target`：发脚本时接着的是哪一个（null 是没有）。换接别的之后，旧页面收到 gone，不会拿到另一份文件的值。
// 试着的只在接着的时候算数：流一断，不管为什么，退回手上那份文件里的数（again）。
function pageClient(target) {
  var post = typeof window.fetch === 'function' ? window.fetch.bind(window) : null; // 页面自己可能改掉 fetch
  var listeners = [];
  var latest = null;
  var calm = null; // 正试着：文件里的那份。没在试是 null
  var source = null;

  // ---- 往回报 ----

  var key = null; // 这一代的编号，每次接上换一个
  var applied = null; // 用上的是第几次推送
  var failed = null; // 套用时出的错
  var parts = []; // 登记的东西，按先后：{ name, keys, on, box }
  var told = null; // 已经报到的那份登记表
  var hit = null; // 点到了谁，还没送到
  var timer = null;
  var busy = false;
  var dirty = false;

  function missing() {
    var out = [];
    for (var name in latest) {
      if (!listeners.some(function (one) { return takes(one.params, name); })) out.push(name);
    }
    return out;
  }
  /** 正文。登记得太多、放不下时少报几样。 */
  function reportOf(table) {
    var body = { applied: applied, failed: failed, tuned: listeners.length > 0, hidden: document.hidden === true, missing: missing() };
    if (told !== table) body.parts = table.map(function (one) { return { name: one.name, keys: one.keys }; });
    if (hit) body.hit = hit;
    var text = JSON.stringify(body);
    while (new TextEncoder().encode(text).length > 60000) {
      if (body.parts && body.parts.length) body.parts = body.parts.slice(0, -10);
      else if (body.missing.length) body.missing = [];
      else return null;
      text = JSON.stringify(body);
    }
    return text;
  }
  function soon() {
    dirty = true;
    if (key && !busy && !timer) timer = setTimeout(send, 200);
  }
  function send() {
    clearTimeout(timer);
    timer = null;
    if (!key || busy || !post) return;
    var mine = key;
    var table = parts;
    var gave = hit;
    var text = reportOf(table);
    dirty = false;
    if (text === null) return;
    busy = true;
    post('/__tune/report?key=' + mine, { method: 'POST', headers: { 'content-type': 'application/json' }, body: text }).then(function (answer) {
      return answer.status;
    }, function () { return 0; }).then(function (status) {
      busy = false;
      if (mine === key && status === 204) told = table;
      // 送到了，或者再送也不会收的：不再送。没送到的（断着、太勤）留着。
      if (gave && hit === gave && (status === 204 || status === 400 || status === 413 || status === 415)) hit = null;
      var again = status === 0 || status === 429 || status >= 500;
      if (again) dirty = true;
      // 404：这个编号不认了，再送也没用。说的是换掉了的旧编号，就不关新的这一个的事。
      if (key && !(status === 404 && mine === key) && !timer && (dirty || hit)) timer = setTimeout(send, again ? 1000 : hit ? 0 : 200);
    });
  }

  // ---- 取值 ----

  function has(object, name) { return Object.prototype.hasOwnProperty.call(object, name); }
  /** 只改页面本来就有、类型也一样的。 */
  function takes(params, name) {
    return has(latest, name) && has(params, name) && typeof params[name] === typeof latest[name];
  }
  /** 文件里没有了、类型对不上了的，还成页面原来的数；还停在我们套上去的那个数上才还，页面自己改过的不碰。 */
  function restore(listener) {
    var params = listener.params;
    for (var name in listener.held) {
      if (takes(params, name)) continue;
      var held = listener.held[name];
      delete listener.held[name];
      if (has(params, name) && Object.is(params[name], held.put)) params[name] = held.own;
    }
  }
  function give(listener) {
    var params = listener.params;
    try {
      restore(listener);
      for (var name in latest) {
        if (!takes(params, name)) continue;
        var held = listener.held[name] || (listener.held[name] = { own: params[name] });
        params[name] = latest[name];
        held.put = params[name]; // 读回来：页面的 set 可能取整
      }
      if (listener.apply) listener.apply(params);
    } catch (error) {
      // 一个套用不上（字段写不进去、apply 出错），不连累后面登记的。
      failed = failed || String((error && error.message) || error);
      console.error(error);
    }
  }
  function lost() {
    key = null;
    told = null;
    applied = null;
    clearTimeout(timer);
    timer = null;
    unpick();
  }
  function again(wait) {
    source.close();
    source = null;
    lost();
    setTimeout(connect, wait);
    if (!calm) return;
    latest = calm;
    calm = null;
    listeners.forEach(give);
  }
  function connect() {
    if (source || target === null) return;
    source = new EventSource('/__tune/events?for=' + encodeURIComponent(target));
    source.onmessage = function (event) {
      var data = JSON.parse(event.data);
      latest = data.values;
      calm = data.calm || null;
      failed = null;
      listeners.forEach(give);
      applied = data.seq;
      soon();
    };
    source.addEventListener('screen', function (event) {
      key = JSON.parse(event.data).key;
      soon();
    });
    source.addEventListener('pick', function (event) { pick(JSON.parse(event.data).n); });
    source.addEventListener('unpick', function () { unpick(); });
    source.addEventListener('reload', function () { location.reload(); });
    // 参数页换接了别的、不再接：隔一会儿再问，换回来时接着用。
    source.addEventListener('gone', function () { again(3000); latest = null; });
    // 转发口重启时应用内预览回 502，EventSource 不会自己再连。
    source.onerror = function () { again(2000); };
  }

  // ---- 登记的东西在哪 ----

  function lightOf(element) {
    var at = element;
    var root;
    while ((root = at.getRootNode && at.getRootNode()) && root.host) at = root.host;
    return at;
  }
  /** 画布自己的像素换算到屏幕上：{ x, y, kx, ky }。看不见回答 null。 */
  function frameOf(on) {
    var rect = on.getBoundingClientRect();
    if (!(rect.width > 0 && rect.height > 0)) return null;
    var style = getComputedStyle(on);
    var px = function (name) { return parseFloat(style[name]) || 0; };
    var scaleX = on.offsetWidth ? rect.width / on.offsetWidth : 1;
    var scaleY = on.offsetHeight ? rect.height / on.offsetHeight : 1;
    var x = rect.left + (px('borderLeftWidth') + px('paddingLeft')) * scaleX;
    var y = rect.top + (px('borderTopWidth') + px('paddingTop')) * scaleY;
    var w = rect.right - (px('borderRightWidth') + px('paddingRight')) * scaleX - x;
    var h = rect.bottom - (px('borderBottomWidth') + px('paddingBottom')) * scaleY - y;
    if (!(w > 0 && h > 0)) return null;
    if (!(typeof on.width === 'number' && on.width > 0 && on.height > 0)) return { x: x, y: y, kx: scaleX, ky: scaleY };
    var kx = w / on.width;
    var ky = h / on.height;
    if (style.objectFit === 'contain' || style.objectFit === 'cover') {
      kx = ky = style.objectFit === 'contain' ? Math.min(kx, ky) : Math.max(kx, ky);
      x += (w - on.width * kx) / 2;
      y += (h - on.height * ky) / 2;
    }
    return { x: x, y: y, kx: kx, ky: ky };
  }
  /** 一样东西现在在屏幕上的哪几处：[{ x, y, w, h, element, z }]。抛错、给的不是数，当看不见。「点 → 名字」和「名字 → 框」都用它。 */
  function placesOf(part) {
    var out = [];
    try {
      var box = typeof part.box === 'function' ? part.box() : part.box;
      var frame = part.on ? frameOf(part.on) : null;
      if (!box || (part.on && !frame)) return out;
      (Array.isArray(box) ? box : [box]).slice(0, 50).forEach(function (one) {
        if (!one) return;
        if (one.nodeType === 1) {
          Array.prototype.forEach.call(one.getClientRects(), function (rect) {
            if (rect.width > 0 && rect.height > 0) out.push({ x: rect.left, y: rect.top, w: rect.width, h: rect.height, element: one, z: 0 });
          });
          return;
        }
        var w = one.w === undefined ? one.width : one.w;
        var h = one.h === undefined ? one.height : one.h;
        if (![one.x, one.y, w, h].every(Number.isFinite) || !(w > 0 && h > 0)) return;
        out.push({
          x: frame ? frame.x + one.x * frame.kx : one.x, y: frame ? frame.y + one.y * frame.ky : one.y,
          w: frame ? w * frame.kx : w, h: frame ? h * frame.ky : h,
          element: null, z: Number.isFinite(one.z) ? one.z : 0,
        });
      });
    } catch (error) {
      return [];
    }
    return out;
  }
  /** 那一点底下的元素，从上到下。写了 pointer-events: none 的（画面上的字常这样）也要数进来。 */
  function stackAt(x, y) {
    var before = null;
    try {
      var sheet = new CSSStyleSheet();
      sheet.replaceSync('*{pointer-events:auto!important}');
      before = Array.from(document.adoptedStyleSheets);
      document.adoptedStyleSheets = before.concat(sheet);
    } catch (error) {
      before = null; // 老浏览器没有，少数几样点不到
    }
    var stack = document.elementsFromPoint(x, y);
    if (before) document.adoptedStyleSheets = before;
    return stack;
  }
  function depthOf(element) {
    var depth = 0;
    for (var at = element; at; at = at.parentElement) depth += 1;
    return depth;
  }
  /** 那一点上登记过的东西，从上到下：[{ name, place }]。 */
  function partsAt(x, y) {
    var stack = stackAt(x, y);
    var found = [];
    parts.forEach(function (part, order) {
      placesOf(part).forEach(function (place, index) {
        if (x < place.x || y < place.y || x > place.x + place.w || y > place.y + place.h) return;
        var element = place.element || part.on;
        var level = -1; // 没说画在哪张画布上的框，当在最上面
        if (element) {
          var light = lightOf(element);
          level = stack.findIndex(function (one) { return one === light || light.contains(one); });
          if (level < 0) return;
        }
        // 同一层里：画布里的东西在元素上面；元素里层的在上；画布里 z 大的在上，一样大后登记的在上。
        found.push({ name: part.name, place: place, sort: [level, place.element ? 1 : 0, place.element ? -depthOf(element) : -place.z, -order, -index] });
      });
    });
    found.sort(function (a, b) {
      for (var i = 0; i < a.sort.length; i += 1) if (a.sort[i] !== b.sort[i]) return a.sort[i] - b.sort[i];
      return 0;
    });
    return found.filter(function (one, index) { return found.findIndex(function (other) { return other.name === one.name; }) === index; }).slice(0, 10);
  }

  // ---- 在画面里选 ----

  var asked = null; // 正在等人点的是第几次
  var tail = false; // 点过了，这一下还没走完
  var cover = null;
  var clock = null;

  function layer(style) {
    var one = document.createElement('div');
    one.setAttribute('aria-hidden', 'true');
    one.style.cssText = 'all:initial;position:fixed;margin:0;border:0;padding:0;box-sizing:border-box;z-index:2147483647;' + style;
    if (one.showPopover) one.popover = 'manual'; // 盖得过对话框、全屏的画面
    document.documentElement.appendChild(one);
    if (one.showPopover) one.showPopover();
    return one;
  }
  function uncover() {
    clearTimeout(clock);
    if (cover) cover.remove();
    cover = null;
  }
  function pick(n) {
    if (hit && hit.n === n) return send(); // 点过了，断线前没送到
    uncover();
    tail = false;
    asked = n;
    if (document.pointerLockElement) document.exitPointerLock();
    cover = layer('inset:0;width:100vw;height:100vh;background:transparent;cursor:crosshair;touch-action:none;');
    clock = setTimeout(unpick, 35000);
  }
  function unpick() {
    if (asked === null) return;
    asked = null;
    uncover();
  }
  /** 点中的那一处描一圈，不到一秒淡掉。 */
  function ring(place) {
    var one = layer('pointer-events:none;border:2px solid #0a84ff;border-radius:6px;box-shadow:0 0 0 1px rgba(255,255,255,.9),inset 0 0 0 1px rgba(255,255,255,.9);transition:opacity .5s ease-out .3s;'
      + 'left:' + (place.x - 3) + 'px;top:' + (place.y - 3) + 'px;width:' + (place.w + 6) + 'px;height:' + (place.h + 6) + 'px;');
    one.setAttribute('data-tune-ring', '');
    requestAnimationFrame(function () { requestAnimationFrame(function () { one.style.opacity = '0'; }); });
    setTimeout(function () { one.remove(); }, 900);
  }
  function chosen(event) {
    var n = asked;
    asked = null;
    clearTimeout(clock);
    cover.style.display = 'none';
    var found = partsAt(event.clientX, event.clientY);
    cover.style.display = '';
    tail = true;
    hit = { n: n, names: found.map(function (one) { return one.name; }) };
    if (found[0]) ring(found[0].place);
    send();
  }
  function over() {
    if (!tail) return;
    uncover();
    setTimeout(function () { if (asked === null) tail = false; }, 50); // 撤掉罩子时浏览器还会补几个
  }
  function swallow(event) {
    event.stopImmediatePropagation();
    // 触屏那几种挂的是 passive：取消不了默认动作，调了只会在控制台报警告。补出来的点按在 mousedown、click 上取消。
    if (event.cancelable && event.type.indexOf('touch') !== 0) event.preventDefault();
  }
  // 载入时就挂好，平时原样放过：等到要选时再挂，画面先挂在 window 上的会先收到那一下。
  ['pointerdown', 'mousedown', 'touchstart', 'pointerup', 'pointercancel', 'mouseup', 'click', 'dblclick', 'auxclick', 'contextmenu', 'touchend', 'touchmove', 'touchcancel',
    'pointerover', 'pointerenter', 'pointerout', 'pointerleave', 'mouseover', 'mouseenter', 'mouseout', 'mouseleave', 'gotpointercapture', 'lostpointercapture'].forEach(function (type) {
    window.addEventListener(type, function (event) {
      if (asked === null && !tail) return;
      swallow(event);
      if (asked !== null) {
        if (type === 'pointerdown') chosen(event);
      } else if (type === 'click' || type === 'pointercancel') over();
      else if (type === 'pointerup') setTimeout(over, 400); // 有的点按没有 click
    }, { capture: true, passive: type.indexOf('touch') === 0 }); // 触屏的不拖慢平时的滚动
  });
  var escaped = false;
  window.addEventListener('keydown', function (event) {
    if (asked === null || event.key !== 'Escape') return;
    swallow(event);
    escaped = true;
    hit = { n: asked, stop: true };
    unpick();
    send();
  }, true);
  window.addEventListener('keyup', function (event) {
    if (!escaped || event.key !== 'Escape') return;
    escaped = false;
    swallow(event);
  }, true);
  document.addEventListener('visibilitychange', soon);

  // ---- 给页面用的 ----

  window.tune = function (params, apply) {
    var listener = { params: params, apply: apply, held: Object.create(null) }; // held：套过的键 → { own: 页面原来的数, put: 上次套上去的 }
    listeners.push(listener);
    if (latest) give(listener);
    soon();
    connect();
  };
  /** 登记画面里的一样东西。同名再登记，换成新的；每一帧都登记一遍也不多报。 */
  window.tune.part = function (name, options) {
    var given = options || {};
    var named = String(name);
    var keys = (Array.isArray(given.params) ? given.params : []).map(String);
    var made = { name: named, keys: keys, on: given.on || null, box: given.box };
    var at = parts.findIndex(function (one) { return one.name === named; });
    if (at >= 0 && parts[at].keys.join('\n') === keys.join('\n')) {
      parts[at] = made;
      return;
    }
    parts = at < 0 ? parts.concat(made) : parts.map(function (one, index) { return index === at ? made : one; });
    soon();
  };
  // 页面没有调 tune 也连着：参数页能看到画面接上了、能让它重新载入。
  connect();
}

export const clientScript = (target) => `(${pageClient.toString()})(${JSON.stringify(target).replace(/</g, '\\u003c')});\n`;
