/**
 * 联动桥接层：把「思源闪卡」「词林面板 / 插件状态」接起来。
 *
 * 双轨成长（用户 2026-12-17 定，2026-12-30 拆分施肥次数来源）：
 *   · **任何一次闪卡评分** → growth.bankWater 攒一次浇水次数（不播动画、不直接长树），
 *     并按掌握度调整本阶段浇水门槛：easy −1 / good 0 / hard +1 / again +2；
 *     掌握差要浇更多次水 → 得回闪卡多复习几次才攒得够次数（不扣已有进度，重试不是惩罚）；
 *     浇水次数没有上限：同日想攒几次攒几次、库存不封顶；**强化复习不再送施肥次数**；
 *   · **浇水两条路**：答题浇水 = 词林内置出题答对 → growth.quizWater 立刻 water +1（每天最多 3 次）；
 *     次数浇水 = 用户点按钮 → growth.useWater 消耗一次 bank（无上限）；两条都播洒水壶动画；
 *   · **攒施肥次数** = 词林内置单词填空题答对 → growth.quizFert 攒一次 fertBank
 *     （每棵树每天最多 3 次，库存无上限，不播动画）；
 *   · **施肥** = 用户点按钮 → growth.applyFert 消耗一次 fertBank（浇水满有效门槛才解锁，无上限）；
 *   · 树的阶段 / 叶量只由 growth 的双轨进度决定，闪卡快照只作展示与对账。
 *
 * 三件事：
 *   1. 自动制卡：确认种下 / 加载时把未绑定的词卡批量做成闪卡；
 *   2. 冷对账：按「词林」卡包全量拉快照刷新 fc 展示数据、按 grow 重算枯萎；
 *   3. 热联动：3.8.x 的 click-flashcard-action / 3.9.0 的 flashcard-review-rating-submitted，
 *      攒浇水次数 / 调门槛；浇水与施肥由面板动作触发播动画。
 *
 * 快照一律走 `/api/riff/getRiffCards {id: 词林卡包ID}`：**不能**用 `getRiffCardsByBlockIDs`，
 * 内核那个接口只读内置卡包，词林的卡不在里面（详见 deckBlocks 的注释）。
 * 3.9.0 激活 V2 后该接口由兼容层代理，返回的 riffCardID 正是 V2 的 cardID。
 *
 * 依赖全部从外部注入，Node 里可以用假 api / 假 store 直接测。
 */
const {
    newFc, snapshotMap, project, eventRatingOf,
} = require("./flashcard.js");
const {growOf, applyToCard, bankWater, quizWater, quizFert, useWater, applyFert} = require("./growth.js");
const {findDeckCard, buildPinCard, PIN_TTL_MS} = require("./pin.js");

