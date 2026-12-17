/**
 * 闪卡 → 树的投影（纯函数，不碰网络 / DOM / 插件状态）。
 *
 * 依据《词林-闪卡成长方案》§4–§5：
 *   · 树是思源闪卡状态的**只读投影**，词林不再自己算到期时间；
 *   · S 取「历史最长成功间隔」，单调不降 —— 复习只可能让树长大；
 *   · again 是努力，不是惩罚：不倒扣 S、不掉叶、不增加枯萎，只刷新 lastReview 停枯；
 *   · 枯萎用 lastReview + S 作为投影到期日，不直接用闪卡的 due（again 会把它压到分钟级）。
 *
 * 「今天 / 现在」一律由调用方传进来，保证 Node 里能重复测。
 */
const DAY_MS = 86400000;

/* 阶段与叶量档位一一对应：发芽 zero / 幼苗 sparse / 小树 normal / 大树 dense / 成材 full。 */
const TIER_SPARSE = 3;
const TIER_NORMAL = 7;
const TIER_DENSE = 30;

const STAGE_ORDER = {"发芽": 0, "幼苗": 1, "小树": 2, "大树": 3, "成材": 4};
const LEAF_ORDER = {zero: 0, sparse: 1, normal: 2, dense: 3, full: 4};

/** 每张卡的闪卡投影字段（与旧的 srs 并存，srs 一个字节都不动）。 */
const newFc = () => ({
    cardID: "",
    s: 0,
    reps: 0,
    lapses: 0,
    due: "",
    lastReview: "",
    stage: "发芽",
    leafTier: "zero",
    syncedAt: "",
});

/** RFC3339 字符串 / 毫秒数 → 毫秒；无效返回 0。 */
const parseTime = (v) => {
    if (v === null || v === undefined || v === "") {
        return 0;
    }
    if (typeof v === "number") {
        return Number.isFinite(v) && v > 0 ? v : 0;
    }
    const t = Date.parse(String(v));
    /* 内核对「从没复习过」的卡不会把 lastReview 置空，而是序列化成零时间
       （0001-01-01T00:00:00Z）—— 解析出来是个负数。必须当成 0，
       否则 due − lastReview 会算出天文数字的间隔，把树直接顶成成材。 */
    return Number.isFinite(t) && t > 0 ? t : 0;
};

/** 阶段 / 叶量只由 S 决定，阶段与叶量档位共用同一套阈值。 */
const stageOf = (s) => {
    const x = Number(s) || 0;
    if (x <= 0) {
        return "发芽";
    }
    if (x < TIER_SPARSE) {
        return "幼苗";
    }
    if (x < TIER_NORMAL) {
        return "小树";
    }
    if (x < TIER_DENSE) {
        return "大树";
    }
    return "成材";
};

const leafTierOf = (s) => {
    const x = Number(s) || 0;
    if (x <= 0) {
        return "zero";
    }
    if (x < TIER_SPARSE) {
        return "sparse";
    }
    if (x < TIER_NORMAL) {
        return "normal";
    }
    if (x < TIER_DENSE) {
        return "dense";
    }
    return "full";
};

/**
 * `/api/riff/getRiffCards`（按卡包列卡）返回的单个块 → 归一化快照。
 * riffCardID 为空表示这块在这个卡包里没制卡，返回 null（调用方据此退回发芽并提示）。
 */
const snapshotOf = (block) => {
    if (!block || typeof block !== "object") {
        return null;
    }
    const rc = block.riffCard || {};
    const cardID = block.riffCardID || "";
    if (!cardID) {
        return null;
    }
    const due = rc.due || "";
    const lastReview = rc.lastReview || "";
    return {
        blockID: block.id || "",
        cardID,
        reps: Math.max(0, Number(rc.reps) || 0),
        lapses: Math.max(0, Number(rc.lapses) || 0),
        state: Number(rc.state) || 0,
        due,
        lastReview,
        dueMs: parseTime(due),
        lastReviewMs: parseTime(lastReview),
    };
};

/** {blocks: []} → {blockID: snapshot}。接口不保证返回顺序，必须按 id 对号入座。 */
const snapshotMap = (data) => {
    const out = {};
    const blocks = (data && data.blocks) || [];
    blocks.forEach((b) => {
        const s = snapshotOf(b);
        if (s && s.blockID) {
            out[s.blockID] = s;
        }
    });
    return out;
};

