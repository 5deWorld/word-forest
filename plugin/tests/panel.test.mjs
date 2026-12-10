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

const mountPanel = async (opt) => {
    resetGarden();
    messages.length = 0;
    const plugin = makePlugin();
    const store = createStore(plugin);
    await store.load();
    const panel = createPanel({store, app: {}, today: (opt && opt.today) || T0});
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

/*
 * 回归：详情页曾用 core.viewDetail 的固定画布（560×600，树摆在 y=520）。
 * 刚种下的幼苗只有二十几个单位高，缩放后缩在画布最下面一条，面板一压缩就整片空白。
 * 现在按树的实际包围盒排版 —— 幼苗和成树都必须完整落在画布里。
 */
const core = require(join(pluginDir, "src", "core.js"));
const {cardToParams} = require(join(pluginDir, "src", "cards.js"));

/** 进详情后把画布与树的落位量出来。 */
const measureDetail = async (stageName) => {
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
        panel.render();
    }

    const svg = byClass(host, "wf-canvas")[0].children[0];
    const g = svg.children.find((c) => c.tagName === "g");
    const m = /translate\(([-\d.]+),([-\d.]+)\) scale\(([-\d.]+)\)/.exec(g.attrs.transform);
    const t = core.generateTree(Object.assign(cardToParams(card), {lod: "detail", withSoil: true}));
    const b = t.bounds;
    const x = +m[1], y = +m[2], s = +m[3];
    return {
        W: +svg.attrs.width, H: +svg.attrs.height, scale: s, word,
        top: y + b.minY * s, bottom: y + b.maxY * s,
        left: x + b.minX * s, right: x + b.maxX * s,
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

/* ------------------------------------------------------------------ */

console.log("面板种下与浇水流程：" + pass + " 项通过，" + fails.length + " 项失败");
if (fails.length) {
    fails.forEach((f) => console.error("  ✗ " + f));
    process.exit(1);
}
