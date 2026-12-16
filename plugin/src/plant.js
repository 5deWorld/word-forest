/**
 * 种下：把一次扫描的结果并进插件状态。
 *
 * 纯函数模块 —— 不碰思源接口、不碰 DOM，Node 里能直接测。
 * 面板只负责「扫描 → 预览 → 用户点头 → 调这里的 mergeCards() → 存盘」。
 *
 * 两条规矩：
 *   · **预览不落盘**：扫描结果只停在面板的局部变量里，用户确认之前 store.data.cards 一个字节都不动。
 *   · **重扫不丢记忆**：形态参数（词性 / 音节 / 词缀 / 语源 / 引用 …）一律用新解析的覆盖，
 *     记忆状态（阶段 / 叶量 / 逾期 / 已摘果）保留旧值 —— 重新扫描不该把人刚复习出来的进度抹掉。
 *     默认园里删掉的卡也移除；传 {keepRemoved: true} 时保留这些树的原样（插件的监听重扫走这条）。
 */
const {emptyCard} = require("./cards.js");
const {newSrs} = require("./srs.js");
const {newFc} = require("./flashcard.js");
const {newGrow} = require("./growth.js");

/** 记忆状态字段：重扫时保留旧值。别的字段都属于「形态」，用新解析的覆盖。 */
const MEMORY_FIELDS = ["stage", "leafTier", "overdue", "pickedIdx", "srs", "fc", "grow"];

/** 形态字段是否变了（记忆字段不算 —— 那些本来就要保留）。 */
const shapeChanged = (a, b) => {
    const strip = (c) => {
        const o = Object.assign({}, c);
        MEMORY_FIELDS.forEach((f) => {
            delete o[f];
        });
        return JSON.stringify(o);
    };
    return strip(a) !== strip(b);
};

/**
 * 并入一次扫描结果。
 *
 * @param {Object} prev    现有的 文档 ID → Card（可为空对象）
 * @param {Object} scanned 本次扫描解析出的 文档 ID → Card
 * @param {Object} [opt]   {keepRemoved?: boolean} —— 文档已删的树是否保留（默认移除）
 * @returns {{cards: Object, added: string[], updated: string[], kept: string[], removed: string[]}}
 */
const mergeCards = (prev, scanned, opt) => {
    const keepRemoved = !!(opt && opt.keepRemoved);
    const old = prev || {};
    const fresh = scanned || {};
    const cards = {};
    const added = [];
    const updated = [];
    const kept = [];

    Object.keys(fresh).forEach((id) => {
        const next = Object.assign({}, emptyCard(fresh[id].word, id), fresh[id]);
        const before = old[id];
        if (!before) {
            /* 新卡：记忆状态用默认值（发芽 / 零叶 / 无逾期 / 空复习记录）—— 解析器不给记忆状态，
               我们也绝不替用户编造复习记录。 */
            next.srs = newSrs();
            next.fc = newFc();
            next.grow = newGrow();
            cards[id] = next;
            added.push(id);
            return;
        }
        MEMORY_FIELDS.forEach((f) => {
            if (before[f] !== undefined) {
                next[f] = Array.isArray(before[f]) ? before[f].slice() : before[f];
            }
        });
        if (!next.srs) {
            next.srs = newSrs();
        }
        if (!next.fc) {
            next.fc = newFc();
        }
        if (!next.grow) {
            next.grow = newGrow();
        }
        cards[id] = next;
        (shapeChanged(before, next) ? updated : kept).push(id);
    });

    const removed = Object.keys(old).filter((id) => !(id in fresh));
    /* 删了文档不等于不要这棵树 —— 监听重扫走这条：树连同记忆状态原封不动留着。 */
    if (keepRemoved) {
        removed.forEach((id) => {
            cards[id] = old[id];
        });
    }

    return {cards, added, updated, kept, removed};
};

/**
 * 只统计「待种下」的新卡的识别数量，口径与 parser 的 stats 一致。
 * 预览页的「词卡 / 单词 / 短语 / 专有名词」用它代替全量 stats ——
 * 已经种下的树不算在这次要点确认的范围里。
 *
 * @param {Object} cards 本次解析出的 文档 ID → Card（全量）
 * @param {string[]} ids 待种下的卡片 ID（通常是 mergeCards().added）
 * @returns {{docs:number, cards:number, words:number, phrases:number, properNouns:number}}
 */
const pendingStats = (cards, ids) => {
    const list = (ids || []).map((id) => cards && cards[id]).filter(Boolean);
    const count = (pred) => list.filter(pred).length;
    const n = list.length;
    return {
        docs: n,
        cards: n,
        words: count((c) => !/\s/.test(c.word)),
        phrases: count((c) => c.pos === "phr"),
        properNouns: count((c) => c.pos === "pn"),
    };
};

