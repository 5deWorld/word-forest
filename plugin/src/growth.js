/**
 * 双轨成长（纯函数）：闪卡复习攒「浇水次数 / 施肥次数」，用户手动浇与施；词林答题也能浇水。
 *
 * 规则（用户 2026-12-17 定，2026-12-30 拆分施肥次数来源）：
 *   · **每次闪卡评分**给对应的树攒 **一次浇水次数（bank +1）**，
 *     含 again / hard —— 来复习就是努力，不白跑；**浇水次数没有上限**，一天攒几次、库存多少都不封顶；
 *     强化复习只送浇水次数，不再送施肥次数；
 *   · **施肥次数只来自词林内置的单词填空题**：答对 → fertBank +1，
 *     **每棵树每天最多攒 QUIZ_FERT_MAX(=3) 次**，答错不攒也不占名额；库存无上限；
 *   · **评分决定这棵树有多渴**：easy −1 / good 0 / hard +1 / again +2 加到本阶段浇水门槛上，
 *     掌握越好越省水，掌握差要浇更多次；只调门槛、不扣已有进度，升级后清零；
 *   · **浇水有两条路**：
 *       a) 答题浇水（插件内置出题）——答对立刻 water +1、播动画，**每天最多浇对 3 次**，答错不浇也不占名额；
 *       b) 次数浇水——用户点按钮消耗一次 bank → water +1、播动画，次数无上限；
 *   · **施肥**：用户点按钮消耗一次 fertBank → fert +1；**浇水满本阶段门槛才解锁施肥**，次数无上限；
 *   · 浇水与施肥都满才升下一阶段；门槛递进：发芽→幼苗 3 浇 1 施；幼苗→小树 5 浇 2 施；
 *     小树→大树 8 浇 3 施；大树→成材 12 浇 4 施；成材封顶。
 *
 * 当日计数按「词卡 + 当天」：quizDay/quizToday 记答题浇对几次（硬上限 3）、
 * fertEarnDay/fertEarnToday 记答对填空题攒了几次施肥次数（硬上限 3）、
 * bankDay/bankToday 记当天闪卡攒了几次、waterDay/waterToday 记当天浇了几次（两条路合计），
 * 跨天自动归零；除两条答题硬上限外，其余计数只用于面板展示、不是闸门；升级不重置当日计数。
 * 树的形态（stage / leafTier）只由 grow.stage 决定 —— 不再由闪卡的 S 投影驱动。
 * 枯萎只跟「多久没照料」有关：浇水 / 施肥 / 任何一次闪卡评分都会刷新 lastCare。
 *
 * 「今天 / 现在」一律由调用方传进来，保证 Node 里可重复测。
 */

const DAY_MS = 86400000;
const STAGES = ["发芽", "幼苗", "小树", "大树", "成材"];
const LEAF_TIERS = ["zero", "sparse", "normal", "dense", "full"];
const STEPS = [{water: 3, fert: 1}, {water: 5, fert: 2}, {water: 8, fert: 3}, {water: 12, fert: 4}];
const GRACE_DAYS = [7, 14, 30, 45, 60];
/** 闪卡评分 → 本阶段额外需水量的调整：掌握越好越省水，越差越渴。 */
const THIRST_DELTA = {easy: -1, good: 0, hard: 1, again: 2};
/** 额外需水量上下限：最多省 1 次、最多多浇 4 次，避免连续重试把门槛拉爆。 */
const THIRST_MIN = -1;
const THIRST_MAX = 4;
/** 答题浇水每天最多浇对 3 次；跨天归零。 */
const QUIZ_WATER_MAX = 3;
/** 每棵树每天最多通过答对填空题攒 3 次施肥次数；跨天归零。 */
const QUIZ_FERT_MAX = 3;

const clampThirst = (n) => Math.max(THIRST_MIN, Math.min(THIRST_MAX, Number(n) | 0));

