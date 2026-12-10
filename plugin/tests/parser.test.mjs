/**
 * 词卡解析器（parser.js）的测试。
 *
 * 夹具 tests/fixtures/garden-sample.json 是**真实数据快照**（思源工作空间
 * D:/Home/Notes/SiYuan 笔记本「领域」的 /英语/单词 与 /英语/短语汇总）：
 * docs 是全部文档行，blocks 只含 sample 里的 10 张典型卡片，refs 是反向引用计数。
 *
 * 要守住的是「格式变了也不丢数据」：
 *   · 栏位靠标题文字认，emoji 换掉照样认得；
 *   · 容器标题（词根词缀）不会被误认成栏位；
 *   · 认不出来的小节进 card.extra，不静默丢弃；
 *   · 关系词优先走块引用，没有引用就用纯文本撞标题，撞不上只记 unresolved；
 *   · 中文占位卡跳过、重复标题记进 duplicates；
 *   · 同样的输入必须给出同样的输出（形态不能整体跳变）。
 *
 * 运行：node tests/parser.test.mjs
 */
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
import {dirname, join} from "node:path";
import {fileURLToPath} from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const pluginDir = join(here, "..");
const require = createRequire(import.meta.url);

const P = require(join(pluginDir, "src", "parser.js"));
const fx = JSON.parse(readFileSync(join(here, "fixtures", "garden-sample.json"), "utf8"));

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

const garden = P.extractGarden(fx.docs, fx.blocks, fx.refs);
const card = (id) => garden.cards[id];
const diag = (id) => garden.diags[id];

/* 夹具里的典型卡片 */
const ANALYZE = "20261125131933-jl98k8r";      // 标准卡：词缀标签、词根/词缀/构成齐全
const AGAINST = "20261125162404-kbn89vo";      // 含「词源」栏
const PRODUCE = "20261201221715-3zfqsp5";      // 🥝记忆方式（emoji 变体）
const SPECIFICALLY = "20261125134002-pdbdhup"; // 无标签
const APT = "20261129170556-3kx8t02";          // 3 个字母
const GRADUATE = "20261125133749-vxxkvj2";     // 多词标题 → 短语
const LUCA = "20261125164310-hldhehp";         // 多词且全大写开头 → 专名
const FIGURE_OUT = "20261125131937-34rgmnk";   // 短语汇总里的短语卡
const PLACEHOLDER = "20251223184717-hqglr76";  // 中文标题占位卡
const ADAPT = "20261129170603-lvwtbwa";        // 被文章引用 8 次

/* ------------------------------------------------------------------ *
 * 标题归一化与栏位识别
 * ------------------------------------------------------------------ */

check("emoji 不影响栏位识别", () => {
    eq(P.matchField("🥭解释").field, "sense", "🥭解释");
    eq(P.matchField("🍓解释").field, "sense", "🍓解释");
    eq(P.matchField("🍍解释").field, "sense", "🍍解释");
    eq(P.matchField("🥭记忆方式").field, "memo", "🥭记忆方式");
    eq(P.matchField("🥝记忆方式").field, "memo", "🥝记忆方式");
    eq(P.matchField("🍋‍🟩发音").field, "ipa", "🍋‍🟩发音（ZWJ 序列）");
});

check("容器标题不会被误认成栏位", () => {
    eq(P.matchField("🍇词汇关系").kind, "group", "词汇关系");
    eq(P.matchField("语义关系").kind, "group", "语义关系");
    eq(P.matchField("词根词缀").kind, "group", "词根词缀");
    /* 词根词缀里有「词根」「词缀」，但它只是容器 */
    assert(P.matchField("词根").field === "root", "词根 应是 root");
    assert(P.matchField("词缀").field === "affixText", "词缀 应是 affixText");
});

check("同义说法走包含匹配，并标明来源", () => {
    const m = P.matchField("近义词（核心）");
    eq(m.field, "syn", "近义词（核心）");
    eq(m.how, "loose", "来源");
    eq(P.matchField("英英释义").how, "exact", "英英释义 应精确命中，不被「释义」抢走");
});

check("认不出来的标题不猜", () => {
    eq(P.matchField("随便什么栏位").kind, "unknown", "未知标题");
    eq(P.matchField("   ").kind, "empty", "空标题");
});

/* ------------------------------------------------------------------ *
 * 块 → 小节
 * ------------------------------------------------------------------ */

