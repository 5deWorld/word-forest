/**
 * 双轨成长（growth.js）的测试。
 *
 * 守住民用户定的规矩：
 *   · 当前主路径：任何一次闪卡评分都攒浇水次数（bankWater）→ 用户手动浇水（useWater）+ 做题施肥（applyFert）；
 *   · 评分按掌握度调本阶段浇水门槛：easy −1 / good 0 / hard +1 / again +2（clamp −1..+4）；
 *     掌握差要浇更多次水 → 得回闪卡多复习几次才攒得够额度；只调门槛、不扣已有进度；
 *   · 浇水进度满有效门槛才解锁施肥，双满才升阶段；基础门槛 3/1、5/2、8/3，成材封顶；
 *   · 做题答错只停枯不惩罚（touch）；攒次数同日同卡只一次，浇水消耗不去重；
 *   · 旧 applyWater 留作远期自研 SRS，下面前半段测试仍覆盖它；形态 stage / leafTier 只由阶段决定。
 *
 * 运行：node tests/growth.test.mjs
 */
import {createRequire} from "node:module";
import {dirname, join} from "node:path";
import {fileURLToPath} from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const G = require(join(here, "..", "src", "growth.js"));

let pass = 0;
const fails = [];
const check = (name, fn) => {
    try {
        fn();
        pass++;
    } catch (e) {
        fails.push(name + " —— " + e.message);
    }
};
const assert = (cond, msg) => {
    if (!cond) {
        throw new Error(msg);
    }
};
const eq = (actual, expected, what) => {
    const a = JSON.stringify(actual), b = JSON.stringify(expected);
    if (a !== b) {
        throw new Error((what || "值不符") + "：实际 " + a + "，期望 " + b);
    }
};

const DAY = G.DAY_MS;
const NOW = Date.parse("2026-12-16T12:00:00.000Z");
const card = (over) => Object.assign({id: "b1", word: "analyze", stage: "发芽", leafTier: "zero", overdue: 0, grow: G.newGrow()}, over || {});

check("门槛表：3/1、5/2、8/3，成材封顶", () => {
    eq(G.STEPS, [{water: 3, fert: 1}, {water: 5, fert: 2}, {water: 8, fert: 3}], "门槛");
    eq(G.STAGES, ["发芽", "幼苗", "小树", "成材"], "阶段名");
});

check("新卡：发芽、水肥 0、不枯、施肥未解锁", () => {
    const c = card();
    const p = G.progressOf(c.grow);
    eq([p.stage, p.water, p.fert, p.waterNeed, p.fertNeed, p.unlocked, p.mature],
        [0, 0, 0, 3, 1, false, false], "初始进度");
    eq(G.overdueOf(c.grow, NOW + 365 * DAY), 0, "新卡不枯");
});

check("浇水满 3 次前施肥无效：先浇水才能施肥", () => {
    let c = card();
    /* 浇水没满时施肥：不计、reason=need-water */
    const blocked = G.applyFert(c, "2026-12-16", NOW);
    eq([blocked.counted, blocked.reason, blocked.grow.fert], [false, "need-water", 0], "施肥被挡");
    /* 浇两次水 */
    c = G.applyWater(c, "2026-12-16", NOW).card;
    c = G.applyWater(c, "2026-12-17", NOW + DAY).card;
    eq(G.progressOf(c.grow).water, 2, "浇水 2 次");
    eq(G.progressOf(c.grow).unlocked, false, "还没解锁");
});

check("浇水满门槛后解锁施肥，双满升到幼苗并清零本阶计数", () => {
    let c = card();
    c = G.applyWater(c, "2026-12-16", NOW).card;
    c = G.applyWater(c, "2026-12-17", NOW + DAY).card;
    c = G.applyWater(c, "2026-12-18", NOW + 2 * DAY).card;   // 水 3/3
    eq(G.progressOf(c.grow).unlocked, true, "浇水满解锁");
    eq(G.stageName(c.grow), "发芽", "还没施肥不升级");
    const fert = G.applyFert(c, "2026-12-18", NOW + 2 * DAY); // 肥 1/1
    eq([fert.counted, fert.leveled, fert.reason], [true, true, "leveled"], "施肥后升级");
    eq(G.stageName(fert.card.grow), "幼苗", "升到幼苗");
    eq(G.leafTierOf(fert.card.grow), "sparse", "叶量同步");
    eq([fert.card.grow.water, fert.card.grow.fert], [0, 0], "本阶计数清零");
    eq(G.progressOf(fert.card.grow).waterNeed, 5, "下一阶门槛 5/2");
});

