/**
 * 联动桥接层（sync.js）的测试：用假 api / 假面板跑完整闭环。
 *
 * 守住在条：
 *   · 自动制卡（接入必选）：种下后把未绑定的词卡做成闪卡，只写卡包与插件数据，不碰用户笔记；
 *   · 任何一次闪卡评分 = 攒一次浇水次数（不浇水、不播动画），并按掌握度调门槛
 *     （easy −1 / good 0 / hard +1 / again +2）；重试不扣进度，但树更渴、得更多复习；
 *     每卡每天最多攒 3 次、最多囤 9 次；一天可浇多次，每卡每天最多浇 3 次；
 *   · 用户点浇水 useWater = 消耗一次次数 → water +1、播动画、记账本（按次累计）；
 *   · 词林做题答对 = 施肥；浇水未满时施肥无效；
 *   · 树的阶段只由 grow 双轨决定，事件里的旧 reps 一律不信。
 *
 * 运行：node tests/sync.test.mjs
 */
import {createRequire} from "node:module";
import {dirname, join} from "node:path";
import {fileURLToPath} from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const {createStore} = require(join(here, "..", "src", "store.js"));
const {createSync} = require(join(here, "..", "src", "sync.js"));
const {emptyCard} = require(join(here, "..", "src", "cards.js"));
const {newFc} = require(join(here, "..", "src", "flashcard.js"));
const {newGrow} = require(join(here, "..", "src", "growth.js"));

