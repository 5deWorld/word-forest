/**
 * 复习调度（方案 §5）+ 出题（§10，MVP 只做「认识」与「回忆」）。
 *
 * 纯函数：不碰思源接口、不碰 DOM、不碰时间 —— 「今天」由调用方传进来，
 * 所以 Node 里能直接测，同一天同一张卡出的题也完全可复现。
 *
 * 两条写死的规矩（§5.3 防刷）：
 *   · **同日重复复习不改变调度状态**；
 *   · **提前复习（未到期就点）不缩短成材所需的间隔**。
 * 合起来就是：**只有「到期、且今天还没浇过」的复习才会让树变化**。
 * 其余情况照样可以练（题照出），但树一动不动，界面上会明说为什么。
 *
 * 阶段与叶量由 S 推导（§5.1：S 驱动叶片数量 / 生长阶段），不是「点一次长一点」。
 * §9.14 表里浇水「生长 +0.05、叶量 +0.10」是原型为了立刻看到变化的演示数值；
 * 正式实现按 S 走 —— S 由间隔决定，不由次数决定（§5.2），答错回落（掉叶子的数学来源）。
 *
 * 界面不暴露天数（§6.1）：这里算天数，但面板只显示阶段名与「今天能不能浇」。
 */
const DAY_MS = 86400000;

/** 复习记录：一张卡一份。空 = 从没复习过。 */
const newSrs = () => ({
    /** 稳定性 S：这段记忆能维持多少天 */
    s: 0,
    /** 成功复习次数（答对 / 模糊都算成功） */
    reps: 0,
    /** 答错次数 */
    lapses: 0,
    /** 上次**改变调度状态**的复习日期 YYYY-MM-DD；空 = 从没复习过 */
    last: "",
    /** 下次到期日期 YYYY-MM-DD；空 = 立即可浇 */
    due: "",
});

/** 取复习记录（没有就当空的）—— 参数可以是词卡，也可以直接是 srs 对象。 */
const srsOf = (x) => Object.assign(newSrs(), (x && x.srs) || (x && x.reps !== undefined ? x : null) || {});

/* ---------- 日期 ---------- */

const pad2 = (n) => (n < 10 ? "0" + n : "" + n);

/** 本地日期 → YYYY-MM-DD。 */
const todayStr = (d) => {
    const x = d instanceof Date ? d : new Date();
    return x.getFullYear() + "-" + pad2(x.getMonth() + 1) + "-" + pad2(x.getDate());
};

const parseDay = (str) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(str || ""));
    return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : NaN;
};

/** to − from，单位天（to 更晚为正）。格式不对按 0 算。 */
const daysBetween = (from, to) => {
    const a = parseDay(from);
    const b = parseDay(to);
    return (isNaN(a) || isNaN(b)) ? 0 : Math.round((b - a) / DAY_MS);
};

const addDays = (day, n) => {
    const t = parseDay(day);
    if (isNaN(t)) {
        return "";
    }
    const d = new Date(t + n * DAY_MS);
    return d.getUTCFullYear() + "-" + pad2(d.getUTCMonth() + 1) + "-" + pad2(d.getUTCDate());
};

/* ---------- 能不能浇 ---------- */

/**
 * 这张卡今天处于什么状态：
 *   new   从没复习过 —— 立即可浇
 *   due   到期了，今天可以浇
 *   today 今天已经浇过 —— 再练不改变调度（§5.3.1）
 *   early 还没到期 —— 提前复习不缩短间隔（§5.3.2）
 */
const dueState = (x, today) => {
    const r = srsOf(x);
    if (!r.last) {
        return "new";
    }
    if (r.last === today) {
        return "today";
    }
    if (r.due && daysBetween(today, r.due) > 0) {
        return "early";
    }
    return "due";
};

/** 能让树变化的复习：到期（或从没复习过）且今天还没浇过。 */
const isEffective = (x, today) => {
    const st = dueState(x, today);
    return st === "new" || st === "due";
};

/* ---------- S → 阶段 / 叶量 ---------- */

/*
 * 阶段阈值对齐 §6.1 的「学会 / 掌握」：S ≥ 7 学会（小树），S ≥ 30 掌握。
 * 方案里真正的「成材」要 S ≥ 120 且过验收三 —— MVP 没有验收门（§16 先不做），
 * 这里先让 S ≥ 30 落到「成材」这一档，好让阶段看得出推进；
 * 验收门落地后应改为**验收驱动**，阶段不再由 S 自动升。
 */
