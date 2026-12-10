/**
 * 词卡解析器 —— 规则表驱动 + 内容特征兜底。
 *
 * 设计前提（来自对真实词库 686 张卡的实测，见 tests/fixtures/garden-sample.json）：
 *   · 卡片格式**不固定**：同一栏位的 emoji 会变（解释有 🥭/🍍/🍓，记忆方式有 🥭/🥝），
 *     栏位名也可能换说法，层级也不统一（「词源」在 H5，「英英释义」在 H3）。
 *   · 关系词（母词 / 近义 / 反义 / 组成单词）**全是纯文本，一个块引用都没有** ——
 *     规范要求引用，实际没落地；解析器不能等它。
 *   · `语源/*` 标签**一张卡都没有**，语源只写在「词源」栏的文本里。
 *
 * 所以这里不写死结构，而是四层识别，**宁可多认、绝不静默丢数据**：
 *
 *   1. 规则表 FIELD_RULES：栏位名 → 字段。先精确匹配，再排除「容器标题」
 *      （词汇关系 / 语义关系 / 词根词缀 这类只装子标题的标题），最后才做包含匹配。
 *      匹配前把标题里的 emoji、空白、markdown 记号全洗掉 —— **只看文字，不看 emoji**。
 *   2. 结构归属：块按 parent_id 找「最近的标题祖先」归入小节，不依赖文档顺序
 *      （思源 blocks.sort 在同一父块下会撞值，排序不可靠）。
 *   3. 内容特征兜底：标题没认出来的小节原样收进 card.extra；已知字段缺失时，
 *      再从无标题行里按内容特征救回（IPA 长得像音标、带词性前缀的行算释义）。
 *   4. 关系词双通道：markdown 里有块引用就用引用（拿得到 ID）；没有就把纯文本切开，
 *      逐个去撞现有卡片标题。撞不上进 unresolved，**不报错、不丢弃**。
 *
 * 每个字段都记来源（exact / loose / heuristic / missing），解析结果给一份预览统计，
 * 格式漂移一眼能看出来 —— 不做静默导入。
 *
 * 纯函数（buildDocs / parseDoc / extractGarden）不碰思源接口，Node 里能直接测；
 * scanGarden 只负责用 SQL 把数据整批拉回来。
 */
const {emptyCard, POS_TO_SKELETON} = require("./cards.js");

/* ------------------------------------------------------------------ *
 * 规则表 —— 想加别名只改这里，不用动逻辑
 * ------------------------------------------------------------------ */

/**
 * 栏位规则。exact 是「洗过之后完全相等」，loose 是「包含」。
 * 顺序无关：先全表查 exact，再全表查 loose。
 */
const FIELD_RULES = [
    {field: "ipa", exact: ["发音", "音标", "读音", "pronunciation", "ipa"], loose: ["发音", "音标"]},
    {field: "sense", exact: ["解释", "释义", "含义", "意思", "词义", "definition", "meaning"], loose: ["解释", "释义", "含义"]},
    {field: "en", exact: ["英英释义", "英文释义", "英语释义", "englishdefinition"], loose: ["英英", "英文释义"]},
    {field: "note", exact: ["补充说明", "备注", "补充"], loose: ["补充说明"]},
    {field: "syn", exact: ["近义词", "同义词", "synonym", "synonyms"], loose: ["近义", "同义"]},
    {field: "ant", exact: ["反义词", "antonym", "antonyms"], loose: ["反义"]},
    {field: "hyper", exact: ["上下义词", "上下位词", "上位词", "下位词"], loose: ["上下义"]},
    {field: "etym", exact: ["词源", "语源", "etymology"], loose: ["词源", "语源"]},
    {field: "root", exact: ["词根", "root"], loose: ["词根"]},
    {field: "parent", exact: ["母词", "父词", "派生自"], loose: ["母词"]},
    {field: "affixText", exact: ["词缀", "affix"], loose: ["词缀"]},
    {field: "formation", exact: ["构成", "构词", "词形构成"], loose: ["构成", "构词"]},
    {field: "forms", exact: ["特殊词形", "词形变化", "不规则词形"], loose: ["特殊词形", "词形"]},
    {
        field: "related",
        exact: ["其他关联词汇", "关联词汇", "相关词汇", "形近词", "近形词", "易混单词", "形近字", "形近短语"],
        loose: ["关联词汇", "形近", "易混"],
    },
    {field: "memo", exact: ["记忆方式", "记忆", "联想", "mnemonic"], loose: ["记忆"]},
    {field: "collocation", exact: ["短语搭配", "搭配", "词组搭配", "collocation"], loose: ["搭配"]},
    {field: "parts", exact: ["组成单词", "组成词", "成分单词"], loose: ["组成单词"]},
    {field: "grammar", exact: ["语法要点", "语法"], loose: ["语法"]},
    {field: "assocPhrases", exact: ["关联短语", "相关短语"], loose: ["关联短语"]},
];

