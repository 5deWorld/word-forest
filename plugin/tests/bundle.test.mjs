/**
 * 打包产物（index.js）的冒烟测试。
 *
 * 思源加载插件的方式是：把 index.js 包进
 *   (function (require, module, exports) { ...index.js... })
 * 里 eval，其中 require 只认 "siyuan"（返回插件 API），相对 require 不可用。
 * 这里照着做一遍，确认：
 *   · 拼接出来的文件语法正确、模块注册表能解析全部模块；
 *   · 导出的是一个继承自 Plugin 的类；
 *   · onload / onLayoutReady / onunload 能跑通，状态存储读到的是默认值。
 *
 * 运行：node tests/bundle.test.mjs
 */
import {readFileSync} from "node:fs";
import {dirname, join} from "node:path";
import {fileURLToPath} from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const pluginDir = join(here, "..");
const code = readFileSync(join(pluginDir, "index.js"), "utf8");

let pass = 0;
const fails = [];
/* 异步用例排队串行：它们共用同一个 fetchHandler 桩，并发会互相覆盖导致假失败。 */
let chain = Promise.resolve();
const check = (name, fn) => {
    const run = () => {
        let r;
        try {
            r = fn();
        } catch (e) {
            fails.push(name + " —— " + e.message);
            return Promise.resolve();
        }
        if (r && typeof r.then === "function") {
            return r.then(() => { pass++; }, (e) => fails.push(name + " —— " + e.message));
        }
        pass++;
        return Promise.resolve();
    };
    if (fn.constructor && fn.constructor.name === "AsyncFunction") {
        chain = chain.then(run);
    } else {
        run();
    }
};
const assert = (cond, msg) => {
    if (!cond) {
        throw new Error(msg);
    }
};

/* ---------- 假的思源环境 ---------- */
const calls = {addDock: [], showMessage: [], openTab: [], fetch: []};

class FakePlugin {
    constructor(options) {
        Object.assign(this, options);
        this.docks = {};
        this.saved = {};
    }
    addDock(options) {
        calls.addDock.push(options);
        this.docks[options.type] = options;
        return options;
    }
    async loadData(name) {
        return this.saved[name] ?? null;
    }
    async saveData(name, data) {
        this.saved[name] = data;
    }
}

/* 用可变处理器：api.js 在模块加载时就解构了 fetchSyncPost，事后替换对象属性不生效。 */
const defaultFetchHandler = async (url, data) => {
    calls.fetch.push({url, data});
    return {code: 0, data: {}};
};
let fetchHandler = defaultFetchHandler;

const siyuanStub = {
    Plugin: FakePlugin,
    Dialog: class {
        constructor(options) {
            this.options = options;
            this.element = {querySelector: () => null, appendChild() {}};
        }
        destroy() {}
    },
    showMessage: (msg, timeout, type) => calls.showMessage.push({msg, timeout, type}),
    openTab: (options) => calls.openTab.push(options),
    fetchSyncPost: (url, data) => fetchHandler(url, data),
    setFetchHandler: (fn) => { fetchHandler = fn; },
};

const requireStub = (id) => {
    if (id === "siyuan") {
        return siyuanStub;
    }
    throw new Error("插件不应依赖外部模块：" + id);
};

/* ---------- 按思源的方式执行 ---------- */
const loadBundle = () => {
    const mod = {exports: {}};
    // eslint-disable-next-line no-new-func
    new Function("require", "module", "exports", code)(requireStub, mod, mod.exports);
    return mod.exports;
};

check("index.js 语法正确、模块注册表能解析全部模块", () => {
    const cls = loadBundle();
    assert(typeof cls === "function", "导出不是函数");
});

check("导出的是继承自 Plugin 的类", () => {
    const cls = loadBundle();
    assert(cls.prototype instanceof FakePlugin, "插件类没有继承 Plugin");
});

check("插件不依赖思源以外的外部模块", () => {
    /* requireStub 对任何非 "siyuan" 的 id 都会抛错，能跑通即说明没有外部依赖 */
    loadBundle();
});

