/**
 * 闪卡联动桥接层（sync.js）的测试：用假 api / 假面板跑完整闭环。
 *
 * 守住三条：
 *   · 批量制卡只写卡包与插件数据，不碰用户笔记；
 *   · again 回传后不记账、不播动画，树不倒退且停枯；
 *   · 事件里的旧 reps 一律不信，状态只从回查快照投影。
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
    store.data.cards[ID] = Object.assign(emptyCard("analyze", ID), {fc: newFc()});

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
        /* 真的 panel.flashFx 对 null（again）什么都不做，假面板照此实现 */
        flashFx: (a) => {
            if (a) {
                fx.push(["fx", a]);
            }
        },
        onProjection: () => fx.push(["render"]),
    };
    const sync = createSync({
        store,
        api,
        getPanel: () => panel,
        showMessage: (msg) => fx.push(["msg", msg]),
        today: () => "2026-12-16",
    });
    return {store, api, sync, calls, fx};
};

await test("legacy 模式：不接事件、不调快照", async () => {
    const {sync, calls} = setup();
    const r = await sync.handleEvent({type: "3", card: {blockID: ID}});
    eq(r, null, "返回值");
    eq(calls, [], "不应调接口");
    eq(sync.isOn(), false, "默认 legacy");
});

await test("批量制卡：建卡包 + 批量加卡 + 切模式 + 投影，全程只写卡包", async () => {
    const {store, sync, calls, fx} = setup();
    const r = await sync.bind();
    eq(r.added, 1, "制卡数");
    eq(r.deckID, "deck1", "卡包 ID");
    eq(calls.slice(0, 3), ["decks", "create:词林", "add:deck1:1"], "接口调用顺序");
    eq(store.data.flashcard.mode, "flashcard", "模式已切换");
    eq(store.data.flashcard.boundIds, [ID], "绑定 ID");
    eq(store.data.cards[ID].fc.s, 10, "S 已投影");
    eq(store.data.cards[ID].stage, "小树", "阶段已投影");
    assert(fx.some((x) => x[0] === "render"), "应通知面板重绘");
});

await test("评分 good：回查快照、浇水记账、播浇水动画", async () => {
    const {store, api, sync, fx} = setup();
    await sync.bind();
    api.setSnapshot({blocks: [block(3)]}); // 比已有的 10 天短：S 单调，不倒退
    fx.length = 0;
    const r = await sync.handleEvent({type: "3", card: {blockID: ID}});
    eq(r.action, "water", "动作");
    eq(store.data.ledger.water, 1, "账本 water");
    eq(store.data.cards[ID].fc.s, 10, "S 不因短间隔倒退");
    assert(fx.some((x) => x[0] === "fx" && x[1] === "water"), "应播浇水动画");
});

await test("again：不记账、不播动画、树不倒退且停枯", async () => {
    const {store, api, sync, fx} = setup();
    await sync.bind();                       // S=10，小树
    api.setSnapshot({blocks: [block(1 / 1440, {
        lastReviewMs: NOW,
        dueMs: NOW + 60000,
        lapses: 1,
    })]});
    fx.length = 0;
    const r = await sync.handleEvent({type: "1", card: {blockID: ID}});
    eq(r.action, null, "again 无动作");
    eq(store.data.ledger.water, 0, "不记浇水");
    eq(store.data.ledger.fert, 0, "不记施肥");
    eq(store.data.cards[ID].fc.s, 10, "S 不倒扣");
    eq(store.data.cards[ID].stage, "小树", "阶段不回退");
    eq(store.data.cards[ID].overdue, 0, "枯萎归零");
    assert(!fx.some((x) => x[0] === "fx"), "again 不播任何动画");
});

await test("同一天重复评分：动画照播，账本只记一次", async () => {
    const {store, api, sync, fx} = setup();
    await sync.bind();
    api.setSnapshot({blocks: [block(4)]});
    fx.length = 0;
    await sync.handleEvent({type: "3", card: {blockID: ID}});
    await sync.handleEvent({type: "3", card: {blockID: ID}});
    eq(store.data.ledger.water, 1, "账本只加一次");
    eq(fx.filter((x) => x[0] === "fx" && x[1] === "water").length, 2, "动画播两次");
});

await test("hard 升档施肥，未升档按浇水", async () => {
    const {store, api, sync} = setup();
    await sync.bind();                       // S=10（小树/dense）
    api.setSnapshot({blocks: [block(40)]});  // 升到成材/full
    const up = await sync.handleEvent({type: "2", card: {blockID: ID}});
    eq(up.action, "fert", "升档施肥");
    api.setSnapshot({blocks: [block(40)]});  // 不再升档
    const flat = await sync.handleEvent({type: "2", card: {blockID: ID}});
    eq(flat.action, "water", "未升档浇水");
    eq(store.data.ledger.fert, 1, "施肥只记一次");
});

await test("冷对账：闪卡被删的卡退回发芽，且只通知一次面板", async () => {
    const {store, api, sync, fx} = setup();
    await sync.bind();
    api.setSnapshot({blocks: [{id: ID, riffCardID: "", riffCard: null}]});
    fx.length = 0;
    const r = await sync.syncAll();
    eq(r.missing, [ID], "缺卡列表");
    eq(store.data.cards[ID].stage, "发芽", "退回发芽");
    eq(store.data.cards[ID].fc.s, 0, "S 归零");
    eq(fx.filter((x) => x[0] === "render").length, 1, "只重绘一次");
});

console.log("闪卡联动：" + pass + " 项通过，" + fails.length + " 项失败");
if (fails.length) {
    fails.forEach((f) => console.error("  ✗ " + f));
    process.exit(1);
}
