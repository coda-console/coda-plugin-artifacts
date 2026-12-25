// 保存状态：按 capabilities/db.mjs 交来的事件和编辑器报来的同步状态，算出外壳栏上那一行字（保存中 / 已保存 / 写回失败，有问题时接着写原因）。
// 不碰页面，单元测试直接用（test/save-state.test.mjs）。
// 「改动没被收下」跟着编辑器走：编辑器（OA 的 live-store）把搁置、不再重试的文档列在同步状态里（window 事件 openartifacts:sync，
// 见 vendor/open-artifacts/packages/whiteboard-editor/src/services/host-sync.ts），外壳转成 editor-sync 事件交到这里。撤销了那处改动，编辑器的列表里就没有它，提示随之消失。
// 同一事件里的 pending 是编辑器还没写完的文档数（攒着没发的、在途的、搁置的都算）。比搁置的多，就还有改动没进模块，栏上不能写「已保存」。

// 模块的问题码（status 事件、写入失败）→ 提示，见 docs/module-api.md 第 3、4 节。
const PROMPTS = {
  write_failed: '写回失败',
  bad_file: '文件读不了，暂停写回',
  missing: '文件不在了，暂停写回',
  outside_workspace: '文件已不在工作目录内，暂停写回',
  too_many_elements: '元素超过 800 个，暂停写回',
  unwritable: '内容超过上限，暂时没写进文件',
  log_failed: '操作记录写不进去',
  conflict: '和别处的改动撞上了',
  invalid: '改动没被模块收下',
  not_found: '模块里找不到这个文件',
  missing_document: '改的元素已被别处删掉',
  unavailable: '连不上插件模块',
};
// 这些问题在时，改动只在模块内存里，没进文件。
const UNSAVED = new Set(['write_failed', 'bad_file', 'missing', 'outside_workspace', 'too_many_elements', 'unwritable']);
// 带序号的事件，各自的纪元在哪。
const EPOCH_OF = {
  snapshot: (event) => event.epoch,
  change: (event) => event.epoch,
  saved: (event) => event.epoch,
  status: (event) => event.epoch,
  'write-end': (event) => event.receipt.epoch,
};
// 原因里已经说了同样的话就不说两遍；unwritable 的原因是一句完整的话。
const promptOf = (code, message) => (message && (code === 'unwritable' || message.startsWith(PROMPTS[code])) ? message : `${PROMPTS[code] ?? code}${message ? `：${message}` : ''}`);