/**
 * 快照 → 新的 fc 投影。
 *
 * 关键规则：`intervalDays >= 1` 才允许抬 S。FSRS 对 again 会把 due 压到分钟级，
 * 这道门槛让 again 既不成长也不倒扣；冷路径没有事件时同样适用，不需要反推评分。
 */
const project = (snapshot, prev, nowMs) => {
    const p = Object.assign(newFc(), prev || {});
    const t = typeof nowMs === "number" ? nowMs : Date.now();
    const syncedAt = new Date(t).toISOString();
    if (!snapshot || !snapshot.cardID || !snapshot.lastReviewMs) {
        return Object.assign(p, {
            cardID: "", s: 0, reps: 0, lapses: 0, due: "", lastReview: "",
            stage: "发芽", leafTier: "zero", syncedAt,
        });
    }
    const intervalDays = (snapshot.dueMs - snapshot.lastReviewMs) / DAY_MS;
    let s = Number(p.s) || 0;
    if (intervalDays >= 1) {
        s = Math.max(s, intervalDays);
    }
    return Object.assign(p, {
        cardID: snapshot.cardID,
        s,
        reps: snapshot.reps,
        lapses: snapshot.lapses,
        due: snapshot.due,
        lastReview: snapshot.lastReview,
        stage: stageOf(s),
        leafTier: leafTierOf(s),
        syncedAt,
    });
};

/**
 * 枯萎比例：projectedDue = lastReview + S 天。
 * 来复习（含 again）会刷新 lastReview → 立刻停枯；只跟"多久没来"有关。
 */
const overdueOf = (fc, nowMs) => {
    const s = Number(fc && fc.s) || 0;
    const lr = parseTime(fc && fc.lastReview);
    if (!s || !lr) {
        return 0;
    }
    const t = typeof nowMs === "number" ? nowMs : Date.now();
    const projectedDue = lr + s * DAY_MS;
    return Math.max(0, Math.min(1, (t - projectedDue) / (Math.max(1, s) * DAY_MS)));
};

/** 把投影写进词卡：fc 与 stage / leafTier / overdue 保持同步。不改入参。 */
const applyToCard = (card, fc, nowMs) => Object.assign({}, card, {
    fc,
    stage: fc.stage,
    leafTier: fc.leafTier,
    overdue: overdueOf(fc, nowMs),
});

/** click-flashcard-action 的 type → 评分名；-1/-2/-3 等非评分返回 null。 */
const RATING_BY_TYPE = {"1": "again", "2": "hard", "3": "good", "4": "easy"};
const ratingOf = (type) => RATING_BY_TYPE[String(type)] || null;

/**
 * 评分事件 → 评分名，兼容两代思源：
 *   · 3.8.x `click-flashcard-action`：{type: "1".."4", card: {blockID}}
 *   · 3.9.0 `flashcard-review-rating-submitted`：{rating: "again"/"hard"/"good"/"easy", cardID}
 * 翻面 / 跳过等非评分事件返回 null。
 */
const RATING_NAMES = {again: 1, hard: 1, good: 1, easy: 1};
const eventRatingOf = (detail) => {
    if (!detail || typeof detail !== "object") {
        return null;
    }
    if (typeof detail.rating === "string" && RATING_NAMES[detail.rating]) {
        return detail.rating;
    }
    return ratingOf(detail.type);
};

/** stage / leafTier 是否有升档（施肥判定必须用回查后的新投影比旧投影）。 */
const isUpgrade = (before, after) => {
    const b = before || newFc();
    const a = after || newFc();
    const bs = STAGE_ORDER[b.stage] || 0;
    const as = STAGE_ORDER[a.stage] || 0;
    const bl = LEAF_ORDER[b.leafTier] || 0;
    const al = LEAF_ORDER[a.leafTier] || 0;
    return as > bs || al > bl;
};

/**
 * 评分 → 反馈动作（只决定动画与账本，不决定树状态）。
 * good/easy → 浇水；hard 升档 → 施肥，hard 未升档 → 浇水；again → 无动作。
 */
const actionOf = (rating, before, after) => {
    if (rating === "good" || rating === "easy") {
        return "water";
    }
    if (rating === "hard") {
        return isUpgrade(before, after) ? "fert" : "water";
    }
    return null;
};

module.exports = {
    DAY_MS,
    newFc,
    parseTime,
    stageOf,
    leafTierOf,
    snapshotOf,
    snapshotMap,
    project,
    applyToCard,
    overdueOf,
    ratingOf,
    eventRatingOf,
    isUpgrade,
    actionOf,
};