check("小节按最近的标题祖先归属，且不重复取文本", () => {
    const docs = P.buildDocs(fx.docs.filter((d) => d.id === ANALYZE), fx.blocks);
    eq(docs.length, 1, "文档数");
    const d = docs[0];
    const sense = d.sections.find((s) => s.field === "sense");
    assert(sense, "应认出「解释」");
    /* 列表项和它下面的段落存着同一段文字，只取叶子，不能出现两遍 */
    eq(sense.lines.map((l) => l.text), ["v. 分析；解析；分解（英式拼写 analyse）"], "解释行");
    const syn = d.sections.find((s) => s.field === "syn");
    eq(syn.lines.map((l) => l.text), ["examine、study、evaluate"], "近义词行");
});

check("没有标题归属的行进 lead", () => {
    const docs = P.buildDocs(fx.docs.filter((d) => d.id === FIGURE_OUT), fx.blocks);
    eq(docs[0].lead.length, 0, "figure out 顶部没有无标题行");
});

/* ------------------------------------------------------------------ *
 * 单卡解析
 * ------------------------------------------------------------------ */

check("标准卡：标签给词性与词缀，音标给音节数", () => {
    const c = card(ANALYZE);
    assert(c, "analyze 应被解析");
    eq(c.word, "analyze", "词形");
    eq(c.pos, "v", "词性（标签 词性/v.）");
    eq(diag(ANALYZE).posSrc, "tag", "词性来源");
    eq(c.affix, "ana-", "词缀（标签 词缀/ana-）");
    eq(c.syl, 3, "音节数（/ˈænəlaɪz/ 三个元音簇）");
    eq(c.text.ipa, "/ˈænəlaɪz/", "音标");
    eq(c.text.root, "lys（解开，lysis）", "词根");
    assert(c.text.formation.includes("ana-（分开）+ lys（解开）"), "构成");
    eq(c.phyl, "opp", "有反义词 → 叶序对生");
    eq(c.fn, 1, "特殊词形：名词一条");
});

check("词源栏文本里认语种（不依赖语源标签）", () => {
    const c = card(AGAINST);
    eq(c.etym, "germanic", "against 的词源");
    eq(c.pos, "n", "prep. 归到 n 骨架");
});

check("emoji 变体卡照常解析", () => {
    const c = card(PRODUCE);
    assert(c, "produce 应被解析");
    eq(c.pos, "v", "词性");
    eq(c.etym, "latin", "语源");
    assert(c.text.memo === "" || typeof c.text.memo === "string", "记忆方式字段存在");
});

check("无标签卡：词性从释义文本兜底", () => {
    const c = card(SPECIFICALLY);
    eq(diag(SPECIFICALLY).posSrc, "text", "词性来源");
    eq(c.pos, "adj", "adv. → adj 骨架");
    assert(c.links.some((l) => l.kind === "parent"), "母词栏撞上了卡片标题");
});

check("3 个字母的卡照常导入（规范是建卡约束，不是导入过滤）", () => {
    const c = card(APT);
    assert(c, "apt 应被解析");
    eq(c.word, "apt", "词形");
    eq(c.syl, 1, "音节数");
});

check("多词标题 → 短语；全大写开头 → 专名", () => {
    eq(card(GRADUATE).pos, "phr", "graduate student");
    eq(diag(GRADUATE).posSrc, "shape", "来源");
    eq(card(LUCA).pos, "pn", "Luca Changretta");
});

check("短语卡：没有发音栏，组成单词与语法要点认得出来", () => {
    const c = card(FIGURE_OUT);
    eq(c.pos, "phr", "词性");
    eq(c.text.ipa, "", "无发音");
    eq(c.text.parts, ["figure + out"], "组成单词");
    assert(c.text.grammar.includes("可拆分"), "语法要点");
    assert(!diag(FIGURE_OUT).missing.includes("parts"), "parts 不该算缺失");
});

check("反向引用数落到果上", () => {
    eq(card(ADAPT).refs, 8, "adapt 被引用 8 次");
    assert(garden.stats.totalRefs > 0, "总引用数");
});

/* ------------------------------------------------------------------ *
 * 关系与族
 * ------------------------------------------------------------------ */

check("纯文本关系词撞上标题就建边，撞不上只记 unresolved", () => {
    const c = card(ADAPT);
    assert(c.links.some((l) => l.to === APT && l.kind === "parent"), "adapt → apt 母词边");
    const un = diag(ADAPT).unresolved.map((u) => u.word);
    assert(un.includes("modify"), "modify 没有对应卡片，应进 unresolved");
    assert(!un.includes("apt"), "apt 已建边，不该再算 unresolved");
});

check("族 = 连通分量（adapt 与 apt 同族）", () => {
    eq(card(ADAPT).fam, card(APT).fam, "同族");
    assert(card(ANALYZE).fam !== card(APT).fam, "不相关的词不同族");
});

check("构成里的成分词撞上标题也建边", () => {
    const c = card(GRADUATE);
    assert(c.links.some((l) => l.kind === "formation"), "graduate student 的构成应连到 graduate");
});

