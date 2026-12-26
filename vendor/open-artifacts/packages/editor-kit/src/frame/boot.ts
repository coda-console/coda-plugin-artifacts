// 已修改（Coda Artifacts）：新增文件。框里第一个跑的那段脚本，和把它加进一份网页的办法；脚本从白板的 embed.ts 搬来。见 vendor/open-artifacts/CHANGES.md。
/**
 * 放进隔离框的网页，最前面多一段引导脚本。模块给出那一份网页时加（{@link withBoot}），文件不动；页面只听它说话（`talk.ts`）。
 * 模块用的是 `scripts/build-board-core.mjs` 打包出来的同一份，所以这里不引别的文件。
 *
 * 引导脚本做这几件事，都在网页自己的脚本之前：
 * - 读启动时给它的东西（{@link BootGift}）：页面写在框的 `name` 上，`window.name` 一开始就读得到，读完清掉，网页自己看不见。
 * - 定义 `window.boardEmbed`：`load()` 取存下的状态，`save(value)` 存（JSON 最长 `max` 个字，存不了回答 `false`），
 *   `onLoad(fn)` 在别人存了以后叫 `fn`，回答一个取消它的函数。
 * - 问「还是不是原来那一页」（负的号，见 `guards.ts`）时，这里挂的监听都还在才答：没了就拦不了链接、管不了键盘，算走掉。
 * - 网页载入完又用 `document.open`、`document.write` 重写自己，这些监听会被浏览器全清掉：当场挂回来。
 * - 交给页面一个私有的口子（MessagePort），在上面报按下、Escape、心跳的回声、点到的网上链接、几个文件没加载到。
 * - `localStorage`、`sessionStorage` 在隔离框里一碰就抛错，换成放在内存里的一份（{@link STORAGE}）：关掉就没了。
 * - 问到时答出滚到了哪几处；启动时给了几处（`spots`），就滚回去（{@link SPOTS}）。整页重来时用。
 * - `keys` 为真时，没被「进去」以前不让打字、快捷键、粘贴、拖放到网页那里；Escape 总是出来。
 * - 不让网页走掉：`#…` 由浏览器自己滚，网上的链接、别的写法的链接（旁边的文件、`mailto:`）各告诉页面一声，表单不动。
 * - 没写底色的网页垫上它自己那套深浅的底。
 * - 可以再带一段（`hand`，框里的那只手）：和外面用同一个口子说话，说什么它自己定，见 {@link HandLine}。
 *
 * It keeps its own references to what it calls, so the page's code cannot reroute its reports later.
 *
 * 网页的脚本和它在同一个全局里，名字、原型上的东西都能换成自己的。拿到口子，或拿到这里挂的那几个函数，就能冒充人点了链接，所以：
 * - 整段是严格模式：`函数.caller`、`arguments` 和报错的调用栈都够不到这里的函数和 `this`；
 * - 口子上来的话用启动时记下的取值函数读，读出来的一层层去掉原型：缺了哪一样也不会问到网页写在 `Object.prototype` 上的；
 * - 口子的回调里只回心跳、记进出。会碰到网页的代码、会改页面的都等回调完了再做：`window.event` 在回调里、连同它后面的微任务里都是口子的事件；
 * - 存着监听的 `hung`、`listeners`，记着的 `rolled`、`missed` 只按下标走，不叫数组自带的方法。
 * 换了只会让这里自己看错（按了哪个键、是不是链接）、碰不到口子的，不管：那些事都还要人真的动手，网页本来就能把链接放到人要点的地方。
 */

/** 启动时给框的东西。 */
export interface BootGift {
  /** 这一次的编号，随口子交回来。 */
  n: number;
  /** 存下的状态（JSON 文字）。 */
  state: string | null;
  /** 状态最长几个字；0 是存不了。 */
  max: number;
  /** 键盘按「进去了才给」的规矩来。 */
  keys: boolean;
  /** 一开始滚到哪几处。 */
  spots?: Spot[];
}

/** 滚到了哪：哪一层（从最近的有 `id` 的一层或 `<html>` 往下，第几个孩子；空的是整个网页）、横竖多少。 */
export type Spot = [path: (string | number)[], x: number, y: number];

