/**
 * 词卡：插件内部的数据模型，以及「词卡 → 生成器参数」的映射。
 *
 * 方案 §2.1：树的形态必须全部来自数据，不能随机。这里只做映射，不做解析 ——
 * 解析（读思源文档、认栏位、认标签）在 parser.js，等《单词卡片规范》定稿后再写。
 *
 * 字段命名尽量贴近方案里的说法；生成器那一侧用的是原型里那套缩写（pos / syl / fn…），
 * 映射集中在 cardToParams() 一处，别处不要直接拼生成器参数。
 */
const core = require("./core.js");

/* ------------------------------------------------------------------ *
 * 标签 → 生成器取值
 * ------------------------------------------------------------------ */

/** 词性 → 骨架键（方案 §2.1：词性决定骨架 + 叶形）。键取自 core.SK。 */
const POS_TO_SKELETON = {
    "n": "n", "n.": "n", "名词": "n",
    "adj": "adj", "adj.": "adj", "形容词": "adj",
    "v": "v", "v.": "v", "动词": "v",
    "phr": "phr", "短语": "phr",
    "pn": "pn", "专名": "pn",
};

/**
 * 词缀 → 词缀族（方案 §4.2）：同一族内不同的词缀不区分叶色。
 * 表里没有的词缀归入「无词缀」，叶色取第 0 档 —— 宁可少画，不假装有。
 */
const AFFIX_TO_FAMILY = {
    // 动词后缀
    "-ize": "vsuf", "-ify": "vsuf", "-en": "vsuf", "-ate": "vsuf",
    // 名词后缀
    "-ity": "nsuf", "-tion": "nsuf", "-ment": "nsuf", "-ness": "nsuf",
    "-sion": "nsuf", "-ance": "nsuf", "-ence": "nsuf", "-ship": "nsuf", "-dom": "nsuf",
    // 前缀
    "un-": "pre", "in-": "pre", "im-": "pre", "dis-": "pre", "ab-": "pre", "re-": "pre",
    "pre-": "pre", "ex-": "pre", "sub-": "pre", "over-": "pre", "extra-": "pre", "mis-": "pre",
    // 形容词后缀
    "-able": "asuf", "-ible": "asuf", "-al": "asuf", "-ous": "asuf", "-ive": "asuf",
    "-ful": "asuf", "-less": "asuf", "-ic": "asuf", "-ical": "asuf",
};

/** 叶量五档（方案 §8.1）：零 / 稀疏 / 正常 / 茂密 / 满冠。不用「10 片叶」这种伪精度。 */
const LEAF_TIER = {zero: 0, sparse: 0.25, normal: 0.5, dense: 0.75, full: 1};

/** 挂果门槛：长成「大树」及以后才显示果子，发芽 / 幼苗 / 小树只长枝叶。 */
const FRUIT_FROM_STAGE = "大树";
const STAGE_ORDER = core.STAGES.map((s) => s.name);
const FRUIT_FROM_INDEX = STAGE_ORDER.indexOf(FRUIT_FROM_STAGE);
const hasFruit = (stage) => {
    const i = STAGE_ORDER.indexOf(stage);
    return i >= 0 && i >= FRUIT_FROM_INDEX;
};

/** 生长阶段 → growth（取值表来自原型 core.STAGES，保持两边一致）。 */
const STAGE_GROWTH = {};
core.STAGES.forEach((s) => {
    STAGE_GROWTH[s.name] = s.growth;
});

/* ------------------------------------------------------------------ *
 * 词卡
 * ------------------------------------------------------------------ */

/**
 * @typedef {Object} Card
 * @property {string}   id         文档 ID —— 种子固定，形态才不会整体跳变（方案 §15）
 * @property {string}   word       词形
 * @property {string}   pos        词性：n / adj / v / phr / pn
 * @property {number}   syl        音节数（音标栏元音簇）→ 主枝数，封顶 4
 * @property {string}   affix      词缀，如 -ity；空串表示无词缀
 * @property {string}   etym       语源：latin / greek / germanic / oriental / ''
 * @property {string}   root       词根栏文本（仅视觉，不参与聚合）
 * @property {string}   fam        林分 key（引用连通分量）
 * @property {string}   phyl       'opp' = 有反义词引用（叶序对生）；否则 'alt'
 * @property {number}   graft      母词引用数 → 嫁接枝
 * @property {string}   graftLeaf  嫁接枝的叶形
 * @property {number}   refs       文章引用次数（反向链接）→ 果
 * @property {number[]} pickedIdx  已摘果的序号（点哪颗摘哪颗，摘走的不再渲染）
 * @property {number}   fn         特殊词形栏：名词条数 → 梅花
 * @property {number}   fv         特殊词形栏：动词条数 → 蝶形花
 * @property {number}   fo         特殊词形栏：其他条数 → 铃形花
 * @property {string}   stage      生长阶段：发芽 / 幼苗 / 小树 / 大树 / 成材
 * @property {string}   leafTier   叶量档：zero / sparse / normal / dense / full
 * @property {number}   overdue    逾期比例（逾期天数 ÷ 应复习间隔），≥ 1 即枯萎
 */