/** 每张卡的成长字段（与旧 srs / fc 并存，旧数据一个字节不动）。 */
const newGrow = () => ({
    stage: 0,
    water: 0,
    fert: 0,
    /** 本阶段额外需水量：由闪卡评分累积调整，升级时清零。 */
    thirst: 0,
    /** 浇水次数余额：每次闪卡评分攒一次，点「次数浇水」消耗一次；无上限。 */
    bank: 0,
    /** 施肥次数余额：答对单词填空题攒一次，点「施肥」消耗一次；库存无上限。 */
    fertBank: 0,
    /** 当日答题浇对次数（硬上限 3）：与 quizDay 配对，跨天归零。 */
    quizDay: "",
    quizToday: 0,
    /** 当日答对填空题攒的施肥次数（硬上限 3）：与 fertEarnDay 配对，跨天归零。 */
    fertEarnDay: "",
    fertEarnToday: 0,
    /** 当日已攒次数（仅展示）：与 bankDay 配对，跨天归零。 */
    bankDay: "",
    bankToday: 0,
    /** 当日已浇次数（仅展示，两条浇水路合计）：与 waterDay 配对，跨天归零。 */
    waterDay: "",
    waterToday: 0,
    lastFertDay: "",
    lastWaterDay: "",  // 浇水的同日去重（applyWater 才用）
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
const quizTodayOf = (grow, today) => todayCount(grow, "quizDay", "quizToday", today);
const fertEarnTodayOf = (grow, today) => todayCount(grow, "fertEarnDay", "fertEarnToday", today);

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

/** 双轨进度：给详情页 / 状态栏显示水肥进度、次数与今日统计。 */
const progressOf = (grow, today) => {
    const g = growOf(grow);
    const need = needOf(g);
    const wNeed = waterNeedOf(g);
    return {
        stage: clampStage(g.stage),
        water: g.water | 0,
        fert: g.fert | 0,
        bank: g.bank | 0,
        fertBank: g.fertBank | 0,
        thirst: clampThirst(g.thirst),
        baseWaterNeed: need ? need.water : 0,
        waterNeed: wNeed,
        fertNeed: need ? need.fert : 0,
        unlocked: !!need && g.water >= wNeed,
        mature: !need,
        /** 今日统计：答题浇对次数（上限 3）/ 填空攒施肥次数（上限 3）/ 闪卡攒次数 / 浇水次数。 */
        quizToday: quizTodayOf(g, today),
        quizLeft: Math.max(0, QUIZ_WATER_MAX - quizTodayOf(g, today)),
        fertToday: fertEarnTodayOf(g, today),
        fertLeft: Math.max(0, QUIZ_FERT_MAX - fertEarnTodayOf(g, today)),
        bankToday: bankTodayOf(g, today),
        waterToday: waterTodayOf(g, today),
        /** 次数浇水能浇几次：只看 bank 余额，无上限。 */
        canWater: Math.max(0, g.bank | 0),
    };
};

/**
 * 林分视图的「可照料」判定：这棵树现在能不能用攒下的次数推进成长。
 * 浇水未满有效门槛且有浇水次数 → water；浇水已满解锁施肥且有施肥次数 → fert。
 * 两条互斥（施肥需先浇满，所以同一时刻只需要一个角标）；成材返回空。
 * 返回 water / fert 余额供悬停提示与筛选计数复用。
 */
const careAction = (grow, today) => {
    const g = progressOf(grow, today);
    if (g.mature) {
        return {kind: "", water: g.bank, fert: g.fertBank};
    }
    if (g.unlocked && g.fertBank > 0) {
        return {kind: "fert", water: g.bank, fert: g.fertBank};
    }
    if (!g.unlocked && g.bank > 0) {
        return {kind: "water", water: g.bank, fert: g.fertBank};
    }
    return {kind: "", water: g.bank, fert: g.fertBank};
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
 * 一次闪卡评分 → 攒一次浇水次数（bank +1）+ 按掌握度调渴度。
 * @param {string} rating again / hard / good / easy（其余当 good 处理）
 *
 * 强化复习只送浇水次数，不再送施肥次数（施肥次数改由 quizFert 填空题产出）。
 * 浇水次数无上限：每次有效评分都 bank +1，不看当日、不看库存；成材后不再攒。
 * 每次有效攒次数都调一次 thirst；刷新 lastCare（来复习就是照料）。
 * 只改 bank / thirst 与当日计数，不改 water、fert、不升阶段、不播动画——
 * 浇水与施肥都由用户在面板上手动触发。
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
 * 答题攒施肥次数（插件内置单词填空题）：答对 → fertBank +1、刷新 lastCare。
 * 只攒次数、不直接施肥（不改 fert、不升阶段、不播动画）；用户点「施肥」时才消耗。
 * 硬上限：每棵树每天最多攒 QUIZ_FERT_MAX(=3) 次（fertEarnToday），跨天归零；成材不攒。
 * 答错（correct=false）不攒、不占名额，只走 touch 停枯。
 */
const quizFert = (card, correct, today, nowMs) => {
    if (!correct) {
        return touch(card, nowMs);
    }
    const g = growOf(card);
    const now = typeof nowMs === "number" ? nowMs : Date.now();
    const next = Object.assign({}, g, {lastCare: new Date(now).toISOString()});
    let counted = false;
    let reason = "ok";
    if (isMature(g)) {
        reason = "mature";
    } else if (fertEarnTodayOf(g, today) >= QUIZ_FERT_MAX) {
        reason = "today";
    } else {
        next.fertBank = (g.fertBank | 0) + 1;
        next.fertEarnDay = today;
        next.fertEarnToday = fertEarnTodayOf(g, today) + 1;
        counted = true;
    }
    return {card: applyToCard(card, next, now), grow: next, counted, leveled: false, reason};
};

/**
 * 答题浇水（插件内置出题）：答对 → 立刻 water +1、刷新 lastCare、可能升阶段。
 * 硬上限：每天最多浇对 QUIZ_WATER_MAX(=3) 次（quizToday），跨天归零；成材不浇。
 * 浇水已满有效门槛时不计数、不占名额、不播动画，返回 reason=water-full（提示去施肥）。
 * 答错（correct=false）不浇水、不占名额，只走 touch 停枯（来练过就算照料）。
 * 不走 bank、不扣任何余额；浇水当日计数照常 +1（与次数浇水合计展示）。
 */
const quizWater = (card, correct, today, nowMs) => {
    if (!correct) {
        return touch(card, nowMs);
    }
    const g = growOf(card);
    if (isMature(g)) {
        return {card: applyToCard(card, g, nowMs), grow: g, counted: false, leveled: false, reason: "mature"};
    }
    /* 浇水已满门槛：再浇不会推进成长，也不消耗任何次数 / 不播动画，提示去施肥。 */
    if ((g.water | 0) >= waterNeedOf(g)) {
        return {card: applyToCard(card, g, nowMs), grow: g, counted: false, leveled: false, reason: "water-full"};
    }
    if (quizTodayOf(g, today) >= QUIZ_WATER_MAX) {
        return {card: applyToCard(card, g, nowMs), grow: g, counted: false, leveled: false, reason: "today"};
    }
    return settle(card, (next, eff, day) => {
        next.water = (next.water | 0) + 1;
        next.quizDay = day;
        next.quizToday = quizTodayOf(g, day) + 1;
        next.waterDay = day;
        next.waterToday = waterTodayOf(g, day) + 1;
        return {counted: true, reason: "ok"};
    }, today, nowMs);
};

/**
 * 次数浇水（按钮二）→ 消耗一次 bank：water +1、刷新 lastCare、可能升阶段。
 * 次数无上限：只要还有 bank 就能浇，不看当日已浇；次数为 0 / 成材 / 浇水已满时不计数。
 * 浇水满门槛后必须先施肥才能升级，再浇水不消耗 bank、不播动画，返回 reason=water-full。
 * 消耗按次计数、不做「同日同卡」布尔去重：攒了几次就能连浇几次。
 */
const useWater = (card, today, nowMs) => {
    const g = growOf(card);
    if (isMature(g)) {
        return {card: applyToCard(card, g, nowMs), grow: g, counted: false, leveled: false, reason: "mature"};
    }
    /* 水已满门槛：不扣 bank、不播动画，交给界面提示去施肥。 */
    if ((g.water | 0) >= waterNeedOf(g)) {
        return {card: applyToCard(card, g, nowMs), grow: g, counted: false, leveled: false, reason: "water-full"};
    }
    if ((g.bank | 0) <= 0) {
        return {card: applyToCard(card, g, nowMs), grow: g, counted: false, leveled: false, reason: "empty"};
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
            /* 当日攒次数 / 浇水计数不重置：只作今日展示，升级不打断统计。 */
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
 * 施肥（按钮）：消耗一次 fertBank（答对单词填空题攒的施肥次数）→ fert +1。
 * 只有浇水已满才解锁施肥；次数无上限，有几次就能连施几次。
 * 浇水未满 counted=false、reason=need-water；次数不足 reason=empty —— UI 据此提示。
 */
const applyFert = (card, today, nowMs) => settle(card, (g, need, day) => {
    if (g.water < need.water) {
        return {counted: false, reason: "need-water"};
    }
    if ((g.fertBank | 0) <= 0) {
        return {counted: false, reason: "empty"};
    }
    g.fertBank = (g.fertBank | 0) - 1;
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
    THIRST_DELTA, THIRST_MIN, THIRST_MAX, QUIZ_WATER_MAX, QUIZ_FERT_MAX, clampThirst,
    newGrow, growOf, clampStage, stageName, leafTierOf, isMature,
    bankTodayOf, waterTodayOf, quizTodayOf, fertEarnTodayOf,
    needOf, waterNeedOf, progressOf, careAction, overdueOf, applyToCard,
    bankWater, quizWater, quizFert, useWater, applyWater, applyFert, touch,
};