/**
 * 框里另带的那一段拿到的口子。那一段是一个函数的写法（一段算出来是函数的脚本文字），引导脚本最后叫它一次，这时网页自己的脚本还没跑。
 * 说的话外面原样收到（`talk.ts` 的 `inside`），种类由那一段和外面用它的人定，引导脚本不看。
 */
export interface HandLine {
  /** 对外面说一句。 */
  say(message: unknown): void;
  /** 外面说来的，都交给它；只留最后给的那一个。 */
  listen(hear: (message: unknown) => void): void;
  /** 网页把自己整个重写了（`document.open`），window 上的监听真的没了：引导脚本挂回自己的以后当场叫它，这时新写进来的脚本还没跑。只留最后给的那一个。 */
  lost(back: () => void): void;
  /** 要滚到别处去了：启动时给的那几处（`spots`）不再往回滚。 */
  stay(): void;
}

/** 怎么给：`gift` 是不经 `name` 给的启动时的东西；`hand` 是另带的那一段。 */
export interface BootOptions {
  gift?: BootGift;
  hand?: string;
}

/**
 * 没写底色的网页垫上它自己那套深浅的底，和浏览器单独打开它一样：不垫的话透出外面的底，写了 `color-scheme` 的深色网页是白底白字。
 * 写了底色的不碰：根元素上一有底色，`body` 的就只画到它自己那么大。样式晚到、深浅切换时重新看一次。
 */
const CANVAS = `on('DOMContentLoaded',function(){
var sheet=document.createElement('style');sheet.textContent=':where(html){background:Canvas}';
function painted(node){var own=getComputedStyle(node);return own.backgroundColor!=='rgba(0, 0, 0, 0)'||own.backgroundImage!=='none';}
function base(){sheet.remove();if(painted(document.documentElement)||(document.body&&painted(document.body)))return;(document.head||document.documentElement).appendChild(sheet);}
base();addEventListener('load',base);matchMedia('(prefers-color-scheme: dark)').addEventListener('change',base);
});`;

/**
 * 网页的存储：真的那两个用不了时，放在内存里顶替，用法照常（方法、`length`、点属性、`in`、`delete`、`Object.keys`），满 5 MB 照浏览器抛错。
 * 不留到下一次打开，也不告诉外面。`Storage.prototype` 上的几个方法一起换掉：有的网页绕过对象直接调它们。
 */
const STORAGE = `(function(){
try{if(localStorage&&sessionStorage)return;}catch(e){}
var kept=new WeakMap(),proto=Storage.prototype,FULL=5*1024*1024;
function of(box){var own=kept.get(box);if(!own)throw new TypeError('Illegal invocation');return own;}
function put(own,name,value){name=String(name);value=String(value);var size=own.size+value.length-(own.map.has(name)?own.map.get(name).length:-name.length);if(size>FULL)throw new DOMException('The quota has been exceeded.','QuotaExceededError');own.size=size;own.map.set(name,value);}
function lose(own,name){name=String(name);if(own.map.has(name)){own.size-=name.length+own.map.get(name).length;own.map.delete(name);}}
var ways={getItem:function(name){var map=of(this).map;name=String(name);return map.has(name)?map.get(name):null;},setItem:function(name,value){put(of(this),name,value);},removeItem:function(name){lose(of(this),name);},
clear:function(){var own=of(this);own.map.clear();own.size=0;},key:function(at){var names=Array.from(of(this).map.keys());at=at>>>0;return at<names.length?names[at]:null;}};
Object.keys(ways).forEach(function(name){Object.defineProperty(proto,name,{value:ways[name],writable:true,enumerable:true,configurable:true});});
Object.defineProperty(proto,'length',{get:function(){return of(this).map.size;},enumerable:true,configurable:true});
['localStorage','sessionStorage'].forEach(function(which){
var own={map:new Map(),size:0},box=new Proxy(Object.create(proto),{
get:function(to,name){return typeof name==='string'&&!(name in to)?own.map.get(name):Reflect.get(to,name,box);},
set:function(to,name,value){if(typeof name==='string')put(own,name,value);else Reflect.set(to,name,value);return true;},
has:function(to,name){return own.map.has(name)||name in to;},
deleteProperty:function(to,name){if(typeof name==='string')lose(own,name);else Reflect.deleteProperty(to,name);return true;},
ownKeys:function(to){return Array.from(own.map.keys()).concat(Object.getOwnPropertySymbols(to));},
getOwnPropertyDescriptor:function(to,name){return own.map.has(name)?{value:own.map.get(name),writable:true,enumerable:true,configurable:true}:Reflect.getOwnPropertyDescriptor(to,name);},
defineProperty:function(to,name,what){if(typeof name!=='string')return Reflect.defineProperty(to,name,what);put(own,name,what.value);return true;}});
kept.set(box,own);Object.defineProperty(window,which,{get:function(){return box;},enumerable:true,configurable:true});});
})();`;

