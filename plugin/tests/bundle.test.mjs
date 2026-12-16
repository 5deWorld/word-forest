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
const pending = [];
const check = (name, fn) => {
    try {
        const r = fn();
        if (r && typeof r.then === "function") {
            /* 异步用例：先占位，等它跑完再记账 */
            const slot = {name, done: false};
            pending.push(r.then(() => {
                pass++;
                slot.done = true;
            }, (e) => {
                fails.push(name + " —— " + e.message);
            }));
            return;
        }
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
    fetchSyncPost: async (url, data) => {
        calls.fetch.push({url, data});
        return {code: 0, data: {}};
    },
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
        assert(d.version === 4, "版本号不对（v4 起带双轨成长 grow）");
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

/* ---------- 汇总（等异步用例跑完） ---------- */
await Promise.all(pending);
console.log("打包产物：" + pass + " 项通过，" + fails.length + " 项失败");
if (fails.length) {
    fails.forEach((f) => console.error("  ✗ " + f));
    process.exit(1);
}
