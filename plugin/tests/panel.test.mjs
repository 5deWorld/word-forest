/**
 * 面板「扫描预览 → 确认种下」的测试。
 *
 * 面板要靠 DOM 和思源接口才能跑，这里给两者都换成最小的桩：
 *   · document 换成能 createElement / appendChild / 触发 click 的假元素；
 *   · require("siyuan") 换成一个按 SQL 语句分派假数据的 fetchSyncPost。
 *
 * 要守住的是那条底线：**预览不落盘**。
 *   · 扫描完、预览页开着的时候，store.data.cards 必须还是空的，一次 saveData 都不能有；
 *   · 只有点了「确认种下」才写盘；
 *   · 取消、扫描失败，都不写盘；
 *   · 重扫保留复习进度（阶段 / 叶量 / 逾期 / 已摘果），只更新形态。
 *
 * 运行：node tests/panel.test.mjs
 */
import Module from "node:module";
import {createRequire} from "node:module";
import {dirname, join} from "node:path";
import {fileURLToPath} from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const pluginDir = join(here, "..");
const require = createRequire(import.meta.url);

/* ---------- 假 DOM ---------- */

const makeEl = (tag) => {
    const el = {
        tagName: tag,
        children: [],
        attrs: {},
        dataset: {},
        style: {},
        hidden: false,
        disabled: false,
        title: "",
        type: "",
        _text: "",
        listeners: {},
        _classes: new Set(),
        classList: {
            add(...c) {
                c.forEach((x) => el._classes.add(x));
            },
            remove(...c) {
                c.forEach((x) => el._classes.delete(x));
            },
            contains(c) {
                return el._classes.has(c);
            },
        },
        appendChild(child) {
            if (child && child.tagName === "#fragment") {
                child.children.forEach((c) => el.children.push(c));
                return child;
            }
            el.children.push(child);
            return child;
        },
        replaceChildren(...nodes) {
            el.children = [];
            nodes.forEach((n) => el.appendChild(n));
        },
        setAttribute(k, v) {
            el.attrs[k] = String(v);
        },
        getAttribute(k) {
            return el.attrs[k];
        },
        addEventListener(type, fn) {
            (el.listeners[type] = el.listeners[type] || []).push(fn);
        },
        dispatch(type) {
            (el.listeners[type] || []).forEach((fn) => fn({}));
        },
        click() {
            el.dispatch("click");
        },
        querySelector() {
            return null;
        },
        querySelectorAll() {
            return [];
        },
    };
    Object.defineProperty(el, "className", {
        get() {
            return [...el._classes].join(" ");
        },
        set(v) {
            el._classes = new Set(String(v || "").split(/\s+/).filter(Boolean));
        },
    });
    Object.defineProperty(el, "textContent", {
        get() {
            return el._text;
        },
        set(v) {
            el._text = String(v);
        },
    });
    return el;
};

global.document = {
    createElement: (tag) => makeEl(tag),
    createElementNS: (ns, tag) => makeEl(tag),
    createDocumentFragment: () => makeEl("#fragment"),
};

/* ---------- 假思源 ---------- */

const BOX = "20260203172324-fz7sd60";
const D1 = "20260101000001-aaaaaaa";   // analyze
const D2 = "20260101000002-bbbbbbb";   // analysis
const D3 = "20260101000003-ccccccc";   // figure out（短语）
const D4 = "20260101000004-ddddddd";   // A（分组，应跳过）

const docs = [];
const blocks = [];
let refs = {[D1]: 3};
let failNext = false;
const addCard = (id, heading, text) => {
    const hid = id.slice(0, 14) + "-h000001";
    blocks.push({
        id: hid, type: "h", subtype: "h3", content: heading, markdown: "### " + heading,
        parent_id: id, root_id: id, sort: 1, created: "20260101000000",
    });
    blocks.push({
        id: hid + "p", type: "p", subtype: "", content: text, markdown: text,
        parent_id: hid, root_id: id, sort: 2, created: "20260101000001",
    });
};