/** 思源文档 ID 的形状。示例词卡没有文档 ID，不能制卡。 */
const DOC_ID_RE = /^\d{14}-[a-z0-9]{7}$/;
/** 按卡包读卡时每页问多少张、最多翻多少页（词林几百张卡，一页就够，兜底防死循环）。 */
const DECK_PAGE_SIZE = 200;
const DECK_PAGE_MAX = 50;
/** 自测拦截只认这一个接口：评分写回闪卡调度。 */
const REVIEW_URL = "/api/riff/reviewRiffCard";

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
            return p[name](...args);
        }
        return null;
    };

    /**
     * 浇水 / 施肥的视觉收尾：先播动画，等落点（水渍 / 养分渗入）播完再重绘树，
     * 让用户看到「先浇/施肥，再长成下一阶段」。drawTree 会 clearFx，所以不能在
     * 动画期间重绘，否则动画立刻被抹掉；没有动画层时立即重绘，保证数据可见。
     * @param {"water"|"fert"} action
     * @param {() => void} [after] 重绘时一并执行的提示（如升级播报）
     */
    const careFx = (action, after) => {
        const finish = () => {
            callPanel("onProjection");
            if (typeof after === "function") {
                after();
            }
        };
        const animated = action && callPanel("flashFx", action, {onDone: finish});
        if (!animated) {
            finish();
        }
    };

    /** 园里能制卡的词卡 ID（只认真实文档 ID，不认示例词）。 */
    const cardIds = () => Object.keys(store.data.cards || {}).filter((id) => DOC_ID_RE.test(id));
    /** 还没制卡的词卡 ID。 */
    const unboundIds = () => {
        const bound = Array.isArray(cfg().boundIds) ? cfg().boundIds : [];
        return cardIds().filter((id) => !bound.includes(id));
    };

    /* ---------- 思源版本：3.9.0 闪卡 V2 ---------- */

    /** 只在确认 V2 时缓存；没确认就每次再问一次（用户可能中途激活迁移）。 */
    let v2 = false;

    /**
     * 是否已切到 3.9.0 的闪卡 V2 会话。
     *
     * 内核 `UseFlashcardV2Compatibility` 认为 Preparing / Active / LegacyDiverged
     * 都走 V2 兼容层；3.8.x 没有 `/api/flashcard/getMigrationStatus`，调用失败即回退旧路径。
     * V2 下：旧 riff 接口由兼容层代理、`updateCards` 钩子与 click-flashcard-action 都不再触发，
     * 但 `openTab({card: {reviewMode: "reinforcement", cardIDs}})` 可以直接开「只学这一张」的会话。
     */
    const isV2 = async () => {
        if (v2 || typeof api.getFlashcardMigrationStatus !== "function") {
            return v2;
        }
        try {
            const s = await api.getFlashcardMigrationStatus();
            /* 内核常量是首字母大写（kernel/flashcard/migration_lifecycle.go）：
               Legacy / Preparing / Active / LegacyDiverged。这里归一化后再比，
               免得大小写或下划线写法一变就整个判定失效。 */
            const state = String((s && s.state) || "").toLowerCase().replace(/[^a-z]/g, "");
            v2 = state === "active" || state === "preparing" || state === "legacydiverged";
        } catch (e) {
            /* 3.8.x 没有这个接口，或内核还在启动：不缓存，下次再问一次。 */
        }
        return v2;
    };

    /* ---------- 读卡包：快照与钉卡的唯一数据源 ---------- */

    /**
     * 卡包 ID：校验配置里记的 ID 是否仍在内核卡包列表里，失效就按卡包名找回并自愈。
     *
     * 3.9.x 的「词林」卡包在闪卡 V2 下是旧卡包适配层；一旦在思源里重建卡包 / 重新制卡，
     * 内核给的 deckID（review_sets.legacy_deck_id）会换掉，而插件配置里存的还是旧 ID。
     * 若直接拿旧 ID 去读卡包，兼容层按 LegacyReviewSetID(旧 ID) 过滤会得到空列表，
     * 随后补制卡又触发 `flashcard entity was not found`（内核 legacyReviewSet 找不到复习集）。
     * 所以每次都拿 getRiffDecks 对一次账：列表非空且缓存 ID 不在其中 → 按名称更新缓存。
     * 列表为空 / 接口失败 / 找不到同名卡包时保守保留原值，不误清配置。
     */
    const resolveDeckID = async () => {
        const c = cfg();
        if (!c) {
            return "";
        }
        let list = [];
        try {
            const decks = await api.getRiffDecks();
            list = Array.isArray(decks) ? decks : [];
        } catch (e) {
            return c.deckID || "";
        }
        if (c.deckID && (!list.length || list.some((d) => d && d.id === c.deckID))) {
            return c.deckID;
        }
        const found = list.find((d) => d && d.name === c.deckName);
        if (found && found.id) {
            c.deckID = found.id;
            return found.id;
        }
        return c.deckID || "";
    };

    /**
     * 给 3.9 闪卡 V2 下新建的卡包设「随机」排序。
     *
     * createRiffDeck 在 V2 下会同步建好对应的 reviewSet（legacyDeckID = deckID），
     * 缺省排序是 priorityDue：对大量未复习的新卡会退化成按创建/字母顺序出卡，
     * 词一多就很久轮不到 Z 开头的词。建包成功后立刻把它改成 random，
     * 让每个安装词林的用户一建包就随机出卡，不必手动去闪卡管理里改。
     *
     * 已是 random 就不写；3.8.x 没 V2 接口、复习集还没出现或提交失败都只记日志，
     * 绝不阻断制卡本身（排序只是体验，卡包能不能用更重要）。
     */
    const ensureRandomDeckOrder = async (deckID) => {
        if (!deckID || typeof api.getFlashcardMigrationStatus !== "function"
            || typeof api.listFlashcardEntities !== "function"
            || typeof api.mutateFlashcardEntities !== "function") {
            return {ok: false, changed: false, reason: "unsupported"};
        }
        try {
            const st = await api.getFlashcardMigrationStatus();
            const state = String((st && st.state) || "").toLowerCase().replace(/[^a-z]/g, "");
            if (state !== "active") {
                return {ok: false, changed: false, reason: "inactive"};
            }
            let found = null;
            for (let offset = 0; !found; offset += 1000) {
                const data = await api.listFlashcardEntities("reviewSet", {offset, limit: 1000});
                const list = (data && data.entities) || [];
                found = list.find((e) => e && !e.deleted && e.payload
                    && e.payload.legacyDeckID === deckID);
                if (found || list.length < 1000) {
                    break;
                }
            }
            if (!found) {
                return {ok: false, changed: false, reason: "not-found"};
            }
            const payload = found.payload;
            if (payload.order && payload.order.mode === "random") {
                return {ok: true, changed: false, reason: "already-random"};
            }
            const op = "wf-random-order-" + Date.now() + "-" + Math.random().toString(36).slice(2);
            await api.mutateFlashcardEntities(op, [{
                entityType: "reviewSet",
                entityID: found.entityID,
                expectedRevisionID: found.revisionID,
                requireAbsent: false,
                updatedAt: Date.now(),
                payload: Object.assign({}, payload, {order: {mode: "random"}}),
            }]);
            return {ok: true, changed: true};
        } catch (e) {
            console.warn("[word-forest] 设置卡包随机排序失败，不影响制卡：", e);
            return {ok: false, changed: false, reason: "error", error: e};
        }
    };

    /**
     * 读卡包里的卡（分页）。`stopAt` 命中就提前收工（单卡刷新 / 钉卡用）。
     *
     * 不能用 `/api/riff/getRiffCardsByBlockIDs`：内核那个接口只读**内置卡包**，
     * 词林的卡在「词林」卡包里，用它永远取不到东西。
     */
    const deckBlocks = async (deckID, stopAt) => {
        const out = [];
        for (let page = 1; page <= DECK_PAGE_MAX; page++) {
            const data = await api.getRiffCards(deckID, page, DECK_PAGE_SIZE);
            const blocks = (data && data.blocks) || [];
            out.push.apply(out, blocks);
            if (stopAt && findDeckCard(blocks, stopAt)) {
                break;
            }
            const pageCount = Number(data && data.pageCount) || 1;
            if (page >= pageCount || !blocks.length) {
                break;
            }
        }
        return out;
    };

    /** 按卡包读快照 → {blockID: snapshot}。 */
    const deckSnapshots = async (deckID, stopAt) => snapshotMap({blocks: await deckBlocks(deckID, stopAt)});

    /**
     * 拉快照刷新每张卡的 fc 展示数据（reps / lapses / due / lastReview / s）。
     * **不再由 fc 驱动阶段** —— 阶段只看 grow；这里顺带按 grow 重算枯萎。
     * 没有快照（含 riffCardID 为空）= 没制卡 / 卡被删了，fc 清空但不回退成长。
     *
     * 读卡包失败（网络 / 卡包被删）时整轮跳过、一个字都不改：
     * 宁可展示数据旧一点，也不能把「读失败」误判成「卡没了」把 fc 全清空。
     */
    const syncIds = async (ids, now) => {
        const t = typeof now === "number" ? now : Date.now();
        const result = {applied: 0, missing: [], snapshots: {}};
        if (!ids.length) {
            if (cfg()) {
                cfg().lastSyncDay = day();
            }
            return result;
        }
        let snaps = {};
        try {
            const deckID = await resolveDeckID();
            if (deckID) {
                snaps = await deckSnapshots(deckID);
            }
        } catch (e) {
            return {applied: 0, missing: [], snapshots: {}, skipped: true, error: e.message};
        }
        ids.forEach((id) => {
            const card = store.data.cards[id];
            if (!card) {
                return;
            }
            const snap = snaps[id] || null;
            if (snap) {
                result.snapshots[id] = snap;
            }
            const fc = project(snap, card.fc, t);
            /* 只换 fc，再按 grow 重算 stage / leafTier / overdue。 */
            const next = applyToCard(Object.assign({}, card, {fc}), card.grow, t);
            store.data.cards[id] = next;
            result.applied++;
            if (!snap) {
                result.missing.push(id);
            }
        });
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

    /**
     * 只刷一张卡的 fc 展示数据，返回卡本身；不落盘，由调用方决定。
     * 读卡包失败时原样返回这张卡 —— 攒次数 / 调门槛不能因为读快照失败就不给。
     */
    const syncOne = async (id, now) => {
        const card = store.data.cards[id];
        if (!card) {
            return null;
        }
        const t = typeof now === "number" ? now : Date.now();
        let snaps = {};
        try {
            const deckID = await resolveDeckID();
            if (deckID) {
                snaps = await deckSnapshots(deckID, id);
            }
        } catch (e) {
            return card;
        }
        const fc = project(snaps[id] || null, card.fc, t);
        return applyToCard(Object.assign({}, card, {fc}), card.grow, t);
    };

    /** 账本按有效动作累计（浇几次记几次）；次数由 growth 管，账本不做按天去重。 */
    const addLedger = (action) => {
        const led = store.data.ledger;
        const key = action === "fert" ? "fert" : "water";
        led[key] = (led[key] | 0) + 1;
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
            const found = (Array.isArray(decks) ? decks : []).find((d) => d && d.name === cfg().deckName);
            if (found) {
                deckID = found.id;
            } else {
                const created = await api.createRiffDeck(cfg().deckName);
                deckID = created && created.id;
                /* 仅在新建卡包时设随机排序：老卡包若已被用户手动改过排序，不覆盖。 */
                if (deckID) {
                    await ensureRandomDeckOrder(deckID);
                }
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
     * 评分事件 → 词卡 ID（= 词卡文档块 ID）。
     *
     * 3.8.x 直接给 `card.blockID`；3.9.0 V2 给的是 `cardID`（卡实体 ID，哈希），
     * `sourceID` 也不是块 ID（是 LegacyQuickSourceID(blockID)）。唯一可靠映射是
     * 按卡包拉一次快照，用 `riffCardID` 反查 `id`：V2 兼容层下 riffCardID 就是 cardID。
     */
    const blockOfEvent = async (detail) => {
        const legacy = detail.card && detail.card.blockID;
        if (legacy && store.data.cards[legacy]) {
            return legacy;
        }
        const cid = detail.cardID || (detail.card && detail.card.cardID);
        if (!cid) {
            return legacy || "";
        }
        if (store.data.cards[cid]) {
            return cid;
        }
        try {
            const deckID = await resolveDeckID();
            if (!deckID) {
                return "";
            }
            const blocks = await deckBlocks(deckID);
            const hit = blocks.find((b) => b && b.riffCardID === cid);
            return (hit && hit.id) || "";
        } catch (e) {
            return "";
        }
    };

    /**
     * 评分事件处理器（3.8.x click-flashcard-action / 3.9.0 flashcard-review-rating-submitted）。
     * 任何一次评分（again/hard/good/easy）都攒一次浇水次数，同时按掌握度调本阶段门槛；
     * 翻面 / 跳过（eventRatingOf 返回 null）不碰这棵树。
     * 真正的浇水由 useWater() 在用户点按钮时执行。快照只刷新 fc 展示数据。
     */
    const handleEvent = (detail) => {
        if (!isOn() || !detail) {
            return Promise.resolve(null);
        }
        const rating = eventRatingOf(detail);
        if (!rating) {
            return Promise.resolve(null);
        }
        return blockOfEvent(detail).then((id) => {
            if (!id || !store.data.cards[id]) {
                return null;
            }
            return bankFor(id, rating);
        }).catch((e) => {
            showMessage("闪卡联动失败：" + e.message, 6000, "error");
            return null;
        });
    };

    /** 攒一次次数 + 调门槛，写回并重绘；抽出来给两代事件共用。 */
    const bankFor = (id, rating) => {
        const now = Date.now();
        return syncOne(id, now).then((fresh) => {
            if (!fresh) {
                return null;
            }
            /* 攒次数 + 调门槛，当日额度由 growth 把关；不记账本（浇水时才记）、不播动画。 */
            const outcome = bankWater(fresh, rating, day(), now);
            store.data.cards[id] = outcome.card;
            /* 只重绘（更新次数 / 门槛显示）；攒次数不播动画，浇水动作才是动画触发点。 */
            callPanel("onProjection");
            return store.save().then(() => ({
                action: null,
                rating,
                banked: outcome.counted,
                thirst: outcome.thirst,
                waterNeed: outcome.waterNeed,
                reason: outcome.reason,
                card: outcome.card,
            }));
        });
    };

    /**
     * 次数浇水（按钮二）：消耗一次 bank → water +1 → 可能升级，播洒水壶动画、记账本。
     * 次数没有上限，攒几次就能连浇几次；返回 null 表示未接入闪卡。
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
        const outcome = useWater(card, day(), Date.now());
        if (!outcome.counted) {
            return {action: null, counted: false, reason: outcome.reason, card: outcome.card};
        }
        store.data.cards[id] = outcome.card;
        addLedger("water");
        if (!opts || !opts.quiet) {
            careFx("water", () => {
                if (outcome.leveled && opts && typeof opts.onLeveled === "function") {
                    opts.onLeveled();
                }
            });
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
     * 答题浇水（按钮一）：词林内置出题，答对立刻 water +1（每天最多 3 次），答错不浇、不占名额。
     * @param {string} id 词卡 ID
     * @param {boolean} correct 是否答对
     * @param {{quiet?: boolean}} opts quiet=true 时不通知面板（调用方自己重绘 + 播动画）。
     */
    const quizWaterFor = (id, correct, opts) => {
        if (!isOn()) {
            return null;
        }
        const card = store.data.cards[id];
        if (!card) {
            return null;
        }
        const now = Date.now();
        /* 答错只 touch 停枯；答对走 quizWater（含每天 3 次上限与「水已满」守卫）。 */
        const outcome = quizWater(card, correct, day(), now);
        /* 水已满：不写盘、不播动画、不记账，交给界面提示去施肥。 */
        if (!outcome.counted && outcome.reason === "water-full") {
            return {action: null, counted: false, reason: outcome.reason, card: outcome.card};
        }
        store.data.cards[id] = outcome.card;
        let action = null;
        if (outcome.counted) {
            action = "water";
            addLedger("water");
        }
        if (!opts || !opts.quiet) {
            careFx(action);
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

    /**
     * 填空题攒施肥次数（按钮三）：答对 → fertBank +1（每棵树每天最多 3 次），答错不攒不占名额。
     * 只是攒次数，不直接施肥、不播动画、不记账本；用户点「施肥」时才消耗。
     * @param {string} id 词卡 ID
     * @param {boolean} correct 是否答对填空题
     */
    const quizFertFor = (id, correct) => {
        if (!isOn()) {
            return null;
        }
        const card = store.data.cards[id];
        if (!card) {
            return null;
        }
        const outcome = quizFert(card, correct, day(), Date.now());
        if (!outcome.counted) {
            return {action: null, counted: false, reason: outcome.reason, card: outcome.card};
        }
        store.data.cards[id] = outcome.card;
        store.save().catch((e) => showMessage("保存失败：" + e.message, 6000, "error"));
        return {
            action: null,
            counted: true,
            leveled: false,
            reason: outcome.reason,
            card: outcome.card,
        };
    };

    /**
     * 施肥（施肥按钮）：消耗一次 fertBank（答对填空题攒的施肥次数）→ fert +1。
     * 浇水满门槛才解锁；次数无上限。与答题无关，故不需要 correct 参数。
     * @param {string} id 词卡 ID
     * @param {{quiet?: boolean}} opts
     */
    const useFertFor = (id, opts) => {
        if (!isOn()) {
            return null;
        }
        const card = store.data.cards[id];
        if (!card) {
            return null;
        }
        const outcome = applyFert(card, day(), Date.now());
        if (!outcome.counted) {
            return {action: null, counted: false, reason: outcome.reason, card: outcome.card};
        }
        store.data.cards[id] = outcome.card;
        addLedger("fert");
        if (!opts || !opts.quiet) {
            careFx("fert", () => {
                if (outcome.leveled && opts && typeof opts.onLeveled === "function") {
                    opts.onLeveled();
                }
            });
        }
        store.save().catch((e) => showMessage("保存失败：" + e.message, 6000, "error"));
        return {
            action: "fert",
            counted: true,
            leveled: outcome.leveled,
            reason: outcome.reason,
            card: outcome.card,
        };
    };

    /* ---------- 钉卡：从单词树直接复习「这棵树对应的卡」 ---------- */

    /** 待钉的卡（点完按钮到页签渲染之间有效）；takePin() 一次性取走。 */
    let pin = null;
    /** 自测拦截：{cardID, expiresAt}，命中一次即失效。 */
    let selfTest = null;
    let origFetch = null;
    const g = typeof window !== "undefined" ? window : (typeof globalThis !== "undefined" ? globalThis : null);

    /** 假的成功响应：让原生界面以为评分已落库，从而翻到下一张并照常广播事件。 */
    const fakeOK = () => {
        const body = {code: 0, msg: "", data: null};
        return {
            ok: true,
            status: 200,
            statusText: "OK",
            headers: {get: (k) => (String(k).toLowerCase() === "content-type" ? "application/json" : null)},
            json: () => Promise.resolve(body),
            text: () => Promise.resolve(JSON.stringify(body)),
        };
    };

    /**
     * 只拦一张卡：没到期的卡被钉进队列后，这次评分**不写回闪卡**（不改 FSRS 调度、
     * 不动复习队列），只让词林自己记账（攒浇水次数 / 调需水量）。
     * 其余请求一律原样透传。
     */
    const installGuard = () => {
        if (!g || typeof g.fetch !== "function" || origFetch) {
            return;
        }
        origFetch = g.fetch;
        g.fetch = function (input, init) {
            const armed = selfTest;
            if (armed && Date.now() <= armed.expiresAt) {
                const url = typeof input === "string" ? input : ((input && (input.url || input.href)) || "");
                if (url.indexOf(REVIEW_URL) >= 0 && init && typeof init.body === "string") {
                    let body = null;
                    try {
                        body = JSON.parse(init.body);
                    } catch (e) {
                        body = null;
                    }
                    if (body && body.cardID === armed.cardID) {
                        selfTest = null;
                        return Promise.resolve(fakeOK());
                    }
                }
            }
            return origFetch.apply(this, arguments);
        };
    };

    /** 武装自测拦截：这一张卡的评分请求本地短路。 */
    const armSelfTest = (cardID) => {
        if (!cardID) {
            return false;
        }
        installGuard();
        selfTest = {cardID, expiresAt: Date.now() + PIN_TTL_MS * 2};
        return true;
    };

    /** 取走待钉的卡（一次性；过期作废，避免误钉到别的复习会话）。 */
    const takePin = () => {
        const p = pin;
        pin = null;
        if (!p || Date.now() > p.expiresAt) {
            return null;
        }
        return p;
    };

    /** 还有没有等着被钉的卡（不消费）；判断页签是否需要主动刷新。 */
    const hasPin = () => !!(pin && Date.now() <= pin.expiresAt);

    /** 按卡包分页找某个块的卡（拿 riffCardID）。 */
    const deckCard = async (deckID, blockID) => findDeckCard(await deckBlocks(deckID, blockID), blockID);

    /**
     * 从单词树直接复习这张卡。两条路径：
     *
     * · **3.9.0 V2（强化复习）**：`openTab({card: {reviewMode: "reinforcement", cardIDs: [cardID]}})`。
     *   内核 `StartStudySession` 用 cardIDs 构造 `cardID in [...]` 查询，队列就这一张卡；
     *   reinforcement 跳过 `limitStudyQueueByPreset`（今天的排期预设额度），前端还会带
     *   `reinforcementLimit: 500` 覆盖新旧卡限额；`ReviewCard` 在强化模式下**不改正常调度**
     *   （只记练习事件）—— 正好就是「只学这一个词、不打乱闪卡计划、不受额度拦截」。
     *   不需要 updateCards / pin / 自测拦截。
     * · **3.8.x（钉卡）**：记下 pin → 打开卡包页签 → updateCards 把目标卡顶到队首。
     *
     * @returns {Promise<{ok: boolean, reason?: string, cardID?: string, deckID?: string, mode?: string}>}
     */
    const reviewCard = async (id) => {
        if (!isOn()) {
            return {ok: false, reason: "off"};
        }
        if (!store.data.cards[id]) {
            return {ok: false, reason: "missing"};
        }
        if (typeof ctx.openTab !== "function") {
            return {ok: false, reason: "noopen"};
        }
        try {
            await ensureBound({notify: false});
            const deckID = await resolveDeckID();
            if (!deckID) {
                return {ok: false, reason: "deck"};
            }
            let info = await deckCard(deckID, id);
            if (!info) {
                /* boundIds 说制过卡、但卡包里找不到（卡被删 / 卡包重建）→ 补制一次再找。
                   addRiffCards 在内核里是幂等的：一个块在一个卡包里只能有一张卡。 */
                await api.addRiffCards(deckID, [id]);
                info = await deckCard(deckID, id);
            }
            if (!info) {
                return {ok: false, reason: "nocard"};
            }
            const deckName = cfg().deckName;
            if (await isV2()) {
                /* 强化会话仍受卡片状态过滤，而 openTab 不透传 include 开关。
                   先按内核同款口径预检，取不到就别开空会话（否则用户只看到
                   「当前学习范围内暂无可复习卡片」，不知道这张卡被埋了/暂停了）。 */
                const eligible = await reviewEligibility(info.cardID);
                if (eligible === "inactive" || eligible === "none") {
                    return {ok: false, reason: eligible, cardID: info.cardID, deckID};
                }
                ctx.openTab({
                    card: {
                        type: "all",
                        id: deckID,
                        title: deckName,
                        reviewMode: "reinforcement",
                        cardIDs: [info.cardID],
                    },
                });
                return {ok: true, mode: "reinforcement", cardID: info.cardID, deckID};
            }
            pin = {
                cardID: info.cardID,
                blockID: id,
                deckID,
                card: buildPinCard(deckID, info),
                expiresAt: Date.now() + PIN_TTL_MS,
            };
            ctx.openTab({card: {type: "all", id: deckID, title: deckName}});
            return {ok: true, mode: "pin", cardID: info.cardID, deckID};
        } catch (e) {
            pin = null;
            showMessage("打开闪卡复习失败：" + e.message, 6000, "error");
            return {ok: false, reason: "error", message: e.message};
        }
    };

    /**
     * 预检：这张 V2 卡此刻能不能被「强化复习」会话取到。
     *
     * 内核的强化会话（`StartStudySession`，kernel/flashcard/session.go）跳过每日额度与到期限制，
     * 但仍按卡片状态过滤：暂停 / 埋藏 / 搁置 / editLater / 未解决冲突的卡都被挡在队列外。
     * 而插件 openTab 不透传 includeSuspended / includeBuried / includePaused，于是这张卡一旦
     * 处于这些状态，强化会话队列就是空的 —— 前端显示「当前学习范围内暂无可复习卡片」。
     *
     * 所以照抄内核 `flashcardV2ReinforcementAvailability`（app/src/card/flashcardV2ReinforceScope.ts）
     * 的判定口径：先按正常状态查一次，取不到再放开状态查一次。
     *   · "available" → 能取到，照常开会话；
     *   · "inactive"  → 卡在，但被暂停/埋藏/搁置，需要用户先在闪卡管理里恢复；
     *   · "none"      → 卡根本取不到（editLater / 冲突 / 生成中），同样给明确提示。
     *
     * 接口不存在 / 报错（老内核、查询语法漂移）时一律返回 "unknown" —— 放行原行为，
     * 宁可偶尔开空会话，也不能因为预检失败就挡住正常复习。
     */
    const reviewEligibility = async (cardID) => {
        if (!cardID || typeof api.queryFlashcards !== "function") {
            return "unknown";
        }
        /* 与内核同款查询：editLater == false 且 cardID in [这一张]。 */
        const query = {
            version: 1,
            root: {operator: "and", children: [
                {operator: "predicate", field: "editLater", comparator: "equal", value: false},
                {operator: "predicate", field: "cardID", comparator: "in", value: [cardID]},
            ]},
        };
        const hasCards = async (includeInactive) => {
            const data = await api.queryFlashcards(query, {
                now: Date.now(),
                limit: 1,
                includeBuried: includeInactive,
                includeSuspended: includeInactive,
                includePaused: includeInactive,
            });
            return !!(data && Array.isArray(data.cards) && data.cards.length > 0);
        };
        try {
            if (await hasCards(false)) {
                return "available";
            }
            if (await hasCards(true)) {
                return "inactive";
            }
            return "none";
        } catch (e) {
            return "unknown";
        }
    };

    /** 打开词林卡包的原生复习（不钉卡，按到期队列复习）。 */
    const openDeck = () => {
        if (!isOn() || typeof ctx.openTab !== "function") {
            return false;
        }
        const deckID = cfg().deckID;
        if (!deckID) {
            return false;
        }
        ctx.openTab({card: {type: "all", id: deckID, title: cfg().deckName}});
        return true;
    };

    /** 卸载时还原：把 fetch 还回去、清掉钉卡与自测状态。 */
    const destroy = () => {
        if (origFetch && g) {
            g.fetch = origFetch;
            origFetch = null;
        }
        selfTest = null;
        pin = null;
    };

    return {
        isOn, bind, ensureBound, unboundIds, syncAll, syncOne, handleEvent,
        quizWater: quizWaterFor, quizFert: quizFertFor,
        useWater: useWaterFor, useFert: useFertFor,
        addLedger, cardIds,
        reviewCard, openDeck, reviewEligibility, takePin, hasPin, armSelfTest, destroy,
    };
};

module.exports = {createSync, DOC_ID_RE};