/** 容器标题：自己不是栏位，只装子标题。必须先于 loose 匹配排除，否则「词根词缀」会被当成「词根」。 */
const GROUP_TITLES = ["词汇关系", "语义关系", "词根词缀", "单词卡片", "短语卡片"];

/** 关系栏位 → 边的种类。构成（formation）另外单独处理。 */
const RELATION_FIELDS = [
    {field: "parent", kind: "parent"},
    {field: "syn", kind: "syn"},
    {field: "ant", kind: "ant"},
    {field: "hyper", kind: "hyper"},
    {field: "parts", kind: "parts"},
    {field: "related", kind: "related"},
];

/**
 * 语种 → 生成器的语源取值（core 只认 latin / greek / germanic / oriental / ''）。
 * 语种词表来自《单词卡片规范》的《语种标准表》；规范要求同时打 `语源/xx` 标签，
 * 但实际一张卡都没有，所以这里**从「词源」栏文本里认语种**，标签有就优先用标签。
 */
const LANG_TABLE = [
    {etym: "latin", keys: ["拉丁", "latin"]},
    {etym: "greek", keys: ["希腊", "greek"]},
    {etym: "germanic", keys: ["古英语", "中古英语", "日耳曼", "古诺尔斯", "诺尔斯", "德语", "荷兰语", "英语", "germanic", "oldenglish"]},
    {etym: "latin", keys: ["法语", "诺曼法语", "古法语", "西班牙语", "意大利语", "葡萄牙语", "罗马尼亚语", "french", "latin"]},
    {etym: "oriental", keys: ["阿拉伯", "波斯", "梵语", "希伯来", "日语", "汉语", "中文", "土耳其", "斯拉夫", "凯尔特", "蒙古", "朝鲜", "韩语"]},
];

/**
 * 词性缩写 → 生成器骨架键（core.SK 只有 n / adj / v / phr / pn）。
 * 表格里没有的词性归到最接近的骨架，并在 card.diag.posSrc 里标明是推断来的。
 */
const POS_ALIAS = {
    n: "n", v: "v", vt: "v", vi: "v", adj: "adj", adv: "adj",
    prep: "n", conj: "n", pron: "n", num: "n", art: "n", int: "n",
    phr: "phr", "phr.v": "phr", idiom: "phr", pn: "pn",
};

/** 认词性前缀用的缩写表，长的排前面（phr.v. 要先于 phr.）。 */
const POS_TOKENS = ["phr.v", "idiom", "phr", "adj", "adv", "prep", "conj", "pron", "num", "art", "int", "vt", "vi", "n", "v"];

/** 特殊词形按词性分三类（→ 梅花 / 蝶形花 / 铃形花）。 */
const FORM_NOUN = /名词|复数|不可数/;
const FORM_VERB = /动词|过去式|过去分词|现在分词|第三人称/;

/* ------------------------------------------------------------------ *
 * 小工具
 * ------------------------------------------------------------------ */

const EMOJI_RE = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\uFE0F\u200D]/gu;