check("onload 注册侧栏面板", () => {
    const cls = loadBundle();
    const plugin = new cls({app: {}, name: "word-forest", displayName: "词林", i18n: {}});
    plugin.onload();
    assert(calls.addDock.length === 1, "应注册 1 个 dock，实际 " + calls.addDock.length);
    const dock = calls.addDock[0];
    assert(dock.type === "word-forest", "dock type 不对：" + dock.type);
    assert(typeof dock.init === "function" && typeof dock.destroy === "function", "dock 缺少 init / destroy");
    assert(dock.config && dock.config.title === "词林", "dock 标题不对");
    assert(typeof dock.config.icon === "string" && dock.config.icon.includes("<svg"), "dock 图标应是内联 SVG");
    assert(plugin.panel === null, "面板未挂载前应为 null");
});

check("onLayoutReady 读入数据（首次运行为默认值）", async () => {
    const cls = loadBundle();
    const plugin = new cls({app: {}, name: "word-forest", displayName: "词林", i18n: {}});
    plugin.onload();
    return plugin.onLayoutReady().then(() => {
        const d = plugin.store.data;
        assert(d.version === 5, "版本号不对（v5 起带每日多次浇水计数）");
        assert(d.garden === null, "首次运行 garden 应为 null");
        assert(typeof d.cards === "object" && Object.keys(d.cards).length === 0, "首次运行不应有词卡");
        assert(d.settings && d.settings.autoPage === true, "默认设置不对");
        assert(d.flashcard && d.flashcard.mode === "flashcard" && d.flashcard.deckName === "词林", "闪卡默认配置不对（接入必选）");
        assert(d.ledger && typeof d.ledger.lastLedgerDay === "object", "账本去重表缺失");
    });
});

check("onunload 幂等（面板没挂载也不报错）", () => {
    const cls = loadBundle();
    const plugin = new cls({app: {}, name: "word-forest", displayName: "词林", i18n: {}});
    plugin.onload();
    plugin.onunload();
    plugin.onunload();
});

check("onload 订阅新增文档，onunload 退订", () => {
    const cls = loadBundle();
    const on = [], off = [];
    const eventBus = {
        on(type) { on.push(type); },
        off(type) { off.push(type); },
    };
    const plugin = new cls({app: {}, name: "word-forest", displayName: "词林", i18n: {}, eventBus});
    plugin.onload();
    assert(plugin.watcher, "应创建新增文档监听器");
    assert(on.includes("ws-main"), "应订阅 ws-main，实际：" + on.join(","));
    plugin.onunload();
    assert(off.includes("ws-main"), "卸载应退订 ws-main");
    assert(plugin.watcher === null, "卸载后监听器应清空");
});

check("找不到模块时给出可读的错误", () => {
    const mod = {exports: {}};
    const broken = code.replace('__require("./main.js")', '__require("./nope.js")');
    let msg = "";
    try {
        // eslint-disable-next-line no-new-func
        new Function("require", "module", "exports", broken)(requireStub, mod, mod.exports);
    } catch (e) {
        msg = e.message;
    }
    assert(msg.includes("模块未找到"), "错误信息应说明模块未找到，实际：" + msg);
});

