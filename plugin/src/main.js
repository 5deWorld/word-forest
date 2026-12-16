/**
 * 插件入口。
 *
 * 思源只加载 index.js 这一个文件，并且 require 只认 "siyuan"（插件 API）——
 * 相对 require 不可用，所以这个文件由 build.mjs 从 src/ 拼接生成，别直接改它。
 *
 * 里程碑一只做侧栏面板：园目录选择 + 林分视图 + 悬停 / 点击详情。
 */
const {Plugin, showMessage} = require("siyuan");
const {createStore} = require("./store.js");
const {createPanel} = require("./panel.js");
const {createSync} = require("./sync.js");
const {createWatcher} = require("./watch.js");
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

        /* 闪卡联动：订阅思源 3.8.x 起就有的 click-flashcard-action。
           事件只在思源内复习时广播；外部复习靠 onLayoutReady 的冷对账兜底。 */
        this.sync = createSync({
            store: this.store,
            api,
            getPanel: () => this.panel,
            showMessage,
            today: () => srs.todayStr(new Date()),
        });
        this.flashHandler = (detail) => {
            this.sync.handleEvent(detail);
        };
        if (this.eventBus && typeof this.eventBus.on === "function") {
            this.eventBus.on("click-flashcard-action", this.flashHandler);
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
            this.flashHandler = null;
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
