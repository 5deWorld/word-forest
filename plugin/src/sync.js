/**
 * 闪卡联动桥接层：把「思源闪卡」和「词林面板 / 插件状态」接起来。
 *
 * 只做三件事（对应《词林-闪卡成长方案》§6）：
 *   1. 批量制卡：建专属卡包，把园里词卡文档批量做成闪卡；
 *   2. 冷对账：打开面板 / 布局就绪时全量拉快照校正树状态；
 *   3. 热联动：订阅 click-flashcard-action，回查快照后投影、记账本、播动画。
 *
 * 这里需要网络与插件状态，所以不是纯函数；纯计算都在 flashcard.js 里。
 * 依赖全部从外部注入，Node 里可以直接用假 api / 假 store 测。
 */
const {
    newFc, snapshotMap, project, applyToCard, ratingOf, actionOf,
} = require("./flashcard.js");

/** 思源文档 ID 的形状。示例词卡没有文档 ID，不能制卡。 */
const DOC_ID_RE = /^\d{14}-[a-z0-9]{7}$/;
/** 一次批量快照最多问多少块，避免请求体过大。 */
const CHUNK = 100;

const createSync = (ctx) => {
    const store = ctx.store;
    const api = ctx.api;
    const getPanel = ctx.getPanel;
    const showMessage = ctx.showMessage || (() => {});
    const today = ctx.today;

    const day = () => {
        const v = typeof today === "function" ? today() : today;
        if (v) {
            return String(v);
        }
        const d = new Date();
        return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
    };

    const cfg = () => store.data.flashcard;
    const isOn = () => !!(cfg() && cfg().mode === "flashcard");
    const panel = () => {
        const p = typeof getPanel === "function" ? getPanel() : getPanel;
        return p || null;
    };
    const callPanel = (name, ...args) => {
        const p = panel();
        if (p && typeof p[name] === "function") {
            p[name](...args);
        }
    };

    /** 园里能制卡的词卡 ID（只认真实文档 ID，不认示例词）。 */
    const cardIds = () => Object.keys(store.data.cards || {}).filter((id) => DOC_ID_RE.test(id));

    /**
     * 拉快照并投影到 store，不落盘。
     * 没有快照（含 riffCardID 为空）= 这张卡没制卡 / 卡被删了 → 退回发芽。
     */
    const syncIds = async (ids) => {
        const now = Date.now();
        const result = {applied: 0, missing: [], snapshots: {}};
        for (let i = 0; i < ids.length; i += CHUNK) {
            const part = ids.slice(i, i + CHUNK);
            const snaps = snapshotMap(await api.getRiffCardsByBlockIDs(part));
            Object.assign(result.snapshots, snaps);
            part.forEach((id) => {
                const card = store.data.cards[id];
                if (!card) {
                    return;
                }
                const snap = snaps[id] || null;
                const fc = project(snap, card.fc, now);
                store.data.cards[id] = applyToCard(card, fc, now);
                result.applied++;
                if (!snap) {
                    result.missing.push(id);
                }
            });
        }
        if (cfg()) {
            cfg().lastSyncDay = day();
        }
        return result;
    };

    /** 全量冷对账：事件会漏（面板关着、外部复习、逾期随时间发生），必须能兜底。 */
    const syncAll = async () => {
        if (!isOn()) {
            return {skipped: true};
        }
        const ids = cardIds();
        const result = ids.length ? await syncIds(ids) : {applied: 0, missing: [], snapshots: {}};
        await store.save();
        callPanel("onProjection");
        return result;
    };

    /** 只同步一张卡。返回投影前后的 fc，供评分判定动作；不落盘，由调用方决定何时 save。 */
    const syncOne = async (id) => {
        const card = store.data.cards[id];
        if (!card) {
            return null;
        }
        const before = Object.assign(newFc(), card.fc || {});
        const now = Date.now();
        const snaps = snapshotMap(await api.getRiffCardsByBlockIDs([id]));
        const fc = project(snaps[id] || null, card.fc, now);
        store.data.cards[id] = applyToCard(card, fc, now);
        return {before, after: fc, card: store.data.cards[id], snap: snaps[id] || null};
    };

    /** 账本按「词卡 + 当天」去重，防连刷；动画照播不受影响（由事件处理层负责）。 */
    const addLedger = (action, id) => {
        const led = store.data.ledger;
        const key = action === "fert" ? "fert" : "water";
        const d = day();
        if (led.lastLedgerDay[id] === d) {
            return false;
        }
        led[key] = (led[key] | 0) + 1;
        led.lastLedgerDay[id] = d;
        return true;
    };

    /**
     * 批量制卡 / 补充制卡。
     * legacy 模式：新建卡包并把全部词卡制卡，然后切到 flashcard。
     * flashcard 模式：只补 boundIds 之外的新卡（重扫后新种下的词）。
     */
    const bind = async () => {
        const bound = Array.isArray(cfg().boundIds) ? cfg().boundIds : [];
        const ids = cardIds().filter((id) => !bound.includes(id));
        if (!ids.length) {
            showMessage("园里的词卡都已制卡，没有需要新增的", 4000, "info");
            return {added: 0};
        }

        let deckID = cfg().deckID;
        if (!deckID) {
            const decks = await api.getRiffDecks();
            const found = (decks || []).find((d) => d.name === cfg().deckName);
            if (found) {
                deckID = found.id;
            } else {
                const created = await api.createRiffDeck(cfg().deckName);
                deckID = created && created.id;
            }
            if (!deckID) {
                throw new Error("没能建好闪卡卡包");
            }
        }

        await api.addRiffCards(deckID, ids);
        cfg().deckID = deckID;
        cfg().boundIds = bound.concat(ids);
        cfg().mode = "flashcard";
        const result = await syncIds(ids);
        await store.save();
        callPanel("onProjection");
        return Object.assign({added: ids.length, deckID}, result);
    };

    /**
     * click-flashcard-action 事件处理器。
     * 事件里的 reps 是复习前旧值、nextDues 是人话文本，一律不用来算状态 —— 只信回查的快照。
     */
    const handleEvent = (detail) => {
        if (!isOn() || !detail) {
            return Promise.resolve(null);
        }
        const rating = ratingOf(detail.type);
        const id = detail.card && detail.card.blockID;
        if (!rating || !id || !store.data.cards[id]) {
            return Promise.resolve(null);
        }
        return syncOne(id).then((r) => {
            if (!r) {
                return null;
            }
            const action = actionOf(rating, r.before, r.after);
            if (action) {
                addLedger(action, id);
            }
            /* 先重绘再播动画：drawTree 会 clearFx，顺序反了动画会被立刻抹掉。
               again 的 action 为 null：不播掉叶，只让投影刷新 lastReview 停枯。 */
            callPanel("onProjection");
            callPanel("flashFx", action);
            return store.save().then(() => ({action, card: r.card}));
        }).catch((e) => {
            showMessage("闪卡联动失败：" + e.message, 6000, "error");
            return null;
        });
    };

    return {isOn, bind, syncAll, syncOne, handleEvent, addLedger, cardIds};
};

module.exports = {createSync, DOC_ID_RE};