/**
 * 保存状态。事件（db.mjs 的 report）：经请求取到的 snapshot，事件流里模块的 change、saved、status，这一页的 write-start、write-end、write-failed、checked、connection；
 * 外壳转来的编辑器同步状态 editor-sync（{ pending, parked: [{ path, message, refused }] }）。
 * - 保存中：这一页有写还没回执，编辑器还有没送出、也没搁置的改动（pending 多于 parked：攒着没发、等重试的），
 *   或模块收下的改动（人、agent 的，不含外部改动）序号比最后一次写回新；
 * - 还没保存，正在重试：这一页的写被暂时拒绝（unavailable、conflict、log_failed、平台拒收等），编辑器还留着这些改动、稍后重发。
 *   写在第一段，代替「保存中」，不和「已保存」同时出现；下一次写成功、或编辑器那边没有要送的了（如撤销了）就清。
 * - 正在和模块核对：这一页有一批写结果不明（write-failed 带 unknown：发出过请求而没拿到回答，可能已经进了模块），db.mjs 在后台对账。
 *   写在第一段，代替上面两种，不和「已保存」同时出现；只有对账完成（checked）才清，成功的写、编辑器没有要送的了都不清。
 *   文字的写（capabilities/text.mjs）没有另外的对账：重发得到回答、或事件流里来了自己那条 change，就是弄清了，报 checked 和 write-end；
 *   事件先到的，那次请求随后超时、报错都不再报来，所以这里不用分先后。
 * - 文字的写对不上依据（write-failed 带 merging，capabilities/text.mjs）时合并重交，是打字时的常事，不算问题：仍是「保存中」。
 * - 有改动没存下，不再重试：改的文档已被别处删掉（write-failed 带 dropped），编辑器丢掉了这处改动；保留到离开这一页。
 * - 刚写的还没存下：文字（capabilities/text.mjs，搁置的那一条带 again）没被收下，如超过大小上限。只有一份文档，不说几处；人接着改、
 *   别处把它删短了都会再交，所以不说不再重试。写在第一段，不和「已保存」同时出现。
 * - 已保存：都写回了；写回失败等：模块报的问题（status）还在。
 * - 改动没被收下：编辑器报的搁置列表不空就提示，几处、原因以编辑器为准；原因优先用模块拒收那批时说的（write-failed 带 parked），
 *   编辑器自己挡下的（refused，如超长）用编辑器的说法。
 * 序号：快照、事件、写回执都带 epoch、seq，这里是判断「谁新谁旧」的唯一一处。同一纪元里快照可能比已知的旧（对账、事件流续不上后的重取，回答晚到，
 * 这期间另一批写的回执、事件已经到了），所以已写回、已收下的序号只往前走；问题（problem）记下是哪个序号上报的，快照、status 都只在不比它旧时才改，
 * 晚到的旧快照、旧 status 不盖掉新的。纪元变了（模块重启）时按新纪元的这一条重新算，已经离开的纪元的迟到事件不认。冲突通知（conflict）不在这里，照常交给外壳。
 * 回答 { take(event), text(), unsaved(), problem() }。problem() 是现在认定的模块问题，外壳据它写「文件不在了」，不再自己读事件。unsaved() 给「换一个文件」「重新打开」用（reload.mjs 的确认）：改动有没有真的存下。没有没存下的才是 null，
 * 「不再有待发的改动」不等于存下了，所以等保存的也只认这一个来源。否则 { settling, lost, held }：
 * - settling：改动还在往模块送，等得到：栏上是「保存中」「还没保存，正在重试」「正在和模块核对」之一（含编辑器攒着没发的、这一页的写还没回执的、模块收下了还没写回文件的）；
 *   事件流不再重连后（gone）送不出去，不算；模块报了写不进文件的问题（UNSAVED）时模块里没写回的改动不会自己好，算 held，不算 settling；
 * - again：lost 里的是文字刚写的那些（见上），确认里不说「不会再重试」。没有就不带这一项；
 * - lost：存不了、不会再重试的改动有几处：编辑器报的搁置的文档、改的文档已被删掉而编辑器丢掉的那批（dropped，算一处）；事件流不再重连后，编辑器里所有还没写完的文档；
 * - held：模块收下了改动，但报着写不进文件的问题，改动只在模块里没进文件。
 */
