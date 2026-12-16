/**
 * 新增文档监听（watch.js）的测试。
 *
 * 守住三件事：
 *   · 只认内核广播的建文档命令，且新建文档必须落在园目录内；
 *   · 短时间内的多次建文档只回调一次（等卡片内容写完再扫）；
 *   · 卸载时一定退订，别留着幽灵监听。
 *
 * 运行：node tests/watch.test.mjs
 */
import Module from "node:module";
import {createRequire} from "node:module";
import {dirname, join} from "node:path";
import {fileURLToPath} from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const pluginDir = join(here, "..");
const require = createRequire(import.meta.url);

/* watch.js 不依赖 siyuan，但为了别的文件将来顺手引入，这里给一个干净桩 */
const origLoad = Module._load;
Module._load = function (request) {
    if (request === "siyuan") {
        return {};
    }
    return origLoad.apply(this, arguments);
};
const W = require(join(pluginDir, "src", "watch.js"));

let pass = 0;
const fails = [];
const check = (name, fn) => {
    try {
        fn();
        pass++;
    } catch (e) {
        fails.push(name + " —— " + e.message);
    }
};
const assert = (cond, msg) => {
    if (!cond) {
        throw new Error(msg);
    }
};
const eq = (actual, expected, what) => {
    const a = JSON.stringify(actual), b = JSON.stringify(expected);
    if (a !== b) {
        throw new Error((what || "值不符") + "：实际 " + a + "，期望 " + b);
    }
};

const BOX = "20260203172324-fz7sd60";
const ROOT = "/20260205141503-75nw2ad";
const NEW = ROOT + "/20261214000001-abcdeff";
const D1 = "20260101000001-aaaaaaa";
const D2 = "20260101000002-bbbbbbb";

const makeBus = () => {
    const listeners = {};
    return {
        listeners,
        on(type, fn) {
            (listeners[type] = listeners[type] || []).push(fn);
        },
        off(type, fn) {
            listeners[type] = (listeners[type] || []).filter((f) => f !== fn);
        },
        emit(type, detail) {
            (listeners[type] || []).slice().forEach((f) => f({detail}));
        },
    };
};

const makeClock = () => {
    let now = 0;
    let timers = [];
    return {
        setTimeout: (fn, ms) => {
            const t = {fn, at: now + ms};
            timers.push(t);
            return t;
        },
        clearTimeout: (t) => {
            timers = timers.filter((x) => x !== t);
        },
        advance: (ms) => {
            now += ms;
            const due = timers.filter((t) => t.at <= now);
            timers = timers.filter((t) => t.at > now);
            due.forEach((t) => t.fn());
        },
        count: () => timers.length,
    };
};

const createEvent = (path, box, cmd) => ({
    cmd: cmd || "create",
    data: {box: box === undefined ? {id: BOX} : box, path, id: "20261214000001-abcdeff"},
});
const saveEvent = (rootID) => ({cmd: "savedoc", data: {rootID, type: "tx"}});
const renameEvent = (id, title) => ({cmd: "rename", data: {box: BOX, id, path: ROOT + "/" + id + ".sy", title}});
const removeEvent = (...ids) => ({cmd: "removeDoc", data: {ids}});

/* ---------- 路径判断 ---------- */

check("整本笔记本（/）匹配任意路径", () => {
    assert(W.inGarden("/", "/任何/路径.sy"), "根应匹配");
    assert(W.inGarden("", "/任何"), "空根等同根");
});

check("园根只匹配自身与子路径，不做包含匹配", () => {
    assert(W.inGarden(ROOT, ROOT + "/a.sy"), "子路径应匹配");
    assert(W.inGarden(ROOT + "/", ROOT + "/a/b.sy"), "尾斜杠要吃掉");
    assert(W.inGarden(ROOT, ROOT), "园根自身也算园内");
    assert(!W.inGarden(ROOT, ROOT + "2/a.sy"), "兄弟目录不能算进来");
    assert(!W.inGarden(ROOT, "/别的目录/a.sy"), "别的目录不能算进来");
    assert(!W.inGarden(ROOT, ""), "空路径不匹配");
});