/** 标题归一化：洗掉 emoji、空白、markdown 记号与首尾标点，只留文字。 */
const normTitle = (s) => String(s == null ? "" : s)
    .replace(EMOJI_RE, "")
    .replace(/[\s\u3000#*_`>~|]/g, "")
    .replace(/^[\s:：·•\-–—]+|[\s:：·•\-–—]+$/g, "")
    .toLowerCase();

/** 词形归一化（给关系词撞标题用）：小写、压空白、去首尾标点。 */
const normWord = (s) => String(s == null ? "" : s)
    .toLowerCase()
    .replace(/[\s\u3000]+/g, " ")
    .replace(/^[\s'"“”‘’.,;:!?()（）【】\[\]]+|[\s'"“”‘’.,;:!?()（）【】\[\]]+$/g, "")
    .trim();

/** 标题 → 字段。返回 {kind:'field'|'group'|'unknown'|'empty', field, how} */
const matchField = (title) => {
    const n = normTitle(title);
    if (!n) {
        return {kind: "empty", field: "", how: ""};
    }
    for (const r of FIELD_RULES) {
        if (r.exact.includes(n)) {
            return {kind: "field", field: r.field, how: "exact"};
        }
    }
    for (const g of GROUP_TITLES) {
        if (n === g || n.includes(g)) {
            return {kind: "group", field: "", how: ""};
        }
    }
    for (const r of FIELD_RULES) {
        if (r.loose.some((k) => n.includes(k))) {
            return {kind: "field", field: r.field, how: "loose"};
        }
    }
    return {kind: "unknown", field: "", how: ""};
};

/** 思源 tag 字段形如 `#词性/v.# #词缀/ana-#` → ["词性/v.", "词缀/ana-"] */
const parseTags = (tag) => String(tag || "")
    .split(/\s+/)
    .map((t) => t.replace(/^#+|#+$/g, "").trim())
    .filter(Boolean);

/** 从一行里认出词性缩写（按出现顺序，去重）。 */
const findPosTokens = (text) => {
    const s = String(text || "");
    const re = new RegExp("(^|[^A-Za-z])(" + POS_TOKENS.map((t) => t.replace(".", "\\.")).join("|") + ")\\.", "gi");
    const out = [];
    let m;
    while ((m = re.exec(s))) {
        const tok = m[2].toLowerCase();
        if (!out.includes(tok)) {
            out.push(tok);
        }
    }
    return out;
};

/** 音标里的元音簇数 ≈ 音节数。 */
const IPA_VOWELS = /[aeiouyɑɐɒæəɚɛɜɝɪɔʊʌʏœøɯɤɨʉɵ]+/gi;
const syllablesOfIpa = (ipa) => {
    const s = String(ipa || "").replace(/[\/[\]]/g, "");
    const m = s.match(IPA_VOWELS);
    return m ? m.length : 0;
};
/** 没有音标时按拼写估：元音簇数，静默 e 不计。 */
const syllablesOfWord = (word) => {
    let s = String(word || "").toLowerCase().replace(/[^a-z]/g, "");
    if (s.length > 2 && /e$/.test(s) && !/[aeiouy]e$/.test(s)) {
        s = s.slice(0, -1);
    }
    const m = s.match(/[aeiouy]+/g);
    return m ? m.length : 0;
};

/** 从「词源」文本（或语源标签值）里认语种。 */
const etymOf = (text) => {
    const s = String(text || "").toLowerCase();
    if (!s) {
        return "";
    }
    for (const row of LANG_TABLE) {
        if (row.keys.some((k) => s.includes(k))) {
            return row.etym;
        }
    }
    return "";
};

/** 块引用：((20261125131933-jl98k8r "文中词形")) → {id, anchor} */
const REF_RE = /\(\(([0-9]{14}-[a-z0-9]{7})(?:\s+["'“]([^"'”]*)["'”])?\)\)/g;
const refsOf = (markdown) => {
    const out = [];
    let m;
    REF_RE.lastIndex = 0;
    while ((m = REF_RE.exec(String(markdown || "")))) {
        out.push({id: m[1], anchor: m[2] || ""});
    }
    return out;
};

/**
 * 关系行 → 候选词（通道 B：纯文本）。
 * 括号里的注释先洗掉，再按顿号 / 逗号 / 分号 / 斜杠 / 加号 / 箭头切。
 */
const relationCandidates = (text) => {
    const cleaned = String(text || "")
        .replace(/（[^）]*）/g, " ")
        .replace(/\([^)]*\)/g, " ")
        .replace(/^(名词|动词|形容词|副词|介词|连词|代词|复数|过去式|过去分词|现在分词|第三人称单数)\s*/, "");
    const parts = cleaned.split(/[、，,;；/｜|]+|\s+\+\s+|\s*(?:→|->|=>)\s*/);
    const out = [];
    for (const p of parts) {
        const t = p.replace(/^\s*(?:n|v|vt|vi|adj|adv|prep|conj|pron)\.\s*/i, "").trim();
        if (!t || !/[A-Za-z]/.test(t)) {
            continue;
        }
        out.push(t);
    }
    return out;
};

/** 构成栏里的拉丁成分（如 `ana-（分开）+ lys（解开）→ …` 里的 ana- / lys）。 */
const formationTokens = (text) => {
    const cleaned = String(text || "").replace(/（[^）]*）/g, " ").replace(/\([^)]*\)/g, " ");
    const out = [];
    const re = /[A-Za-z][A-Za-z'-]*/g;
    let m;
    while ((m = re.exec(cleaned))) {
        out.push(m[0]);
    }
    return out;
};

/* ------------------------------------------------------------------ *
 * 第一层：块 → 文档小节
 * ------------------------------------------------------------------ */

const cmpBlock = (a, b) => {
    const sa = Number(a.sort), sb = Number(b.sort);
    if (Number.isFinite(sa) && Number.isFinite(sb) && sa !== sb) {
        return sa - sb;
    }
    const ca = String(a.created || ""), cb = String(b.created || "");
    if (ca !== cb) {
        return ca < cb ? -1 : 1;
    }
    return String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0;
};

const levelOf = (block) => {
    const m = /^h(\d)$/.exec(String(block.subtype || ""));
    return m ? Number(m[1]) : 0;
};

/**
 * 把 SQL 行拼成文档 + 小节。
 *
 * @param {Array} docRows   文档行（type='d'）：{id, content, hpath, tag, box}
 * @param {Array} blockRows 块行：{id, type, subtype, content, markdown, parent_id, root_id, sort, created}
 * @returns {Array} [{id, title, hpath, box, tags, sections, lead, hasChildren}]
 */
const buildDocs = (docRows, blockRows) => {
    const kids = new Map();
    for (const b of blockRows) {
        if (!b.parent_id) {
            continue;
        }
        if (!kids.has(b.parent_id)) {
            kids.set(b.parent_id, []);
        }
        kids.get(b.parent_id).push(b);
    }
    for (const arr of kids.values()) {
        arr.sort(cmpBlock);
    }

    const byRoot = new Map();
    for (const b of blockRows) {
        if (!byRoot.has(b.root_id)) {
            byRoot.set(b.root_id, []);
        }
        byRoot.get(b.root_id).push(b);
    }

    /* 哪些文档有子文档 —— 思源里「文件夹」就是带子文档的文档，靠 hpath 前缀判断 */
    const parentHpaths = new Set();
    for (const d of docRows) {
        const hp = String(d.hpath || "");
        const i = hp.lastIndexOf("/");
        if (i > 0) {
            parentHpaths.add(hp.slice(0, i));
        }
    }

    return docRows.map((d) => {
        const sections = [];
        const lead = [];
        const own = byRoot.get(d.id) || [];

        const walk = (node, section) => {
            for (const child of kids.get(node.id) || []) {
                const grand = kids.get(child.id);
                const isLeaf = !grand || grand.length === 0;
                if (child.type === "h") {
                    const m = matchField(child.content);
                    const sec = {
                        id: child.id,
                        title: String(child.content || "").trim(),
                        level: levelOf(child),
                        kind: m.kind,
                        field: m.field || "",
                        how: m.how || "",
                        lines: [],
                    };
                    sections.push(sec);
                    walk(child, sec);
                    continue;
                }
                /* 段落永远取文本（它可能带嵌套列表）；列表项 / 列表只在是叶子时取，
                   否则会和它下面的段落重复 —— 思源里列表项与段落存着同一段文字。 */
                if (child.type === "p" || isLeaf) {
                    const text = String(child.content || "").trim();
                    if (text) {
                        (section ? section.lines : lead).push({
                            id: child.id,
                            text,
                            markdown: String(child.markdown || ""),
                            refs: refsOf(child.markdown),
                        });
                    }
                }
                walk(child, section);
            }
        };

        const self = own.find((b) => b.id === d.id) || {id: d.id};
        walk(self, null);

        return {
            id: d.id,
            title: String(d.content || "").trim(),
            hpath: String(d.hpath || ""),
            box: d.box || "",
            tags: parseTags(d.tag),
            sections,
            lead,
            hasChildren: parentHpaths.has(String(d.hpath || "")),
        };
    });
};

/* ------------------------------------------------------------------ *
 * 第二层：文档 → 词卡
 * ------------------------------------------------------------------ */

/**
 * @param doc   buildDocs 的一项
 * @param ctx   {cardIds: Set, titleIndex: Map(normWord → docId), refMap: {docId: n}}
 * @returns {{card: Object, diag: Object, links: Array, unresolved: Array}}
 */
const parseDoc = (doc, ctx) => {
    const cardIds = (ctx && ctx.cardIds) || new Set();
    const titleIndex = (ctx && ctx.titleIndex) || new Map();
    const refMap = (ctx && ctx.refMap) || {};

    const fields = {};          // 字段 → 行数组
    const fieldHow = {};        // 字段 → 识别方式
    const extra = [];           // 没认出来的小节，原样留着
    let unknownSections = 0;

    for (const sec of doc.sections) {
        if (sec.kind === "field") {
            if (!fields[sec.field]) {
                fields[sec.field] = [];
                fieldHow[sec.field] = sec.how;
            }
            fields[sec.field].push(...sec.lines);
        } else if (sec.kind === "unknown") {
            unknownSections++;
            if (sec.lines.length) {
                extra.push({title: sec.title, lines: sec.lines.map((l) => l.text)});
            }
        }
        /* group / empty：容器或空标题，内容已经归到子标题上，不用管 */
    }

    const linesOf = (f) => (fields[f] || []).map((l) => l.text);
    const textOf = (f) => linesOf(f).join(" ").trim();

    /* ---- 内容特征兜底：已知字段缺失时，从无标题行里救 ---- */
    const rescued = {};
    if (!fields.ipa && doc.lead.length) {
        const hit = doc.lead.find((l) => /^[/[].*[/\]]$/.test(l.text) && /[ˈˌæɑəɪʊʌθðʃʒŋ]/.test(l.text));
        if (hit) {
            fields.ipa = [hit];
            rescued.ipa = true;
        }
    }
    if (!fields.sense && doc.lead.length) {
        const hit = doc.lead.find((l) => findPosTokens(l.text).length > 0);
        if (hit) {
            fields.sense = [hit];
            rescued.sense = true;
        }
    }

    /* ---- 词性：标签优先，其次释义文本里的词性前缀 ---- */
    const posTags = doc.tags.filter((t) => t.startsWith("词性/")).map((t) => t.slice(3));
    const posFromText = findPosTokens(textOf("sense"));
    const posAll = [];
    for (const p of posTags.concat(posFromText)) {
        const key = POS_ALIAS[String(p).toLowerCase().replace(/\.$/, "")] || POS_TO_SKELETON[p] || "";
        if (key && !posAll.includes(key)) {
            posAll.push(key);
        }
    }
    let posSrc = "tag";
    if (!posTags.length) {
        posSrc = posFromText.length ? "text" : "default";
    }

    /* ---- 短语 / 专名：多词标题，或带「组成单词 / 语法要点」的卡 ---- */
    const words = doc.title.split(/\s+/).filter(Boolean);
    const isPhraseCard = words.length > 1 || !!(fields.parts || fields.grammar);
    const upperCount = words.filter((w) => /^[A-Z]/.test(w)).length;
    let pos = posAll[0] || "n";
    if (isPhraseCard) {
        pos = upperCount >= 2 ? "pn" : "phr";
        posSrc = "shape";
    }

    /* ---- 形态参数 ---- */
    const ipa = textOf("ipa");
    const syl = Math.max(1, syllablesOfIpa(ipa) || syllablesOfWord(doc.title) || 1);

    const affixTags = doc.tags.filter((t) => t.startsWith("词缀/")).map((t) => t.slice(3));
    const affixText = linesOf("affixText").join(" ");
    const affix = affixTags[0] || (affixText.match(/[A-Za-z][A-Za-z-]*/) || [""])[0] || "";

    const etymTags = doc.tags.filter((t) => t.startsWith("语源/")).map((t) => t.slice(3));
    const etym = etymTags.length ? (etymOf(etymTags[0]) || "") : etymOf(textOf("etym"));

    const forms = linesOf("forms");
    let fn = 0, fv = 0, fo = 0;
    for (const line of forms) {
        if (FORM_NOUN.test(line)) {
            fn++;
        } else if (FORM_VERB.test(line)) {
            fv++;
        } else {
            fo++;
        }
    }

    /* ---- 关系：引用优先，纯文本撞标题兜底 ---- */
    const links = [];
    const unresolved = [];
    const addEdge = (kind, targetId) => {
        if (!cardIds.has(targetId) || targetId === doc.id) {
            return false;
        }
        if (!links.some((l) => l.to === targetId && l.kind === kind)) {
            links.push({to: targetId, kind});
        }
        return true;
    };

    for (const rel of RELATION_FIELDS) {
        for (const line of fields[rel.field] || []) {
            for (const r of line.refs) {
                addEdge(rel.kind, r.id);
            }
            for (const cand of relationCandidates(line.text)) {
                const whole = normWord(cand);
                /* 「undergraduate 本科生」这种带中文注释的：整串撞不上就只拿拉丁部分再试 */
                const latin = normWord(cand.replace(/[^\x20-\x7e]/g, " "));
                const tries = latin && latin !== whole ? [whole, latin] : [whole];
                let matched = false;
                for (const t of tries) {
                    if (!t) {
                        continue;
                    }
                    if (titleIndex.has(t)) {
                        addEdge(rel.kind, titleIndex.get(t));
                        matched = true;
                        continue;
                    }
                    /* 整串撞不上，再按单词试（应对「examine study evaluate」这种空格分隔） */
                    if (t.includes(" ")) {
                        for (const w of t.split(" ")) {
                            const id = titleIndex.get(w);
                            if (id && addEdge(rel.kind, id)) {
                                matched = true;
                            }
                        }
                    }
                }
                if (!matched && whole) {
                    unresolved.push({kind: rel.kind, word: cand});
                }
            }
        }
    }
    /* 构成里的成分词：只连撞得上标题的，撞不上的一律不管（词缀、词根本来就不建卡） */
    for (const line of fields.formation || []) {
        for (const r of line.refs) {
            addEdge("formation", r.id);
        }
        for (const tok of formationTokens(line.text)) {
            const id = titleIndex.get(normWord(tok));
            if (id) {
                addEdge("formation", id);
            }
        }
    }

    const card = emptyCard(doc.title, doc.id);
    card.pos = pos;
    card.syl = syl;
    card.affix = affix;
    card.etym = etym;
    card.root = textOf("root");
    card.phyl = linesOf("ant").length ? "opp" : "alt";
    card.graft = links.filter((l) => l.kind === "parent" || l.kind === "formation").length;
    card.refs = Number(refMap[doc.id] || 0);
    card.fn = fn;
    card.fv = fv;
    card.fo = fo;

    /* 展示用的原文：面板详情直接读这些，不回头再查思源 */
    card.posAll = posAll;
    card.text = {
        ipa,
        sense: linesOf("sense"),
        en: textOf("en"),
        note: textOf("note"),
        memo: textOf("memo"),
        collocation: linesOf("collocation"),
        syn: linesOf("syn"),
        ant: linesOf("ant"),
        hyper: linesOf("hyper"),
        root: textOf("root"),
        etym: textOf("etym"),
        formation: textOf("formation"),
        forms,
        parts: linesOf("parts"),
        grammar: textOf("grammar"),
        assocPhrases: linesOf("assocPhrases"),
        related: linesOf("related"),
        affixText: linesOf("affixText"),
    };
    card.extra = extra;
    card.links = links;

    const missing = FIELD_RULES
        .map((r) => r.field)
        .filter((f) => !fields[f] || !fields[f].length);

    const diag = {
        posSrc,
        fieldHow,
        rescued,
        unknownSections,
        missing,
        unresolved,
    };

    return {card, diag, links, unresolved};
};

/* ------------------------------------------------------------------ *
 * 第三层：整片园
 * ------------------------------------------------------------------ */

/** 并查集：把连边合成「族」，fam 取族里最小的文档 ID（稳定，形态不会乱跳）。 */
const makeUnion = () => {
    const parent = new Map();
    const find = (x) => {
        if (!parent.has(x)) {
            parent.set(x, x);
        }
        let r = x;
        while (parent.get(r) !== r) {
            r = parent.get(r);
        }
        let c = x;
        while (parent.get(c) !== r) {
            const nx = parent.get(c);
            parent.set(c, r);
            c = nx;
        }
        return r;
    };
    const union = (a, b) => {
        const ra = find(a), rb = find(b);
        if (ra === rb) {
            return;
        }
        if (ra < rb) {
            parent.set(rb, ra);
        } else {
            parent.set(ra, rb);
        }
    };
    return {find, union};
};

/** 标题含中日韩字符 → 视为占位卡（用户已确认跳过）。 */
const CJK_RE = /[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]/;

/**
 * @param {Array} docRows
 * @param {Array} blockRows
 * @param {Object} refMap  文档 ID → 反向引用数
 * @returns {{cards: Object, stats: Object, docs: Array}}
 */
const extractGarden = (docRows, blockRows, refMap) => {
    const docs = buildDocs(docRows, blockRows);
    const refs = refMap || {};

    /* 先定「谁是词卡」：有子文档的是分组；单字母标题是分组；中文标题是占位卡 */
    const skipped = {group: 0, cjk: 0, empty: 0, duplicate: 0};
    const cardDocs = [];
    const seenTitle = new Map();
    const duplicates = [];
    for (const d of docs) {
        if (!d.title) {
            skipped.empty++;
            continue;
        }
        if (d.hasChildren || /^[A-Za-z]$/.test(d.title)) {
            skipped.group++;
            continue;
        }
        if (CJK_RE.test(d.title)) {
            skipped.cjk++;
            continue;
        }
        const key = normWord(d.title);
        if (seenTitle.has(key)) {
            skipped.duplicate++;
            duplicates.push({title: d.title, id: d.id, sameAs: seenTitle.get(key)});
            continue;
        }
        seenTitle.set(key, d.id);
        cardDocs.push(d);
    }

    const cardIds = new Set(cardDocs.map((d) => d.id));
    const titleIndex = new Map(cardDocs.map((d) => [normWord(d.title), d.id]));

    const cards = {};
    const diags = {};
    const allLinks = [];
    for (const d of cardDocs) {
        const r = parseDoc(d, {cardIds, titleIndex, refMap: refs});
        cards[d.id] = r.card;
        diags[d.id] = r.diag;
        allLinks.push(...r.links.map((l) => ({from: d.id, to: l.to, kind: l.kind})));
    }

    /* 族：连边合成连通分量 */
    const uf = makeUnion();
    for (const l of allLinks) {
        uf.union(l.from, l.to);
    }
    for (const id of Object.keys(cards)) {
        cards[id].fam = uf.find(id);
    }

    /* 预览统计 —— 格式漂移靠它暴露 */
    const list = Object.values(cards);
    const tagCount = new Map(cardDocs.map((d) => [d.id, d.tags.length]));
    const count = (pred) => list.filter(pred).length;
    const fieldMissing = {};
    for (const r of FIELD_RULES) {
        fieldMissing[r.field] = count((c) => {
            const v = c.text ? c.text[r.field] : undefined;
            return !(Array.isArray(v) ? v.length : v);
        });
    }
    const looseHits = Object.values(diags).filter((d) => Object.values(d.fieldHow).includes("loose")).length;
    const rescuedHits = Object.values(diags).filter((d) => Object.keys(d.rescued).length).length;

    const stats = {
        docs: docs.length,
        cards: list.length,
        words: count((c) => !/\s/.test(c.word)),
        phrases: count((c) => c.pos === "phr"),
        properNouns: count((c) => c.pos === "pn"),
        skipped,
        duplicates,
        noTag: count((c) => !tagCount.get(c.id)),
        noPos: count((c) => diags[c.id] && diags[c.id].posSrc === "default"),
        shortCards: count((c) => c.word.replace(/\s/g, "").length <= 3),
        unknownSections: Object.values(diags).reduce((n, d) => n + d.unknownSections, 0),
        cardsWithExtra: count((c) => c.extra && c.extra.length),
        looseHits,
        rescuedHits,
        fieldMissing,
        links: {
            total: allLinks.length,
            byKind: allLinks.reduce((m, l) => {
                m[l.kind] = (m[l.kind] || 0) + 1;
                return m;
            }, {}),
            unresolved: Object.values(diags).reduce((n, d) => n + d.unresolved.length, 0),
        },
        withRefs: count((c) => c.refs > 0),
        totalRefs: list.reduce((n, c) => n + c.refs, 0),
    };

    return {cards, stats, docs, diags};
};

/* ------------------------------------------------------------------ *
 * 思源取数（SQL 批量）
 * ------------------------------------------------------------------ */

const PAGE = 1000;

/** 思源接口只在真的要取数时才加载 —— 纯函数部分要能在 Node 里直接测。 */
const siyuanApi = () => require("./api.js");

/** SQL 字符串转义。 */
const q = (s) => "'" + String(s).replace(/'/g, "''") + "'";

/** 分页把一条 SQL 拉全（内核默认只给 500 行）。 */
const sqlAll = async (stmt) => {
    const api = siyuanApi();
    const out = [];
    for (let off = 0; ; off += PAGE) {
        const rows = await api.sql(stmt + " LIMIT " + PAGE + " OFFSET " + off);
        if (!rows || !rows.length) {
            break;
        }
        out.push(...rows);
        if (rows.length < PAGE) {
            break;
        }
    }
    return out;
};

/**
 * 扫描园目录，解析出全部词卡。
 *
 * @param {string} notebook 笔记本 ID
 * @param {string} path     园目录路径（"/" 表示整本笔记本）
 * @returns {Promise<{cards: Object, stats: Object}>}
 */
const scanGarden = async (notebook, path) => {
    if (!notebook) {
        throw new Error("scanGarden：缺少笔记本 ID");
    }
    const api = siyuanApi();

    /* 园根的 hpath：整本笔记本时前缀为空，否则取该文档的 hpath */
    let prefix = "";
    if (path && path !== "/") {
        const rows = await api.sql(
            "SELECT id, hpath FROM blocks WHERE type = 'd' AND box = " + q(notebook)
            + " AND path = " + q(path) + " LIMIT 1"
        );
        if (!rows || !rows.length) {
            throw new Error("scanGarden：找不到目录 " + path);
        }
        prefix = String(rows[0].hpath || "");
    }

    const where = prefix
        ? "box = " + q(notebook) + " AND (hpath = " + q(prefix) + " OR hpath LIKE " + q(prefix + "/%") + ")"
        : "box = " + q(notebook);

    const docRows = await sqlAll(
        "SELECT id, content, hpath, tag, box FROM blocks WHERE type = 'd' AND " + where
    );
    if (!docRows.length) {
        return {cards: {}, stats: {docs: 0, cards: 0}, docs: [], diags: {}};
    }

    const blockRows = await sqlAll(
        "SELECT id, type, subtype, content, markdown, parent_id, root_id, sort, created"
        + " FROM blocks WHERE " + where
    );

    /* 反向引用数（果实的来源）：按文档 ID 分批查，IN 列表太长发不出去 */
    const refMap = {};
    const ids = docRows.map((d) => d.id);
    for (let i = 0; i < ids.length; i += 200) {
        const chunk = ids.slice(i, i + 200).map(q).join(",");
        const rows = await api.sql(
            "SELECT def_block_root_id AS id, count(*) AS n FROM refs"
            + " WHERE def_block_root_id IN (" + chunk + ") GROUP BY def_block_root_id LIMIT " + PAGE
        );
        for (const r of rows || []) {
            refMap[r.id] = Number(r.n) || 0;
        }
    }

    return extractGarden(docRows, blockRows, refMap);
};

/**
 * 递归列出目录下的全部文档（不含内容）—— 解析器的第一步，也是「选目录」预览要用的。
 *
 * @returns {Promise<Array<{id: string, name: string, path: string, depth: number}>>}
 */
const listDocs = async (notebook, path, depth) => {
    const api = siyuanApi();
    const data = await api.listDocsByPath(notebook, path || "/");
    const files = (data && data.files) || [];
    const out = [];
    for (const f of files) {
        out.push({id: f.id, name: f.name, path: f.path, depth: depth || 0});
        if (f.subFileCount > 0) {
            const sub = await listDocs(notebook, f.path, (depth || 0) + 1);
            sub.forEach((d) => out.push(d));
        }
    }
    return out;
};

module.exports = {
    FIELD_RULES,
    GROUP_TITLES,
    RELATION_FIELDS,
    LANG_TABLE,
    POS_ALIAS,
    normTitle,
    normWord,
    matchField,
    parseTags,
    findPosTokens,
    syllablesOfIpa,
    syllablesOfWord,
    etymOf,
    refsOf,
    relationCandidates,
    formationTokens,
    buildDocs,
    parseDoc,
    extractGarden,
    scanGarden,
    listDocs,
};