/**
 * 把解析器的 stats 变成预览页要显示的分组。
 *
 * 只做「结构化」，不做「判断」—— 数字原样透传，面板照着画。
 * 格式漂移（未知小节 / 包含匹配 / 内容救回 / 词性靠默认）单独成组，
 * 因为它们正是「先预览再种下」要给人看的东西。
 *
 * @param {Object} stats extractGarden / scanGarden 返回的 stats
 * @returns {Array<{key: string, title: string, rows: Array<[string, string|number]>, note?: string}>}
 */
const previewGroups = (stats) => {
    const s = stats || {};
    const sk = s.skipped || {};
    const links = s.links || {};
    const byKind = links.byKind || {};
    const groups = [];

    groups.push({
        key: "cards",
        title: "认出的词卡",
        rows: [
            ["文档", s.docs || 0],
            ["词卡", s.cards || 0],
            ["单词", s.words || 0],
            ["短语", s.phrases || 0],
            ["专有名词", s.properNouns || 0],
        ],
    });

    const skipRows = [
        ["分组文档", sk.group || 0],
        ["中文占位卡", sk.cjk || 0],
        ["重复标题", sk.duplicate || 0],
        ["空标题", sk.empty || 0],
    ].filter((r) => r[1] > 0);
    if (skipRows.length) {
        const dup = (s.duplicates || []).slice(0, 8).map((d) => d.title);
        groups.push({
            key: "skipped",
            title: "跳过的文档",
            rows: skipRows,
            note: dup.length ? ("重复标题只保留第一张：" + dup.join("、") + ((s.duplicates || []).length > dup.length ? " …" : "")) : "",
        });
    }

    const linkRows = [
        ["连边", links.total || 0],
        ["撞不上标题的关系词", links.unresolved || 0],
        ["被引用的卡", s.withRefs || 0],
        ["引用总次数", s.totalRefs || 0],
    ];
    Object.keys(byKind).sort().forEach((k) => {
        linkRows.push(["· " + k, byKind[k]]);
    });
    groups.push({key: "links", title: "关系与引用", rows: linkRows});

    const drift = [
        ["未知小节", s.unknownSections || 0],
        ["靠包含匹配的卡", s.looseHits || 0],
        ["靠内容特征救回的卡", s.rescuedHits || 0],
        ["词性只能靠默认的卡", s.noPos || 0],
        ["没有标签的卡", s.noTag || 0],
        ["带未识别小节的卡", s.cardsWithExtra || 0],
    ].filter((r) => r[1] > 0);
    if (drift.length) {
        groups.push({
            key: "drift",
            title: "格式漂移",
            rows: drift,
            note: "这些卡照样种下；未识别的小节原样留在卡片里，不会丢。",
        });
    }

    const miss = Object.keys(s.fieldMissing || {})
        .filter((f) => s.fieldMissing[f] > 0)
        .sort((a, b) => s.fieldMissing[b] - s.fieldMissing[a])
        .slice(0, 8)
        .map((f) => [f, s.fieldMissing[f]]);
    if (miss.length) {
        groups.push({
            key: "missing",
            title: "缺栏位的卡（最多的几项）",
            rows: miss,
            note: "缺栏位只影响那几项形态参数，不影响种下。",
        });
    }

    return groups;
};

/**
 * 抽样：按字母序均匀取 n 张，给预览页「看看认出来的对不对」。
 *
 * @param {Object} cards 文档 ID → Card
 * @param {number} n
 * @returns {Array<{id: string, word: string, pos: string, ipa: string, sense: string}>}
 */
const sampleOf = (cards, n) => {
    const list = Object.keys(cards || {}).map((id) => cards[id]).sort((a, b) => {
        const x = String(a.word).toLowerCase();
        const y = String(b.word).toLowerCase();
        return x < y ? -1 : x > y ? 1 : 0;
    });
    const want = Math.max(0, Math.min(list.length, n | 0));
    const out = [];
    for (let i = 0; i < want; i++) {
        const c = list[Math.floor((i + 0.5) * list.length / want)];
        const t = c.text || {};
        const sense = Array.isArray(t.sense) ? t.sense.join("；") : (t.sense || "");
        out.push({
            id: c.id,
            word: c.word,
            pos: c.pos,
            ipa: t.ipa || "",
            sense: sense.length > 60 ? sense.slice(0, 59) + "…" : sense,
        });
    }
    return out;
};

/** 记忆状态是否是「还没复习过」的默认值 —— 状态栏用它提示「这是一片幼苗」。 */
const isFresh = (card) => !card
    || ((card.stage === "发芽" || !card.stage)
        && (card.leafTier === "zero" || !card.leafTier)
        && !(card.overdue > 0)
        && !((card.pickedIdx || []).length)
        && !((card.srs && card.srs.reps) || 0)
        && !((card.fc && card.fc.reps) || 0)
        && !((card.grow && card.grow.water) || 0)
        && !((card.grow && card.grow.fert) || 0));

/** 整片园里有多少张卡还是默认记忆状态。 */
const freshCount = (cards) => Object.keys(cards || {})
    .filter((id) => isFresh(cards[id])).length;

module.exports = {
    MEMORY_FIELDS,
    mergeCards,
    previewGroups,
    pendingStats,
    sampleOf,
    isFresh,
    freshCount,
};