const STAGE_SAPLING = 7;
const STAGE_MASTERED = 30;

const stageOf = (x) => {
    const r = srsOf(x);
    if (!r.reps) {
        return "发芽";
    }
    if (r.s < STAGE_SAPLING) {
        return "幼苗";
    }
    if (r.s < STAGE_MASTERED) {
        return "小树";
    }
    return "成材";
};

const leafTierOf = (x) => {
    const r = srsOf(x);
    if (!r.reps) {
        return "zero";
    }
    if (r.s < 3) {
        return "sparse";
    }
    if (r.s < STAGE_SAPLING) {
        return "normal";
    }
    if (r.s < STAGE_MASTERED) {
        return "dense";
    }
    return "full";
};

/* ---------- 结算一次复习 ---------- */

/** 阶段 / 叶量的先后顺序：用来判断一次复习让树「长了」还是「掉了」。 */
const STAGE_ORDER = {发芽: 0, 幼苗: 1, 小树: 2, 成材: 3};
const LEAF_ORDER = {zero: 0, sparse: 1, normal: 2, dense: 3, full: 4};

/** 自评三档：记得 / 模糊 / 忘了。认识题只有对（3）错（1）。 */
const RATE = {GOOD: 3, HAZY: 2, LOST: 1};

/*
 * S 的增长（§5.2）：只在成功复习时增长、边际递减 —— 1 → 3 → 7 → 16 → 36 → 80 …，
 * 对齐方案里「前几次几乎不动（1 → 3 → 7 → 15），后期才涨得飞快（60 → 120 → 240）」的形状；
 * 答错回落（60 → 30），这是「答错掉叶子」的数学来源；模糊介于两者之间。
 */
const growS = (s, rating) => {
    if (rating === RATE.GOOD) {
        return Math.round(s * 2.2 + 0.8);
    }
    if (rating === RATE.HAZY) {
        return Math.round(s * 1.5);
    }
    return Math.max(1, Math.round(s * 0.5));
};

/** 浇水缓解枯萎的量（§9.14：枯萎 −0.25）。 */
const WITHER_RELIEF = 0.25;

/**
 * 结算一次复习。**不改传入的 card**，返回新的 card。
 *
 * @param {Object} card   词卡
 * @param {number} rating RATE.GOOD / HAZY / LOST
 * @param {string} today  YYYY-MM-DD
 * @returns {{card: Object, srs: Object, effective: boolean, reason: string, effects: Object|null}}
 *   effective=false 时 card 原样返回（今天已浇过 / 还没到期），effects 为 null。
 */
const applyReview = (card, rating, today) => {
    const prev = srsOf(card);
    const state = dueState(prev, today);
    if (state === "today" || state === "early") {
        return {card, srs: prev, effective: false, reason: state, effects: null};
    }

    const next = Object.assign({}, prev);
    next.last = today;
    if (rating >= RATE.HAZY) {
        next.reps = prev.reps + 1;
        next.s = prev.reps === 0 ? 1 : Math.max(1, growS(prev.s, rating));
        next.due = addDays(today, Math.max(1, next.s));
    } else {
        /* 答错：S 回落（没成功过就还是 0），明天再来 —— 惩罚要软，不扣别的 */
        next.lapses = prev.lapses + 1;
        next.s = prev.reps === 0 ? 0 : Math.max(1, growS(prev.s, rating));
        next.due = addDays(today, 1);
    }

    const overdueFrom = +card.overdue || 0;
    const overdueTo = Math.max(0, overdueFrom - WITHER_RELIEF);
    const stageFrom = stageOf(prev);
    const leafFrom = leafTierOf(prev);
    const nextCard = Object.assign({}, card, {
        srs: next,
        stage: stageOf(next),
        leafTier: leafTierOf(next),
        overdue: overdueTo,
    });
    const up = STAGE_ORDER[nextCard.stage] > STAGE_ORDER[stageFrom]
        || LEAF_ORDER[nextCard.leafTier] > LEAF_ORDER[leafFrom];
    const down = STAGE_ORDER[nextCard.stage] < STAGE_ORDER[stageFrom]
        || LEAF_ORDER[nextCard.leafTier] < LEAF_ORDER[leafFrom];

    return {
        card: nextCard,
        srs: next,
        effective: true,
        reason: "ok",
        effects: {
            rating,
            sFrom: prev.s,
            sTo: next.s,
            stageFrom,
            stageTo: nextCard.stage,
            leafFrom,
            leafTo: nextCard.leafTier,
            overdueFrom,
            overdueTo,
            /* 形态有没有变、往哪边变 —— 面板据此说「长了一点」还是「掉了几片叶」 */
            changed: up || down,
            direction: up ? "up" : (down ? "down" : "same"),
        },
    };
};

