/**
 * 双轨成长（纯函数）：闪卡复习攒「浇水次数」，用户手动浇水；词林做题 = 施肥。
 *
 * 规则（用户 2026-12-16 定，含「一天可以浇多次」修订）：
 *   · **每次闪卡评分都给对应的树攒一次浇水次数**（bank +1），含 again / hard ——
 *     来复习就是努力，不白跑；**每卡每天最多攒 DAILY_BANK_MAX(3) 次**，
 *     **额度最多囤 BANK_CAP(9) 次**，防连刷也防一次性猛浇；
 *   · **评分决定这棵树有多渴**：easy −1 / good 0 / hard +1 / again +2 加到本阶段浇水门槛上，
 *     掌握越好越省水，掌握差要浇更多次、也就得回闪卡多复习几次才攒得够额度。
 *     只调门槛、不扣已有进度，重试不是惩罚；升级后清零，按新阶段重新算；
 *   · **浇水是玩家主动动作**：详情页点「浇水」消耗一次 bank → water +1，播洒水壶动画；
 *     **每卡每天最多浇 DAILY_WATER_MAX(3) 次**，一天可浇多次但不无限浇；
 *     次数可累积，想一次浇几棵、一棵浇几次都由用户决定；
 *   · 施肥来自词林自带的做题（填空 / 选择），答对才计，同日一次；
 *   · **浇水进度满本阶段门槛才解锁施肥**，浇水与施肥都满才升下一阶段；
 *   · 门槛递进：发芽→幼苗 3 浇 1 施；幼苗→小树 5 浇 2 施；小树→成材 8 浇 3 施；成材封顶。
 *
 * 每日计数按「词卡 + 当天」：bankDay/bankToday 管攒次数、waterDay/waterToday 管浇水，
 * 跨天自动归零；升级不重置当日计数，防止一天冲多级。
 * 树的形态（stage / leafTier）只由 grow.stage 决定 —— 不再由闪卡的 S 投影驱动。
 * 枯萎只跟「多久没照料」有关：浇水 / 施肥 / 任何一次闪卡评分都会刷新 lastCare。
 *
 * 「今天 / 现在」一律由调用方传进来，保证 Node 里可重复测。
 */
const DAY_MS = 86400000;

/** 每卡每天最多攒几次浇水次数（闪卡复习额度）。 */
const DAILY_BANK_MAX = 3;
/** 可浇水次数的囤积上限：约三天的满额，防止攒一大堆后一天冲爆。 */
const BANK_CAP = 9;
/** 每卡每天最多浇几次水：放开「一天一次」，但仍有硬上限。 */
const DAILY_WATER_MAX = 3;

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
    /** 可浇水次数：每次有效闪卡评分攒的余额，用户点「浇水」消耗一次。 */
    bank: 0,
    /** 当日已攒次数（防连刷）：与 bankDay 配对，跨天归零。 */
    bankDay: "",
    bankToday: 0,
    /** 当日已浇次数（每日上限）：与 waterDay 配对，跨天归零。 */
    waterDay: "",
    waterToday: 0,
    lastFertDay: "",
    lastWaterDay: "",  // 浇水的同日去重（远期自研 SRS 的 applyWater 才用）
    lastCare: "",
});

/** 取成长字段（没有就当全新）—— 参数可以是词卡，也可以直接是 grow 对象。 */
const growOf = (x) => Object.assign(newGrow(), (x && x.grow) || (x && x.stage !== undefined && x.water !== undefined ? x : null) || {});

const clampStage = (n) => Math.max(0, Math.min(STAGES.length - 1, Number(n) | 0));

const stageName = (grow) => STAGES[clampStage(growOf(grow).stage)];
const leafTierOf = (grow) => LEAF_TIERS[clampStage(growOf(grow).stage)];
const isMature = (grow) => clampStage(growOf(grow).stage) >= STEPS.length;

/** 当日计数：日期对不上就当 0（跨天自动归零）。 */
const todayCount = (grow, dayField, countField, today) => {
    const g = growOf(grow);
    if (today !== undefined && g[dayField] !== today) {
        return 0;
    }
    return Math.max(0, g[countField] | 0);
};
const bankTodayOf = (grow, today) => todayCount(grow, "bankDay", "bankToday", today);
const waterTodayOf = (grow, today) => todayCount(grow, "waterDay", "waterToday", today);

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