check("updateCards：平时原样返回；钉卡时把目标卡顶到队首并按需武装自测", async () => {
    const cls = loadBundle();
    const plugin = new cls({app: {}, name: "word-forest", displayName: "词林", i18n: {}});
    plugin.onload();

    const data = {
        cards: [{cardID: "c2", blockID: "b2", state: 2}],
        unreviewedCount: 1, unreviewedNewCardCount: 0, unreviewedOldCardCount: 1,
    };
    assert(await plugin.updateCards(data) === data, "没有钉卡时应原样返回");
    assert(data.cards.length === 1, "没有钉卡时不动队列");

    const armed = [];
    let pin = {
        cardID: "c1", blockID: "b1", deckID: "deck1",
        card: {cardID: "c1", blockID: "b1", state: 0, nextDues: {}},
        expiresAt: Date.now() + 10000,
    };
    plugin.sync = {
        takePin: () => {
            const p = pin;
            pin = null;
            return p;
        },
        armSelfTest: (id) => {
            armed.push(id);
            return true;
        },
    };

    const out = await plugin.updateCards(data);
    assert(out === data, "应原地改并返回同一个对象");
    assert(data.cards[0].cardID === "c1", "注入的卡应在队首，实际 " + data.cards[0].cardID);
    assert(armed.length === 1 && armed[0] === "c1", "没到期应武装自测拦截（不写回闪卡）");

    const again = await plugin.updateCards(data);
    assert(again.cards.length === 2, "钉卡是一次性的，第二次不再动队列");

    plugin.onunload();
});

check("钉卡真的能打开原生复习页签：openTab 来自 siyuan 且带 app（updateCards 钩子靠它）", async () => {
    const cls = loadBundle();
    const app = {plugins: []};
    const plugin = new cls({app, name: "word-forest", displayName: "词林", i18n: {}});
    plugin.onload();
    const ID = "20261201000001-aaaaaaa";
    const now = Date.now();
    const iso = (ms) => new Date(ms).toISOString();
    const original = fetchHandler;
    siyuanStub.setFetchHandler(async (url, data) => {
        calls.fetch.push({url, data});
        if (url === "/api/riff/getRiffDecks") {
            return {code: 0, data: [{id: "deck1", name: "词林"}]};
        }
        if (url === "/api/riff/getRiffCards") {
            return {code: 0, data: {
                blocks: [{id: ID, riffCardID: "card1", riffCard: {
                    due: iso(now + 86400000), reps: 1, lapses: 0, state: 2, lastReview: iso(now - 86400000),
                }}],
                total: 1, pageCount: 1,
            }};
        }
        if (url === "/api/riff/addRiffCards") {
            return {code: 0, data: {id: "deck1", name: "词林", size: 1}};
        }
        return {code: 0, data: {}};
    });
    try {
        await plugin.onLayoutReady();
        plugin.store.data.cards[ID] = {id: ID, word: "analyze", grow: null, fc: null};
        const before = calls.openTab.length;
        const r = await plugin.sync.reviewCard(ID);
        assert(r.ok, "reviewCard 应成功，实际：" + JSON.stringify(r));
        assert(calls.openTab.length === before + 1, "应真的调用 openTab 打开复习页签");
        const opts = calls.openTab[before];
        assert(opts.app === app, "openTab 必须带 app —— 卡包页签靠 options.app.plugins 调 updateCards");
        assert(opts.card && opts.card.type === "all" && opts.card.id === "deck1", "应按词林卡包打开");
        assert(typeof opts.afterOpen === "function", "应带刷新已有页签的回调");
        assert(plugin.sync.takePin().cardID === "card1", "应留下钉卡");
    } finally {
        siyuanStub.setFetchHandler(original);
        plugin.onunload();
    }
});