/* ---------- 事件识别 ---------- */

check("只认建文档命令", () => {
    assert(W.createInfo(createEvent(NEW)), "create 应识别");
    assert(W.createInfo(createEvent(NEW, undefined, "li2doc")), "li2doc 应识别");
    assert(W.createInfo(createEvent(NEW, undefined, "createdailynote")), "每日笔记应识别");
    assert(!W.createInfo(createEvent(NEW, undefined, "update")), "编辑不该触发");
    assert(!W.createInfo(createEvent(NEW, undefined, "removeDoc")), "删除不该触发");
    assert(!W.createInfo({cmd: "create"}), "没有 data 不该触发");
});

check("修改与删除事件归一化（savedoc / rename / removeDoc）", () => {
    const saved = W.createInfo(saveEvent(D1));
    eq(saved.kind, "change", "savedoc 应算 change");
    eq(saved.id, D1, "savedoc 取 rootID");
    const renamed = W.createInfo(renameEvent(D1, "analyze"));
    eq(renamed.kind, "change", "rename 应算 change");
    eq(renamed.path, ROOT + "/" + D1 + ".sy", "rename 带路径");
    const removed = W.createInfo(removeEvent(D1, D2));
    eq(removed.kind, "delete", "removeDoc 应算 delete");
    eq(removed.ids, [D1, D2], "删除可批量取 IDs");
    assert(!W.createInfo({cmd: "transactions", data: {}}), "transactions 太吵，不收");
});

check("隐藏文档与缺字段事件跳过", () => {
    const hidden = createEvent(NEW);
    hidden.data.listDocTree = false;
    assert(!W.createInfo(hidden), "隐藏文档应跳过");
    assert(!W.createInfo({cmd: "create", data: {box: {id: BOX}}}), "缺 path 应跳过");
    assert(!W.createInfo({cmd: "create", data: {path: NEW}}), "缺 box 应跳过");
});

check("box 传字符串 ID 也能识别", () => {
    eq(W.createInfo(createEvent(NEW, BOX)).box, BOX, "字符串 box");
});

check("内核 create 广播没带 id 时从路径末段取", () => {
    const evt = createEvent(ROOT + "/" + "20261214000001-abcdeff" + ".sy");
    delete evt.data.id;
    eq(W.createInfo(evt).id, "20261214000001-abcdeff", "从 .sy 路径取 ID");
    eq(W.idFromPath("/英语/单词/normal.sy"), "normal", "非 ID 路径取末段");
});

/* ---------- 监听器 ---------- */

check("只收园内、同一笔记本的新建事件", () => {
    const bus = makeBus(), clock = makeClock();
    const got = [];
    W.createWatcher({
        eventBus: bus, garden: {notebook: BOX, path: ROOT}, delay: 1000,
        setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
        onNew: (batch) => got.push(batch),
    });
    bus.emit("ws-main", createEvent(NEW));                       // 收
    bus.emit("ws-main", createEvent("/别处/new.sy"));            // 目录外
    bus.emit("ws-main", createEvent(NEW, "另一个笔记本"));       // 别的笔记本
    bus.emit("ws-main", createEvent(NEW, undefined, "update"));  // 不是新建
    bus.emit("ws-main", createEvent(NEW, undefined, "removeDoc"));
    clock.advance(1000);
    eq(got.length, 1, "只应回调一次");
    eq(got[0].length, 1, "只应攒下一条");
    eq(got[0][0].path, NEW, "路径应原样传出");
});

check("连续新建合并成一次回调，计时器重新起算", () => {
    const bus = makeBus(), clock = makeClock();
    const got = [];
    W.createWatcher({
        eventBus: bus, garden: {notebook: BOX, path: "/"}, delay: 1000,
        setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
        onNew: (batch) => got.push(batch),
    });
    bus.emit("ws-main", createEvent(NEW));
    clock.advance(900);
    bus.emit("ws-main", createEvent(ROOT + "/20261214000002-ggggggg"));
    clock.advance(900);
    eq(got.length, 0, "第二次事件应把计时器推后");
    clock.advance(100);
    eq(got.length, 1, "共应回调一次");
    eq(got[0].length, 2, "两条都应带上");
});

