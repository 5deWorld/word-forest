/**
 * 钉卡（pin.js）的测试：把「这棵树对应的闪卡」顶到原生复习队列第一位。
 *
 * 守住四条：
 *   · 目标卡已在到期队列里 → 只挪到队首，其余原样（已到期，评分照常写回闪卡）；
 *   · 目标卡不在队列里（没到期）→ 注入队首，并标记 selfTest（这次评分不写回闪卡）；
 *   · 注入的卡片对象形状必须能喂给思源原生界面（nextDues 0..4 齐全、state 一律 0）；
 *   · 没钉卡 / 队列不合法 → 原样返回，不动任何东西。
 *
 * 运行：node tests/pin.test.mjs
 */
import {createRequire} from "node:module";
import {dirname, join} from "node:path";
import {fileURLToPath} from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const pin = require(join(here, "..", "src", "pin.js"));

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

const NOW = Date.now();
const DAY = 86400000;
const iso = (ms) => new Date(ms).toISOString();
const BLOCK = "20261201000001-aaaaaaa";
const OTHER = "20261201000002-bbbbbbb";

/** getRiffCards 返回的块。 */
const block = (id, cardID, over) => ({
    id,
    riffCardID: cardID,
    riffCard: Object.assign({
        due: iso(NOW + DAY),
        reps: 3,
        lapses: 1,
        state: 2,
        lastReview: iso(NOW - DAY),
    }, over || {}),
});

/** 原生界面的一轮队列。 */
const queue = (cards) => ({
    cards: cards.slice(),
    unreviewedCount: cards.length,
    unreviewedNewCardCount: cards.filter((c) => c.state === 0).length,
    unreviewedOldCardCount: cards.filter((c) => c.state !== 0).length,
});
const card = (id, cardID, state) => ({
    deckID: "deck1", cardID, blockID: id, state: state === undefined ? 2 : state,
    reps: 1, lapses: 0, lastReview: NOW - DAY, nextDues: {1: "1m", 2: "5m", 3: "10m", 4: "6d"},
});

/* ---------- 卡包读卡 ---------- */

check("deckCardOf：没制卡（无 riffCardID）返回 null", () => {
    eq(pin.deckCardOf({id: BLOCK}), null, "无 riffCardID");
    eq(pin.deckCardOf(null), null, "空块");
});

check("deckCardOf：归一化卡片信息（时间转毫秒）", () => {
    const info = pin.deckCardOf(block(BLOCK, "card1"));
    eq([info.blockID, info.cardID, info.state, info.reps, info.lapses], [BLOCK, "card1", 2, 3, 1], "基本字段");
    eq(info.lastReview, NOW - DAY, "lastReview 应转成毫秒");
    assert(typeof info.due === "string" && info.due.length > 0, "due 保留原字符串");
});

check("findDeckCard：按块 ID 找卡，找不到返回 null", () => {
    const blocks = [block(OTHER, "card2"), block(BLOCK, "card1")];
    eq(pin.findDeckCard(blocks, BLOCK).cardID, "card1", "找到");
    eq(pin.findDeckCard(blocks, "nope"), null, "找不到");
    eq(pin.findDeckCard(null, BLOCK), null, "空列表");
});

/* ---------- 注入卡形状 ---------- */

check("buildPinCard：形状能喂给原生界面（nextDues 0..4 齐全、state 一律 0）", () => {
    const c = pin.buildPinCard("deck1", pin.deckCardOf(block(BLOCK, "card1")));
    eq([c.deckID, c.cardID, c.blockID], ["deck1", "card1", BLOCK], "身份字段");
    eq(c.state, 0, "注入卡一律按新卡显示（避免原生界面的「重置」菜单改动闪卡）");
    eq(Object.keys(c.nextDues).sort(), ["0", "1", "2", "3", "4"], "nextDues 键齐全");
    eq(c.nextDues[3], pin.SELF_TEST_DUE, "间隔文案");
    eq([c.reps, c.lapses], [3, 1], "保留真实复习次数");
});

/* ---------- applyPin ---------- */