/* ------------------------------------------------------------------ *
 * 整片园
 * ------------------------------------------------------------------ */

check("中文占位卡跳过", () => {
    assert(!card(PLACEHOLDER), "表示没问题 不该进词卡");
    assert(garden.stats.skipped.cjk >= 1, "应记进 skipped.cjk");
});

check("重复标题只留一张，并列进 duplicates", () => {
    const dup = garden.stats.duplicates.map((d) => d.title);
    assert(dup.includes("appetizing"), "appetizing 重复");
    const titles = Object.values(garden.cards).map((c) => c.word.toLowerCase());
    eq(titles.length, new Set(titles).size, "词卡标题不应重复");
});

check("字母文档与容器文档算分组，不算词卡", () => {
    assert(garden.stats.skipped.group >= 24, "24 个字母文档 + 容器");
    const words = Object.values(garden.cards).map((c) => c.word);
    assert(!words.includes("A"), "字母文档 A 不该是词卡");
    assert(!words.includes("单词"), "容器文档不该是词卡");
});

check("统计口径自洽", () => {
    const s = garden.stats;
    eq(s.cards, Object.keys(garden.cards).length, "cards 与词卡数一致");
    eq(s.words + s.phrases + s.properNouns, s.cards, "单词 + 短语 + 专名 = 词卡总数");
    assert(s.links.total > 0, "应有连边");
    assert(s.links.unresolved > 0, "应有撞不上的关系词（真实数据就是这样）");
});

check("同样的输入给出同样的输出（确定性）", () => {
    const again = P.extractGarden(fx.docs, fx.blocks, fx.refs);
    eq(JSON.stringify(again.cards), JSON.stringify(garden.cards), "两次解析结果应逐字节相同");
});

/* ------------------------------------------------------------------ *
 * 合成用例：真实数据里还没有的形态
 * ------------------------------------------------------------------ */

const SYN_BOX = "20260203172324-fz7sd60";
const SYN_ROOT = "20260101000000-aaaaaaa";
const SYN_BASE = "20260101000000-bbbbbbb";
const synDocs = [
    {id: SYN_ROOT, content: "synthetic", hpath: "/英语/单词/S/synthetic", tag: "", box: SYN_BOX},
    {id: SYN_BASE, content: "base", hpath: "/英语/单词/B/base", tag: "#词性/n.#", box: SYN_BOX},
];
const blk = (id, type, subtype, content, parent, extra) => Object.assign({
    id, type, subtype, content, markdown: content, parent_id: parent, root_id: SYN_ROOT,
    sort: 5, created: "20260101000000",
}, extra || {});
const synBlocks = [
    blk(SYN_ROOT, "d", "", "synthetic", ""),
    /* 没有「发音」标题，但顶部有一行音标 → 靠内容特征救回 */
    blk("20260101000001-aaaaaab", "p", "", "/ˈsɪnθətɪk/", SYN_ROOT),
    blk("20260101000002-aaaaaac", "h", "h1", "🍓解释", SYN_ROOT),
    blk("20260101000003-aaaaaad", "p", "", "adj. 合成的；人造的", "20260101000002-aaaaaac"),
    /* 母词用块引用（真实卡片里一个都没有，这里验证引用通道） */
    blk("20260101000004-aaaaaae", "h", "h3", "母词", SYN_ROOT),
    blk("20260101000005-aaaaaaf", "p", "", "", "20260101000004-aaaaaae", {
        markdown: '((' + SYN_BASE + ' "base"))==<sup>(基础)</sup>==',
        content: "base",
    }),
    /* 认不出来的小节 → 进 extra，不丢 */
    blk("20260101000006-aaaaaag", "h", "h3", "我的自定义栏位", SYN_ROOT),
    blk("20260101000007-aaaaaah", "p", "", "这里写了点东西", "20260101000006-aaaaaag"),
    /* 列表项 + 段落重复：只应取一次 */
    blk("20260101000008-aaaaaai", "h", "h3", "近义词", SYN_ROOT),
    blk("20260101000009-aaaaaaj", "l", "", "", "20260101000008-aaaaaai"),
    blk("20260101000010-aaaaaak", "i", "", "base", "20260101000009-aaaaaaj"),
    blk("20260101000011-aaaaaal", "p", "", "base", "20260101000010-aaaaaak"),
    /* 目标卡片 */
    Object.assign(blk(SYN_BASE, "d", "", "base", ""), {root_id: SYN_BASE}),
];
const syn = P.extractGarden(synDocs, synBlocks, {[SYN_BASE]: 3});

