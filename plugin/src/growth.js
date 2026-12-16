/**
 * 双轨成长（纯函数）：闪卡复习攒「浇水次数」，用户手动浇水；词林做题 = 施肥。
 *
 * 规则（用户 2026-12-16 定）：
 *   · **每次闪卡评分都给对应的树攒一次浇水次数**（bank +1，同日同卡只攒一次），
 *     含 again / hard —— 来复习就是努力，不白跑；
 *   · **评分决定这棵树有多渴**：easy −1 / good 0 / hard +1 / again +2 加到本阶段浇水门槛上，
 *     掌握越好越省水，掌握差要浇更多次、也就得回闪卡多复习几次才攒得够额度。
 *     只调门槛、不扣已有进度，重试不是惩罚；升级后清零，按新阶段重新算；
 *   · **浇水是玩家主动动作**：详情页点「浇水」消耗一次 waterBank → water +1，
 *     播洒水壶动画；次数可累积，想一次浇几棵、一棵浇几次都由用户决定；
 *   · 施肥来自词林自带的做题（填空 / 选择），答对才计；
 *   · **浇水进度满本阶段门槛才解锁施肥**，浇水与施肥都满才升下一阶段；
 *   · 门槛递进：发芽→幼苗 3 浇 1 施；幼苗→小树 5 浇 2 施；小树→成材 8 浇 3 施；成材封顶。
 *
 * 攒次数按「同日同卡」去重（防连刷闪卡）；消耗次数不去重——攒了几次就能浇几次。
 * 树的形态（stage / leafTier）只由 grow.stage 决定 —— 不再由闪卡的 S 投影驱动。
 * 枯萎只跟「多久没照料」有关：浇水 / 施肥 / 任何一次闪卡评分都会刷新 lastCare。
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
/** 闪卡评分 → 本阶段额外需水量的调整：掌握越好越省水，越差越渴。 */
const THIRST_DELTA = {easy: -1, good: 0, hard: 1, again: 2};
/** 额外需水量上下限：最多省 1 次、最多多浇 4 次，避免连续重试把门槛拉爆。 */
const THIRST_MIN = -1;
const THIRST_MAX = 4;

const clampThirst = (n) => Math.max(THIRST_MIN, Math.min(THIRST_MAX, Number(n) | 0));

/** 每张卡的成长字段（与旧 srs / fc 并存，旧数据一个字节不动）。 */
const newGrow = () => ({
    stage: 0,
    water: 0,
    fert: 0,
    /** 本阶段额外需水量：由闪卡评分累积调整，升级时清零。 */
    thirst: 0,
    /** 可浇水次数：每次闪卡评分攒的余额，用户点「浇水」消耗一次。 */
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

/** 掌握度调整后的实际浇水门槛（解锁 / 升级判定都用它）；成材返回 0。 */
const waterNeedOf = (grow) => {
    const need = needOf(grow);
    return need ? Math.max(1, need.water + clampThirst(growOf(grow).thirst)) : 0;
};

/** 双轨进度：给详情页 / 状态栏显示「水 x/y · 肥 x/y · 可浇 N 次 · 施肥是否已解锁」。 */
const progressOf = (grow) => {
    const g = growOf(grow);
    const need = needOf(g);
    const wNeed = waterNeedOf(g);
    return {
        stage: clampStage(g.stage),
        water: g.water | 0,
        fert: g.fert | 0,
        bank: g.bank | 0,
        thirst: clampThirst(g.thirst),
        baseWaterNeed: need ? need.water : 0,
        waterNeed: wNeed,
        fertNeed: need ? need.fert : 0,
        unlocked: !!need && g.water >= wNeed,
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
 * 一次闪卡评分 → 攒一次浇水次数 + 按掌握度调整这棵树有多渴。
 * @param {string} rating again / hard / good / easy（其余当 good 处理）
 *
 * 同日同卡只攒一次（防连刷），thirst 也随之只调一次；刷新 lastCare（来复习就是照料）。
 * 只改 bank 与 thirst，不改 water、不扣已有进度、不升阶段、不播动画——浇水由用户手动触发。
 */
const bankWater = (card, rating, today, nowMs) => {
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
        next.thirst = clampThirst(clampThirst(g.thirst) + (THIRST_DELTA[rating] || 0));
        counted = true;
    }
    return {
        card: applyToCard(card, next, now), grow: next, counted, reason, leveled: false,
        thirst: clampThirst(next.thirst), waterNeed: waterNeedOf(next),
    };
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
 * 浇水 / 施肥都要走这里；做题答错只走 touch（停枯不计数）。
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
        /* 施肥解锁、升级判定都用掌握度调整后的有效门槛。 */
        const eff = {water: waterNeedOf(g), fert: need.fert};
        const r = mutate(next, eff, today);
        counted = !!r.counted;
        reason = r.reason || (counted ? "ok" : "today");
        if (counted && next.water >= eff.water && next.fert >= eff.fert) {
            next.stage = clampStage(next.stage + 1);
            next.water = 0;
            next.fert = 0;
            next.thirst = 0;   // 新阶段按之后的掌握度重新算，不把上一阶的「渴」带过去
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

/** 只停枯不计数：做题答错走这条 —— 来练习了就是照料，答错不是惩罚。 */
const touch = (card, nowMs) => {
    const g = growOf(card);
    const now = typeof nowMs === "number" ? nowMs : Date.now();
    g.lastCare = new Date(now).toISOString();
    return {card: applyToCard(card, g, now), grow: g, counted: false, leveled: false, reason: "touch"};
};

module.exports = {
    DAY_MS, STAGES, LEAF_TIERS, STEPS, GRACE_DAYS,
    THIRST_DELTA, THIRST_MIN, THIRST_MAX, clampThirst,
    newGrow, growOf, clampStage, stageName, leafTierOf, isMature,
    needOf, waterNeedOf, progressOf, overdueOf, applyToCard,
    bankWater, useWater, applyWater, applyFert, touch,
};