/* ---------- 出题 ---------- */

const TYPE_RECOGNIZE = "认识";
const TYPE_RECALL = "回忆";

/** S ≥ 7 天才考回忆（§10 题型表）。 */
const RECALL_AT = 7;

const joinLines = (v) => {
    if (Array.isArray(v)) {
        return v.filter(Boolean).join("；");
    }
    return v ? String(v) : "";
};

/** 这张卡的释义：解释栏优先，其次英英释义（§10 提示藤降级链的最低一档）。 */
const senseOf = (card) => {
    const t = (card && card.text) || {};
    return (joinLines(t.sense) || joinLines(t.en) || "").trim();
};

const clip = (s, n) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
const normText = (s) => String(s).replace(/\s+/g, "");

/** 确定性随机：同一个种子 → 同一串数。题目顺序因此可复现，测试也好写。 */
const hash32 = (str) => {
    let x = 2166136261;
    for (let i = 0; i < str.length; i++) {
        x ^= str.charCodeAt(i);
        x = Math.imul(x, 16777619);
    }
    return x >>> 0;
};

const rngOf = (seedStr) => {
    let a = hash32(seedStr) || 0x9e3779b9;
    return () => {
        a ^= a << 13;
        a >>>= 0;
        a ^= a >>> 17;
        a ^= a << 5;
        a >>>= 0;
        return a / 4294967296;
    };
};

const shuffle = (list, rnd) => {
    const out = list.slice();
    for (let i = out.length - 1; i > 0; i--) {
        const j = Math.floor(rnd() * (i + 1));
        const tmp = out[i];
        out[i] = out[j];
        out[j] = tmp;
    }
    return out;
};

/** 这张卡该出哪种题。 */
const pickType = (card) => (srsOf(card).s >= RECALL_AT ? TYPE_RECALL : TYPE_RECOGNIZE);

/**
 * 给一张卡出题。
 *
 * @param {Object} card     词卡
 * @param {Object} allCards 文档 ID → Card（干扰项要从用户自己的词里取）
 * @param {string} today    YYYY-MM-DD（只用来做随机种子，保证同一天题目稳定）
 * @returns {{ok: boolean, reason?: string, type?: string, ...}}
 *   ok=false 时 reason 是 noSense（没有释义栏，出不了题）或 noDistractor（园里没有别的词可当干扰项）。
 *   认识题：{type, word, pos, options: [{text, correct, from}], answer}
 *   回忆题：{type, word, pos, prompt, ipa}（翻面自评，见 §10）
 */
const buildQuiz = (card, allCards, today) => {
    const answer = senseOf(card);
    if (!answer) {
        return {ok: false, reason: "noSense"};
    }
    const type = pickType(card);
    const t = (card && card.text) || {};
    if (type === TYPE_RECALL) {
        return {
            ok: true,
            type,
            word: card.word,
            pos: card.pos,
            prompt: answer,
            ipa: t.ipa || "",
        };
    }

    /* 认识题：四选一。干扰项取自用户自己的近义词 / 反义词（§10），不够再按同词性、任意词补 */
    const pool = allCards || {};
    const ids = Object.keys(pool).sort();
    const ordered = [];
    const push = (id) => {
        if (id && pool[id] && id !== card.id && ordered.indexOf(id) < 0) {
            ordered.push(id);
        }
    };
    const links = (card && card.links) || [];
    links.filter((l) => l && (l.kind === "syn" || l.kind === "ant")).forEach((l) => push(l.to));
    links.forEach((l) => push(l && l.to));
    ids.filter((id) => pool[id].pos === card.pos).forEach(push);
    ids.forEach(push);

    const used = new Set([normText(answer)]);
    const distractors = [];
    for (const id of ordered) {
        const s = senseOf(pool[id]);
        if (!s) {
            continue;
        }
        const k = normText(s);
        if (used.has(k)) {
            continue;
        }
        used.add(k);
        distractors.push({text: clip(s, 90), correct: false, from: id});
        if (distractors.length >= 3) {
            break;
        }
    }
    if (!distractors.length) {
        return {ok: false, reason: "noDistractor"};
    }

    const r = srsOf(card);
    const rnd = rngOf(String(card.id || card.word) + "|" + (r.reps + r.lapses) + "|" + (today || ""));
    const options = shuffle([{text: clip(answer, 90), correct: true, from: card.id}].concat(distractors), rnd);
    return {
        ok: true,
        type,
        word: card.word,
        pos: card.pos,
        answer: clip(answer, 90),
        options,
    };
};