/** 双轨进度：给详情页 / 状态栏显示水肥进度、额度与今日剩余次数。 */
const progressOf = (grow, today) => {
    const g = growOf(grow);
    const need = needOf(g);
    const wNeed = waterNeedOf(g);
    const bankToday = bankTodayOf(g, today);
    const waterToday = waterTodayOf(g, today);
    const waterLeftToday = Math.max(0, DAILY_WATER_MAX - waterToday);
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
        /** 今日额度：攒次数 / 浇水各自的上限与用量。 */
        bankToday,
        bankLeftToday: Math.max(0, DAILY_BANK_MAX - bankToday),
        waterToday,
        waterLeftToday,
        /** 现在真的能浇几次（受额度与每日上限双重约束）。 */
        canWater: Math.min(Math.max(0, g.bank | 0), waterLeftToday),
        dailyBankMax: DAILY_BANK_MAX,
        dailyWaterMax: DAILY_WATER_MAX,
        bankCap: BANK_CAP,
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
 * 每卡每天最多攒 DAILY_BANK_MAX 次（防连刷），额度最多囤 BANK_CAP 次；
 * 每次有效攒次数都调一次 thirst；刷新 lastCare（来复习就是照料）。
 * 只改 bank / thirst 与当日计数，不改 water、不扣已有进度、不升阶段、不播动画——
 * 浇水由用户手动触发。
 */
const bankWater = (card, rating, today, nowMs) => {
    const g = growOf(card);
    const now = typeof nowMs === "number" ? nowMs : Date.now();
    const next = Object.assign({}, g, {lastCare: new Date(now).toISOString()});
    const bankToday = bankTodayOf(g, today);
    let counted = false;
    let reason = "ok";
    if (isMature(g)) {
        reason = "mature";
    } else if (bankToday >= DAILY_BANK_MAX) {
        reason = "today";          // 今天攒次数已满
    } else if ((g.bank | 0) >= BANK_CAP) {
        reason = "full";           // 额度囤满了，先浇一些
    } else {
        next.bank = (g.bank | 0) + 1;
        next.bankDay = today;
        next.bankToday = bankToday + 1;
        next.thirst = clampThirst(clampThirst(g.thirst) + (THIRST_DELTA[rating] || 0));
        counted = true;
    }
    return {
        card: applyToCard(card, next, now), grow: next, counted, reason, leveled: false,
        thirst: clampThirst(next.thirst), waterNeed: waterNeedOf(next),
    };
};

/**
 * 用户手动浇水 → 消耗一次 bank：water +1、刷新 lastCare、可能升阶段。
 * 每天最多浇 DAILY_WATER_MAX 次；额度为 0 / 当日已满 / 成材时不计数。
 * 消耗按次计数、不做「同日同卡」布尔去重：攒了几次、当日额度还有，就能连浇几次。
 */
const useWater = (card, today, nowMs) => {
    const g = growOf(card);
    if (isMature(g)) {
        return {card: applyToCard(card, g, nowMs), grow: g, counted: false, leveled: false, reason: "mature"};
    }
    if ((g.bank | 0) <= 0) {
        return {card: applyToCard(card, g, nowMs), grow: g, counted: false, leveled: false, reason: "empty"};
    }
    if (waterTodayOf(g, today) >= DAILY_WATER_MAX) {
        return {card: applyToCard(card, g, nowMs), grow: g, counted: false, leveled: false, reason: "today"};
    }
    return settle(card, (next, eff, day) => {
        next.bank = (next.bank | 0) - 1;
        next.water = (next.water | 0) + 1;
        next.waterDay = day;
        next.waterToday = waterTodayOf(g, day) + 1;
        return {counted: true, reason: "ok"};
    }, today, nowMs);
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
            /* 当日攒次数 / 浇水计数不重置：升阶后同一天仍有上限，防止一天冲多级。 */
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
    g.waterDay = day;
    g.waterToday = waterTodayOf(g, day) + 1;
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
    DAILY_BANK_MAX, BANK_CAP, DAILY_WATER_MAX,
    THIRST_DELTA, THIRST_MIN, THIRST_MAX, clampThirst,
    newGrow, growOf, clampStage, stageName, leafTierOf, isMature,
    bankTodayOf, waterTodayOf,
    needOf, waterNeedOf, progressOf, overdueOf, applyToCard,
    bankWater, useWater, applyWater, applyFert, touch,
};