export function saveState() {
  let writing = 0;
  let writeEpoch; // db 串行发写，失败时可能没有纪元，用这批发出时的纪元
  let changed = -1; // 最新一条人或 agent 改动的序号
  let saved = -1; // 最后一次写回时的序号
  let problem = null; // 模块报的问题
  let problemAt = -1; // 上面这个问题是模块在哪个序号上报的：晚到的旧快照、旧 status 比它旧，不盖掉它
  let epoch; // 上面这些序号所属的纪元。序号只在同一纪元里比；纪元变了（模块重启）就从新纪元的这一条起重新算
  let refused = null; // 这一页最近一次暂时性被拒的原因，下一次写成功就清掉
  let checking = null; // 结果不明、正在对账的那批的原因，对账完成才清掉
  let dropped = null; // 改的文档已被删掉、编辑器丢掉了的那批的原因，别的写成功也找不回这处改动
  let parked = []; // 编辑器报来的搁置的文档：{ path, message, refused }
  let unsent = false; // 编辑器还有没送出、也没搁置的改动
  let waiting = 0; // 编辑器还没写完的文档数（pending）
  let gone = false; // 事件流不再重连
  const reasons = new Map(); // 路径 → 模块拒收时说的原因，只用来写提示；有没有、几处看 parked
  let connected = true;
  // 纪元只在这一处切换。没见过的纪元就是新的（模块重启）：序号从它的这一条起重新算，原来的纪元记进 left；
  // 记进 left 的纪元以后再来的事件（旧连接里缓冲的、晚到的旧快照）不认，不重置状态、不改序号和问题。
  const left = new Set();
  const admit = (next) => {
    if (next === epoch) return true;
    if (left.has(next)) return false;
    left.add(epoch);
    epoch = next;
    writing = 0;
    changed = -1;
    saved = -1;
    problemAt = -1;
    return true;
  };
  const learn = (event) => {
    if (event.seq < problemAt) return; // 比已经知道的旧
    problem = event.problem;
    problemAt = event.seq;
  };
  const take = (event) => {
    // 带序号的事件（快照、模块的 change、saved、status，写回执）只在属于当前纪元时才算序号、问题。
    const live = !(event.type in EPOCH_OF) || admit(EPOCH_OF[event.type](event));
    switch (event.type) {
      case 'snapshot':
        // 同一纪元里快照可能比已知的旧（对账、重取的回答晚到，这期间写回执、事件已经到了），序号一律只往前走，旧快照不把已知的拉回去。
        if (!live) break;
        changed = Math.max(changed, event.seq);
        if (event.saved) saved = Math.max(saved, event.seq);
        learn(event);
        break;
      case 'change':
        if (live && event.actor !== 'external') changed = Math.max(changed, event.seq);
        break;
      case 'saved':
        // 只往前走：对账的快照不推进事件流的位置，之后补发的比它旧的 saved 不把快照确认的写回序号拉回去。
        if (live) saved = Math.max(saved, event.seq);
        break;
      case 'status':
        if (live) learn(event);
        break;
      case 'write-start':
        writeEpoch = epoch;
        writing += 1;
        break;
      case 'write-end':
        if (!live) break;
        if (writing) writing -= 1;
        refused = null;
        for (const path of Object.keys(event.receipt.documents)) reasons.delete(path);
        changed = Math.max(changed, event.receipt.seq);
        break;
      case 'write-failed':
        if ((event.epoch ?? event.error.epoch ?? writeEpoch) !== epoch) break;
        if (writing) writing -= 1;
        if (event.merging) break; // 和别处的改动对不上：合并后马上重交，还没存下由编辑器的 pending 说明
        if (event.parked) for (const path of event.paths) reasons.set(path, event.error);
        else if (event.unknown) checking = event.error;
        else if (event.dropped) dropped = event.error;
        else refused = event.error;
        break;
      case 'checked':
        if (event.epoch !== undefined && event.epoch !== epoch) break;
        checking = null;
        break;
      case 'editor-sync':
        parked = event.parked ?? [];
        waiting = event.pending ?? 0;
        unsent = waiting > parked.length;
        if (!unsent) refused = null; // 编辑器那边没有要送的了，不会再重试
        break;
      case 'connection':
        connected = event.connected;
        break;
      case 'gone':
        gone = true;
        break;
    }
  };
  const again = () => parked.some((one) => one.again);
  const text = () => {
    const parts = [];
    const retrying = (checking && `正在和模块核对：不知道改动送到没有（${promptOf(checking.code, checking.message)}）`)
      || (refused && `还没保存，正在重试：改动没送到模块（${promptOf(refused.code, refused.message)}）`);
    if (problem && UNSAVED.has(problem.code)) {
      parts.push(problem.tooLarge ? `${problem.message}，画面还是原来那份` : promptOf(problem.code, problem.message));
      if (retrying) parts.push(retrying);
    } else if (retrying || !again()) parts.push(retrying || (writing > 0 || unsent || changed > saved ? '保存中' : '已保存'));
    if (problem && !UNSAVED.has(problem.code)) parts.push(promptOf(problem.code, problem.message));
    if (dropped) parts.push(`有改动没存下，不再重试：${promptOf(dropped.code, dropped.message)}`);
    if (again()) parts.push(`刚写的还没存下，接着改会再试：${parked[0].message}`);
    else if (parked.length > 0) {
      const last = parked.at(-1);
      const reason = last.refused ? null : reasons.get(last.path);
      parts.push(`有 ${parked.length} 处改动${last.refused ? '存不了' : '模块没收下'}，不再重试：${reason?.message ?? last.message}`);
    }
    if (!connected) parts.push('和模块断开了，正在重连');
    return parts.join(' · ');
  };
  const unsaved = () => {
    const stuck = problem && UNSAVED.has(problem.code);
    const settling = !gone && Boolean(checking || refused || writing > 0 || unsent || (!stuck && changed > saved));
    const lost = (gone ? waiting : parked.length) + (dropped ? 1 : 0);
    const held = Boolean(stuck && changed > saved);
    return settling || lost > 0 || held ? { settling, lost, held, ...(again() && !gone ? { again: true } : {}) } : null;
  };
  return { take, text, unsaved, problem: () => problem };
}
