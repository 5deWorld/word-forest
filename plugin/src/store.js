/**
 * 插件自己的状态。
 *
 * 存在思源给插件的数据目录里（plugin.loadData / saveData），**不写用户的笔记**。
 * 方案 §15：插件对笔记只读不写；游戏层的状态（哪棵树的 S / R、摘了哪些果、
 * 经营统计）都属于插件自己。
 *
 * 约定：
 *   · 记忆状态与调度相关的字段以后只由复习流程改，游戏层只读（原则 4：外观与调度解耦）；
 *   · 每次 save 都是整份覆盖，所以改完记得调 save()；
 *   · 数据结构升级走 version 字段，读到旧版本就按默认值补齐，不做破坏性迁移。
 */
const STORAGE_NAME = "word-forest";

/** 当前数据结构的版本号。改字段含义时 +1，并在 migrate() 里补迁移。 */
const DATA_VERSION = 3;

const {newSrs} = require("./srs.js");
const {newFc} = require("./flashcard.js");

const defaults = () => ({
    version: DATA_VERSION,
    /** 园：用户选的目录 {notebook, path, name}；null 表示还没选 */
    garden: null,
    /** 词卡：文档 ID → Card（形态参数 + 记忆状态）。解析器就绪后由导入流程写入 */
    cards: {},
    /** 经营统计：跨词累计；lastLedgerDay 按词卡 ID 做同日去重 */
    ledger: {water: 0, fert: 0, fruits: [], lastLedgerDay: {}},
    /**
     * 闪卡联动设置。mode=legacy 时一切照旧；只有用户点了「接入闪卡」才切到 flashcard。
     * 详见《词林-闪卡成长方案》§7。
     */
    flashcard: {
        mode: "legacy",
        deckID: "",
        deckName: "词林",
        boundIds: [],
        lastSyncDay: "",
    },
    /** 视图设置（只影响外观） */
    settings: {width: 0, autoPage: true, pageSize: 0, aerial: true, aerialK: 1, lod: true, mycelium: true},
});

/** 旧数据补齐到当前结构：只补缺，不改已有的值。 */
const migrate = (saved) => {
    const base = defaults();
    if (!saved || typeof saved !== "object") {
        return base;
    }
    const out = Object.assign({}, base, saved);
    out.version = DATA_VERSION;
    out.ledger = Object.assign({}, base.ledger, saved.ledger || {});
    if (!out.ledger.lastLedgerDay || typeof out.ledger.lastLedgerDay !== "object") {
        out.ledger.lastLedgerDay = {};
    }
    out.flashcard = Object.assign({}, base.flashcard, saved.flashcard || {});
    if (!Array.isArray(out.flashcard.boundIds)) {
        out.flashcard.boundIds = [];
    }
    if (out.flashcard.mode !== "flashcard") {
        out.flashcard.mode = "legacy";
    }
    out.settings = Object.assign({}, base.settings, saved.settings || {});
    if (!out.cards || typeof out.cards !== "object") {
        out.cards = {};
    }
    /* v1 → v2：给每张卡补一份空的复习记录（从没复习过）。
       v2 → v3：再补一份闪卡投影（默认空）。只补缺，不动已有值 ——
       老用户的 srs 复习进度一个字节都不能丢，新的 fc 也不覆盖已有投影。 */
    Object.keys(out.cards).forEach((id) => {
        const c = out.cards[id];
        if (c && typeof c === "object") {
            if (!c.srs) {
                c.srs = newSrs();
            }
            if (!c.fc || typeof c.fc !== "object") {
                c.fc = newFc();
            }
        }
    });
    if (!out.garden || typeof out.garden !== "object") {
        out.garden = null;
    }
    return out;
};

/**
 * @param plugin 思源 Plugin 实例（用它的 loadData / saveData）
 */
const createStore = (plugin) => {
    let data = defaults();
    return {
        get data() {
            return data;
        },
        /** 读入并迁移；失败时退回默认值（首次运行、或者数据文件损坏）。 */
        load: async () => {
            let saved = null;
            try {
                saved = await plugin.loadData(STORAGE_NAME);
            } catch (e) {
                console.error("[word-forest] 读取插件数据失败，改用默认值：", e);
            }
            data = migrate(saved);
            return data;
        },
        save: async () => {
            try {
                await plugin.saveData(STORAGE_NAME, data);
            } catch (e) {
                console.error("[word-forest] 保存插件数据失败：", e);
                throw e;
            }
        },
        /** 仅用于测试：直接替换整份数据。 */
        replace: (next) => {
            data = migrate(next);
            return data;
        },
    };
};

module.exports = {createStore, defaults, migrate, STORAGE_NAME, DATA_VERSION};