/** 滚到哪了。`spots()` 只问滚过的几层；`back(几处)` 滚回去：脚本画的内容可能晚到，几秒里一直试到位，人一动手、或框里的手要滚到别处去（`stay()`）就不再管。 */
const SPOTS = `var rolled=[],stay=function(){};on('scroll',function(event){var node=event.target;if(!(node instanceof Element)||node===document.scrollingElement)return;for(var i=0;i<rolled.length;i++)if(rolled[i]===node)return;rolled[rolled.length]=node;},true);
function trail(node){var up=[],path=[];for(;node&&node!==document.documentElement;node=node.parentElement){if(node.id&&document.getElementById(node.id)===node){up[up.length]=node.id;break;}if(!node.parentElement)return null;for(var n=0,kids=node.parentElement.children;n<kids.length&&kids[n]!==node;)n++;up[up.length]=n;}if(!node)return null;for(var i=up.length-1;i>=0;i--)path[path.length]=up[i];return path;}
function spots(){var found=[[[],Math.round(scrollX),Math.round(scrollY)]];for(var i=0;i<rolled.length;i++){var node=rolled[i],path=node.isConnected&&(node.scrollLeft||node.scrollTop)?trail(node):null;if(path&&path.length&&path.length<200&&found.length<20)found[found.length]=[path,Math.round(node.scrollLeft),Math.round(node.scrollTop)];}return found;}
function back(list){var end=now()+3000,mine=true,calm=0;function stop(event){if(!event||event.isTrusted)mine=false;}stay=stop;on('wheel',stop,true);on('touchstart',stop,true);on('pointerdown',stop,true);on('keydown',stop,true);
function find(path){var node=document.documentElement;for(var i=0;i<path.length;i++)node=typeof path[i]==='string'?document.getElementById(path[i]):node&&node.children[path[i]];return path.length?node:document.scrollingElement;}
function go(){if(!mine)return;var left=false;for(var i=0;i<list.length;i++){var node=find(list[i][0]),x=list[i][1],y=list[i][2];if(!node){left=true;continue;}if(Math.abs(node.scrollLeft-x)<2&&Math.abs(node.scrollTop-y)<2)continue;node.scrollTo({left:x,top:y,behavior:'instant'});if(Math.abs(node.scrollLeft-x)>1||Math.abs(node.scrollTop-y)>1)left=true;}
calm=left||document.readyState!=='complete'?0:calm+1;if(calm>2)stop();}
on('DOMContentLoaded',go);on('load',go);(function again(){try{go();}catch(e){stop();}if(mine&&now()<end)later(again,50);})();}`;

