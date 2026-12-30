// 宿主适配层的接口：内核（缓冲层、版本、批注、格式适配器、服务和工具的实现）只认这里说的「适配对象」（代码里叫 `host`），不认宿主对象。
// 适配对象由 main.mjs 装配：宿主对象 → 现宿主（Coda）的实现（host/coda.mjs 的 createCodaHost）→ 适配对象 → 传给其余模块。
// 这个文件只写接口（注释）和能力名表，运行时只有 CAPABILITIES 一个导出；测试里手写的假适配对象照这里的形状给成员即可（test/host-seam.test.mjs）。
//
// 适配对象的成员：
//
// host.stateDir: string
//   插件自己的状态目录（绝对路径）。文件登记、操作日志、快照、批注、投递记录、诊断报告都存在它下面。
//
// host.can(name: string): boolean
//   能力查询。只登记现宿主现在真有、代码已经在用的能力（CAPABILITIES）；不认识的名字回答 false。
//   true 只表示这个宿主实现支持该能力，不代表此刻一定调得通（比如列会话可能因权限失败，调用时照样抛错，调用方要处理）。
//   现在内核不据此分支（现宿主全有），新增依赖某个能力的代码时先在这里登记，再按 can 决定怎么用。
//
// host.workspace(session: string): Promise<{ path: string, project: any, uploadsPath?: string } | null>
//   能力 workspace。会话的工作目录：path 是绝对路径（还没做 realpath），project 是会话所在项目的描述（对象 { id, … }，没有为 null）：内核读 id，其余字段原样记进文件登记信息（meta.json 和 /open 的回答都带整个对象）。
//   uploadsPath（可以没有）：这个会话另外够得着的上传目录，绝对路径；旧宿主、绑了封装助手的会话没有这一项，内核就只认工作目录。内核每次请求现问，不跨请求记住。
//   项目身份在适配层里只有这一种形状：带 id 的对象；sessions() 里的 project 也是这个形状（至少有 id）。
//   会话没有可用的工作目录（还没准备好、没有路径）回答 null；查询本身失败（没有这个会话、权限、平台不支持）抛错，由调用方按 unavailable 处理。
//
// host.sessions(): Promise<{ read(): Array<{ id: string, title: string | undefined, project: { id: any }, archived: boolean }> }>
//   能力 sessions。本机的会话记录：id 会话编号；title 会话标题（可能没有）；project 会话所属项目（至少有 id，和 workspace 回答里的 project.id 是同一个编号，内核用它比）；
//   archived 会话（或它所在的一族）是否已归档。只要本机的。
//   两步：sessions() 取记录，列不出（权限、平台不支持）在这里抛错，调用方当作「列不出」处理；read() 把取到的回答整理成数组，
//   回答不是数组（{}、null 等没有 map 的值），或数组里有 null、undefined 这样读不了字段的元素时，read() 抛错，这是内部错误，调用方不当作「列不出」；
//   别的元素（对象、数字等读得了字段的值）不抛，缺的字段按没有处理（例如 [0] 得到一条 id 为 undefined 的记录），不另作校验。
//
// host.tell(session: string, text: string): Promise<{ told: boolean }>
//   能力 tell。把一段纯文本投递给会话（对话里出现，agent 据此行动）。told 为 false 表示没送到（会话已归档）；出错抛错。
//
// host.wakes(session: string): Promise<boolean>
//   能力 start。现在叫不叫得动这个会话（有没有那组权限、那条流程记录）。不抛错，问不出来是 false。
//
// host.start(session: string, text: string, options: { id: string, signal?: AbortSignal }): Promise<{ result: 'started' | 'refused' | 'unknown', message?: string, again?: false }>
//   能力 start。把一段纯文本当成人的话交给会话，它马上开始；正忙就排在后面。id 是这一次的编号（UUID 的样子）：同一个编号、同样的字再叫算同一次。
//   started：收了（上一次就收了的也是）。refused：一定没收。unknown：说不准，可能已经收了；again 为 false 的再叫也没用。不抛错。
//   signal 到点了就不再等：还没叫出去的不叫了，是 refused；叫出去了的是 unknown。
//   只给人亲手按的那一下用：会话已归档时平台会把它拉出来，调用方先自己认。
//
// host.wake(session: string, text: string, options: { id: string, signal?: AbortSignal }): Promise<{ result: 'taken' | 'archived' | 'refused' | 'unknown', message?: string, again?: false }>
//   能力 wake。把一句话交给会话，叫它开始；正忙就排在这一轮后面。不抛错。
//   text 不超过 4000 字，不能只有空白。id 是这句话的编号：同一个编号、同样的字算同一次，不会成两份；换了字平台就拒。
//   taken：收下了（上一次就收下的也是）。
//   archived：会话归档了，一定没收，也没把它拉出来。refused：别的一定没收。这两种答过以后，同一个编号答的一直是这一句：下次要用新编号。
//   unknown：说不准，可能已经收了。没答完就到点的（signal），拿同一个编号再叫，等的是同一次、拿得到真答案；
//   带着 again: false 的，是平台答了、它自己也说不准，这个编号再问没有用：下次用新编号。
//   signal 到点只是这边不再等，平台不知道。同一个编号只从一处叫（页面来的请求），不在工具的处理函数里叫。
//
// host.turns(listener: (session: string, turn: string | null | undefined) => void): Promise<void>
//   能力 turns。各会话正在跑哪一轮：先把现在知道的逐个说一遍，之后开始、结束各说一次。没在跑是 null；会话从名单里没了（归档等）是 undefined。
//   装不上抛错，调用方当作一直不知道。
//
// host.spawn(command: string, args?: string[], options?: { cwd?: string, env?: object }): Promise<child>
//   能力 spawn。起一个进程（平台的规矩是模块起进程一律走它）。起不来抛错。env 是在平台给进程的环境之上再加的几项；cwd 不给是插件目录。
//   child：{ pid, stdin（可写流）, stdout、stderr（可读流，给的是 Buffer）, exited: Promise<{ code, signal }>, kill(signal = 'SIGTERM') }。
//   常驻的进程照样用它：往 stdin 写、从 stdout 读，不要了 kill() 或 stdin.end()。两条输出流都要读走：不读，进程写满了会停住。
//   没有中止信号、时限和输出上限这几个入参，要的话调用方自己做；插件宿主停了时 exited 改为抛错（code 为 interrupted）。
//
// host.toolName(protocol: string, operation: string): string
//   会话里某个 agent 工具的名字：protocol 是协议名（protocols.mjs 的 ARTIFACT_KIND、TEXT_KIND），operation 是操作名或流名。发给 agent 的文字里写工具名都经它取，内核不自己拼。
//   例如 (ARTIFACT_KIND, 'reply') → 'coda-artifacts_artifact_reply'。要是不依赖 this 的普通函数。
//
// host.toolError(code: string, message: string): Error
//   工具调用要失败时抛的错：会话看到错误码和说明，并知道这次调用什么也没改。code 取 errors.mjs 的错误码表。
//
// host.tools：登记 agent 工具。protocol 是协议名（protocols.mjs 的 ARTIFACT_KIND 读写看、批注与版本，TEXT_KIND 按文字读写），操作名、流名和清单一致。
//   host.tools.handle(protocol, operation, handler): disposable
//     登记一个操作。handler(input, call) 回答操作的结果（可以是 Promise）；call.session: string | null 是调用者的会话编号，
//     不是会话（没有会话身份）调用时为 null，内核据此拒绝（no_session）。会话身份只取宿主填的，不取 input 里自报的。
//     call.turn: string | null 是发起这次调用的那一轮（和 turns() 说的是同一种编号）；宿主没带为 null（只读的操作不带）。
//   host.tools.stream(protocol, name, handler): Promise<disposable>
//     登记一条读的流。handler(request: Request, call) 回答 Response（可以是 Promise）；call.session 同上，call.input 是调用时给的参数（对象）。
//   host.tools.records(protocol, entries): Promise<void>
//     登记这个协议的记录（工具要一条记录作对象）：entries 是 [{ key, spec, status }]，整份替换。
//   disposable：有 dispose() 的对象。
//
// host.views.register(id: string, provider: { open(view): void }): void
//   登记视图。视图打开时调 provider.open(view)；view.onMessage(fn) 收视图发来的消息（fn 的回答是 Promise 时宿主等它），view.postMessage(message) 给视图发消息。
//
// host.serve(name: string, handler: (request: Request, extra: { signal: AbortSignal }) => Response | Promise<Response>): Promise<disposable>
//   登记一个服务：视图经它的地址 coda-view://service/<name>/… 请求。handler 回答 Response；extra.signal 在请求被取消时中止。

/** `host.can` 认的能力名：workspace、sessions、tell、start、wake、turns、spawn、tools、views、services。 */
export const CAPABILITIES = Object.freeze(['workspace', 'sessions', 'tell', 'start', 'wake', 'turns', 'spawn', 'tools', 'views', 'services']);
