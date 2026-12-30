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
const DATA_VERSION = 5;

const {newSrs} = require("./srs.js");
const {newFc} = require("./flashcard.js");
const {newGrow} = require("./growth.js");

const defaults = () => ({
    version: DATA_VERSION,
    /** 园：用户选的目录 {notebook, path, name}；null 表示还没选 */
    garden: null,
    /** 词卡：文档 ID → Card（形态参数 + 记忆状态）。解析器就绪后由导入流程写入 */
    cards: {},
    /** 经营统计：按有效动作跨词累计，浇几次记几次，账本不做按天去重 */
    ledger: {water: 0, fert: 0, fruits: [], lastLedgerDay: {}},
    /**
     * 闪卡联动设置。接入闪卡是**必选项**：确认种下后自动制卡，默认就是 flashcard 模式。
     * mode=legacy 只作为「制卡还没成功」的临时过渡态保留，不再是用户可选项。
     * 详见《词林-闪卡成长方案》。
     */
    flashcard: {
        mode: "flashcard",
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
    /* 接入闪卡是必选项：老数据一律升到 flashcard 模式，制卡由加载流程补齐。
       legacy 只可能在「还没有卡 / 制卡失败」时短暂存在，不作为可选状态保留。 */
    out.flashcard.mode = "flashcard";
    out.settings = Object.assign({}, base.settings, saved.settings || {});
    if (!out.cards || typeof out.cards !== "object") {
        out.cards = {};
    }
    /* v1 → v2：补空复习记录；v2 → v3：补闪卡投影；v3 → v4：补双轨成长字段；
       v4 → v5：攒次数 / 浇水从「同日只一次」改为「当日计数」（只作展示，次数无上限）。
       迁移按 newGrow() 的字段列表补缺，后续新增字段（fertBank / quizDay / quizToday / fertEarnDay / fertEarnToday）
       也自动补上，无需再升版本。只补缺，不动已有值 —— 老用户的进度一个字节都不能丢。 */
    const d = new Date();
    const localToday = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
    Object.keys(out.cards).forEach((id) => {
        const c = out.cards[id];
        if (c && typeof c === "object") {
            if (!c.srs) {
                c.srs = newSrs();
            }
            if (!c.fc || typeof c.fc !== "object") {
                c.fc = newFc();
            }
            if (!c.grow || typeof c.grow !== "object") {
                c.grow = newGrow();
            } else {
                /* 给已有的 grow 补新增字段（浇水/施肥次数、答题计数、掌握度需水量、每日计数），只补缺不覆盖。 */
                const hadBankDay = c.grow.bankDay !== undefined;
                const fresh = newGrow();
                Object.keys(fresh).forEach((k) => {
                    if (c.grow[k] === undefined) {
                        c.grow[k] = fresh[k];
                    }
                });
                /* 旧字段 lastBankDay 是「同日只攒一次」的日期戳：若今天已攒过，
                   就按已用 1 次额度迁移，免得重载插件后当天凭空多攒一次。 */
                if (!hadBankDay && c.grow.lastBankDay === localToday) {
                    c.grow.bankDay = localToday;
                    c.grow.bankToday = 1;
                }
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