/** 引导脚本。 */
export function bootScript({ gift, hand }: BootOptions = {}): string {
  return `(function(){'use strict';
${hand ? 'var hear=function(){},lost=hear;' : ''}var given=${gift ? JSON.stringify(gift).replace(/[\u2028\u2029]/g, (char) => `\\u${char.charCodeAt(0).toString(16)}`) : `null;try{given=JSON.parse(window.name);}catch(e){}window.name=''`};
if(typeof given!=='object'||!given)given={};
var apply=Reflect.apply,read=Object.getOwnPropertyDescriptor(MessageEvent.prototype,'data').get,bare=Object.setPrototypeOf,own=Object.keys,isList=Array.isArray,later=setTimeout,send=MessagePort.prototype.postMessage,now=performance.now.bind(performance),channel=new MessageChannel(),port=channel.port1;
function tell(message){try{apply(send,port,[message]);}catch(e){}}
var keys=given.keys===true,entered=!keys,hold=Event.prototype.preventDefault,halt=Event.prototype.stopImmediatePropagation;
// 这里头不能叫到网页的代码，也不能改页面：回调一完浏览器先跑微任务，那时 window.event 还是口子的事件。心跳、进出当场办，别的都等出去了再说。
port.onmessage=function(event){var data=apply(read,event,[]);if(!data)return;bare(data,null);if(data.ping>=0)tell({kind:'echo',n:data.ping});else if(typeof data.enter==='boolean')entered=!keys||data.enter;else later(function(){told(data);},0);};
function told(data){if(typeof data.ping==='number'){if(here())tell({kind:'echo',n:data.ping});}else if(typeof data.spots==='number'){var seen=[];try{seen=spots();}catch(e){}tell({kind:'spots',n:data.spots,spots:seen});}${hand ? "else if('inside' in data)hear(plain(data.inside));" : ''}}${hand ? "\nfunction plain(one){if(typeof one==='object'&&one){if(!isList(one))bare(one,null);var names=own(one);for(var i=0;i<names.length;i++)plain(one[names[i]]);}return one;}" : ''}
parent.postMessage({boardEmbed:'port',n:given.n},'*',[channel.port2]);
// 挂在页面上的都经 on 记一份：网页载入完又 document.open、document.write 会把它们全清掉，清了就当场挂回来，赶在新写进来的脚本之前。
var listen=addEventListener,hung=[];function on(type,hear,capture){hung.push([type,hear,capture]);apply(listen,window,[type,hear,capture]);}
function rehang(){if(here())return;for(var i=0;i<hung.length;i++)apply(listen,window,hung[i]);${hand ? 'lost();' : ''}}
var HERE='boardembed-here',heard=false;on(HERE,function(){heard=true;});
function here(){heard=false;apply(fire,window,[new Happening(HERE)]);return heard;}
// 同一个文件只算一次；只有来源的那一条（有的浏览器这样报）若已经数过它的文件，不另算。
var missed=[];function miss(url){url=url.replace(/#.*$/,'');if(missed.length>98)return;var root=/^[a-z]+:\\/\\/[^/]*\\/?$/i.test(url);for(var i=0;i<missed.length;i++)if(missed[i]===url||(root&&missed[i].indexOf(url)===0))return;missed[missed.length]=url;tell({kind:'missing',n:missed.length});}
on('error',function(event){var node=event.target;if(!(node instanceof Element))return;var url=node.currentSrc||node.src||node.href;if(typeof url==='object'&&url)url=url.baseVal;if(typeof url==='string'&&/^(?!data:|blob:|about:)[a-z][a-z0-9+.-]*:/i.test(url))miss(url);},true);
on('securitypolicyviolation',function(event){if(!/^(?:|inline|eval|wasm-eval|data|blob|about)$/.test(event.blockedURI)&&!/^(?:data|blob|about):/.test(event.blockedURI))miss(event.blockedURI);});
function keep(event){if(!event.isTrusted||entered)return;apply(hold,event,[]);apply(halt,event,[]);}
if(keys){
on('pointerdown',function(event){if(event.isTrusted){entered=true;tell({kind:'press',age:now()-event.timeStamp});}},true);
on('keydown',function(event){if(!event.isTrusted)return;if(event.key==='Escape'){entered=false;if(!event.repeat&&!event.isComposing&&event.keyCode!==229)tell({kind:'key',key:'Escape'});return;}keep(event);},true);
['keypress','keyup','beforeinput','paste','drop'].forEach(function(type){on(type,keep,true);});
on('dragover',function(event){if(event.isTrusted&&!entered){apply(hold,event,[]);apply(halt,event,[]);if(event.dataTransfer)event.dataTransfer.dropEffect='none';}},true);
}
var path=Event.prototype.composedPath,matches=Element.prototype.matches,attr=Element.prototype.getAttribute,fire=EventTarget.prototype.dispatchEvent,connected=Object.getOwnPropertyDescriptor(Node.prototype,'isConnected').get,Happening=Event,Ui=UIEvent,Form=HTMLFormElement;
var LINK='a[href],area[href],a[*|href]',SUBMIT='button,input[type=submit],input[type=image]',IN_FORM='form a[href],form button,form input';
function modified(event){return event.ctrlKey||event.metaKey||event.shiftKey||event.altKey;}
function reach(event,selector){var nodes=apply(path,event,[]);for(var i=0;i<nodes.length;i++){var node=nodes[i];if(node instanceof Element&&apply(matches,node,[selector]))return node;}return null;}
function clicked(event){var link=reach(event,LINK);if(!link&&!reach(event,SUBMIT))return;var plain=!modified(event)&&event.button===0;if(!link){if(!plain)apply(hold,event,[]);return;}
var href=(apply(attr,link,['href'])||'').trim(),frame=apply(attr,link,['target']);if(plain&&href.charAt(0)==='#'&&(!frame||frame==='_self'))return;
apply(hold,event,[]);if(!event.isTrusted||event.button>1)return;if(/^(?:https?:)?\\/\\//i.test(href))tell({kind:'open',url:href.charAt(0)==='/'?'https:'+href:href});else if(href&&href.charAt(0)!=='#')tell({kind:'link',href:href.slice(0,4096)});}
on('click',clicked,true);on('auxclick',clicked,true);
function entering(event){if(event.key==='Enter'&&modified(event)&&reach(event,LINK+','+IN_FORM))apply(hold,event,[]);}
on('keydown',entering,true);on('keypress',entering,true);
on('submit',function(event){var by=event.submitter,form=event.target;if(by instanceof Element&&apply(attr,by,['formmethod'])==='dialog')return;if(form instanceof Form&&form.method==='dialog')return;apply(hold,event,[]);},true);
function onPage(target){return target===window||target===document||(target instanceof Node&&apply(connected,target,[]));}
EventTarget.prototype.dispatchEvent=function(event){var target=this===undefined?window:this;if(event instanceof Ui&&!event.isTrusted&&(modified(event)||!onPage(target))){if(!event.cancelable)event=new event.constructor(event.type,{bubbles:event.bubbles,cancelable:true,composed:event.composed,view:event.view,detail:event.detail,button:event.button,buttons:event.buttons,clientX:event.clientX,clientY:event.clientY,screenX:event.screenX,screenY:event.screenY,key:event.key,code:event.code,ctrlKey:event.ctrlKey,metaKey:event.metaKey,shiftKey:event.shiftKey,altKey:event.altKey});apply(hold,event,[]);}return apply(fire,target,[event]);};
var state=typeof given.state==='string'?given.state:null,listeners=[],MAX=given.max>0?given.max:0;
function parse(text){if(text==null)return null;try{return JSON.parse(text);}catch(e){return null;}}
// 改一次换一份新的：正挨个叫着时加了、去掉了，不影响这一轮。
function grown(all,fn){var next=[];for(var i=0;i<all.length;i++)next[i]=all[i];next[all.length]=fn;return next;}
function without(all,fn){var next=[],gone=false;for(var i=0;i<all.length;i++)if(!gone&&all[i]===fn)gone=true;else next[next.length]=all[i];return next;}
function hearing(fn,value){try{fn(value);}catch(error){setTimeout(function(){throw error;});}}
var api={
load:function(){return parse(state);},
save:function(value){var text;try{text=JSON.stringify(value);}catch(e){return false;}if(typeof text!=='string'||text.length>MAX)return false;state=text;parent.postMessage({boardEmbed:'save',state:text},'*');return true;},
onLoad:function(fn){if(typeof fn!=='function')return function(){};listeners=grown(listeners,fn);return function(){listeners=without(listeners,fn);};}
};
Object.defineProperty(window,'boardEmbed',{value:Object.freeze(api)});
${STORAGE}
${CANVAS}
${SPOTS}
if(isList(given.spots))back(given.spots);
on('message',function(event){if(event.source!==parent)return;var data=event.data;if(!data||data.boardEmbed!=='state')return;state=typeof data.state==='string'?data.state:null;var value=parse(state),all=listeners;for(var i=0;i<all.length;i++)hearing(all[i],value);});
var written=Document.prototype,reopen=written.open;
['open','write','writeln'].forEach(function(name){var own=written[name];written[name]=function(){var mine=this===document;if(mine&&name!=='open'&&document.readyState==='complete'){apply(reopen,document,[]);rehang();}var out=apply(own,this,arguments);if(mine)rehang();return out;};});
${hand ? `(${hand})({say:function(message){tell({inside:message});},listen:function(to){hear=to;},lost:function(to){lost=to;},stay:function(){stay();}});` : ''}
})();`;
}

