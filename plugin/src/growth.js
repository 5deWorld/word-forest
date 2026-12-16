/**
 * 双轨成长（纯函数）：闪卡复习攒「浇水次数」，用户手动浇水；词林做题 = 施肥。
 *
 * 规则（用户 2026-12-16 定）：
 *   · 闪卡答对（good / easy）给**对应的树**攒一次浇水次数（waterBank +1，同日同卡只攒一次）；
 *     again / hard 是努力，不攒次数也不惩罚；
 *   · **浇水是玩家主动动作**：详情页点「浇水」消耗一次 waterBank → water +1，
 *     播洒水壶动画；次数可累积，想一次浇几棵、一棵浇几次都由用户决定；
 *   · 施肥来自词林自带的做题（填空 / 选择），答对才计；
 *   · **浇水进度满本阶段门槛才解锁施肥**，浇水与施肥都满才升下一阶段；
 *   · 门槛递进：发芽→幼苗 3 浇 1 施；幼苗→小树 5 浇 2 施；小树→成材 8 浇 3 施；成材封顶。
 *
 * 攒次数按「同日同卡」去重（防连刷闪卡）；消耗次数不去重——攒了几次就能浇几次。
 * 树的形态（stage / leafTier）只由 grow.stage 决定 —— 不再由闪卡的 S 投影驱动。
 * 枯萎只跟「多久没照料」有关：浇水 / 施肥 / 停枯（again/hard）都会刷新 lastCare。
 *
 * 「今天 / 现在」一律由调用方传进来，保证 Node 里可重复测。
 */
const DAY_MS = 86400000;

/** 阶段名与叶量：索引一致，渲染层照旧吃 stage / leafTier。 */
const STAGES = ["发芽", "幼苗", "小树", "成材"];
const LEAF_TIERS = ["zero", "sparse", "dense", "full"];
/** 升到下一阶段所需：浇水次数 + 施肥次数。最后一项是成材（封顶，无下一阶）。 */
const STEPS = [
    {water: 3, fert: 1},   // 0 发芽 → 1 幼苗
    {water: 5, fert: 2},   // 1 幼苗 → 2 小树
    {water: 8, fert: 3},   // 2 小树 → 3 成材
];
/** 各阶段的耐旱宽限天数：树越大越耐旱。 */
const GRACE_DAYS = [7, 14, 30, 60];

/** 每张卡的成长字段（与旧 srs / fc 并存，旧数据一个字节不动）。 */
const newGrow = () => ({
    stage: 0,
    water: 0,
    fert: 0,
    /** 可浇水次数：闪卡答对攒的余额，用户点「浇水」消耗一次。 */
    bank: 0,
    lastBankDay: "",   // 攒次数的同日去重（防连刷闪卡）
    lastWaterDay: "",  // 浇水的同日去重（远期自研 SRS 才用；消耗次数模式不去重）
    lastFertDay: "",
    lastCare: "",
});

/** 取成长字段（没有就当全新）—— 参数可以是词卡，也可以直接是 grow 对象。 */
const growOf = (x) => Object.assign(newGrow(), (x && x.grow) || (x && x.stage !== undefined && x.water !== undefined ? x : null) || {});

const clampStage = (n) => Math.max(0, Math.min(STAGES.length - 1, Number(n) | 0));

const stageName = (grow) => STAGES[clampStage(growOf(grow).stage)];
const leafTierOf = (grow) => LEAF_TIERS[clampStage(growOf(grow).stage)];
const isMature = (grow) => clampStage(growOf(grow).stage) >= STEPS.length;

/** 当前阶段门槛；成材返回 null。 */
const needOf = (grow) => {
    const s = clampStage(growOf(grow).stage);
    return s < STEPS.length ? STEPS[s] : null;
};

/** 双轨进度：给详情页 / 状态栏显示「水 x/y · 肥 x/y · 施肥是否已解锁」。 */
const progressOf = (grow) => {
    const g = growOf(grow);
    const need = needOf(g);
    return {
        stage: clampStage(g.stage),
        water: g.water | 0,
        fert: g.fert | 0,
        bank: g.bank | 0,
        waterNeed: need ? need.water : 0,
        fertNeed: need ? need.fert : 0,
        unlocked: !!need && g.water >= need.water,
        mature: !need,
    };
};

/** 距最近一次照料超过宽限期才枯；新卡 / 没照料过的卡不枯。 */
const overdueOf = (grow, nowMs) => {
    const g = growOf(grow);
    if (!g.lastCare) {
        return 0;
    }
    const t = Date.parse(g.lastCare);
    if (!Number.isFinite(t)) {
        return 0;
    }
    const now = typeof nowMs === "number" ? nowMs : Date.now();
    const grace = GRACE_DAYS[clampStage(g.stage)] * DAY_MS;
    return Math.max(0, Math.min(1, (now - t - grace) / grace));
};