check("flush 可手动触发且不会重复回调", () => {
    const bus = makeBus(), clock = makeClock();
    const got = [];
    const w = W.createWatcher({
        eventBus: bus, garden: {notebook: BOX, path: ROOT}, delay: 1000,
        setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
        onNew: (batch) => got.push(batch),
    });
    bus.emit("ws-main", createEvent(NEW));
    eq(w.pending().length, 1, "flush 前应有一条");
    w.flush();
    eq(got.length, 1, "手动 flush 应回调");
    clock.advance(5000);
    eq(got.length, 1, "旧计时器不能再触发");
    w.flush();
    eq(got.length, 1, "空队列 flush 不回调");
});

check("园目录每次读最新的，没选园时不收事件", () => {
    const bus = makeBus(), clock = makeClock();
    let garden = null;
    const got = [];
    W.createWatcher({
        eventBus: bus, garden: () => garden, delay: 1000,
        setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
        onNew: (batch) => got.push(batch),
    });
    bus.emit("ws-main", createEvent(NEW));
    clock.advance(1000);
    eq(got.length, 0, "没选园时不应收");
    garden = {notebook: BOX, path: ROOT};
    bus.emit("ws-main", createEvent(NEW));
    clock.advance(1000);
    eq(got.length, 1, "选完园后应收");
});

check("修改 / 删除只认已种下的卡片，别的文件不动林子", () => {
    const bus = makeBus(), clock = makeClock();
    const got = [];
    W.createWatcher({
        eventBus: bus, garden: {notebook: BOX, path: ROOT}, cardIds: {[D1]: {}}, delay: 1000,
        setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
        onNew: (batch) => got.push(batch),
    });
    bus.emit("ws-main", saveEvent(D1));               // 收
    bus.emit("ws-main", renameEvent(D1, "analyze"));  // 收
    bus.emit("ws-main", saveEvent(D2));               // 未种下
    bus.emit("ws-main", removeEvent(D2));             // 未种下
    bus.emit("ws-main", removeEvent(D1, D2));         // 收（批量里含已种下的）
    clock.advance(1000);
    eq(got.length, 1, "应合并成一次回调");
    eq(got[0].map((e) => e.kind), ["change", "change", "delete"], "事件类别应带上");
    eq(got[0].length, 3, "只收三件跟已种下卡片有关的事");
});

check("没有 cardIds 时改 / 删事件一律忽略", () => {
    const bus = makeBus(), clock = makeClock();
    const got = [];
    W.createWatcher({
        eventBus: bus, garden: {notebook: BOX, path: ROOT}, delay: 1000,
        setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
        onNew: (batch) => got.push(batch),
    });
    bus.emit("ws-main", saveEvent(D1));
    bus.emit("ws-main", removeEvent(D1));
    clock.advance(1000);
    eq(got.length, 0, "没有已种下清单就不该猜");
});

check("destroy 退订并丢掉未 flush 的事件", () => {
    const bus = makeBus(), clock = makeClock();
    const got = [];
    const w = W.createWatcher({
        eventBus: bus, garden: {notebook: BOX, path: ROOT}, delay: 1000,
        setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
        onNew: (batch) => got.push(batch),
    });
    bus.emit("ws-main", createEvent(NEW));
    w.destroy();
    bus.emit("ws-main", createEvent(NEW));
    clock.advance(5000);
    w.flush();
    eq(got.length, 0, "卸载后不该再有回调");
    eq(bus.listeners["ws-main"].length, 0, "监听必须被移除");
    eq(clock.count(), 0, "计时器必须被清掉");
});

/* ------------------------------------------------------------------ */

console.log("新增监听（watch.js）：" + pass + " 项通过，" + fails.length + " 项失败");
if (fails.length) {
    fails.forEach((f) => console.error("  ✗ " + f));
    process.exit(1);
}