/** 去掉浏览器给 `html`、`body` 的边距。卡片用；整页的网页照它自己的，不加。 */
export const FLUSH_STYLE = 'html,body{margin:0;padding:0}';

const SPACE = /[\t\n\f\r ]*/y;
const DOCTYPE = /<!doctype[^>]*>/iy;
/** 不算内容的记号：注释（连同几种提前收尾的写法）、`<?…>`、别的 `<!…>`。 */
const IDLE = /<!--(?:-?>|[^]*?--!?>)|<\?[^>]*>|<!(?!--|doctype)[^>]*>/iy;
/** `at` 处若是 `name` 的开始标签，回答它后面的位置（引号里的 `>` 不算）；不是、没收尾都是 -1。一个字一个字走，不用正则：写坏的标签能让正则回溯个没完。 */
function afterTag(text: string, at: number, name: string): number {
  const end = at + 1 + name.length;
  if (text[at] !== '<' || text.slice(at + 1, end).toLowerCase() !== name || !/^[\t\n\f\r />]/.test(text.slice(end, end + 1))) return -1;
  for (let i = end; i < text.length; i += 1) {
    if (text[i] === '>') return i + 1;
    if (text[i] !== '=') continue;
    SPACE.lastIndex = i + 1;
    const value = i + 1 + SPACE.exec(text)![0].length;
    const quote = text[value];
    if (quote !== '"' && quote !== "'") continue;
    i = text.indexOf(quote, value + 1);
    if (i < 0) return -1;
  }
  return -1;
}