check("3.9.0 V2：订阅评分事件 + 用强化会话直接打开这一张卡（不受每日排期额度）", async () => {
    const cls = loadBundle();
    const on = [];
    const off = [];
    const listeners = {};
    const eventBus = {
        on(type, fn) { on.push(type); (listeners[type] = listeners[type] || []).push(fn); },
        off(type, fn) { off.push(type); listeners[type] = (listeners[type] || []).filter((f) => f !== fn); },
    };
    /* 按思源 EventBus 的形状派发：listener 收到 CustomEvent，载荷在 event.detail。 */
    const fire = (type, detail) => (listeners[type] || [])
        .map((fn) => fn({type, detail}));
    const app = {plugins: []};
    const plugin = new cls({app, name: "word-forest", displayName: "词林", i18n: {}, eventBus});
    plugin.onload();
    assert(on.includes("flashcard-review-rating-submitted"), "应订阅 V2 评分事件，实际：" + on.join(","));

    const ID = "20261201000001-aaaaaaa";
    const now = Date.now();
    const iso = (ms) => new Date(ms).toISOString();
    const original = fetchHandler;
    siyuanStub.setFetchHandler(async (url, data) => {
        calls.fetch.push({url, data});
        if (url === "/api/flashcard/getMigrationStatus") {
            return {code: 0, data: {state: "Active"}};
        }
        /* V2 预检：这张卡正常可复习，别让强化会话因空结果被拦下。 */
        if (url === "/api/flashcard/queryCards") {
            return {code: 0, data: {cards: [{card: {id: "card1"}}]}};
        }
        if (url === "/api/riff/getRiffDecks") {
            return {code: 0, data: [{id: "deck1", name: "词林"}]};
        }
        if (url === "/api/riff/getRiffCards") {
            return {code: 0, data: {
                blocks: [{id: ID, riffCardID: "card1", riffCard: {
                    due: iso(now + 86400000), reps: 1, lapses: 0, state: 2, lastReview: iso(now - 86400000),
                }}],
                total: 1, pageCount: 1,
            }};
        }
        if (url === "/api/riff/addRiffCards") {
            return {code: 0, data: {id: "deck1", name: "词林", size: 1}};
        }
        return {code: 0, data: {}};
    });
    try {
        await plugin.onLayoutReady();
        plugin.store.data.cards[ID] = {id: ID, word: "analyze", grow: null, fc: null};
        const before = calls.openTab.length;
        const r = await plugin.sync.reviewCard(ID);
        assert(r.ok && r.mode === "reinforcement", "应走强化会话，实际：" + JSON.stringify(r));
        const opts = calls.openTab[before];
        assert(opts.app === app, "openTab 必须带 app");
        assert(opts.card.reviewMode === "reinforcement", "必须是强化模式（跳过每日额度）");
        assert(JSON.stringify(opts.card.cardIDs) === '["card1"]', "只指定这一张卡");
        assert(plugin.sync.takePin() === null, "V2 不该再走 updateCards 钉卡");

        /* V2 评分事件走同一条攒次数链路：cardID 反查到词卡 */
        const ev = await plugin.sync.handleEvent({cardID: "card1", rating: "good", reviewMode: "reinforcement"});
        assert(ev && ev.banked, "V2 评分应攒一次浇水次数");

        /* 关键回归：思源实际派发的是 CustomEvent，载荷在 detail。
           只测「直接调 handleEvent」会漏掉事件总线这一层，之前就是这个坑让评分白做。 */
        const bankBefore = plugin.store.data.cards[ID].grow.bank;
        const fired = fire("flashcard-review-rating-submitted", {
            cardID: "card1", rating: "again", reviewMode: "reinforcement",
        });
        assert(fired.length === 1, "应有一个 V2 评分订阅者");
        const byBus = await fired[0];
        assert(byBus && byBus.banked, "CustomEvent 形状的 V2 评分也应攒次数");
        assert(plugin.store.data.cards[ID].grow.bank > bankBefore, "浇水次数应增加");
        const legacy = fire("click-flashcard-action", {type: "3", card: {blockID: ID}});
        assert(legacy.length === 1, "应保留 3.8.x 事件订阅");
        const legacyResult = await legacy[0];
        assert(legacyResult && typeof legacyResult.banked === "boolean", "3.8.x 形状也应走归一化链路");
    } finally {
        siyuanStub.setFetchHandler(original);
        plugin.onunload();
        assert(off.includes("flashcard-review-rating-submitted"), "卸载应退订 V2 事件");
    }
});

/* ---------- 汇总（等排队的异步用例跑完） ---------- */
await chain;
console.log("打包产物：" + pass + " 项通过，" + fails.length + " 项失败");
if (fails.length) {
    fails.forEach((f) => console.error("  ✗ " + f));
    process.exit(1);
}