let pass = 0;
const fails = [];
const test = async (name, fn) => {
    try {
        await fn();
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

const ID = "20261201000001-aaaaaaa";
const DAY = 86400000;
const NOW = Date.now();
const iso = (ms) => new Date(ms).toISOString();

/** 造一份 getRiffCardsByBlockIDs 的返回：intervalDays 天后到期。 */
const block = (intervalDays, over) => {
    const o = over || {};
    const lastMs = o.lastReviewMs === undefined ? NOW - DAY : o.lastReviewMs;
    const dueMs = o.dueMs === undefined ? lastMs + intervalDays * DAY : o.dueMs;
    return {
        id: ID,
        riffCardID: o.cardID === undefined ? "card1" : o.cardID,
        riffCard: {
            due: iso(dueMs),
            reps: o.reps === undefined ? 1 : o.reps,
            lapses: o.lapses === undefined ? 0 : o.lapses,
            state: 2,
            lastReview: iso(lastMs),
        },
    };
};

const setup = () => {
    let saved = null;
    const store = createStore({
        loadData: async () => saved,
        saveData: async (name, data) => {
            saved = JSON.parse(JSON.stringify(data));
        },
    });
    store.replace(null);
    store.data.garden = {name: "我的词林", notebook: "nb", path: "/garden"};
    store.data.cards[ID] = Object.assign(emptyCard("analyze", ID), {fc: newFc(), grow: newGrow()});

    const calls = [];
    let snapshot = {blocks: [block(10)]};
    const api = {
        getRiffDecks: async () => {
            calls.push("decks");
            return [];
        },
        createRiffDeck: async (name) => {
            calls.push("create:" + name);
            return {id: "deck1", name};
        },
        addRiffCards: async (deckID, ids) => {
            calls.push("add:" + deckID + ":" + ids.length);
            return {id: deckID, name: "词林", size: ids.length};
        },
        getRiffCardsByBlockIDs: async (ids) => {
            calls.push("snap:" + ids.join(","));
            return snapshot;
        },
        setSnapshot: (s) => {
            snapshot = s;
        },
    };

    const fx = [];
    const panel = {
        flashFx: (a) => {
            if (a) {
                fx.push(["fx", a]);
            }
        },
        onProjection: () => fx.push(["render"]),
    };
    let currentDay = "2026-12-16";
    const sync = createSync({
        store,
        api,
        getPanel: () => panel,
        showMessage: (msg) => fx.push(["msg", msg]),
        today: () => currentDay,
    });
    return {store, api, sync, calls, fx, setDay: (d) => { currentDay = d; }};
};

await test("默认已是 flashcard 模式（接入必选，不是 legacy）", async () => {
    const {sync} = setup();
    eq(sync.isOn(), true, "默认 flashcard");
});

await test("自动制卡：建卡包 + 批量加卡 + 切模式，只写卡包不碰笔记", async () => {
    const {store, sync, calls, fx} = setup();
    const r = await sync.bind({notify: false});
    eq(r.added, 1, "制卡数");
    eq(r.deckID, "deck1", "卡包 ID");
    eq(calls.slice(0, 3), ["decks", "create:词林", "add:deck1:1"], "接口调用顺序");
    eq(store.data.flashcard.mode, "flashcard", "模式");
    eq(store.data.flashcard.boundIds, [ID], "绑定 ID");
    eq(store.data.cards[ID].fc.s, 10, "fc 展示数据已投影");
    eq(store.data.cards[ID].stage, "发芽", "阶段不受闪卡 S 驱动，仍发芽");
    assert(fx.some((x) => x[0] === "render"), "应通知面板重绘");
});

await test("ensureBound 幂等：都已制卡则跳过", async () => {
    const {sync, calls} = setup();
    await sync.bind({notify: false});
    calls.length = 0;
    const r = await sync.ensureBound({notify: false});
    eq([r.added, r.skipped], [0, true], "跳过");
    eq(calls, [], "不再调接口");
});

await test("闪卡 good：回查快照、攒一次浇水次数、不浇水不播动画", async () => {
    const {store, sync, fx} = setup();
    await sync.bind({notify: false});
    fx.length = 0;
    const r = await sync.handleEvent({type: "3", card: {blockID: ID}});
    eq(r.action, null, "攒次数不是浇水动作");
    eq(r.banked, true, "攒了一次次数");
    eq(store.data.cards[ID].grow.bank, 1, "bank +1");
    eq(store.data.cards[ID].grow.water, 0, "water 不直接涨");
    eq(store.data.ledger.water, 0, "账本不在攒次数时记");
    assert(!fx.some((x) => x[0] === "fx"), "攒次数不播动画");
    assert(fx.some((x) => x[0] === "render"), "仍重绘次数显示");
});

await test("手动浇水 useWater：消耗一次次数 → water +1、播动画、记账本", async () => {
    const {store, sync, fx} = setup();
    await sync.bind({notify: false});
    await sync.handleEvent({type: "3", card: {blockID: ID}});  // 攒 1 次
    eq(store.data.cards[ID].grow.bank, 1, "攒了 1 次");
    fx.length = 0;
    const r = sync.useWater(ID);
    eq([r.action, r.counted], ["water", true], "浇水生效");
    eq(store.data.cards[ID].grow.bank, 0, "次数消耗");
    eq(store.data.cards[ID].grow.water, 1, "water +1");
    eq(store.data.ledger.water, 1, "账本记账");
    assert(fx.some((x) => x[0] === "fx" && x[1] === "water"), "播浇水动画");
    assert(fx.some((x) => x[0] === "render"), "浇水后重绘");
});

await test("次数不足时 useWater 无效：不消耗、不播动画、不记账", async () => {
    const {store, sync, fx} = setup();
    await sync.bind({notify: false});
    fx.length = 0;
    const r = sync.useWater(ID);
    eq([r.action, r.counted, r.reason], [null, false, "empty"], "无次数不可浇");
    eq(store.data.ledger.water, 0, "不记账");
    assert(!fx.some((x) => x[0] === "fx"), "不播动画");
});

await test("闪卡 again：也攒一次次数、抬高浇水门槛，但不直接浇水、不播动画", async () => {
    const {store, api, sync, fx} = setup();
    await sync.bind({notify: false});
    api.setSnapshot({blocks: [block(1 / 1440, {lastReviewMs: NOW, dueMs: NOW + 60000, lapses: 1})]});
    fx.length = 0;
    const r = await sync.handleEvent({type: "1", card: {blockID: ID}});
    eq([r.action, r.rating, r.banked, r.thirst, r.waterNeed], [null, "again", true, 2, 5], "again 攒次数 + 更渴");
    eq(store.data.cards[ID].grow.bank, 1, "攒了 1 次");
    eq([store.data.ledger.water, store.data.ledger.fert], [0, 0], "不记账");
    eq([store.data.cards[ID].grow.water, store.data.cards[ID].stage], [0, "发芽"], "不直接浇水、阶段不回退");
    assert(!fx.some((x) => x[0] === "fx"), "again 不播动画");
    assert(store.data.cards[ID].grow.lastCare, "刷新 lastCare 停枯");
});

await test("闪卡 hard +1、easy −1：门槛按掌握度反向调整", async () => {
    const {store, sync, setDay} = setup();
    await sync.bind({notify: false});
    const hard = await sync.handleEvent({type: "2", card: {blockID: ID}});
    eq([hard.thirst, hard.waterNeed, hard.banked], [1, 4, true], "hard 更渴");
    setDay("2026-12-17");
    const easy = await sync.handleEvent({type: "4", card: {blockID: ID}});
    eq([easy.thirst, easy.waterNeed], [0, 3], "easy 把门槛拉回来");
    eq(store.data.cards[ID].grow.bank, 2, "两次评分各攒一次");
});

await test("翻面 / 跳过不是评分：不攒次数、不调门槛、不重绘", async () => {
    const {store, sync, fx} = setup();
    await sync.bind({notify: false});
    fx.length = 0;
    const r = await sync.handleEvent({type: "-1", card: {blockID: ID}});
    eq(r, null, "翻面事件直接忽略");
    eq(store.data.cards[ID].grow.bank, 0, "不攒次数");
    eq(store.data.cards[ID].grow.thirst, 0, "不调门槛");
    assert(!fx.some((x) => x[0] === "render"), "不重绘");
});

await test("同一天可攒多次、连浇多次：每日攒 3 次 / 浇 3 次，账本按次累计", async () => {
    const {store, sync, fx, setDay} = setup();
    await sync.bind({notify: false});
    fx.length = 0;
    await sync.handleEvent({type: "3", card: {blockID: ID}});
    await sync.handleEvent({type: "3", card: {blockID: ID}});
    await sync.handleEvent({type: "3", card: {blockID: ID}});
    eq([store.data.cards[ID].grow.bank, store.data.cards[ID].grow.bankToday], [3, 3], "同日攒 3 次");
    const fourth = await sync.handleEvent({type: "3", card: {blockID: ID}});
    eq([fourth.banked, fourth.reason], [false, "today"], "第 4 次被当日上限挡住");
    setDay("2026-12-17");
    await sync.handleEvent({type: "3", card: {blockID: ID}});
    eq(store.data.cards[ID].grow.bank, 4, "隔天再攒一次");
    /* 连浇 3 次：water +3，账本按有效动作记 3 次 */
    sync.useWater(ID, {quiet: true});
    sync.useWater(ID, {quiet: true});
    sync.useWater(ID, {quiet: true});
    eq(store.data.cards[ID].grow.water, 3, "连浇三次 water +3");
    eq(store.data.ledger.water, 3, "账本按次累计");
    eq(store.data.cards[ID].grow.waterToday, 3, "今日已浇 3 次");
    const blocked = sync.useWater(ID, {quiet: true});
    eq([blocked.counted, blocked.reason], [false, "today"], "当天浇满后不可再浇");
    eq(store.data.ledger.water, 3, "被挡的动作不记账");
});

await test("词林做题施肥：浇水未满无效，满了才计数", async () => {
    const {store, sync} = setup();
    await sync.bind({notify: false});
    const blocked = sync.recordQuiz(ID, true, {quiet: true});
    eq([blocked.counted, blocked.reason], [false, "need-water"], "浇水未满施肥无效");
    /* 攒三次浇水次数（不同日，good 不改门槛），再连浇三次把 water 推到 3 */
    const g = require(join(here, "..", "src", "growth.js"));
    ["2026-12-16", "2026-12-17", "2026-12-18"].forEach((d) => {
        const c = store.data.cards[ID];
        store.data.cards[ID] = g.bankWater(c, "good", d, NOW).card;
    });
    eq(store.data.cards[ID].grow.bank, 3, "攒了 3 次");
    sync.useWater(ID, {quiet: true});
    sync.useWater(ID, {quiet: true});
    sync.useWater(ID, {quiet: true});
    eq(store.data.cards[ID].grow.water, 3, "浇了 3 次");
    const ok = sync.recordQuiz(ID, true, {quiet: true});
    eq([ok.counted, ok.leveled, ok.action], [true, true, "fert"], "施肥生效并升阶段");
    eq(store.data.cards[ID].stage, "幼苗", "升到幼苗");
    eq(store.data.ledger.fert, 1, "施肥账本 +1");
});

await test("做题答错：不惩罚、只停枯，不施肥", async () => {
    const {store, sync} = setup();
    await sync.bind({notify: false});
    const r = sync.recordQuiz(ID, false, {quiet: true});
    eq([r.action, r.counted], [null, false], "答错无动作");
    eq(store.data.ledger.fert, 0, "不计施肥");
    assert(store.data.cards[ID].grow.lastCare, "答错也算照料，停枯");
});

await test("冷对账：闪卡被删的卡 fc 清空，但成长进度不回退", async () => {
    const {store, api, sync, fx} = setup();
    await sync.bind({notify: false});
    /* 攒一次次数并浇下去，留下成长进度 */
    await sync.handleEvent({type: "3", card: {blockID: ID}});
    sync.useWater(ID, {quiet: true});
    const water = store.data.cards[ID].grow.water;
    eq(water, 1, "确实浇过一次");
    api.setSnapshot({blocks: [{id: ID, riffCardID: "", riffCard: null}]});
    fx.length = 0;
    const r = await sync.syncAll();
    eq(r.missing, [ID], "缺卡列表");
    eq(store.data.cards[ID].fc.s, 0, "fc 展示归零");
    eq(store.data.cards[ID].grow.water, water, "成长进度保留");
    eq(fx.filter((x) => x[0] === "render").length, 1, "只重绘一次");
});

console.log("闪卡联动：" + pass + " 项通过，" + fails.length + " 项失败");
if (fails.length) {
    fails.forEach((f) => console.error("  ✗ " + f));
    process.exit(1);
}