/**
 * 给出去的那一份：原来的文字，加上第一个跑的引导脚本；没写 doctype 的补一个，不掉进怪异模式。原来的字一个不改、不少。
 *
 * 只看开头：空白、注释、doctype、`<html …>`、`<head …>` 这几样过去以后就是放脚本的地方。省了 `<html>`、`<head>` 的，浏览器见到脚本自己补上。
 * 开头写坏了（注释、标签没收尾）就放在坏的那一处前面。收什么样的文字都行，标签上多了属性（加记号的那一份）也一样。
 */
export function withBoot(text: string, { style = '', ...options }: BootOptions & { style?: string } = {}): string {
  let at = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const start = at;
  const pass = (mark: RegExp): boolean => {
    mark.lastIndex = at;
    const found = mark.exec(text);
    if (!found || found[0] === '') return false;
    at += found[0].length;
    return true;
  };
  const idle = (): void => {
    while (pass(SPACE) || pass(IDLE));
  };
  idle();
  const typed = pass(DOCTYPE);
  idle();
  for (const name of ['html', 'head']) {
    const after = afterTag(text, at, name);
    if (after < 0) continue;
    at = after;
    idle();
  }
  // 脚本里的这两样会让浏览器提前收尾，照 JavaScript 的写法转开。
  const script = bootScript(options).replace(/<(?=\/script|!--)/gi, '\\x3c');
  const boot = `${style ? `<style>${style}</style>` : ''}<script>${script}</script>`;
  return `${text.slice(0, start)}${typed ? '' : '<!doctype html>'}${text.slice(start, at)}${boot}${text.slice(at)}`;
}