/** 把 grow 写回卡：形态由 stage 决定，枯萎由 lastCare 决定。不改入参。 */
const applyToCard = (card, grow, nowMs) => {
    const g = growOf(grow);
    return Object.assign({}, card, {
        grow: g,
        stage: stageName(g),
        leafTier: leafTierOf(g),
        overdue: overdueOf(g, nowMs),
    });
};

/**
 * 闪卡答对 → 给这棵树攒一次浇水次数（当前实现）。
 * 同日同卡只攒一次（防连刷闪卡）；刷新 lastCare（来复习就是照料）。
 * 注意：只攒次数，不改 water、不升阶段、不播动画——浇水动作由用户手动触发。
 */
const bankWater = (card, today, nowMs) => {
    const g = growOf(card);
    const now = typeof nowMs === "number" ? nowMs : Date.now();
    const next = Object.assign({}, g, {lastCare: new Date(now).toISOString()});
    let counted = false;
    let reason = "ok";
    if (isMature(g)) {
        reason = "mature";
    } else if (g.lastBankDay === today) {
        reason = "today";
    } else {
        next.bank = (g.bank | 0) + 1;
        next.lastBankDay = today;
        counted = true;
    }
    return {card: applyToCard(card, next, now), grow: next, counted, reason, leveled: false};
};

/**
 * 用户手动浇水 → 消耗一次 waterBank：water +1、刷新 lastCare、可能升阶段。
 * bank 为 0 时不计数（动画由 UI 决定是否播），成材后不可再浇。
 * 消耗不去重：攒了 N 次就能浇 N 次。
 */
const useWater = (card, nowMs) => {
    const g = growOf(card);
    if ((g.bank | 0) <= 0 || isMature(g)) {
        const reason = isMature(g) ? "mature" : "empty";
        return {card: applyToCard(card, g, nowMs), grow: g, counted: false, leveled: false, reason};
    }
    return settle(card, (next) => {
        next.bank = (next.bank | 0) - 1;
        next.water = (next.water | 0) + 1;
        return {counted: true, reason: "ok"};
    }, "", nowMs);
};

/**
 * 记一次「照料」：刷新 lastCare（停枯），必要时升阶段。
 * 浇水 / 施肥都要走这里；again / hard 只走 touch（停枯不计数）。
 */
const settle = (card, mutate, today, nowMs) => {
    const g = growOf(card);
    const now = typeof nowMs === "number" ? nowMs : Date.now();
    const need = needOf(g);
    const next = Object.assign({}, g, {lastCare: new Date(now).toISOString()});
    let counted = false;
    let leveled = false;
    let reason = "ok";
    if (!need) {
        reason = "mature";
    } else {
        const r = mutate(next, need, today);
        counted = !!r.counted;
        reason = r.reason || (counted ? "ok" : "today");
        if (counted && next.water >= need.water && next.fert >= need.fert) {
            next.stage = clampStage(next.stage + 1);
            next.water = 0;
            next.fert = 0;
            /* 日期不重置：升阶后同一天仍不能再浇 / 再施，防止一天冲多级。 */
            leveled = true;
            reason = "leveled";
        }
    }
    return {card: applyToCard(card, next, now), grow: next, counted, leveled, reason};
};

/**
 * 【远期自研 SRS 用】直接浇水：water 进度 +1（同日去重）。
 * 当前主路径不用这个——闪卡答对改走 bankWater 攒次数、用户点浇水走 useWater。
 * 留着供后期恢复 srs 模式时调用。
 */
const applyWater = (card, today, nowMs) => settle(card, (g, need, day) => {
    if (g.lastWaterDay === day) {
        return {counted: false, reason: "today"};
    }
    g.water = (g.water | 0) + 1;
    g.lastWaterDay = day;
    return {counted: true, reason: "ok"};
}, today, nowMs);

/**
 * 施肥（词林做题答对）：只有浇水已满才解锁施肥；同日去重。
 * 浇水未满时 counted=false、reason=need-water —— UI 据此提示「先把水浇满」。
 */
const applyFert = (card, today, nowMs) => settle(card, (g, need, day) => {
    if (g.water < need.water) {
        return {counted: false, reason: "need-water"};
    }
    if (g.lastFertDay === day) {
        return {counted: false, reason: "today"};
    }
    g.fert = (g.fert | 0) + 1;
    g.lastFertDay = day;
    return {counted: true, reason: "ok"};
}, today, nowMs);

/** 只停枯不计数：again / hard 走这条 —— 来复习了就是照料，重试不是惩罚。 */
const touch = (card, nowMs) => {
    const g = growOf(card);
    const now = typeof nowMs === "number" ? nowMs : Date.now();
    g.lastCare = new Date(now).toISOString();
    return {card: applyToCard(card, g, now), grow: g, counted: false, leveled: false, reason: "touch"};
};

module.exports = {
    DAY_MS, STAGES, LEAF_TIERS, STEPS, GRACE_DAYS,
    newGrow, growOf, clampStage, stageName, leafTierOf, isMature,
    needOf, progressOf, overdueOf, applyToCard,
    bankWater, useWater, applyWater, applyFert, touch,
};