check("同日同卡重复浇水 / 施肥只计一次，但都刷新 lastCare", () => {
    let c = card();
    c = G.applyWater(c, "2026-12-16", NOW).card;
    const again = G.applyWater(c, "2026-12-16", NOW + 3600000);
    eq([again.counted, again.reason, again.grow.water], [false, "today", 1], "同日不重复计");
    c = G.applyWater(c, "2026-12-17", NOW + DAY).card;
    c = G.applyWater(c, "2026-12-18", NOW + 2 * DAY).card;
    c = G.applyFert(c, "2026-12-18", NOW + 2 * DAY).card;
    const fertAgain = G.applyFert(c, "2026-12-18", NOW + 2 * DAY + 1000);
    eq([fertAgain.counted, fertAgain.grow.fert], [false, 0], "同日施肥不重复计（已升阶则 fert=0）");
});

check("again / hard 只停枯，不计数、不掉阶段、不倒扣", () => {
    let c = card();
    c = G.applyWater(c, "2026-12-16", NOW).card;
    c = G.applyWater(c, "2026-12-17", NOW + DAY).card;
    const touched = G.touch(c, NOW + 2 * DAY);
    eq([touched.counted, touched.leveled, touched.reason], [false, false, "touch"], "touch 不计数");
    eq([touched.grow.water, touched.grow.fert], [c.grow.water, c.grow.fert], "计数不变");
    eq(G.stageName(touched.grow), G.stageName(c.grow), "阶段不回退");
});

check("枯萎只由距上次照料的时间决定，宽限随阶段变长", () => {
    let c = card();
    const t = G.applyWater(c, "2026-12-16", NOW).card;   // lastCare = NOW
    eq(G.overdueOf(t.grow, NOW + 7 * DAY), 0, "宽限内不枯");
    eq(G.overdueOf(t.grow, NOW + 7 * DAY + 3.5 * DAY), 0.5, "逾期半个宽限");
    eq(G.overdueOf(t.grow, NOW + 14 * DAY), 1, "逾期一个宽限全枯");
    /* touch 后立刻停枯 */
    const touched = G.touch(t, NOW + 14 * DAY);
    eq(G.overdueOf(touched.grow, NOW + 14 * DAY), 0, "照料后停枯");
});

check("一路走到成材：3/1 → 5/2 → 8/3 后封顶", () => {
    let c = card();
    const step = (n) => Array.from({length: n}, (_, i) => i + 1);
    /* 阶段 0：3 水 1 肥 */
    step(3).forEach((d) => { c = G.applyWater(c, "2026-12-" + String(d).padStart(2, "0"), NOW + d * DAY).card; });
    c = G.applyFert(c, "2026-12-03", NOW + 3 * DAY).card;
    eq(G.stageName(c.grow), "幼苗", "→ 幼苗");
    /* 阶段 1：5 水 2 肥 */
    step(5).forEach((d) => { c = G.applyWater(c, "2026-12-" + String(d + 3).padStart(2, "0"), NOW + (d + 3) * DAY).card; });
    step(2).forEach((d) => { c = G.applyFert(c, "2026-12-" + String(d + 8).padStart(2, "0"), NOW + (d + 8) * DAY).card; });
    eq(G.stageName(c.grow), "小树", "→ 小树");
    /* 阶段 2：8 水 3 肥 */
    step(8).forEach((d) => { c = G.applyWater(c, "2027-01-" + String(d).padStart(2, "0"), NOW + (d + 10) * DAY).card; });
    step(3).forEach((d) => { c = G.applyFert(c, "2027-01-" + String(d + 8).padStart(2, "0"), NOW + (d + 18) * DAY).card; });
    eq([G.stageName(c.grow), G.leafTierOf(c.grow)], ["成材", "full"], "→ 成材满冠");
    eq(G.progressOf(c.grow).mature, true, "成材标记");
    /* 成材后再浇水施肥：不计数 */
    const after = G.applyWater(c, "2027-02-01", NOW + 40 * DAY);
    eq([after.counted, after.reason], [false, "mature"], "成材封顶");
});