/* ---------- 施肥：单词填空（§10 拼写题的 MVP 形式） ---------- */

const TYPE_FILL = "填空";

/**
 * 找出词形里可以被挖掉的连续字母段。
 *
 * 两条规矩：
 *   · 挖掉的那一段在整词里只能出现一次 —— 否则「banana 挖 ana」有两个位置，答案不唯一；
 *   · 优先保留每段的首尾字母当锚点（至少看得出是哪个词），实在没候选才放宽。
 *
 * 含空格的短语按字母段分别处理：空格 / 连字符原样留在提示里（"fig_re out"）。
 */
const fillCandidates = (word, keepEdges) => {
    const lower = word.toLowerCase();
    const out = [];
    const re = /[A-Za-z]+/g;
    let m;
    while ((m = re.exec(word)) !== null) {
        const s = m.index, e = s + m[0].length, L = e - s;
        if (L < 2) {
            continue;
        }
        /* 挖空不超过整段的一半：至少留一半字母当提示，别出现 b___k 这种几乎全空的题 */
        const maxLen = Math.max(1, Math.min(3, Math.floor(L / 2)));
        for (let len = 1; len <= maxLen; len++) {
            for (let start = s; start + len <= e; start++) {
                if (keepEdges && L > 2 && (start === s || start + len === e)) {
                    continue;
                }
                const frag = word.slice(start, start + len);
                let count = 0, at = lower.indexOf(frag.toLowerCase());
                while (at >= 0) {
                    count++;
                    at = lower.indexOf(frag.toLowerCase(), at + 1);
                }
                if (count === 1) {
                    out.push({start, len, frag});
                }
            }
        }
    }
    return out;
};

/**
 * 给一张卡出填空题。答案唯一（见 fillCandidates），同一天同一张卡的题稳定。
 *
 * @returns {{ok: boolean, reason?: string, type?, word?, prompt?, answer?, blanks?, hint?, ipa?}}
 *   ok=false 时 reason 是 noWord（没有可用词形）或 noFill（词太短 / 字母重复，挖不出唯一空）。
 */
const buildFillQuiz = (card, allCards, today) => {
    const word = String((card && card.word) || "").trim();
    if (!word) {
        return {ok: false, reason: "noWord"};
    }
    /* 严格候选优先；没有再放宽到允许挖首尾，但唯一解这条不让 */
    const cands = fillCandidates(word, true);
    const pool = cands.length ? cands : fillCandidates(word, false);
    if (!pool.length) {
        return {ok: false, reason: "noFill"};
    }
    const r = srsOf(card);
    const rnd = rngOf(String(card.id || card.word) + "|fill|" + (r.reps + r.lapses) + "|" + (today || ""));
    const pick = pool[Math.min(pool.length - 1, Math.floor(rnd() * pool.length))];
    return {
        ok: true,
        type: TYPE_FILL,
        word,
        pos: card.pos || "",
        prompt: word.slice(0, pick.start) + "___".slice(0, pick.len) + word.slice(pick.start + pick.len),
        answer: pick.frag,
        blanks: pick.len,
        hint: senseOf(card),
        ipa: ((card && card.text) || {}).ipa || "",
    };
};

/** 判填空答案：忽略大小写与空白（短语挖的也是一段连续字母，不含空格）。 */
const checkFill = (quiz, input) => {
    if (!quiz || !quiz.ok || quiz.type !== TYPE_FILL) {
        return false;
    }
    return normText(quiz.answer).toLowerCase() === normText(String(input == null ? "" : input)).toLowerCase();
};

module.exports = {
    newSrs,
    srsOf,
    todayStr,
    daysBetween,
    addDays,
    dueState,
    isEffective,
    stageOf,
    leafTierOf,
    RATE,
    applyReview,
    TYPE_RECOGNIZE,
    TYPE_RECALL,
    TYPE_FILL,
    pickType,
    senseOf,
    buildQuiz,
    buildFillQuiz,
    checkFill,
};
