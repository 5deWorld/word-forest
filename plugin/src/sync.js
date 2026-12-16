/**
 * 联动桥接层：把「思源闪卡」「词林面板 / 插件状态」接起来。
 *
 * 双轨成长（用户 2026-12-16 定，接入闪卡是必选项）：
 *   · 闪卡答对（good / easy）→ growth.bankWater 攒一次浇水次数（不播动画、不直接长树）；
 *   · 浇水 = 用户在详情页点「浇水」→ useWater 消耗一次次数 → 播洒水壶动画、树 water +1；
 *   · 施肥 = 词林自己做题答对 → growth.applyFert；
 *   · again / hard 是努力，不攒次数、不惩罚，只停枯（growth.touch）；
 *   · 树的阶段 / 叶量只由 growth 的双轨进度决定，闪卡快照只作展示与对账。
 *
 * 三件事：
 *   1. 自动制卡：确认种下 / 加载时把未绑定的词卡批量做成闪卡；
 *   2. 冷对账：全量拉快照刷新 fc 展示数据、按 grow 重算枯萎；
 *   3. 热联动：订阅 click-flashcard-action，浇水 / 停枯、记账本、播动画。
 *
 * 依赖全部从外部注入，Node 里可以用假 api / 假 store 直接测。
 */
const {
    newFc, snapshotMap, project, ratingOf,
} = require("./flashcard.js");
const {growOf, applyToCard, bankWater, useWater, applyFert, touch} = require("./growth.js");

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
    /** 还没制卡的词卡 ID。 */
    const unboundIds = () => {
        const bound = Array.isArray(cfg().boundIds) ? cfg().boundIds : [];
        return cardIds().filter((id) => !bound.includes(id));
    };

    /**
     * 拉快照刷新每张卡的 fc 展示数据（reps / lapses / due / lastReview / s）。
     * **不再由 fc 驱动阶段** —— 阶段只看 grow；这里顺带按 grow 重算枯萎。
     * 没有快照（含 riffCardID 为空）= 没制卡 / 卡被删了，fc 清空但不回退成长。
     */
    const syncIds = async (ids, now) => {
        const t = typeof now === "number" ? now : Date.now();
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
                const fc = project(snap, card.fc, t);
                /* 只换 fc，再按 grow 重算 stage / leafTier / overdue。 */
                const next = applyToCard(Object.assign({}, card, {fc}), card.grow, t);
                store.data.cards[id] = next;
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

    /** 全量冷对账：事件会漏（面板关着、外部复习、枯萎随时间发生），必须能兜底。 */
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

    /** 只刷一张卡的 fc 展示数据，返回卡本身；不落盘，由调用方决定。 */
    const syncOne = async (id, now) => {
        const card = store.data.cards[id];
        if (!card) {
            return null;
        }
        const t = typeof now === "number" ? now : Date.now();
        const snaps = snapshotMap(await api.getRiffCardsByBlockIDs([id]));
        const fc = project(snaps[id] || null, card.fc, t);
        return applyToCard(Object.assign({}, card, {fc}), card.grow, t);
    };

    /** 账本按「类型 + 词卡 + 当天」去重，防连刷；动画照播不受影响。 */
    const addLedger = (action, id) => {
        const led = store.data.ledger;
        const key = action === "fert" ? "fert" : "water";
        const d = day();
        const dedupKey = id + "|" + key;
        if (led.lastLedgerDay[dedupKey] === d) {
            return false;
        }
        led[key] = (led[key] | 0) + 1;
        led.lastLedgerDay[dedupKey] = d;
        return true;
    };

    /**
     * 批量制卡 / 补充制卡。把 unboundIds 的词卡做成闪卡，只写卡包与插件数据。
     * @param {{notify?: boolean}} opts 静默补制时不弹提示（加载流程用）。
     */
    const bind = async (opts) => {
        const notify = !opts || opts.notify !== false;
        const ids = unboundIds();
        if (!ids.length) {
            if (notify) {
                showMessage("园里的词卡都已制卡，没有需要新增的", 4000, "info");
            }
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
        const bound = Array.isArray(cfg().boundIds) ? cfg().boundIds : [];
        cfg().deckID = deckID;
        cfg().boundIds = bound.concat(ids);
        cfg().mode = "flashcard";
        const result = await syncIds(ids);
        await store.save();
        callPanel("onProjection");
        if (notify && ids.length) {
            showMessage("已把 " + ids.length + " 张词卡做成思源闪卡", 4000, "info");
        }
        return Object.assign({added: ids.length, deckID}, result);
    };

    /** 确认种下 / 加载后自动把新卡补制为闪卡（接入是必选项，不是用户按钮）。 */
    const ensureBound = async (opts) => {
        if (!unboundIds().length) {
            return {added: 0, skipped: true};
        }
        return bind(opts);
    };

    /**
     * click-flashcard-action 事件处理器。
     * 闪卡答对 = 给这棵树攒一次浇水次数（不播动画）；again/hard 只停枯。
     * 真正的浇水由 useWater() 在用户点按钮时执行。快照只刷新 fc 展示数据。
     */
    const handleEvent = (detail) => {
        if (!isOn() || !detail) {
            return Promise.resolve(null);
        }
        const rating = ratingOf(detail.type);
        const id = detail.card && detail.card.blockID;
        if (!id || !store.data.cards[id]) {
            return Promise.resolve(null);
        }
        const now = Date.now();
        return syncOne(id, now).then((fresh) => {
            if (!fresh) {
                return null;
            }
            let outcome;
            if (rating === "good" || rating === "easy") {
                /* 攒一次浇水次数，同日同卡去重；不记账本（浇水时才记）、不播动画。 */
                outcome = bankWater(fresh, day(), now);
            } else if (rating === "again" || rating === "hard") {
                /* 努力不惩罚：只停枯，不攒次数、不播动画。 */
                outcome = touch(fresh, now);
            } else {
                /* 翻面 / 跳过：不碰这棵树。 */
                outcome = null;
            }
            if (outcome) {
                store.data.cards[id] = outcome.card;
            }
            /* 只重绘（更新次数显示）；攒次数不播动画，浇水动作才是动画触发点。 */
            callPanel("onProjection");
            return store.save().then(() => ({
                action: null,
                rating,
                banked: !!(outcome && outcome.counted),
                reason: outcome ? outcome.reason : null,
                card: outcome ? outcome.card : fresh,
            }));
        }).catch((e) => {
            showMessage("闪卡联动失败：" + e.message, 6000, "error");
            return null;
        });
    };

    /**
     * 用户手动浇水：消耗一次 waterBank → water +1 → 可能升级，播洒水壶动画、记账本。
     * 返回 null 表示不能浇（次数不足 / 成材 / 未接入）。
     * @param {string} id 词卡 ID
     * @param {{quiet?: boolean}} opts quiet=true 时不通知面板（调用方自己重绘 + 播动画）。
     */
    const useWaterFor = (id, opts) => {
        if (!isOn()) {
            return null;
        }
        const card = store.data.cards[id];
        if (!card) {
            return null;
        }
        const outcome = useWater(card, Date.now());
        if (!outcome.counted) {
            return {action: null, counted: false, reason: outcome.reason, card: outcome.card};
        }
        store.data.cards[id] = outcome.card;
        addLedger("water", id);
        if (!opts || !opts.quiet) {
            /* 先重绘再播动画：drawTree 会 clearFx，顺序反了动画会被立刻抹掉。 */
            callPanel("onProjection");
            callPanel("flashFx", "water");
        }
        store.save().catch((e) => showMessage("保存失败：" + e.message, 6000, "error"));
        return {
            action: "water",
            counted: true,
            leveled: outcome.leveled,
            reason: outcome.reason,
            card: outcome.card,
        };
    };

    /**
     * 词林做题答题回传（施肥路径）。
     * @param {string} id 词卡 ID
     * @param {boolean} correct 是否答对
     * @param {{quiet?: boolean}} opts quiet=true 时不通知面板（调用方自己重绘 + 播动画）。
     */
    const recordQuiz = (id, correct, opts) => {
        if (!isOn()) {
            return null;
        }
        const card = store.data.cards[id];
        if (!card) {
            return null;
        }
        const now = Date.now();
        const outcome = correct
            ? applyFert(card, day(), now)
            : touch(card, now);   /* 答错不惩罚，只算来照看过 */
        store.data.cards[id] = outcome.card;
        let action = null;
        if (correct) {
            action = "fert";
            if (outcome.counted) {
                addLedger("fert", id);
            }
        }
        if (!opts || !opts.quiet) {
            callPanel("onProjection");
            if (action) {
                callPanel("flashFx", action);
            }
        }
        store.save().catch((e) => showMessage("保存失败：" + e.message, 6000, "error"));
        return {
            action,
            counted: outcome.counted,
            leveled: outcome.leveled,
            reason: outcome.reason,
            card: outcome.card,
        };
    };

    return {isOn, bind, ensureBound, unboundIds, syncAll, syncOne, handleEvent, useWater: useWaterFor, recordQuiz, addLedger, cardIds};
};

module.exports = {createSync, DOC_ID_RE};