/** 每个用例都从同一份园开始 —— 用例之间改过的数据不能串味。 */
const resetGarden = () => {
    docs.length = 0;
    blocks.length = 0;
    docs.push(
        {id: D1, content: "analyze", hpath: "/英语/单词/A/analyze", tag: "#词性/v.#", box: BOX},
        {id: D2, content: "analysis", hpath: "/英语/单词/A/analysis", tag: "", box: BOX},
        {id: D3, content: "figure out", hpath: "/英语/短语汇总/figure out", tag: "", box: BOX},
        {id: D4, content: "A", hpath: "/英语/单词/A", tag: "", box: BOX},
    );
    addCard(D1, "解释", "v. 分析");
    addCard(D2, "解释", "n. 分析报告");
    addCard(D3, "组成单词", "figure out");
    refs = {[D1]: 3};
};

const messages = [];
const siyuanStub = {
    Dialog: class {
        constructor(options) {
            this.options = options;
            this.element = makeEl("div");
        }
        destroy() {}
    },
    showMessage: (msg, timeout, type) => messages.push({msg, timeout, type}),
    openTab: () => {},
    fetchSyncPost: async (url, data) => {
        if (failNext) {
            failNext = false;
            return {code: -1, msg: "内核炸了"};
        }
        const stmt = (data && data.stmt) || "";
        if (url !== "/api/query/sql") {
            return {code: 0, data: {}};
        }
        if (stmt.includes("FROM refs")) {
            return {code: 0, data: Object.keys(refs).map((id) => ({id, n: refs[id]}))};
        }
        if (stmt.includes("type = 'd'")) {
            return {code: 0, data: docs};
        }
        return {code: 0, data: blocks};
    },
};

const origLoad = Module._load;
Module._load = function (request) {
    if (request === "siyuan") {
        return siyuanStub;
    }
    return origLoad.apply(this, arguments);
};

const {createPanel} = require(join(pluginDir, "src", "panel.js"));
const {createStore} = require(join(pluginDir, "src", "store.js"));

/* ---------- 工具 ---------- */