check("applyToCard 不改入参，形态与枯萎同步", () => {
    const c = card();
    const g = Object.assign(G.newGrow(), {stage: 2, water: 5, fert: 1, lastCare: new Date(NOW - 40 * DAY).toISOString()});
    const next = G.applyToCard(c, g, NOW);
    eq([next.stage, next.leafTier], ["小树", "dense"], "阶段 / 叶量");
    assert(next.overdue > 0, "久未照料应枯");
    eq([c.stage, c.leafTier, c.overdue], ["发芽", "zero", 0], "入参未改");
});

/* ---- 当前主路径：闪卡攒次数 → 用户手动浇水 ---- */

check("bankWater：同日同卡只攒一次，跨日可再攒，不直接浇水", () => {
    let c = card();
    const one = G.bankWater(c, "good", "2026-12-16", NOW);
    eq([one.counted, one.grow.bank, one.grow.water], [true, 1, 0], "攒一次、不浇水");
    const same = G.bankWater(one.card, "again", "2026-12-16", NOW + 1000);
    eq([same.counted, same.grow.bank, same.reason], [false, 1, "today"], "同日不重复攒");
    eq([same.grow.thirst, same.waterNeed], [0, 3], "同日重复也不改门槛");
    const next = G.bankWater(same.card, "good", "2026-12-17", NOW + DAY);
    eq([next.counted, next.grow.bank], [true, 2], "隔天再攒");
    assert(one.grow.lastCare, "攒次数也刷新照料时间");
});

check("useWater：消耗一次次数 → water +1，可连浇，次数不足无效", () => {
    let c = card();
    c = G.bankWater(c, "good", "2026-12-16", NOW).card;
    c = G.bankWater(c, "good", "2026-12-17", NOW + DAY).card;   // bank=2
    const one = G.useWater(c, NOW + DAY);
    eq([one.counted, one.grow.bank, one.grow.water], [true, 1, 1], "浇一次");
    const two = G.useWater(one.card, NOW + DAY + 1000);
    eq([two.counted, two.grow.bank, two.grow.water], [true, 0, 2], "连浇第二次（不去重）");
    const three = G.useWater(two.card, NOW + DAY + 2000);
    eq([three.counted, three.reason, three.grow.water], [false, "empty", 2], "次数不足无效");
});

check("攒次数 + 手动浇水：双满仍正常升阶段", () => {
    let c = card();
    /* 3 天各攒一次，连浇 3 次 */
    ["2026-12-16", "2026-12-17", "2026-12-18"].forEach((d, i) => {
        c = G.bankWater(c, "good", d, NOW + i * DAY).card;
    });
    [0, 1, 2].forEach((i) => { c = G.useWater(c, NOW + 2 * DAY + i * 1000).card; });
    eq([G.progressOf(c.grow).water, G.progressOf(c.grow).unlocked], [3, true], "浇水满解锁施肥");
    const fert = G.applyFert(c, "2026-12-18", NOW + 3 * DAY);
    eq([fert.counted, fert.leveled, G.stageName(fert.card.grow)], [true, true, "幼苗"], "双满升幼苗");
    eq([fert.card.grow.bank, fert.card.grow.water, fert.card.grow.fert], [0, 0, 0], "升级清零（含未用的次数）");
});

/* ---- 掌握度 → 本阶段浇水门槛 ---- */