/** 建一张空词卡：解析器与导入流程都从这里起步，字段含义只有这一处定义。 */
const emptyCard = (word, id) => ({
    id: id || "",
    word: word || "",
    pos: "n",
    syl: 1,
    affix: "",
    etym: "",
    root: "",
    fam: "",
    phyl: "alt",
    graft: 0,
    graftLeaf: "broad",
    refs: 0,
    pickedIdx: [],
    fn: 0,
    fv: 0,
    fo: 0,
    stage: "发芽",
    leafTier: "zero",
    overdue: 0,
});

/**
 * 词卡 → 生成器参数。
 *
 * 两条要记住的约定：
 *   · 种子用文档 ID（没有 ID 时退回词形）—— 同一张卡永远长同一棵树，
 *     标签或引用变了只变动动的部分（方案 §15「形态重算」）。
 *   · 枯萎用逾期比例驱动，不用 R（方案 §5.1）：R 衰减太慢，画面上几乎没反应。
 */
const cardToParams = (card) => {
    const skeleton = POS_TO_SKELETON[card.pos] || "n";
    const affixFam = AFFIX_TO_FAMILY[card.affix] || "none";
    const growth = STAGE_GROWTH[card.stage];
    return {
        seed: card.id || card.word,
        word: card.word,
        skeleton,
        leafShape: skeleton === "n" ? "ellipse" : skeleton === "adj" ? "broad" : skeleton === "v" ? "lance" : skeleton === "phr" ? "fan" : "broad",
        syllables: Math.max(1, Math.min(4, card.syl | 0)),
        phyl: card.phyl === "opp" ? "opp" : "alt",
        etym: card.etym || "",
        root: card.root || "",
        affixFam,
        affix: card.affix || "",
        graft: card.graft > 0 ? 1 : 0,
        graftLeaf: card.graftLeaf || "broad",
        tone: core.affixTone(affixFam),
        fruits: hasFruit(card.stage) ? Math.max(0, card.refs | 0) : 0,
        picked: (card.pickedIdx || []).length,
        pickedIdx: (card.pickedIdx || []).slice(),
        formsNoun: card.fn | 0,
        formsVerb: card.fv | 0,
        formsOther: card.fo | 0,
        fruitKind: "auto",
        growth: growth === undefined ? 0 : growth,
        leafAmount: LEAF_TIER[card.leafTier] === undefined ? 0 : LEAF_TIER[card.leafTier],
        wither: Math.max(0, Math.min(1, +card.overdue || 0)),
    };
};

/* ------------------------------------------------------------------ *
 * 示例词表（解析器就绪之前的替身）
 * ------------------------------------------------------------------ */

/**
 * 用原型的 14 张预设词卡生成一份示例数据，让面板在解析器写完之前就能跑起来、
 * 也能验证「用户的词 → 树」这条链路。形态参数直接取预设里的值，
 * 记忆状态按 core.DYN 轮换 —— 和原型林分视图看到的完全一样。
 */
const sampleCards = () => core.WORDS.map((w, i) => {
    const d = core.DYN[i % core.DYN.length];
    /* 示例数据没有文档 ID，种子退回词形 —— 这样和原型长出来的树一模一样，便于对照 */
    const card = emptyCard(w.w, w.w);
    card.pos = w.pos;
    card.syl = w.syl;
    card.affix = w.affix || "";
    card.etym = w.etym || "";
    card.root = w.root || "";
    card.fam = w.fam || "";
    card.phyl = w.phyl || "alt";
    card.graft = w.graft || 0;
    card.graftLeaf = w.graftLeaf || "broad";
    card.refs = w.refs || 0;
    card.fn = w.fn || 0;
    card.fv = w.fv || 0;
    card.fo = w.fo || 0;
    /* 记忆状态：按 DYN 的 growth / leafAmount / wither 反推回档位，绕一圈但保证和原型一致 */
    card.overdue = d.w;
    if (d.g < 0.1) {
        card.stage = "发芽";
        card.leafTier = "zero";
    } else {
        card.stage = d.g < 0.35 ? "幼苗" : d.g < 0.6 ? "小树" : d.g < 0.85 ? "大树" : "成材";
        card.leafTier = d.la <= 0.25 ? "sparse" : d.la <= 0.5 ? "normal" : d.la <= 0.75 ? "dense" : "full";
    }
    return card;
});

module.exports = {
    POS_TO_SKELETON,
    AFFIX_TO_FAMILY,
    LEAF_TIER,
    STAGE_GROWTH,
    FRUIT_FROM_STAGE,
    hasFruit,
    emptyCard,
    cardToParams,
    sampleCards,
};