let pass = 0;
const fails = [];
const check = async (name, fn) => {
    try {
        await fn();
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
const tick = () => new Promise((r) => setTimeout(r, 30));

/** 深度优先找出所有满足条件的元素。 */
const findAll = (el, pred, out) => {
    const acc = out || [];
    if (pred(el)) {
        acc.push(el);
    }
    (el.children || []).forEach((c) => findAll(c, pred, acc));
    return acc;
};
const byClass = (root, cls) => findAll(root, (e) => e._classes && e._classes.has(cls));
const buttonByText = (root, prefix) => byClass(root, "wf-btn").find((b) => String(b._text).startsWith(prefix));
const textOf = (root) => findAll(root, () => true).map((e) => e._text).join(" ");

/** 一个带计数器的假插件（loadData / saveData）。 */
const makePlugin = () => {
    const saved = {};
    return {
        saved,
        saves: 0,
        async loadData(name) {
            return saved[name] ?? null;
        },
        async saveData(name, data) {
            this.saves++;
            saved[name] = JSON.parse(JSON.stringify(data));
        },
    };
};

const mountPanel = async () => {
    resetGarden();
    messages.length = 0;
    const plugin = makePlugin();
    const store = createStore(plugin);
    await store.load();
    const panel = createPanel({store, app: {}});
    const host = makeEl("div");
    panel.mount(host);
    return {plugin, store, panel, host};
};

const GARDEN = {notebook: BOX, notebookName: "领域", path: "/", name: "领域"};

/* ---------- 用例 ---------- */

await check("没选园目录：显示示例，扫描按钮不可用", async () => {
    const {host, store} = await mountPanel();
    eq(Object.keys(store.data.cards).length, 0, "不应有词卡");
    const status = byClass(host, "wf-status")[0];
    assert(textOf(status).includes("示例"), "状态栏应标明示例：" + textOf(status));
    assert(textOf(status).includes("未选园目录"), "状态栏应说明没选目录");
    const scan = buttonByText(host, "扫描预览");
    assert(scan, "找不到扫描按钮");
    assert(scan.disabled === true, "没选目录时扫描按钮应禁用");
});

await check("扫描 → 预览：store 一个字节都不动", async () => {
    const {host, store, plugin, panel} = await mountPanel();
    store.data.garden = Object.assign({}, GARDEN);
    panel.render();
    const scan = buttonByText(host, "扫描预览");
    assert(scan.disabled === false, "选了目录后扫描按钮应可用");
    scan.click();
    await tick();

    eq(Object.keys(store.data.cards).length, 0, "预览期间不应写入词卡");
    eq(plugin.saves, 0, "预览期间不应保存");
    const preview = byClass(host, "wf-preview")[0];
    assert(preview.hidden === false, "预览页应显示");
    const txt = textOf(preview);
    assert(txt.includes("扫描结果预览"), "预览页应有标题");
    assert(txt.includes("确认之前不会写入任何数据"), "预览页应说明不落盘");
    assert(txt.includes("analyze"), "抽样里应出现解析出的词");
    assert(txt.includes("figure out"), "抽样里应出现短语卡");
    assert(buttonByText(host, "确认种下 3 棵"), "应有确认按钮（3 张卡，A 是分组被跳过）");
});

await check("确认种下：写入 store、落盘、状态栏变成「园」", async () => {
    const {host, store, plugin, panel} = await mountPanel();
    store.data.garden = Object.assign({}, GARDEN);
    panel.render();
    buttonByText(host, "扫描预览").click();
    await tick();
    buttonByText(host, "确认种下").click();
    await tick();

    eq(Object.keys(store.data.cards).sort(), [D1, D2, D3].sort(), "应种下 3 张卡");
    eq(plugin.saves, 1, "应保存一次");
    assert(store.data.garden.plantedAt, "应记录种下时间");
    eq(store.data.garden.plantedCount, 3, "应记录棵数");
    eq(store.data.cards[D1].refs, 3, "引用数应来自 refs");
    eq(store.data.cards[D1].stage, "发芽", "新卡记忆状态应为默认");
    eq(store.data.cards[D3].pos, "phr", "短语卡应是 phr");

    const preview = byClass(host, "wf-preview")[0];
    assert(preview.hidden === true, "种下后预览页应收起");
    const status = byClass(host, "wf-status")[0];
    assert(textOf(status).includes("园"), "状态栏应显示园：" + textOf(status));
    assert(textOf(status).includes("3 棵树"), "状态栏应显示棵数");
});

await check("取消预览：不写盘，回到林分", async () => {
    const {host, store, plugin, panel} = await mountPanel();
    store.data.garden = Object.assign({}, GARDEN);
    panel.render();
    buttonByText(host, "扫描预览").click();
    await tick();
    buttonByText(host, "取消").click();
    await tick();

    eq(Object.keys(store.data.cards).length, 0, "取消后不应有词卡");
    eq(plugin.saves, 0, "取消后不应保存");
    assert(byClass(host, "wf-preview")[0].hidden === true, "预览页应收起");
});

await check("扫描失败：报错、不写盘、回到林分", async () => {
    const {host, store, plugin, panel} = await mountPanel();
    store.data.garden = Object.assign({}, GARDEN);
    panel.render();
    failNext = true;
    buttonByText(host, "扫描预览").click();
    await tick();

    eq(Object.keys(store.data.cards).length, 0, "失败后不应有词卡");
    eq(plugin.saves, 0, "失败后不应保存");
    assert(messages.some((m) => m.type === "error" && m.msg.includes("内核炸了")), "应弹出内核的报错");
    assert(byClass(host, "wf-preview")[0].hidden === true, "失败后预览页应收起");
});

await check("重扫：保留复习进度，只更新形态", async () => {
    const {host, store, plugin, panel} = await mountPanel();
    store.data.garden = Object.assign({}, GARDEN);
    panel.render();
    buttonByText(host, "扫描预览").click();
    await tick();
    buttonByText(host, "确认种下").click();
    await tick();

    /* 假装用户复习过 analyze，还摘了一颗果 */
    store.data.cards[D1].stage = "成材";
    store.data.cards[D1].leafTier = "dense";
    store.data.cards[D1].overdue = 0.4;
    store.data.cards[D1].pickedIdx = [0];
    /* 园里新增一张卡，引用数也变了 */
    docs.push({id: "20260101000005-eeeeeee", content: "analyst", hpath: "/英语/单词/A/analyst", tag: "", box: BOX});
    blocks.push({
        id: "20260101000005-h000001", type: "h", subtype: "h3", content: "解释", markdown: "### 解释",
        parent_id: "20260101000005-eeeeeee", root_id: "20260101000005-eeeeeee", sort: 1, created: "20260101000000",
    });
    blocks.push({
        id: "20260101000005-h000001p", type: "p", subtype: "", content: "n. 分析者", markdown: "n. 分析者",
        parent_id: "20260101000005-h000001", root_id: "20260101000005-eeeeeee", sort: 2, created: "20260101000001",
    });
    refs = {[D1]: 9};

    buttonByText(host, "扫描预览").click();
    await tick();
    const preview = byClass(host, "wf-preview")[0];
    assert(textOf(preview).includes("与已种下的 3 棵合并"), "预览应显示合并预演：" + textOf(preview));
    assert(buttonByText(host, "确认种下 4 棵"), "新增一张后应种 4 棵");
    buttonByText(host, "确认种下").click();
    await tick();

    eq(Object.keys(store.data.cards).length, 4, "应有 4 张卡");
    eq(store.data.cards[D1].stage, "成材", "阶段应保留");
    eq(store.data.cards[D1].leafTier, "dense", "叶量应保留");
    eq(store.data.cards[D1].overdue, 0.4, "逾期应保留");
    eq(store.data.cards[D1].pickedIdx, [0], "已摘果应保留");
    eq(store.data.cards[D1].refs, 9, "引用数应更新");
    eq(plugin.saves, 2, "两次确认各保存一次");
});

await check("重扫：园里删掉的卡随之移除", async () => {
    const {host, store, panel} = await mountPanel();
    store.data.garden = Object.assign({}, GARDEN);
    panel.render();
    buttonByText(host, "扫描预览").click();
    await tick();
    buttonByText(host, "确认种下").click();
    await tick();
    eq(Object.keys(store.data.cards).length, 3, "先种 3 张");

    /* 删掉 analysis 这张卡 */
    docs.splice(docs.findIndex((d) => d.id === D2), 1);
    buttonByText(host, "扫描预览").click();
    await tick();
    assert(textOf(byClass(host, "wf-preview")[0]).includes("移除"), "预览应提示有卡要移除");
    buttonByText(host, "确认种下").click();
    await tick();

    eq(Object.keys(store.data.cards).sort(), [D1, D3].sort(), "analysis 应被移除");
});

await check("详情：种下后能看到解析出来的释义", async () => {
    const {host, store, panel} = await mountPanel();
    store.data.garden = Object.assign({}, GARDEN);
    panel.render();
    buttonByText(host, "扫描预览").click();
    await tick();
    buttonByText(host, "确认种下").click();
    await tick();

    /* 点第一棵树的热区进详情 */
    const hot = byClass(host, "wf-hot")[0];
    assert(hot, "林分里应有热区");
    hot.click();
    await tick();
    const info = byClass(host, "wf-info")[0];
    assert(info.hidden === false, "详情应显示");
    assert(textOf(info).includes("释义"), "详情应显示释义栏：" + textOf(info));
    assert(textOf(info).includes("打开词卡文档"), "真实词卡应有「打开词卡文档」");
});

/* ------------------------------------------------------------------ */

console.log("面板种下流程：" + pass + " 项通过，" + fails.length + " 项失败");
if (fails.length) {
    fails.forEach((f) => console.error("  ✗ " + f));
    process.exit(1);
}
