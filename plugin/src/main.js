/**
 * 插件入口。
 *
 * 思源只加载 index.js 这一个文件，并且 require 只认 "siyuan"（插件 API）——
 * 相对 require 不可用，所以这个文件由 build.mjs 从 src/ 拼接生成，别直接改它。
 *
 * 里程碑一只做侧栏面板：园目录选择 + 林分视图 + 悬停 / 点击详情。
 */
/* openTab 是 siyuan 导出的函数，**不是** Plugin 实例的方法（app/src/plugin/API.ts）。
   它要的 options.app 也必须给：卡包页签的 init/update 靠 options.app.plugins 逐个调 updateCards。 */
const {Plugin, showMessage, openTab} = require("siyuan");
const {createStore} = require("./store.js");
const {createPanel} = require("./panel.js");
const {createSync} = require("./sync.js");
const {createWatcher} = require("./watch.js");
const {applyPin} = require("./pin.js");
const api = require("./api.js");
const srs = require("./srs.js");

const DOCK_TYPE = "word-forest";

/** 侧栏图标：一棵圆冠树（与插件里的树同一套配色） */
const ICON = '<svg viewBox="0 0 24 24" width="20" height="20" xmlns="http://www.w3.org/2000/svg">'
    + '<rect x="10.6" y="13" width="2.8" height="8" rx="1" fill="#6b4a35"/>'
    + '<circle cx="12" cy="9" r="6.4" fill="#2a7236"/>'
    + '<circle cx="9.6" cy="7.2" r="3.2" fill="#63a23c"/>'
    + "</svg>";

module.exports = class WordForest extends Plugin {
    onload() {
        this.store = createStore(this);
        this.panel = null;
        /* 面板没打开时听到的变化先攒着，等 dock 挂载后交给面板处理。 */
        this.queuedChanges = [];
        if (this.eventBus) {
            this.watcher = createWatcher({
                eventBus: this.eventBus,
                garden: () => this.store.data.garden,
                /* 改 / 删广播没有路径，靠已种下的卡片 ID 认领。 */
                cardIds: () => Object.keys(this.store.data.cards || {}),
                onNew: (batch) => {
                    if (this.panel) {
                        this.panel.onGardenChange(batch);
                    } else {
                        this.queuedChanges.push(...batch);
                    }
                },
            });
        }

        /* 闪卡联动：3.8.x 订阅 click-flashcard-action；3.9.0 切到 V2 会话后改广播
           flashcard-review-rating-submitted（载荷 {cardID, rating: "again"/"hard"/"good"/"easy"}）。
           两个都订阅，由 sync.handleEvent 归一化；事件只在思源内复习时广播，
           外部复习靠 onLayoutReady 的冷对账兜底。 */
        this.sync = createSync({
            store: this.store,
            api,
            getPanel: () => this.panel,
            showMessage,
            today: () => srs.todayStr(new Date()),
            /* 钉卡要打开原生闪卡复习页签 —— 用 siyuan 导出的 openTab，并补上 app。 */
            openTab: typeof openTab === "function" ? (opts) => {
                const options = Object.assign({app: this.app}, opts || {});
                /* 3.8.x 钉卡：已有卡包页签会被复用，复用时不会重跑 init → 不触发 updateCards。
                   稍等一下看钉卡有没有被消费，没消费就刷新那个页签，让钩子重新跑一遍。
                   3.9.0 V2 强化会话的 tab data 带 cardIDs，不同词不会复用；且没有 pin，
                   hasPin() 为 false，这里什么都不会做。 */
                options.afterOpen = (model) => {
                    setTimeout(() => {
                        if (this.sync && typeof this.sync.hasPin === "function" && this.sync.hasPin()
                            && model && typeof model.update === "function") {
                            model.update();
                        }
                    }, 800);
                };
                return openTab(options);
            } : undefined,
        });
        /* 思源的 EventBus.emit(type, detail) 派发的是 CustomEvent：
           listener 拿到的是事件对象，载荷在 event.detail（plugin/EventBusCore.ts）。
           直接把事件对象交给 handleEvent 会让 rating / cardID 全部读不到，评分白做。
           少数测试桩或旧路径可能直接传 detail，这里两种都兼容。 */
        this.flashHandler = (event) => {
            const detail = event && event.detail !== undefined ? event.detail : event;
            return this.sync.handleEvent(detail);
        };
        if (this.eventBus && typeof this.eventBus.on === "function") {
            this.eventBus.on("click-flashcard-action", this.flashHandler);
            this.eventBus.on("flashcard-review-rating-submitted", this.flashHandler);
        }

        this.addDock({
            config: {
                position: "LeftTop",
                size: {width: 360, height: 0},
                icon: ICON,
                title: "词林",
            },
            data: {},
            type: DOCK_TYPE,
            init: (custom) => {
                this.panel = createPanel({store: this.store, app: this.app, flashcard: this.sync});
                this.panel.mount(custom.element);
                if (this.queuedChanges.length) {
                    const batch = this.queuedChanges;
                    this.queuedChanges = [];
                    this.panel.onGardenChange(batch);
                }
            },
            resize: () => {
                if (this.panel) {
                    this.panel.resize();
                }
            },
            destroy: () => {
                if (this.panel) {
                    this.panel.destroy();
                    this.panel = null;
                }
            },
        });
    }

    /**
     * 思源在打开 / 刷新闪卡复习前调用（Plugin.updateCards 钩子）。
     *
     * 平时原样返回 —— 词林不改用户的复习队列。只有「刚从单词树点了复习这张卡」时才动：
     * 把目标卡顶到第一位（已到期就挪到队首；没到期就注入队首并让 sync 拦下这次评分，
     * 不写回闪卡）。pin 是一次性的，钉完这张之后的队列照常。
     */
    async updateCards(cardsData) {
        if (!this.sync || typeof this.sync.takePin !== "function") {
            return cardsData;
        }
        const pin = this.sync.takePin();
        if (!pin) {
            return cardsData;
        }
        const r = applyPin(cardsData, pin);
        if (r.selfTest) {
            this.sync.armSelfTest(pin.cardID);
        }
        return r.cardsData;
    }

    /** 布局就绪后再读数据：面板可能已经挂上并渲染过默认值，这里补一次重绘。 */
    async onLayoutReady() {
        try {
            await this.store.load();
        } catch (e) {
            console.error("[word-forest] 载入插件数据失败：", e);
        }
        if (this.sync && this.sync.isOn()) {
            /* 接入闪卡是必选项：先把加载时还没制卡的新词补制，再全量对账。 */
            try {
                await this.sync.ensureBound({notify: false});
            } catch (e) {
                console.error("[word-forest] 自动制卡失败：", e);
            }
            try {
                await this.sync.syncAll();
            } catch (e) {
                console.error("[word-forest] 闪卡对账失败：", e);
            }
        }
        if (this.panel) {
            this.panel.render();
        }
    }

    onunload() {
        if (this.eventBus && this.flashHandler && typeof this.eventBus.off === "function") {
            this.eventBus.off("click-flashcard-action", this.flashHandler);
            this.eventBus.off("flashcard-review-rating-submitted", this.flashHandler);
            this.flashHandler = null;
        }
        if (this.sync && typeof this.sync.destroy === "function") {
            this.sync.destroy();
        }
        if (this.watcher) {
            this.watcher.destroy();
            this.watcher = null;
            this.queuedChanges = [];
        }
        if (this.panel) {
            this.panel.destroy();
            this.panel = null;
        }
    }
};