check("applyPin：目标卡已在队首 → 不动，mode=reorder，不自测", () => {
    const data = queue([card(BLOCK, "card1"), card(OTHER, "card2")]);
    const r = pin.applyPin(data, {cardID: "card1", blockID: BLOCK, card: pin.buildPinCard("deck1", {cardID: "card1", blockID: BLOCK, reps: 0, lapses: 0, lastReview: 0})});
    eq([r.mode, r.selfTest], ["reorder", false], "已到期只挪不动数据");
    eq(data.cards.map((c) => c.cardID), ["card1", "card2"], "顺序不变");
});

check("applyPin：目标卡在队列中间 → 挪到队首，其余顺序不变", () => {
    const data = queue([card(OTHER, "card2"), card("x", "card3"), card(BLOCK, "card1")]);
    const r = pin.applyPin(data, {cardID: "card1", blockID: BLOCK});
    eq([r.mode, r.selfTest], ["reorder", false], "已到期");
    eq(data.cards.map((c) => c.cardID), ["card1", "card2", "card3"], "目标卡到队首，其余保持原顺序");
    eq(data.unreviewedCount, 3, "计数不动");
});

check("applyPin：按 blockID 也能认（cardID 对不上时兜底）", () => {
    const data = queue([card(OTHER, "card2"), card(BLOCK, "cardX")]);
    const r = pin.applyPin(data, {cardID: "card1", blockID: BLOCK});
    eq([r.mode, data.cards[0].cardID], ["reorder", "cardX"], "按块 ID 命中");
});

check("applyPin：目标卡没到期（不在队列里）→ 注入队首并标记自测", () => {
    const data = queue([card(OTHER, "card2")]);
    const injected = pin.buildPinCard("deck1", pin.deckCardOf(block(BLOCK, "card1")));
    const r = pin.applyPin(data, {cardID: "card1", blockID: BLOCK, card: injected});
    eq([r.mode, r.selfTest], ["inject", true], "注入并自测");
    eq(data.cards.map((c) => c.cardID), ["card1", "card2"], "注入卡在队首，原队列跟在后面");
    eq(data.cards[0], injected, "注入的就是构造的那张卡");
    eq([data.unreviewedCount, data.unreviewedNewCardCount], [2, 1], "计数只影响这一轮显示");
});

check("applyPin：队列为空（今天没有到期卡）→ 照样注入队首", () => {
    const data = queue([]);
    const r = pin.applyPin(data, {cardID: "card1", blockID: BLOCK, card: pin.buildPinCard("deck1", {cardID: "card1", blockID: BLOCK, reps: 0, lapses: 0, lastReview: 0})});
    eq([r.mode, r.selfTest, data.cards.length], ["inject", true, 1], "注入一张");
});

check("applyPin：没钉卡 / 队列不合法 / 没有注入卡 → 原样返回", () => {
    const data = queue([card(OTHER, "card2")]);
    eq(pin.applyPin(data, null).mode, "none", "没钉卡");
    eq(pin.applyPin(null, {cardID: "card1"}).mode, "none", "队列为空对象");
    eq(pin.applyPin({cards: null}, {cardID: "card1"}).mode, "none", "cards 不是数组");
    const r = pin.applyPin(data, {cardID: "card1", blockID: BLOCK});
    eq([r.mode, r.selfTest, data.cards.length], ["none", false, 1], "没到期又没带注入卡 → 不动队列");
});

check("applyPin：返回的 cardsData 就是传入的那个对象（原地改）", () => {
    const data = queue([card(OTHER, "card2")]);
    const r = pin.applyPin(data, {cardID: "card1", blockID: BLOCK, card: pin.buildPinCard("deck1", {cardID: "card1", blockID: BLOCK, reps: 0, lapses: 0, lastReview: 0})});
    assert(r.cardsData === data, "应原地改并返回同一个对象");
});

console.log("钉卡：" + pass + " 项通过，" + fails.length + " 项失败");
if (fails.length) {
    fails.forEach((f) => console.error("  ✗ " + f));
    process.exit(1);
}