check("评分映射：easy −1 / good 0 / hard +1 / again +2，clamp 到 −1..+4", () => {
    eq(G.THIRST_DELTA, {easy: -1, good: 0, hard: 1, again: 2}, "映射表");
    eq([G.THIRST_MIN, G.THIRST_MAX], [-1, 4], "上下限");
    let c = card();
    const e = G.bankWater(c, "easy", "2026-12-16", NOW);
    eq([e.grow.thirst, e.waterNeed, e.grow.bank], [-1, 2, 1], "easy 省水，但仍攒一次");
    const g = G.bankWater(c, "good", "2026-12-16", NOW);
    eq([g.grow.thirst, g.waterNeed], [0, 3], "good 不变");
    const h = G.bankWater(c, "hard", "2026-12-16", NOW);
    eq([h.grow.thirst, h.waterNeed, h.grow.bank], [1, 4, 1], "hard 更渴，也攒一次");
    const a = G.bankWater(c, "again", "2026-12-16", NOW);
    eq([a.grow.thirst, a.waterNeed, a.grow.bank], [2, 5, 1], "again 最渴，也攒一次");
    assert(a.grow.lastCare, "重试也刷新照料时间");
});

check("掌握差 → 门槛更高 → 解锁施肥需要更多浇水次数（也就得更多复习攒额度）", () => {
    let c = card();
    /* 三次 again（不同日）：门槛 3 → 4（clamp 上限），攒到 3 次额度 */
    ["16", "17", "18"].forEach((d, i) => {
        c = G.bankWater(c, "again", "2026-12-" + d, NOW + i * DAY).card;
    });
    eq([G.progressOf(c.grow).thirst, G.progressOf(c.grow).waterNeed, c.grow.bank], [4, 7, 3], "更渴、额度还是会攒");
    [0, 1, 2].forEach((i) => { c = G.useWater(c, NOW + 3 * DAY + i * 1000).card; });
    eq(G.progressOf(c.grow).water, 3, "浇了 3 次");
    eq(G.progressOf(c.grow).unlocked, false, "3 次不够，施肥还没解锁");
    const blocked = G.applyFert(c, "2026-12-19", NOW + 4 * DAY);
    eq([blocked.counted, blocked.reason], [false, "need-water"], "施肥仍被挡");
});

check("掌握好 → 门槛降低 → 少浇几次就能升级；升级后 thirst 清零", () => {
    let c = card();
    /* 连续 easy：thirst 最低 −1，门槛 2；攒 3 次额度（够用） */
    ["16", "17", "18"].forEach((d, i) => {
        c = G.bankWater(c, "easy", "2026-12-" + d, NOW + i * DAY).card;
    });
    eq(G.progressOf(c.grow).waterNeed, 2, "门槛降到 2");
    c = G.useWater(c, NOW + 3 * DAY).card;
    c = G.useWater(c, NOW + 3 * DAY + 1000).card;
    eq(G.progressOf(c.grow).unlocked, true, "浇 2 次就解锁");
    const fert = G.applyFert(c, "2026-12-19", NOW + 4 * DAY);
    eq([fert.counted, fert.leveled, G.stageName(fert.card.grow)], [true, true, "幼苗"], "双满升幼苗");
    eq([fert.card.grow.thirst, G.progressOf(fert.card.grow).waterNeed], [0, 5], "新阶段门槛回到基础 5");
});

check("thirst 有上下限：连刷 again 不拉爆，easy 最多省 1 次", () => {
    let c = card();
    for (let i = 0; i < 10; i++) {
        c = G.bankWater(c, "again", "2026-12-" + String(i + 1).padStart(2, "0"), NOW + i * DAY).card;
    }
    eq(G.progressOf(c.grow).thirst, 4, "上限 +4");
    eq(G.progressOf(c.grow).waterNeed, 7, "3 + 4 = 7");
    eq(G.progressOf(c.grow).water, 0, "已有进度不倒扣");
    let easy = card();
    for (let i = 0; i < 6; i++) {
        easy = G.bankWater(easy, "easy", "2026-12-" + String(i + 1).padStart(2, "0"), NOW + i * DAY).card;
    }
    eq(G.progressOf(easy.grow).thirst, -1, "下限 −1");
    eq(G.progressOf(easy.grow).waterNeed, 2, "3 − 1 = 2");
});

console.log("双轨成长：" + pass + " 项通过，" + fails.length + " 项失败");
if (fails.length) {
    fails.forEach((f) => console.error("  ✗ " + f));
    process.exit(1);
}
