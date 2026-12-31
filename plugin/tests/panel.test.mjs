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
        style: {
            setProperty(k, v) { this[k] = v; },
            getPropertyValue(k) { return this[k] || ""; },
            removeProperty(k) { delete this[k]; },
        },
        hidden: false,
        disabled: false,
        title: "",
        type: "",
        clientHeight: 0,
        offsetHeight: 0,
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
        insertBefore(node, ref) {
            const i = ref ? el.children.indexOf(ref) : -1;
            if (i < 0) {
                el.children.push(node);
            } else {
                el.children.splice(i, 0, node);
            }
            return node;
        },
        get firstChild() {
            return el.children[0] || null;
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
const D5 = "20260101000005-eeeeeee";   // 监听到的新词
const D6 = "20260101000006-fffffff";   // 新建的中文占位文档（不是词卡）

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

const mountPanel = async (opt) => {
    resetGarden();
    messages.length = 0;
    const plugin = makePlugin();
    const store = createStore(plugin);
    await store.load();
    const ctx = Object.assign({store, app: {}, today: (opt && opt.today) || T0}, (opt && opt.ctx) || {});
    const panel = createPanel(ctx);
    const host = makeEl("div");
    panel.mount(host);
    return {plugin, store, panel, host};
};

const GARDEN = {notebook: BOX, notebookName: "领域", path: "/", name: "领域"};
/** 面板的「今天」固定住 —— 调度只看日期，测试里不能让真实时间掺进来。 */
const T0 = "2026-12-10";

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

await check("监听新词：提示后确认才种下，确认前不写盘", async () => {
    const {host, store, plugin, panel} = await mountPanel();
    store.data.garden = Object.assign({}, GARDEN);
    panel.render();
    docs.push({id: D5, content: "normal", hpath: "/英语/单词/N/normal", tag: "", box: BOX});
    addCard(D5, "解释", "v. 规范");

    await panel.onGardenChange([{kind: "create", id: D5, path: "/英语/单词/N/" + D5 + ".sy", box: BOX}]);
    eq(Object.keys(store.data.cards).length, 0, "提示期间不应写入词卡");
    eq(plugin.saves, 0, "提示期间不应保存");
    const chip = byClass(host, "wf-badge--new")[0];
    assert(chip, "状态栏应出现新词提示");
    assert(textOf(chip).includes("1 棵"), "提示应报出新词棵数：" + textOf(chip));
    assert(messages.some((m) => m.type === "info" && m.msg.includes("1 棵新树")), "应弹出提示");

    chip.click();
    await tick();
    assert(byClass(host, "wf-preview")[0].hidden === false, "点提示应进预览页");
    assert(buttonByText(host, "确认种下 4 棵"), "空园首次扫描，4 张全是待种下");
    buttonByText(host, "确认种下").click();
    await tick();
    eq(Object.keys(store.data.cards).sort(), [D1, D2, D3, D5].sort(), "确认后才写入新卡");
    eq(plugin.saves, 1, "确认后保存一次");
    eq(byClass(host, "wf-badge--new").length, 0, "种下后提示应消失");
});

await check("监听新词：新文档不是词卡时不提示、不写盘", async () => {
    const {host, store, plugin, panel} = await mountPanel();
    store.data.garden = Object.assign({}, GARDEN);
    panel.render();
    docs.push({id: D6, content: "单词分类", hpath: "/英语/单词/单词分类", tag: "", box: BOX});

    await panel.onGardenChange([{kind: "create", id: D6, path: "/英语/单词/" + D6 + ".sy", box: BOX}]);
    eq(byClass(host, "wf-badge--new").length, 0, "中文占位文档不该提示");
    eq(messages.length, 0, "不该弹提示");
    eq(plugin.saves, 0, "不该写盘");
});

await check("监听新词：已有待确认预览时不覆盖", async () => {
    const {host, store, plugin, panel} = await mountPanel();
    store.data.garden = Object.assign({}, GARDEN);
    panel.render();
    buttonByText(host, "扫描预览").click();
    await tick();
    docs.push({id: D5, content: "normal", hpath: "/英语/单词/N/normal", tag: "", box: BOX});
    addCard(D5, "解释", "v. 规范");

    await panel.onGardenChange([{kind: "create", id: D5, path: "/英语/单词/N/" + D5 + ".sy", box: BOX}]);
    assert(buttonByText(host, "确认种下 3 棵"), "用户正在看的预览不该被后台结果替换");
    eq(byClass(host, "wf-badge--new").length, 0, "不该叠加提示");
    eq(plugin.saves, 0, "不该写盘");
});

await check("监听新词：没选园目录时安静跳过", async () => {
    const {host, store, plugin, panel} = await mountPanel();
    docs.push({id: D5, content: "normal", hpath: "/英语/单词/N/normal", tag: "", box: BOX});
    addCard(D5, "解释", "v. 规范");

    await panel.onGardenChange([{kind: "create", id: D5, path: "/英语/单词/N/" + D5 + ".sy", box: BOX}]);
    eq(store.data.garden, null, "园目录不该被改动");
    eq(byClass(host, "wf-badge--new").length, 0, "不该提示");
    eq(plugin.saves, 0, "不该写盘");
});

await check("监听修改：提示词卡变化，确认后更新形态但保留复习进度", async () => {
    const {host, store, plugin, panel} = await mountPanel();
    store.data.garden = Object.assign({}, GARDEN);
    panel.render();
    buttonByText(host, "扫描预览").click();
    await tick();
    buttonByText(host, "确认种下").click();
    await tick();
    store.data.cards[D1].stage = "成材";

    const p = blocks.find((b) => b.id === D1.slice(0, 14) + "-h000001p");
    p.content = p.markdown = "v. 深入分析";
    await panel.onGardenChange([{kind: "change", id: D1, ids: [D1]}]);

    eq(plugin.saves, 1, "提示期间不应写盘");
    const chip = byClass(host, "wf-badge--new")[0];
    assert(chip, "状态栏应出现变化提示");
    assert(textOf(chip).includes("词卡变化 1 处"), "提示应写成变化：" + textOf(chip));
    chip.click();
    await tick();
    buttonByText(host, "确认种下").click();
    await tick();

    assert(String(store.data.cards[D1].text.sense).includes("深入"), "形态应更新");
    eq(store.data.cards[D1].stage, "成材", "复习进度应保留");
    eq(plugin.saves, 2, "确认后保存一次");
});

await check("监听删除：树立即移除并落盘，只弹一条说明", async () => {
    const {host, store, plugin, panel} = await mountPanel();
    store.data.garden = Object.assign({}, GARDEN);
    panel.render();
    buttonByText(host, "扫描预览").click();
    await tick();
    buttonByText(host, "确认种下").click();
    await tick();
    store.data.cards[D2].stage = "成材";

    docs.splice(docs.findIndex((d) => d.id === D2), 1);
    await panel.onGardenChange([{kind: "delete", id: D2, ids: [D2]}]);

    eq(Object.keys(store.data.cards).sort(), [D1, D3].sort(), "删文档就该删树");
    eq(store.data.cards[D2], undefined, "被删的树不该留在 store");
    eq(plugin.saves, 2, "删除要立刻写盘一次");
    eq(byClass(host, "wf-badge--new").length, 0, "没有形态变化就不该提示确认");
    assert(messages.some((m) => m.msg.includes("树一并移除")), "应告诉用户树被移除了");
});

await check("监听删除：批量删多张、没种下的 ID 不误伤", async () => {
    const {host, store, plugin, panel} = await mountPanel();
    store.data.garden = Object.assign({}, GARDEN);
    panel.render();
    buttonByText(host, "扫描预览").click();
    await tick();
    buttonByText(host, "确认种下").click();
    await tick();

    await panel.onGardenChange([{kind: "delete", ids: [D1, D3, "not-planted"]}]);

    eq(Object.keys(store.data.cards), [D2], "只删已种下的两张");
    eq(plugin.saves, 2, "批量删除只写盘一次");
    assert(messages.some((m) => m.msg.includes("2 张词卡已删除")), "提示应报实际删除数");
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
    store.data.cards[D1].stage = "大树";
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
    assert(buttonByText(host, "确认种下 1 棵"), "新增一张就只报 1 棵待种下，不报合并后的 4 棵");
    /* 统计格也必须是新卡口径：只有 analyst 一张，词卡 1、单词 1、短语 0 */
    const freshGroup = byClass(preview, "wf-preview-group").find((g) => textOf(g).includes("待种下的新词卡"));
    assert(freshGroup, "应有「待种下的新词卡」分组");
    const vals = {};
    byClass(freshGroup, "wf-preview-cell").forEach((cell) => {
        const ks = byClass(cell, "wf-preview-k"), vs = byClass(cell, "wf-preview-v");
        if (ks[0] && vs[0]) {
            vals[ks[0]._text] = vs[0]._text;
        }
    });
    eq(vals["词卡"], "1", "预览词卡数只算新卡，不含已种下的 3 棵");
    eq(vals["单词"], "1", "analyst 不带空格，算单词");
    eq(vals["短语"], "0", "新卡里没有短语");
    buttonByText(host, "确认种下").click();
    await tick();

    eq(Object.keys(store.data.cards).length, 4, "应有 4 张卡");
    eq(store.data.cards[D1].stage, "大树", "阶段应保留");
    eq(store.data.cards[D1].leafTier, "dense", "叶量应保留");
    eq(store.data.cards[D1].overdue, 0.4, "逾期应保留");
    eq(store.data.cards[D1].pickedIdx, [0], "已摘果应保留");
    eq(store.data.cards[D1].refs, 9, "引用数应更新");
    eq(plugin.saves, 2, "两次确认各保存一次");
});

await check("手动扫描：文档删掉的树在确认后移除", async () => {
    const {host, store, panel} = await mountPanel();
    store.data.garden = Object.assign({}, GARDEN);
    panel.render();
    buttonByText(host, "扫描预览").click();
    await tick();
    buttonByText(host, "确认种下").click();
    await tick();
    eq(Object.keys(store.data.cards).length, 3, "先种 3 张");
    store.data.cards[D1].stage = "大树";
    store.data.cards[D1].pickedIdx = [1];

    /* 删掉 analyze 这张卡（插件没运行时删的，只能靠手动扫描发现） */
    docs.splice(docs.findIndex((d) => d.id === D1), 1);
    buttonByText(host, "扫描预览").click();
    await tick();
    assert(textOf(byClass(host, "wf-preview")[0]).includes("园里已删（树将移除）"), "预览应说明树会移除");
    buttonByText(host, "确认种下").click();
    await tick();

    eq(Object.keys(store.data.cards).sort(), [D2, D3].sort(), "analyze 的树应移除");
    eq(store.data.cards[D1], undefined, "被删的树不该留在 store");
    eq(store.data.cards[D2].stage, "发芽", "其它树照常保留");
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

/*
 * 回归：详情页曾用 core.viewDetail 的固定画布（560×600，树摆在 y=520）。
 * 刚种下的幼苗只有二十几个单位高，缩放后缩在画布最下面一条，面板一压缩就整片空白。
 * 现在按树的实际包围盒排版 —— 幼苗和成树都必须完整落在画布里。
 */
const core = require(join(pluginDir, "src", "core.js"));
const {cardToParams, emptyCard} = require(join(pluginDir, "src", "cards.js"));

/** 进详情后把画布与树的落位量出来。 */
const measureDetail = async (stageName, extra) => {
    const {host, store, panel} = await mountPanel();
    store.data.garden = Object.assign({}, GARDEN);
    panel.render();
    buttonByText(host, "扫描预览").click();
    await tick();
    buttonByText(host, "确认种下").click();
    await tick();

    const hot = byClass(host, "wf-hot")[0];
    hot.click();
    await tick();

    const info = byClass(host, "wf-info")[0];
    const row = byClass(info, "wf-row").find((r) => r.children[0] && r.children[0]._text === "词形");
    const word = row ? row.children[1]._text : "";
    const card = Object.values(store.data.cards).find((c) => c.word === word);
    assert(card, "详情里应能认出这张卡（词形 " + word + "）");
    if (stageName) {
        card.stage = stageName;
        card.leafTier = "full";
        Object.assign(card, extra || {});
        panel.render();
    }

    const svg = byClass(host, "wf-canvas")[0].children[0];
    const g = svg.children.find((c) => c.tagName === "g");
    const plant = byClass(g, "wf-tree-plant")[0];
    const m = /translate\(([-\d.]+),([-\d.]+)\) scale\(([-\d.]+)\)/.exec(g.attrs.transform);
    const t = core.generateTree(Object.assign(cardToParams(card), {lod: "detail", withSoil: true}));
    const b = t.bounds;
    const x = +m[1], y = +m[2], s = +m[3];
    const refRow = byClass(info, "wf-row").find((r) => r.children[0] && r.children[0]._text === "引用");
    return {
        W: +svg.attrs.width, H: +svg.attrs.height, scale: s, word,
        top: y + b.minY * s, bottom: y + b.maxY * s,
        left: x + b.minX * s, right: x + b.maxX * s,
        kinds: (plant && plant.children || []).map((c) => c.attrs && c.attrs["data-kind"]),
        refLine: refRow ? refRow.children[1]._text : "",
    };
};

await check("详情：幼苗完整落在画布里，不再缩在固定画布底部", async () => {
    const d = await measureDetail();
    assert(d.H !== 600, "画布高度不应再是固定的 600（实际 " + d.H + "）");
    assert(d.top >= 0 && d.bottom <= d.H, "树应纵向完整在画布内（" + d.top.toFixed(1) + " ~ " + d.bottom.toFixed(1) + " / " + d.H + "）");
    assert(d.left >= 0 && d.right <= d.W, "树应横向完整在画布内（" + d.left.toFixed(1) + " ~ " + d.right.toFixed(1) + " / " + d.W + "）");
    assert(Math.abs(d.top - 20) < 1.5, "树顶应贴着顶部留白（实际 " + d.top.toFixed(1) + "）");
    assert(d.scale > 4.4, "幼苗应被放大到看得清（> 原型的 4.4 倍，实际 " + d.scale.toFixed(2) + "）");
});

await check("详情：成树同样完整显示，且不超过高度上限", async () => {
    const d = await measureDetail("成材");
    assert(d.top >= 0 && d.bottom <= d.H, "成树应纵向完整在画布内（" + d.top.toFixed(1) + " ~ " + d.bottom.toFixed(1) + " / " + d.H + "）");
    assert(d.left >= 0 && d.right <= d.W, "成树应横向完整在画布内");
    assert(d.H <= 420 + 40 + 1, "画布高度应受上限约束（实际 " + d.H + "）");
    assert(d.scale < 18, "成树不该被放得过大（实际 " + d.scale.toFixed(2) + "）");
});

await check("详情：长成大树前不画果子，长成大树后才显示果子", async () => {
    const young = await measureDetail("小树", {refs: 5});
    assert(!young.kinds.includes("fruit"), "小树画布上不应有果子");
    assert(young.refLine.includes("长成大树后结果"), "小树引用行应说明长成大树后结果，实际 " + young.refLine);

    const big = await measureDetail("大树", {refs: 5});
    assert(big.kinds.includes("fruit"), "大树画布上应显示果子");
    assert(big.refLine.includes("果 5 颗"), "大树引用行应显示果数，实际 " + big.refLine);
});

/* ---------- 浇水复习 ---------- */

const srs = require(join(pluginDir, "src", "srs.js"));

/** 种下 3 张卡，并进指定那棵树的详情页（默认 analyze —— 它有释义栏）。 */
const plantAndOpenDetail = async (opt) => {
    const want = (opt && opt.word) || "analyze";
    const ctx = await mountPanel(opt);
    ctx.store.data.garden = Object.assign({}, GARDEN);
    ctx.panel.render();
    buttonByText(ctx.host, "扫描预览").click();
    await tick();
    buttonByText(ctx.host, "确认种下").click();
    await tick();
    const hot = byClass(ctx.host, "wf-hot").find((b) => String(b.attrs["aria-label"] || "").startsWith(want));
    assert(hot, "林分里应有「" + want + "」这棵树");
    hot.click();
    await tick();
    return ctx;
};

/** 详情页里那棵树（靠「词形」那一行认）。 */
const detailWord = (host) => {
    const info = byClass(host, "wf-info")[0];
    const row = byClass(info, "wf-row").find((r) => r.children[0] && r.children[0]._text === "词形");
    return row ? row.children[1]._text : "";
};

await check("浇水：示例词表不能浇（那不是用户的词）", async () => {
    const {host} = await mountPanel();
    byClass(host, "wf-hot")[0].click();
    await tick();
    const water = buttonByText(host, "浇水");
    assert(water, "详情页应有浇水按钮");
    assert(water.disabled === true, "示例词表下浇水应禁用");
});

await check("浇水：出认识题，提交前不写盘", async () => {
    const {host, store, plugin} = await plantAndOpenDetail();
    const savesBefore = plugin.saves;
    const word = detailWord(host);
    buttonByText(host, "浇水").click();
    await tick();

    const info = byClass(host, "wf-info")[0];
    assert(textOf(info).includes("浇水 · 认识"), "应进入认识题：" + textOf(info));
    const opts = byClass(info, "wf-quiz-opt");
    assert(opts.length >= 2, "应有选项（实际 " + opts.length + "）");
    eq(plugin.saves, savesBefore, "出题阶段不应落盘");
    eq(Object.values(store.data.cards).every((c) => !c.srs || !c.srs.reps), true, "提交前不应有复习记录");
    assert(word, "详情里应有词形");
});

await check("浇水：答对才生效 —— 落盘、阶段前进、浇水次数 +1", async () => {
    const {host, store, plugin} = await plantAndOpenDetail();
    const word = detailWord(host);
    const card = Object.values(store.data.cards).find((c) => c.word === word);
    assert(card, "应能按词形找到卡：" + word);
    const savesBefore = plugin.saves;

    buttonByText(host, "浇水").click();
    await tick();
    const info = byClass(host, "wf-info")[0];
    const right = byClass(info, "wf-quiz-opt").find((b) => b._text === srs.senseOf(card));
    assert(right, "选项里应有正确释义：" + srs.senseOf(card));
    right.click();
    await tick();

    const after = store.data.cards[card.id];
    eq(after.stage, "幼苗", "发芽 → 幼苗");
    eq(after.leafTier, "sparse", "零叶 → 稀疏");
    eq(after.srs.reps, 1, "记一次成功复习");
    eq(after.srs.last, T0, "记录今天");
    eq(store.data.ledger.water, 1, "浇水次数跨词累计");
    eq(plugin.saves, savesBefore + 1, "应落盘一次");
    assert(textOf(byClass(host, "wf-info")[0]).includes("答对了"), "应给出答对的反馈");
});

await check("浇水：答错掉叶、不升级、明天再来", async () => {
    const {host, store} = await plantAndOpenDetail();
    const word = detailWord(host);
    const card = Object.values(store.data.cards).find((c) => c.word === word);
    buttonByText(host, "浇水").click();
    await tick();
    const info = byClass(host, "wf-info")[0];
    const wrong = byClass(info, "wf-quiz-opt").find((b) => b._text !== srs.senseOf(card));
    assert(wrong, "应有干扰项");
    wrong.click();
    await tick();

    const after = store.data.cards[card.id];
    eq(after.stage, "发芽", "没成功过就还是发芽");
    eq(after.leafTier, "zero", "叶量仍为零");
    eq(after.srs.lapses, 1, "记一次答错");
    eq(after.srs.due, "2026-12-11", "明天再来");
    assert(textOf(byClass(host, "wf-info")[0]).includes("没记住"), "应给出答错的反馈");
});

await check("防刷：同一天再浇一次，树不变、不落盘", async () => {
    const {host, store, plugin} = await plantAndOpenDetail();
    const word = detailWord(host);
    const card = Object.values(store.data.cards).find((c) => c.word === word);
    buttonByText(host, "浇水").click();
    await tick();
    byClass(byClass(host, "wf-info")[0], "wf-quiz-opt")
        .find((b) => b._text === srs.senseOf(card)).click();
    await tick();

    const saves = plugin.saves;
    const before = JSON.stringify(store.data.cards[card.id]);
    buttonByText(host, "看看这棵树").click();
    await tick();
    /* 按钮文案应变成「再练一次」，并说明今天已浇过 */
    assert(buttonByText(host, "再练一次"), "当天再进详情应是「再练一次」");
    assert(textOf(byClass(host, "wf-info")[0]).includes("今天已经浇过"), "应说明今天已浇过");
    buttonByText(host, "再练一次").click();
    await tick();
    byClass(byClass(host, "wf-info")[0], "wf-quiz-opt")
        .find((b) => b._text === srs.senseOf(card)).click();
    await tick();

    eq(JSON.stringify(store.data.cards[card.id]), before, "同日重复复习不应改变任何调度状态");
    eq(plugin.saves, saves, "不应再落盘");
    eq(store.data.ledger.water, 1, "浇水次数不应再涨");
    assert(textOf(byClass(host, "wf-info")[0]).includes("今天已经浇过这棵树"), "应说明为什么没变化");
});

await check("浇水：到期那天再浇，树继续长", async () => {
    const first = await plantAndOpenDetail();
    const word = detailWord(first.host);
    const card = Object.values(first.store.data.cards).find((c) => c.word === word);
    buttonByText(first.host, "浇水").click();
    await tick();
    byClass(byClass(first.host, "wf-info")[0], "wf-quiz-opt")
        .find((b) => b._text === srs.senseOf(card)).click();
    await tick();
    const day1 = first.store.data.cards[card.id];

    /* 第二天：新挂一块面板（状态从默认起步），把第一天那份记录搬过来 —— 到期了 */
    const next = await plantAndOpenDetail({today: "2026-12-11", word});
    const card2 = Object.values(next.store.data.cards).find((c) => c.word === word);
    next.store.data.cards[card2.id] = Object.assign({}, card2, {
        srs: day1.srs, stage: day1.stage, leafTier: day1.leafTier,
    });
    next.panel.render();
    await tick();

    const water = buttonByText(next.host, "浇水");
    assert(water, "到期那天按钮应是「浇水」，实际面板：" + textOf(byClass(next.host, "wf-info")[0]));
    water.click();
    await tick();
    byClass(byClass(next.host, "wf-info")[0], "wf-quiz-opt")
        .find((b) => b._text === srs.senseOf(card2)).click();
    await tick();
    eq(next.store.data.cards[card2.id].srs.reps, 2, "第二次成功复习");
    assert(next.store.data.cards[card2.id].srs.s > 1, "S 应增长");
});

await check("浇水：没有释义栏的卡出不了题，不写盘", async () => {
    const {host, store, plugin} = await plantAndOpenDetail();
    const word = detailWord(host);
    const card = Object.values(store.data.cards).find((c) => c.word === word);
    /* 把释义抹掉，模拟「解释栏还没写」的卡 */
    card.text = Object.assign({}, card.text, {sense: [], en: []});
    const saves = plugin.saves;
    buttonByText(host, "浇水").click();
    await tick();
    eq(plugin.saves, saves, "出不了题时不应落盘");
    assert(messages.some((m) => m.type === "error" && m.msg.includes("解释栏")), "应提示去补释义：" + JSON.stringify(messages));
    assert(byClass(host, "wf-quiz").length === 0, "不应出现复习卡");
});

/* ---------- 施肥：填空流程 ---------- */

await check("施肥：详情页有入口，示例词表禁用", async () => {
    const {host} = await mountPanel();
    byClass(host, "wf-hot")[0].click();
    await tick();
    const fert = buttonByText(host, "施肥");
    assert(fert, "详情页应有施肥按钮");
    assert(fert.disabled === true, "示例词表下施肥应禁用");
});

await check("施肥：出填空题，提交前不写盘", async () => {
    const {host, store, plugin} = await plantAndOpenDetail();
    const savesBefore = plugin.saves;
    buttonByText(host, "施肥").click();
    await tick();

    const info = byClass(host, "wf-info")[0];
    assert(textOf(info).includes("攒施肥次数 · 填空"), "应进入填空流程：" + textOf(info));
    assert(byClass(info, "wf-fill-input").length === 1, "应有填空输入框");
    eq(plugin.saves, savesBefore, "出题阶段不应落盘");
    eq(Object.values(store.data.cards).every((c) => !c.srs || !c.srs.reps), true, "提交前不应有复习记录");
});

await check("施肥：填对才生效 —— 落盘、阶段前进、施肥次数 +1", async () => {
    const {host, store, plugin} = await plantAndOpenDetail();
    const word = detailWord(host);
    const card = Object.values(store.data.cards).find((c) => c.word === word);
    const savesBefore = plugin.saves;

    buttonByText(host, "施肥").click();
    await tick();
    const info = byClass(host, "wf-info")[0];
    const q = srs.buildFillQuiz(card, {}, T0);
    const input = byClass(info, "wf-fill-input")[0];
    input.value = q.answer;
    input.dispatch("input");
    buttonByText(info, "提交").click();
    await tick();

    const after = store.data.cards[card.id];
    eq(after.stage, "幼苗", "填对后发芽 → 幼苗");
    eq(after.srs.reps, 1, "记一次成功复习");
    eq(store.data.ledger.fert, 1, "施肥次数跨词累计");
    eq(store.data.ledger.water, 0, "浇水次数不应被算进去");
    eq(plugin.saves, savesBefore + 1, "应落盘一次");
    assert(textOf(byClass(host, "wf-info")[0]).includes("答对了"), "应给出答对反馈");
});

await check("施肥：填错掉叶、不升级、施肥次数不涨", async () => {
    const {host, store, plugin} = await plantAndOpenDetail();
    const word = detailWord(host);
    const card = Object.values(store.data.cards).find((c) => c.word === word);
    const savesBefore = plugin.saves;

    buttonByText(host, "施肥").click();
    await tick();
    const info = byClass(host, "wf-info")[0];
    const q = srs.buildFillQuiz(card, {}, T0);
    const input = byClass(info, "wf-fill-input")[0];
    input.value = "___wrong___";
    input.dispatch("input");
    buttonByText(info, "提交").click();
    await tick();

    const after = store.data.cards[card.id];
    eq(after.stage, "发芽", "填错不升级");
    eq(after.srs.lapses, 1, "记一次答错");
    /* 答错也改变调度（明天再来），算一次有效复习 —— 与浇水答错口径一致 */
    eq(store.data.ledger.fert, 1, "答错也是一次有效施肥，次数照记");
    eq(plugin.saves, savesBefore + 1, "答错也落盘（调度状态变了：明天再来）");
    assert(textOf(byClass(host, "wf-info")[0]).includes("没记住"), "应给出答错反馈");
});

/* ---------- 浇水 / 施肥动画：纯外观，不参与调度 ---------- */

await check("动画：浇水后落水滴、树有反馈，且不改调度", async () => {
    const {host, store, plugin} = await plantAndOpenDetail();
    const word = detailWord(host);
    const card = Object.values(store.data.cards).find((c) => c.word === word);
    const savesBefore = plugin.saves;

    buttonByText(host, "浇水").click();
    await tick();
    const info = byClass(host, "wf-info")[0];
    const right = byClass(info, "wf-quiz-opt").find((b) => b._text === srs.senseOf(card));
    right.click();
    await tick();

    const stage = byClass(host, "wf-stage")[0];
    assert(stage._classes.has("wf-fx--water"), "浇水后应有水滴动画类");
    assert(stage._classes.has("wf-fx--grow"), "答对应有生长动画类");
    assert(byClass(host, "wf-fx-drop").length > 0, "特效层应有水滴");
    const tool = byClass(host, "wf-fx-tool")[0];
    assert(tool, "浇水应出现洒水壶");
    assert(tool.children.some((c) => c.tagName === "svg"), "洒水壶应是 SVG 图形");
    const drop = byClass(host, "wf-fx-drop")[0];
    assert(drop.style.getPropertyValue("--sx"), "水滴应有独立轨迹参数");
    eq(plugin.saves, savesBefore + 1, "动画不应额外落盘");
    eq(store.data.cards[card.id].srs.reps, 1, "动画不应额外改复习记录");
});

await check("动画：答错只晃树不生长；回到详情后特效清走", async () => {
    const {host, store} = await plantAndOpenDetail();
    const word = detailWord(host);
    const card = Object.values(store.data.cards).find((c) => c.word === word);
    buttonByText(host, "浇水").click();
    await tick();
    const info = byClass(host, "wf-info")[0];
    const wrong = byClass(info, "wf-quiz-opt").find((b) => b._text !== srs.senseOf(card));
    assert(wrong, "应有错误选项");
    wrong.click();
    await tick();

    const stage = byClass(host, "wf-stage")[0];
    assert(stage._classes.has("wf-fx--water"), "答错也有浇水特效");
    assert(stage._classes.has("wf-fx--wilt"), "答错应是晃树（wilt），不是生长");
    assert(!stage._classes.has("wf-fx--grow"), "答错不应有生长动画");

    buttonByText(byClass(host, "wf-info")[0], "看看这棵树").click();
    await tick();
    assert(!byClass(host, "wf-stage")[0]._classes.has("wf-fx--water"), "回详情应清掉特效类");
    eq(byClass(host, "wf-fx-drop").length, 0, "回详情应清掉水滴节点");
    eq(byClass(host, "wf-fx-tool").length, 0, "回详情应清掉洒水壶");
});

await check("动画：施肥后飘微粒，特效不改施肥计数", async () => {
    const {host, store, plugin} = await plantAndOpenDetail();
    const word = detailWord(host);
    const card = Object.values(store.data.cards).find((c) => c.word === word);
    const savesBefore = plugin.saves;

    buttonByText(host, "施肥").click();
    await tick();
    const info = byClass(host, "wf-info")[0];
    const q = srs.buildFillQuiz(card, {}, T0);
    const input = byClass(info, "wf-fill-input")[0];
    input.value = q.answer;
    input.dispatch("input");
    buttonByText(info, "提交").click();
    await tick();

    const stage = byClass(host, "wf-stage")[0];
    assert(stage._classes.has("wf-fx--fert"), "施肥后应有养分动画类");
    assert(stage._classes.has("wf-fx--grow"), "答对应有生长动画类");
    assert(byClass(host, "wf-fx-mote").length > 0, "特效层应有微粒");
    const bag = byClass(host, "wf-fx-tool")[0];
    assert(bag && bag.children.some((c) => c.tagName === "svg"), "施肥应出现肥料袋 SVG");
    /* 方案 §9.6：插画只用纯色块，不带描边 / 渐变 / 滤镜 */
    findAll(bag, () => true).forEach((n) => {
        ["stroke", "stroke-width", "filter"].forEach((k) => {
            assert(!(n.attrs && k in n.attrs), "肥料袋图元不应带 " + k);
        });
    });
    assert(byClass(host, "wf-fx-soak").length === 1, "施肥应有养分渗入的落点反馈");
    eq(plugin.saves, savesBefore + 1, "动画不应额外落盘");
    eq(store.data.ledger.fert, 1, "施肥次数仍只记一次");
});

await check("动画：工具是扁平色块（无描边 / 渐变 / 滤镜），粒子轨迹走 transform", async () => {
    const {host, store} = await plantAndOpenDetail();
    const word = detailWord(host);
    const card = Object.values(store.data.cards).find((c) => c.word === word);

    buttonByText(host, "浇水").click();
    await tick();
    const info = byClass(host, "wf-info")[0];
    const right = byClass(info, "wf-quiz-opt").find((b) => b._text === srs.senseOf(card));
    right.click();
    await tick();

    /* 洒水壶：纯色块分层，没有描边 / 渐变 / 滤镜 */
    const tool = byClass(host, "wf-fx-tool")[0];
    assert(tool, "浇水应出现洒水壶");
    const nodes = findAll(tool, () => true);
    nodes.forEach((n) => {
        ["stroke", "stroke-width", "filter"].forEach((k) => {
            assert(!(n.attrs && k in n.attrs), "洒水壶图元不应带 " + k);
        });
    });
    const fills = new Set(nodes.map((n) => n.attrs && n.attrs.fill).filter(Boolean));
    assert(fills.size >= 3, "体积感应靠暗 / 主 / 亮多层色块，实际只有 " + fills.size + " 种 fill");
    /* 插画用固定色板，不跟主题走（方案 §9.6） */
    [...fills].forEach((f) => assert(/^#[0-9a-f]{6}$/i.test(f), "插画 fill 应是固定色板里的纯色，实际 " + f));

    /* 粒子：起点 / 途中 / 终点三个位移点都由 JS 算成像素，动画只动 transform */
    const drop = byClass(host, "wf-fx-drop")[0];
    ["--sx", "--sy", "--mx", "--my", "--ex", "--ey"].forEach((k) => {
        assert(drop.style.getPropertyValue(k), "水滴应带轨迹参数 " + k);
    });
    assert(/px$/.test(drop.style.getPropertyValue("--ex")), "终点位移应是像素值");
    assert(byClass(host, "wf-fx-splash").length === 1, "浇水应有落点水渍");
});

await check("详情：植株与地块分层，动画只动植株", async () => {
    const {host} = await plantAndOpenDetail();
    const svg = byClass(host, "wf-canvas")[0].children[0];
    const treeG = svg.children.find((c) => c.tagName === "g");
    assert(treeG, "详情应画出一棵树");
    const still = byClass(treeG, "wf-tree-still")[0];
    const plant = byClass(treeG, "wf-tree-plant")[0];
    assert(still && plant, "树应拆成「地块层」与「植株层」");
    const kinds = (el) => (el.children || []).map((c) => c.attrs && c.attrs["data-kind"]);
    const stillKinds = kinds(still);
    const plantKinds = kinds(plant);
    assert(stillKinds.includes("soil"), "地块层应含土块");
    assert(stillKinds.includes("shadow"), "地块层应含地面投影");
    assert(plantKinds.length > 0, "植株层应有图元");
    assert(!plantKinds.includes("soil") && !plantKinds.includes("shadow"), "植株层不应含地块图元");
    assert(!stillKinds.includes("leaf") && !stillKinds.includes("trunk"), "地块层不应含树体图元");
});

/* ---------- 回归：详情返回后分页不应错位 ---------- */

await check("回归：进详情不清空页脚，返回后页码不变", async () => {
    const {host, store, panel} = await mountPanel();
    store.data.garden = Object.assign({}, GARDEN);
    panel.render();
    buttonByText(host, "扫描预览").click();
    await tick();
    buttonByText(host, "确认种下").click();
    await tick();

    const metrics = byClass(host, "wf-metrics")[0];
    const foot = byClass(host, "wf-foot")[0];
    const pagerText = () => textOf(byClass(host, "wf-pager")[0]);
    const before = pagerText();
    const metricCount = metrics.children.length;
    assert(metricCount > 0, "林分态应有指标");
    assert(!foot.hidden, "林分态页脚不应隐藏");

    byClass(host, "wf-hot")[0].click();
    await tick();
    /* 关键不变量：详情态页脚脱离布局（不占空白），但内部指标/分页 DOM 不清空；
       返回林分时先恢复 foot.hidden=false 再 renderStand，offsetHeight 不变、页码不变。 */
    assert(metrics.children.length === metricCount, "进详情不应清空指标栏（页脚高度须稳定）");
    assert(foot.hidden === true, "详情态页脚应 hidden（display:none，不留空白占位）");
    assert(host.children[0].classList.contains("wf-detail"), "详情态根节点应有 wf-detail 类让信息卡撑满");

    buttonByText(host, "返回林分").click();
    await tick();
    assert(!foot.hidden, "返回林分后页脚应恢复显示");
    eq(pagerText(), before, "返回林分后页码信息应与进入详情前一致");
});

/* ---------- 回归：布局就绪后按真实高度重绘（首帧不留在几行） ---------- */

await check("回归：面板高度就绪后立即重绘林分铺满", async () => {
    const {host, store, panel} = await mountPanel();
    /* 20 棵树才会排多行 —— 铺满逻辑要求 R>1（几棵幼苗不该被硬拉开） */
    for (let i = 0; i < 20; i++) {
        store.data.cards["id" + i] = emptyCard("w" + i, "d" + i);
    }
    panel.render();

    const root = host.children[0];
    const svgOf = () => byClass(host, "wf-canvas")[0].children[0];
    /* 挂载时 clientHeight=0 → 自然高度（4 行，矮画布） */
    const thinH = +svgOf().attrs.height;
    assert(thinH < 200, "布局未就绪时应是自然高度：" + thinH);

    /* 模拟 dock 布局完成：面板高度变成 900，resize 回调应立刻按真实高度重绘。
       旧行为要等 onLayoutReady 的 await store.load() 才补绘，这里不经过它。 */
    root.clientHeight = 900;
    root.offsetHeight = 900;
    panel.resize();
    await tick();
    const fullH = +svgOf().attrs.height;
    assert(fullH > thinH + 300, "布局就绪后画布应铺满（" + thinH + " → " + fullH + "）");

    /* 同一高度重复 resize 不应重复求解（lastFittedH 去重） */
    const again = svgOf();
    panel.resize();
    await tick();
    assert(svgOf() === again, "高度未变不应重建画布");
});

/* ---------- 回归：园区尺寸固定（翻页/详情往返不重测、不重建画布） ---------- */

await check("回归：园区尺寸固定，翻页只改内容不改画布高度", async () => {
    const {host, store, panel} = await mountPanel();
    for (let i = 0; i < 40; i++) {
        store.data.cards["id" + i] = emptyCard("w" + i, "d" + i);
    }
    const root = host.children[0];
    root.clientHeight = 900;
    root.offsetHeight = 900;
    panel.resize();
    await tick();

    const svgOf = () => byClass(host, "wf-canvas")[0].children[0];
    const h1 = +svgOf().attrs.height;
    assert(h1 > 400, "应先按面板高度铺满，实际 " + h1);

    /* 强制每页 10 棵，制造多页 */
    store.data.settings.pageSize = 10;
    store.data.settings.autoPage = false;
    panel.render();
    await tick();
    const beforeTurn = svgOf();
    const next = buttonByText(host, "›");
    assert(next && !next.disabled, "应有下一页按钮");
    next.click();
    await tick();
    const afterTurn = svgOf();
    assert(+afterTurn.attrs.height === h1, "翻页后画布高度应不变（" + h1 + " → " + afterTurn.attrs.height + "）");
    assert(byClass(host, "wf-page")[0]._text.indexOf("2 /") === 0, "应翻到第 2 页");
});

await check("回归：面板尺寸不变时，详情往返复用同一园区尺寸", async () => {
    const {host, store, panel} = await mountPanel();
    for (let i = 0; i < 20; i++) {
        store.data.cards["id" + i] = emptyCard("w" + i, "d" + i);
    }
    const root = host.children[0];
    root.clientHeight = 900;
    root.offsetHeight = 900;
    panel.resize();
    await tick();

    const svgOf = () => byClass(host, "wf-canvas")[0].children[0];
    const h1 = +svgOf().attrs.height;
    const firstTree = byClass(host, "wf-hot")[0];
    firstTree.click();
    await tick();
    const back = buttonByText(host, "返回");
    assert(back, "详情页应有返回按钮");
    back.click();
    await tick();
    assert(+svgOf().attrs.height === h1, "详情往返后画布高度应不变（" + h1 + " → " + svgOf().attrs.height + "）");
});

await check("回归：窄面板不再把园子钉在 320 宽，园子高度不随宽度变", async () => {
    const {host, store, panel} = await mountPanel();
    for (let i = 0; i < 40; i++) {
        store.data.cards["id" + i] = emptyCard("w" + i, "d" + i);
    }
    const root = host.children[0];
    root.clientHeight = 900;
    root.offsetHeight = 900;
    const stage = byClass(host, "wf-stage")[0];
    stage.clientWidth = 520;
    panel.resize();
    await tick();

    const svgOf = () => byClass(host, "wf-canvas")[0].children[0];
    const h0 = +svgOf().attrs.height;
    assert(+svgOf().attrs.width === 520, "园子宽应等于舞台内宽 520，实际 " + svgOf().attrs.width);

    /* 侧边栏收窄到 260：园子宽跟着舞台缩，高度仍由面板高度决定、不跟着变 */
    stage.clientWidth = 260;
    panel.resize();
    await tick();
    const narrow = svgOf();
    assert(+narrow.attrs.width === 260, "窄面板园子宽应贴合 260（不再钉在 320），实际 " + narrow.attrs.width);
    assert(+narrow.attrs.height === h0, "园子高度不应随宽度变化（" + h0 + " → " + narrow.attrs.height + "）");

    /* 再拉宽：宽度跟到 420，高度依旧不变 */
    stage.clientWidth = 420;
    panel.resize();
    await tick();
    const wide = svgOf();
    assert(+wide.attrs.width === 420, "变宽后园子宽应跟到 420，实际 " + wide.attrs.width);
    assert(+wide.attrs.height === h0, "变宽后园子高度仍应不变（" + h0 + " → " + wide.attrs.height + "）");
});

await check("夜间景色：按时间/指定主题切换夜空背景，白天不受影响", async () => {
    let hour = 12;
    const {host, store, panel} = await mountPanel({ctx: {now: () => new Date(2026, 11, 31, hour, 0)}});
    for (let i = 0; i < 40; i++) {
        store.data.cards["id" + i] = emptyCard("w" + i, "d" + i);
    }
    const root = host.children[0];
    root.clientHeight = 900;
    root.offsetHeight = 900;
    panel.render();

    const stageOf = () => byClass(host, "wf-stage")[0];
    const skyPaths = () => {
        const svg = byClass(host, "wf-canvas")[0].children[0];
        const g = (svg.children || []).find((c) => String(c.attrs && c.attrs.class || "") === "wf-sky");
        return g ? g.children : [];
    };
    assert(!stageOf().classList.contains("wf-night"), "中午 12 点不应是夜间主题");
    const daySkyCount = skyPaths().length;

    hour = 22;
    panel.render();
    assert(stageOf().classList.contains("wf-night"), "22 点应是夜间主题（wf-night）");
    const fills = skyPaths().map((p) => String(p.attrs.fill || ""));
    assert(fills.includes("#0b142e") || fills.includes("#0b142e"), "夜空色带应出现，实际首色 " + fills[0]);
        assert(nightSkyCountCheck(), "夜间天空图元应明显多于白天（星星+月亮）");

    function nightSkyCountCheck() {
        return skyPaths().length > daySkyCount;
    }
    /* 手动设置优先于时间：白天时间强制 night 也生效 */
    hour = 12;
    store.data.settings.timeOfDay = "night";
    panel.render();
    assert(stageOf().classList.contains("wf-night"), "settings.timeOfDay='night' 应强制夜间");

    store.data.settings.timeOfDay = "day";
    panel.render();
    assert(!stageOf().classList.contains("wf-night"), "settings.timeOfDay='day' 应恢复白天");
});

await check("接入必选：确认种下后自动制卡（不等用户点按钮）", async () => {
    resetGarden();
    messages.length = 0;
    const plugin = makePlugin();
    const store = createStore(plugin);
    await store.load();
    store.data.garden = Object.assign({}, GARDEN);
    let boundCalls = 0;
    const flashcard = {
        isOn: () => true,
        ensureBound: async () => {
            boundCalls++;
            return {added: 4};
        },
        useWater: () => ({action: "water", counted: true, leveled: false}),
    };
    const panel = createPanel({store, app: {}, flashcard, today: T0});
    const host = makeEl("div");
    panel.mount(host);
    buttonByText(host, "扫描预览").click();
    await tick();
    buttonByText(host, "确认种下").click();
    await tick();
    eq(boundCalls, 1, "确认种下后应自动制卡一次");
    /* 状态栏说清双轨口径 */
    assert(textOf(host).includes("答题/次数浇水"), "状态栏应显示双轨口径");
});

await check("闪卡模式详情：浇水/施肥双轨进度与两个入口", async () => {
    resetGarden();
    messages.length = 0;
    const plugin = makePlugin();
    const store = createStore(plugin);
    await store.load();
    store.data.garden = Object.assign({}, GARDEN);
    let quizStarted = 0;
    const reviewed = [];
    const flashcard = {
        isOn: () => true,
        ensureBound: async () => ({added: 0}),
        quizWater: (id, right) => ({counted: right, action: right ? "water" : null, reason: "ok", leveled: false, card: store.data.cards[id]}),
        useWater: () => ({action: "water", counted: true, leveled: false, card: store.data.cards[Object.keys(store.data.cards)[0]]}),
        useFert: () => ({action: "fert", counted: true, leveled: false, reason: "ok", card: store.data.cards[Object.keys(store.data.cards)[0]]}),
        reviewCard: async (id) => {
            reviewed.push(id);
            return {ok: true, cardID: "card1", deckID: "deck1"};
        },
        openDeck: () => {
            reviewed.push("deck");
            return true;
        },
    };
    const panel = createPanel({store, app: {}, flashcard, today: T0});
    const host = makeEl("div");
    panel.mount(host);
    buttonByText(host, "扫描预览").click();
    await tick();
    buttonByText(host, "确认种下").click();
    await tick();
    const hot = byClass(host, "wf-hot").find((b) => String(b.attrs["aria-label"] || "").startsWith("analyze"));
    assert(hot, "林分里应有 analyze");
    hot.click();
    await tick();
    const info = textOf(byClass(host, "wf-info")[0]);
    assert(info.includes("浇水 0 / 3"), "详情应显示浇水进度");
    assert(info.includes("解锁施肥"), "浇水未满应提示先解锁施肥");
    assert(!info.includes("今日已浇") && !info.includes("已攒"), "浇水行只显示已浇 / 总数，不堆今日统计");
    /* 按钮一：答题浇水（即使没次数也能答题，答对立刻浇） */
    const quizBtn = buttonByText(host, "答题浇水（今日还可 3 次）");
    assert(quizBtn, "应有答题浇水按钮");
    assert(quizBtn.disabled === false, "答题浇水按钮应可点");
    quizBtn.click();
    await tick();
    assert(byClass(host, "wf-quiz").length > 0, "点答题浇水应进入出题界面");
    /* 出题后返回详情，再测其余按钮 */
    const backBtn = buttonByText(host, "不浇了");
    assert(backBtn, "出题界面应有「不浇了」返回按钮");
    backBtn.click();
    await tick();
    /* 按钮二：次数浇水（没次数时变「复习这张卡」入口） */
    const waterBtn = buttonByText(host, "没水了 · 复习这张卡");
    assert(waterBtn, "没次数时次数浇水按钮应变成「复习这张卡」");
    assert(waterBtn.disabled === false, "没水时按钮应可点（去复习这张卡）");
    const cardId = Object.keys(store.data.cards)[0];
    waterBtn.click();
    await tick();
    eq(reviewed, [cardId], "点它应钉卡复习这棵树对应的闪卡");
    assert(!buttonByText(byClass(host, "wf-info")[0], "复习全部闪卡"), "详情卡片里不应再重复放「复习全部闪卡」");
    assert(buttonByText(byClass(host, "wf-head")[0], "复习全部闪卡"), "整包复习只留顶部头部入口");
    const goBtn = buttonByText(byClass(host, "wf-head")[0], "复习全部闪卡");
    goBtn.click();
    await tick();
    eq(reviewed, [cardId, "deck"], "点顶部的复习全部闪卡应打开卡包复习（不钉卡）");
    /* 施肥按钮：改为消耗次数，浇水未解锁时禁用 */
    const fertBtn = buttonByText(host, "施肥（可施 0 次）");
    assert(fertBtn, "应有施肥按钮（显示施肥次数）");
    assert(fertBtn.disabled === true, "浇水未解锁时施肥按钮应禁用");
});

await check("头部原「同步闪卡」位置放「复习全部闪卡」：林分态直接可点且不跳进详情", async () => {
    const {host, store, panel} = await mountPanel();
    store.data.garden = Object.assign({}, GARDEN);
    panel.render();
    buttonByText(host, "扫描预览").click();
    await tick();
    buttonByText(host, "确认种下").click();
    await tick();

    const scanBtn = buttonByText(host, "扫描预览");
    const headActions = byClass(byClass(host, "wf-head")[0], "wf-actions")[0];
    const headerBtns = headActions.children;
    const idxScan = headerBtns.indexOf(scanBtn);
    const headerGo = buttonByText(headActions, "复习全部闪卡");
    assert(headerGo && headerBtns.indexOf(headerGo) === idxScan + 1, "复习全部闪卡应紧跟在头部扫描预览后面");
    assert(headerGo.hidden === false && !headerGo.disabled, "种下后林分态头部按钮应可见可点");

    headerGo.click();
    await tick();
    const info = byClass(host, "wf-info")[0];
    assert(info.hidden === true, "从林分点头部复习全部闪卡不应打开单词详情");
});

await check("没水了复习这张卡：卡被埋/暂停/搁置或取不到时给出可操作提示", async () => {
    for (const [reason, needle] of [
        ["inactive", "暂停 / 埋藏 / 搁置"],
        ["none", "稍后编辑"],
    ]) {
        resetGarden();
        messages.length = 0;
        const plugin = makePlugin();
        const store = createStore(plugin);
        await store.load();
        store.data.garden = Object.assign({}, GARDEN);
        const flashcard = {
            isOn: () => true,
            ensureBound: async () => ({added: 0}),
            quizWater: () => ({counted: true, action: "water", reason: "ok", leveled: false}),
            useWater: () => ({action: "water", counted: true, leveled: false}),
            useFert: () => ({action: "fert", counted: true, reason: "ok", leveled: false}),
            reviewCard: async () => ({ok: false, reason}),
            openDeck: () => true,
        };
        const panel = createPanel({store, app: {}, flashcard, today: T0});
        const host = makeEl("div");
        panel.mount(host);
        buttonByText(host, "扫描预览").click();
        await tick();
        buttonByText(host, "确认种下").click();
        await tick();
        const hot = byClass(host, "wf-hot").find((b) => String(b.attrs["aria-label"] || "").startsWith("analyze"));
        hot.click();
        await tick();
        buttonByText(host, "没水了 · 复习这张卡").click();
        await tick();
        assert(messages.some((m) => m.type === "info" && m.msg.includes(needle)),
            reason + " 应给出含「" + needle + "」的提示：" + JSON.stringify(messages));
    }
});

await check("掌握度门槛：详情显示调整后的门槛与「更渴」提示", async () => {
    resetGarden();
    const plugin = makePlugin();
    const store = createStore(plugin);
    await store.load();
    store.data.garden = Object.assign({}, GARDEN);
    const flashcard = {
        isOn: () => true,
        ensureBound: async () => ({added: 0}),
        quizWater: () => ({counted: true, action: "water", reason: "ok", leveled: false}),
        useWater: () => ({action: "water", counted: true, leveled: false}),
        useFert: () => ({action: "fert", counted: true, reason: "ok", leveled: false}),
    };
    const panel = createPanel({store, app: {}, flashcard, today: T0});
    const host = makeEl("div");
    panel.mount(host);
    buttonByText(host, "扫描预览").click();
    await tick();
    buttonByText(host, "确认种下").click();
    await tick();
    /* 相当于一次 again：thirst +2，发芽门槛 3 → 5 */
    store.data.cards[Object.keys(store.data.cards)[0]].grow.thirst = 2;
    const hot = byClass(host, "wf-hot").find((b) => String(b.attrs["aria-label"] || "").startsWith("analyze"));
    hot.click();
    await tick();
    const info = textOf(byClass(host, "wf-info")[0]);
    assert(info.includes("浇水 0 / 5"), "应显示掌握度调整后的门槛 5");
    assert(!info.includes("掌握偏弱"), "浇水行不再显示掌握度说明");
    assert(info.includes("浇水满 5 次后解锁施肥"), "施肥解锁提示也用有效门槛");
});

await check("一天可浇多次：详情显示今日额度与上限，按钮按当日可浇次数显示", async () => {
    resetGarden();
    const plugin = makePlugin();
    const store = createStore(plugin);
    await store.load();
    store.data.garden = Object.assign({}, GARDEN);
    const flashcard = {
        isOn: () => true,
        ensureBound: async () => ({added: 0}),
        quizWater: () => ({counted: true, action: "water", reason: "ok", leveled: false, card: store.data.cards[Object.keys(store.data.cards)[0]]}),
        useWater: () => ({action: "water", counted: true, leveled: false, card: store.data.cards[Object.keys(store.data.cards)[0]]}),
        useFert: () => ({action: "fert", counted: true, reason: "ok", leveled: false, card: store.data.cards[Object.keys(store.data.cards)[0]]}),
    };
    const panel = createPanel({store, app: {}, flashcard, today: T0});
    const host = makeEl("div");
    panel.mount(host);
    buttonByText(host, "扫描预览").click();
    await tick();
    buttonByText(host, "确认种下").click();
    await tick();
    const id = Object.keys(store.data.cards)[0];
    Object.assign(store.data.cards[id].grow, {bank: 5, bankDay: T0, bankToday: 2, waterDay: T0, waterToday: 1, fertBank: 2});
    const hot = byClass(host, "wf-hot").find((b) => String(b.attrs["aria-label"] || "").startsWith("analyze"));
    hot.click();
    await tick();
    const info = textOf(byClass(host, "wf-info")[0]);
    assert(!info.includes("今日已浇") && !info.includes("已攒"), "浇水行不显示今日统计");
    assert(!info.includes("最多囤") && !info.includes("已浇满") && !info.includes("每天最多"), "不应出现上限表述");
    assert(buttonByText(host, "次数浇水（可浇 5 次）"), "按钮按库存显示可浇次数");
    /* 同日已浇很多次也不挡：次数浇水按钮仍可用，次数只看库存 */
    store.data.cards[id].grow.waterToday = 8;
    panel.render();
    assert(buttonByText(host, "次数浇水（可浇 5 次）"), "当日已浇 8 次仍可浇，按钮不禁用");
    assert(buttonByText(host, "次数浇水（可浇 5 次）").disabled !== true, "无每日上限，按钮应可用");
});

await check("距下一阶段：林分悬停与单树详情直接显示还需浇水次数", async () => {
    resetGarden();
    const plugin = makePlugin();
    const store = createStore(plugin);
    await store.load();
    store.data.garden = Object.assign({}, GARDEN);
    const flashcard = {
        isOn: () => true,
        ensureBound: async () => ({added: 0}),
        quizWater: () => ({counted: true, action: "water", reason: "ok", leveled: false}),
        useWater: () => ({action: "water", counted: true, leveled: false}),
        useFert: () => ({action: "fert", counted: true, reason: "ok", leveled: false}),
    };
    const panel = createPanel({store, app: {}, flashcard, today: T0});
    const host = makeEl("div");
    panel.mount(host);
    buttonByText(host, "扫描预览").click();
    await tick();
    buttonByText(host, "确认种下").click();
    await tick();
    const id = Object.keys(store.data.cards)[0];
    const hot = byClass(host, "wf-hot").find((b) => String(b.attrs["aria-label"] || "").startsWith("analyze"));
    assert(hot, "林分里应有 analyze");
    hot.dispatch("mouseenter");
    assert(textOf(byClass(host, "wf-tip")[0]).includes("还需浇水 3 次"), "悬停应显示还需浇水 3 次");
    hot.click();
    await tick();
    const rowOf = (key) => byClass(host, "wf-row").find((r) => r.children[0] && r.children[0]._text === key);
    assert(rowOf("距下一阶段"), "详情应有「距下一阶段」行");
    assert(textOf(rowOf("距下一阶段")).includes("还需浇水 3 次，浇满后再施肥 1 次"), "详情应显示浇水与施肥差值");
    /* 掌握度变渴：门槛 3 → 5，差值跟着变 */
    store.data.cards[id].grow.thirst = 2;
    panel.render();
    assert(textOf(rowOf("距下一阶段")).includes("还需浇水 5 次"), "有效门槛变化后差值应跟着变");
    /* 浇水已满，只差施肥 */
    Object.assign(store.data.cards[id].grow, {thirst: 0, water: 3, fert: 0});
    panel.render();
    assert(textOf(rowOf("距下一阶段")).includes("浇水已满，还需施肥 1 次"), "浇水满后应只提示施肥");
    /* 成材封顶 */
    store.data.cards[id].grow.stage = 4;
    panel.render();
    assert(textOf(rowOf("距下一阶段")).includes("已封顶"), "成材后应显示封顶");
});

await check("动画播完才回调重绘：先看到施肥/浇水，再看到长成下一阶段", async () => {
    resetGarden();
    const plugin = makePlugin();
    const store = createStore(plugin);
    await store.load();
    store.data.garden = Object.assign({}, GARDEN);
    const flashcard = {
        isOn: () => true,
        ensureBound: async () => ({added: 0}),
        quizWater: () => ({counted: true, action: "water", reason: "ok", leveled: false}),
        useWater: () => ({action: "water", counted: true, leveled: false}),
        useFert: () => ({action: "fert", counted: true, reason: "ok", leveled: false}),
    };
    const panel = createPanel({store, app: {}, flashcard, today: T0});
    const host = makeEl("div");
    panel.mount(host);
    await tick();

    const timers = [];
    const orig = globalThis.setTimeout;
    globalThis.setTimeout = (fn, ms) => {
        timers.push({fn, ms});
        return 0;
    };
    let done = 0;
    try {
        eq(panel.flashFx("fert", {onDone: () => { done++; }}), true, "返回已播动画");
        eq(done, 0, "动画进行中不能重绘（否则形态先变、动画被 clearFx 抹掉）");
        const last = timers[timers.length - 1];
        assert(last && last.ms >= 1500, "回调安排在落点养分渗入之后");
        last.fn();
        eq(done, 1, "动画结束后才触发重绘");
        eq(byClass(host, "wf-fx-mote").length, 0, "重绘前会清掉粒子");
    } finally {
        globalThis.setTimeout = orig;
    }
});

await check("详情：没水时写明强化复习只送浇水次数，另给填空题按钮攒施肥次数", async () => {
    resetGarden();
    const plugin = makePlugin();
    const store = createStore(plugin);
    await store.load();
    store.data.garden = Object.assign({}, GARDEN);
    const flashcard = {
        isOn: () => true,
        ensureBound: async () => ({added: 0}),
        quizWater: () => ({counted: true, action: "water", reason: "ok", leveled: false}),
        useWater: () => ({action: "water", counted: true, leveled: false}),
        useFert: () => ({action: "fert", counted: true, reason: "ok", leveled: false}),
        reviewCard: async () => ({ok: true}),
    };
    const panel = createPanel({store, app: {}, flashcard, today: T0});
    const host = makeEl("div");
    panel.mount(host);
    await tick();
    buttonByText(host, "扫描预览").click();
    await tick();
    buttonByText(host, "确认种下").click();
    await tick();
    const hot = byClass(host, "wf-hot").find((b) => String(b.attrs["aria-label"] || "").startsWith("analyze"));
    assert(hot, "林分里应有 analyze");
    hot.click();
    await tick();
    assert(buttonByText(host, "没水了 · 复习这张卡（送浇水次数）"), "按钮文案写明只送浇水次数");
    const note = byClass(host, "wf-actions-note")[0];
    assert(note && textOf(note).includes("强化复习"), "界面写明强化复习");
    assert(textOf(note).includes("每次评分送 1 次浇水次数") && !textOf(note).includes("同时送"),
        "界面写明强化复习只送浇水次数");
    assert(buttonByText(host, "填空题 · 攒施肥次数（今日还可 3 次）"), "应提供填空题攒施肥次数的按钮");
});

await check("林分视图：全部 / 可浇水 / 可施肥筛选，不打角标", async () => {
    const {host, store, panel} = await mountPanel();
    store.data.garden = Object.assign({}, GARDEN);
    panel.render();
    buttonByText(host, "扫描预览").click();
    await tick();
    buttonByText(host, "确认种下").click();
    await tick();
    const list = Object.values(store.data.cards);
    eq(list.length, 3, "种下 3 棵树");
    const byWord = (w) => list.find((c) => c.word === w);
    /* analyze 攒了 3 次浇水次数；analysis 浇满门槛、攒了 2 次施肥次数；figure out 没有次数 */
    byWord("analyze").grow.bank = 3;
    byWord("analysis").grow.water = 3;
    byWord("analysis").grow.fertBank = 2;
    panel.render();

    eq(byClass(host, "wf-care-mark").length, 0, "林分不打角标，保持整体美观");
    const chips = byClass(host, "wf-care-chip");
    assert(chips.some((c) => c._text === "全部 3"), "有「全部」按钮显示全量棵数");
    assert(chips.some((c) => c._text === "可浇水 1"), "计数显示可浇水 1 棵");
    assert(chips.some((c) => c._text === "可施肥 1"), "计数显示可施肥 1 棵");
    assert(chips.find((c) => c._text === "全部 3")._classes.has("wf-care-chip--on"), "默认全量林分，「全部」高亮");

    /* 悬停提示补上可浇水 / 可施肥次数 */
    const hotAnalyze = byClass(host, "wf-hot").find((b) => String(b.attrs["aria-label"] || "").startsWith("analyze"));
    hotAnalyze.dispatch("mouseenter");
    assert(textOf(byClass(host, "wf-tip")[0]).includes("可浇水 3 次"), "悬停提示写明可浇水次数");

    /* 一键筛选：只看可浇水 → 点「全部」返回全量 */
    chips.find((c) => c._text === "可浇水 1").click();
    const filtered = byClass(host, "wf-hot");
    eq(filtered.length, 1, "筛选后林分只画可浇水的 1 棵");
    assert(String(filtered[0].attrs["aria-label"] || "").startsWith("analyze"), "筛出的正是 analyze");
    assert(byClass(host, "wf-care-chip").find((c) => c._text === "可浇水 1")._classes.has("wf-care-chip--on"),
        "当前筛选按钮高亮");
    byClass(host, "wf-care-chip").find((c) => c._text === "全部 3").click();
    eq(byClass(host, "wf-hot").length, 3, "点「全部」返回全量林分");
    assert(byClass(host, "wf-care-chip").find((c) => c._text === "全部 3")._classes.has("wf-care-chip--on"),
        "返回后「全部」恢复高亮");

    /* 可施肥筛选后再点同一按钮也能返回全量 */
    byClass(host, "wf-care-chip").find((c) => c._text === "可施肥 1").click();
    eq(byClass(host, "wf-hot").length, 1, "只看可施肥的 1 棵");
    assert(String(byClass(host, "wf-hot")[0].attrs["aria-label"] || "").startsWith("analysis"), "筛出 analysis");
    byClass(host, "wf-care-chip").find((c) => c._text === "可施肥 1").click();
    eq(byClass(host, "wf-hot").length, 3, "再点一次返回全量");
});

/* ------------------------------------------------------------------ */

await check("详情：浇水已满时点两个浇水按钮都提示去施肥，不消耗次数、不播动画", async () => {
    resetGarden();
    messages.length = 0;
    const plugin = makePlugin();
    const store = createStore(plugin);
    await store.load();
    store.data.garden = Object.assign({}, GARDEN);
    let waterCalls = 0;
    let quizCalls = 0;
    const flashcard = {
        isOn: () => true,
        ensureBound: async () => ({added: 0}),
        quizWater: () => { quizCalls++; return {counted: true, action: "water", reason: "ok"}; },
        useWater: () => { waterCalls++; return {counted: false, action: null, reason: "water-full"}; },
        useFert: () => ({counted: true, action: "fert", reason: "ok"}),
        reviewCard: async () => ({ok: true}),
    };
    const panel = createPanel({store, app: {}, flashcard, today: T0});
    const host = makeEl("div");
    panel.mount(host);
    await tick();
    buttonByText(host, "扫描预览").click();
    await tick();
    buttonByText(host, "确认种下").click();
    await tick();
    const hot = byClass(host, "wf-hot").find((b) => String(b.attrs["aria-label"] || "").startsWith("analyze"));
    hot.click();
    await tick();
    const c = store.data.cards[D1];
    c.grow.water = 3;   // 发芽门槛 3，浇水已满
    c.grow.bank = 4;
    c.grow.fertBank = 2;
    panel.render();

    messages.length = 0;
    buttonByText(host, "答题浇水").click();
    assert(messages.some((m) => m.msg.includes("水已经浇满") && m.msg.includes("施肥")
        && m.msg.includes("幼苗") && m.msg.includes("不消耗浇水次数")),
        "答题浇水给出去施肥的提示：" + JSON.stringify(messages));
    eq(quizCalls, 0, "不进入答题、不调用 quizWater");

    messages.length = 0;
    buttonByText(host, "次数浇水").click();
    assert(messages.some((m) => m.msg.includes("水已经浇满") && m.msg.includes("点「施肥」")),
        "次数浇水给出去施肥的提示：" + JSON.stringify(messages));
    eq(waterCalls, 1, "交由 sync 的 water-full 守卫拦截，不扣次数、不播动画");
    eq(c.grow.bank, 4, "浇水次数未消耗");

    /* 没有施肥次数时，提示引导去答单词填空题攒施肥次数 */
    c.grow.fertBank = 0;
    panel.render();
    messages.length = 0;
    buttonByText(host, "次数浇水").click();
    assert(messages.some((m) => m.msg.includes("先答对单词填空题攒施肥次数")),
        "无施肥次数时提示先答填空题：" + JSON.stringify(messages));
    eq(waterCalls, 2, "仍然不消耗浇水次数");
    eq(c.grow.bank, 4, "浇水次数仍未消耗");
});

await check("详情：浇水已满且没次数时，点「没水了 · 复习这张卡」仍能进入强化复习", async () => {
    resetGarden();
    messages.length = 0;
    const plugin = makePlugin();
    const store = createStore(plugin);
    await store.load();
    store.data.garden = Object.assign({}, GARDEN);
    let reviewCalls = 0;
    const flashcard = {
        isOn: () => true,
        ensureBound: async () => ({added: 0}),
        quizWater: () => ({counted: false, reason: "water-full"}),
        quizFert: () => ({counted: false, reason: "wrong"}),
        useWater: () => ({counted: false, reason: "water-full"}),
        useFert: () => ({counted: false, reason: "empty"}),
        reviewCard: async () => { reviewCalls++; return {ok: true}; },
    };
    const panel = createPanel({store, app: {}, flashcard, today: T0});
    const host = makeEl("div");
    panel.mount(host);
    await tick();
    buttonByText(host, "扫描预览").click();
    await tick();
    buttonByText(host, "确认种下").click();
    await tick();
    const hot = byClass(host, "wf-hot").find((b) => String(b.attrs["aria-label"] || "").startsWith("analyze"));
    hot.click();
    await tick();
    const c = store.data.cards[D1];
    c.grow.water = 3;   // 浇水已满
    c.grow.bank = 0;    // 没有浇水次数
    panel.render();
    await tick();
    messages.length = 0;
    buttonByText(host, "没水了 · 复习这张卡").click();
    await tick();
    eq(reviewCalls, 1, "水满时仍可进入强化复习");
    eq(messages.length, 0, "不再弹出「去施肥」把入口拦下");
});

await check("详情：填空题答对攒施肥次数，每天最多 3 次、答错不占名额", async () => {
    resetGarden();
    const plugin = makePlugin();
    const store = createStore(plugin);
    await store.load();
    store.data.garden = Object.assign({}, GARDEN);
    const flashcard = {
        isOn: () => true,
        ensureBound: async () => ({added: 0}),
        quizWater: () => ({counted: false, reason: "water-full"}),
        quizFert: (id, right) => {
            const c = store.data.cards[id];
            const g = c.grow;
            const earned = g.fertEarnDay === T0 ? (g.fertEarnToday | 0) : 0;
            if (!right) {
                return {counted: false, reason: "wrong", card: c};
            }
            if (earned >= 3) {
                return {counted: false, reason: "today", card: c};
            }
            g.fertBank = (g.fertBank | 0) + 1;
            g.fertEarnDay = T0;
            g.fertEarnToday = earned + 1;
            return {counted: true, reason: "ok", card: c};
        },
        useWater: () => ({counted: false, reason: "water-full"}),
        useFert: () => ({counted: false, reason: "empty"}),
        reviewCard: async () => ({ok: true}),
    };
    const panel = createPanel({store, app: {}, flashcard, today: T0});
    const host = makeEl("div");
    panel.mount(host);
    await tick();
    buttonByText(host, "扫描预览").click();
    await tick();
    buttonByText(host, "确认种下").click();
    await tick();
    const hot = byClass(host, "wf-hot").find((b) => String(b.attrs["aria-label"] || "").startsWith("analyze"));
    hot.click();
    await tick();
    const card = store.data.cards[D1];
    const q = srs.buildFillQuiz(card, {}, T0);
    assert(q.ok, "测试词应能出填空题");

    const fillOnce = async (answer) => {
        buttonByText(host, "填空题 · 攒施肥次数").click();
        await tick();
        const info = byClass(host, "wf-info")[0];
        const input = byClass(info, "wf-fill-input")[0];
        input.value = answer;
        input.dispatch("input");
        buttonByText(info, "提交").click();
        await tick();
        return byClass(host, "wf-info")[0];
    };
    const backToDetail = async () => {
        buttonByText(host, "看看这棵树").click();
        await tick();
    };

    /* 答错一次：不攒、不占名额 */
    let info = await fillOnce("definitely-wrong");
    assert(textOf(info).includes("不攒施肥次数"), "答错提示不攒次数");
    eq(card.grow.fertBank, 0, "答错不攒施肥次数");
    await backToDetail();

    for (let i = 0; i < 3; i++) {
        info = await fillOnce(q.answer);
        assert(textOf(info).includes("攒了 1 次施肥次数"), "答对提示攒了施肥次数：" + textOf(info));
        await backToDetail();
    }
    eq(card.grow.fertBank, 3, "答对 3 次攒满今日上限");
    eq(card.grow.fertEarnToday, 3, "今日计数为 3");
    eq(card.grow.fert, 0, "只攒次数，不直接施肥");
    assert(buttonByText(host, "填空题 · 攒施肥次数（今日还可 0 次）").disabled, "今日上限后按钮禁用");
});

console.log("面板种下与浇水流程：" + pass + " 项通过，" + fails.length + " 项失败");
if (fails.length) {
    fails.forEach((f) => console.error("  ✗ " + f));
    process.exit(1);
}