check("合成：无标题的音标行被救回，来源记为 heuristic", () => {
    const c = syn.cards[SYN_ROOT];
    eq(c.text.ipa, "/ˈsɪnθətɪk/", "音标");
    assert(syn.diags[SYN_ROOT].rescued.ipa === true, "应记 rescued.ipa");
});

check("合成：母词走块引用通道", () => {
    const c = syn.cards[SYN_ROOT];
    assert(c.links.some((l) => l.to === SYN_BASE && l.kind === "parent"), "应按引用 ID 建边");
    eq(c.graft >= 1, true, "母词数 ≥ 1");
});

check("合成：认不出的小节进 extra，原文不丢", () => {
    const c = syn.cards[SYN_ROOT];
    const hit = c.extra.find((e) => e.title === "我的自定义栏位");
    assert(hit, "自定义栏位应进 extra");
    eq(hit.lines, ["这里写了点东西"], "内容");
    assert(syn.diags[SYN_ROOT].unknownSections >= 1, "应记 unknownSections");
});

check("合成：列表项与段落重复只取一次", () => {
    const docs = P.buildDocs(synDocs, synBlocks);
    const d = docs.find((x) => x.id === SYN_ROOT);
    const synSec = d.sections.find((s) => s.field === "syn");
    eq(synSec.lines.map((l) => l.text), ["base"], "近义词行只应有一条");
});

check("合成：解释行里有词性前缀时走文本兜底，不用默认", () => {
    const c = syn.cards[SYN_ROOT];
    eq(syn.diags[SYN_ROOT].posSrc, "text", "词性来源");
    eq(c.pos, "adj", "adj. → adj");
});

/* 既没有标签、释义里也没有词性前缀 → 只能退回默认，但必须标明是默认 */
const BARE = "20260101000000-ccccccc";
const bareDocs = [{id: BARE, content: "bare", hpath: "/英语/单词/B/bare", tag: "", box: SYN_BOX}];
const bareBlocks = [
    Object.assign(blk(BARE, "d", "", "bare", ""), {root_id: BARE}),
    Object.assign(blk("20260101000001-ccccccb", "h", "h1", "🥭解释", BARE), {root_id: BARE}),
    Object.assign(blk("20260101000002-ccccccb", "p", "", "光秃秃的", "20260101000001-ccccccb"), {root_id: BARE}),
];
const bare = P.extractGarden(bareDocs, bareBlocks, {});

check("合成：既无标签也无词性前缀 → 退回默认并标明来源", () => {
    const c = bare.cards[BARE];
    eq(c.pos, "n", "默认骨架");
    eq(bare.diags[BARE].posSrc, "default", "来源必须是 default，不能装作认出来了");
    assert(bare.stats.noPos === 1, "应计入 noPos");
});

/* ------------------------------------------------------------------ *
 * 小工具
 * ------------------------------------------------------------------ */

check("音节数：音标优先，拼写兜底", () => {
    eq(P.syllablesOfIpa("/ˈænəlaɪz/"), 3, "analyze");
    eq(P.syllablesOfIpa("/prəˈdjuːs/"), 2, "produce");
    eq(P.syllablesOfWord("make"), 1, "静默 e 不计");
    eq(P.syllablesOfWord("student"), 2, "student");
});

check("语种识别覆盖规范里的语种表", () => {
    eq(P.etymOf("拉丁 norma「木匠的直角尺」"), "latin", "拉丁");
    eq(P.etymOf("希腊 theos「神」"), "greek", "希腊");
    eq(P.etymOf("古英语 fǣr「危险、灾难」"), "germanic", "古英语");
    eq(P.etymOf("阿拉伯语 kitāb「书」"), "oriental", "阿拉伯");
    eq(P.etymOf("查不到"), "", "认不出就留空");
});

check("标签解析", () => {
    eq(P.parseTags("#词性/v.# #词缀/ana-#"), ["词性/v.", "词缀/ana-"], "标签");
    eq(P.parseTags(""), [], "空标签");
});

check("词性前缀识别：一行里多个词性也能全认出来", () => {
    eq(P.findPosTokens("n. 预先；提前v. 提前；推进"), ["n", "v"], "advance 那种合并写法");
    eq(P.findPosTokens("phr.v. 弄清楚"), ["phr.v"], "phr.v. 整体认");
});

check("块引用解析", () => {
    eq(P.refsOf('((20261125131933-jl98k8r "analysed"))'), [{id: "20261125131933-jl98k8r", anchor: "analysed"}], "带锚文本");
    eq(P.refsOf("没有引用"), [], "无引用");
});

/* ------------------------------------------------------------------ */

console.log("词卡解析器：" + pass + " 项通过，" + fails.length + " 项失败");
if (fails.length) {
    fails.forEach((f) => console.error("  ✗ " + f));
    process.exit(1);
}
