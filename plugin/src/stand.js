/**
 * 林分视图模型：词卡列表 → 图元模型（与渲染后端无关）。
 *
 * 为什么不用 core.viewForest：它画的是原型自带的预设词表（模块级 WORDS + DYN 轮换），
 * 而插件要画的是**用户自己的词**，生长状态也来自记忆模型而不是轮换。
 * 所以这里照着 viewForest / autoPageSize 的做法重写一遍，词表换成参数传进来 ——
 * 布局求解器、单树生成器、指标、渲染器全部复用 core，不另起一套。
 *
 * 与原型的两点刻意差异：
 *   · 词表与每棵树的形态参数来自词卡（cards.js），不是 DYN；
 *   · 树多了不靠 DYN 造差异 —— 差异来自用户真实的记忆状态。
 */
const core = require("./core.js");
const {cardToParams} = require("./cards.js");

const {
    generateTree, layoutForest, forestMetrics,
    GROUND, mix, dstr, ellipse, clamp, r2, aerialPrims, stageName,
    mulberry32, hashStr,
} = core;

/* ============================================================
 * 天空带与远山（林分视图顶部的「留白」）
 *
 * 顶部留白原本是给悬停单词提示留的位置，但只有几个像素 —— 提示一弹出来就盖住第一排的树苗。
 * 现在把它做成一条真正的天空带：整片林子下移 `sky` 像素，带内没有任何树，
 * 提示永远落在天空里；同时把这条空白画成天空 + 远山（白天），不再是一片空。
 *
 * 昼夜主题都放在 SKY_THEMES 里，buildStand 收 `timeOfDay`（"day" / "night"）。
 * 面板默认按本机时间选（timeOfDayAt：19:00–次日 07:00 为夜间），也可手动指定。
 * ============================================================ */
const SKY_THEMES = {
    day: {
        /** 天顶 → 地平线的渐变两端（用色带模拟，core.buildSVG 的图元只吃纯色 fill） */
        top: "#7fbde8",
        bottom: "#eef6f1",
        /** 太阳：位置按画布宽 / 天空带高的比例定，重绘不跳 */
        sun: {f: "#fff3bd", halo: "#fffbe2", x: 0.86, y: 0.34, r: 13, haloK: 2.2, haloO: 0.6},
        /** 云：固定三朵，避开左上角（那里是单词提示的位置） */
        clouds: [
            {x: 0.44, y: 0.3, s: 1},
            {x: 0.66, y: 0.52, s: 0.78},
            {x: 0.3, y: 0.62, s: 0.66},
        ],
        cloud: {f: "#ffffff", o: 0.86},
        /** 远山由远到近：越远越淡越冷、山脚越高；越近越实、略带绿。 */
        hills: [
            {f: "#c3d8e6", lift: 0.66, amp: 0.3, seed: 3, step: 46},
            {f: "#a9c4d3", lift: 0.38, amp: 0.26, seed: 11, step: 38},
            {f: "#93b3a9", lift: 0.14, amp: 0.22, seed: 23, step: 30},
        ],
    },
    night: {
        /** 夜空：天顶深靛蓝 → 地平线带一点暮光的蓝紫 */
        top: "#0b142e",
        bottom: "#2c3f66",
        sun: null,
        /** 月亮：银白本体 + 两层月晕 + 月海暗斑；位置与白天太阳一致 */
        moon: {
            f: "#f6f2dc",
            halo: "#9db9ff",
            spot: "#dcd7bf",
            x: 0.86,
            y: 0.32,
            r: 10,
            halos: [{k: 3.0, o: 0.10}, {k: 1.8, o: 0.2}],
        },
        /** 星星：固定种子，重绘位置不动；避开月亮附近 */
        stars: {count: 44, seed: 20261231, maxY: 0.86},
        /** 夜云：少量、低透明，免得压住星空 */
        clouds: [
            {x: 0.45, y: 0.34, s: 0.95},
            {x: 0.25, y: 0.62, s: 0.7},
        ],
        cloud: {f: "#46557e", o: 0.34},
        /** 夜色远山：越远越亮（月色雾气），越近越暗成剪影 */
        hills: [
            {f: "#2a3b63", lift: 0.66, amp: 0.3, seed: 3, step: 46},
            {f: "#213152", lift: 0.38, amp: 0.26, seed: 11, step: 38},
            {f: "#192540", lift: 0.14, amp: 0.22, seed: 23, step: 30},
        ],
    },
};

/** 夜间地面与大气色：棕土在夜色里会很突兀，换成深蓝灰土与蓝紫大气 */
const NIGHT_GROUND = {top: "#253246", edge: mix("#253246", "#7f9bc7", 0.07), mycelium: "#7d99c4"};
const NIGHT_SHADE = "#101d38";
const NIGHT_HAZE = "#2b3d63";

/** 本机时间 → 主题：19:00（含）到次日 07:00（不含）为夜间 */
const NIGHT_FROM = 19;
const DAY_FROM = 7;
const timeOfDayAt = (d) => {
    const date = d instanceof Date ? d : new Date(d);
    const h = date.getHours();
    return (h >= NIGHT_FROM || h < DAY_FROM) ? "night" : "day";
};

const normTheme = (t) => (t === "night" ? "night" : "day");

/** 一条山脊：固定种子 + 正弦叠加，宽度方向平滑，封口到 bottomY（会被地面盖住）。 */
const ridgePath = (W, baseY, amp, seed, step, bottomY) => {
    const rnd = mulberry32(hashStr("word-forest-sky-" + seed));
    const pts = [];
    for (let x = -step; x <= W + step; x += step) {
        const n = Math.sin(x * 0.012 + seed) * 0.5 + Math.sin(x * 0.031 + seed * 1.7) * 0.3 + (rnd() - 0.5) * 0.35;
        pts.push([x, baseY - amp * (0.55 + 0.45 * n)]);
    }
    const cmds = [["M", r2(pts[0][0]), r2(pts[0][1])]];
    for (let i = 1; i < pts.length; i++) {
        /* 以前一点作控制点、过两点的中点 —— 折线就成了起伏的山脊 */
        const p0 = pts[i - 1];
        const p1 = pts[i];
        cmds.push(["Q", r2(p0[0]), r2(p0[1]), r2((p0[0] + p1[0]) / 2), r2((p0[1] + p1[1]) / 2)]);
    }
    const last = pts[pts.length - 1];
    cmds.push(["L", r2(last[0]), r2(last[1])]);
    cmds.push(["L", r2(last[0]), r2(bottomY)]);
    cmds.push(["L", r2(pts[0][0]), r2(bottomY)]);
    cmds.push(["Z"]);
    return dstr(cmds);
};

/** 四芒星：上下左右拉出尖角，中间内点收窄，远看去是闪一下的亮星 */
const starBurstPath = (cx, cy, r) => {
    const s = r * 0.24;
    return dstr([
        ["M", cx, cy - r], ["L", cx + s, cy - s], ["L", cx + r, cy], ["L", cx + s, cy + s],
        ["L", cx, cy + r], ["L", cx - s, cy + s], ["L", cx - r, cy], ["L", cx - s, cy - s], ["Z"],
    ]);
};

/** 一朵云 = 几个椭圆拼成的同一 path（一个 path 里多个子路径，一起 fill）。 */
const cloudPath = (cx, cy, s) => dstr([]
    .concat(ellipse(cx, cy, 24 * s, 7.5 * s))
    .concat(ellipse(cx - 11 * s, cy - 5 * s, 11 * s, 8 * s))
    .concat(ellipse(cx + 6 * s, cy - 7 * s, 13 * s, 9.5 * s))
    .concat(ellipse(cx + 17 * s, cy - 1 * s, 9 * s, 6 * s)));

/**
 * 生成天空带的图元（纯数据，渲染层照着画；每项 {k, f, o?, d}）。
 * @param {number} W        画布宽
 * @param {number} skyH     天空带高度（没有任何树落在这条带里）
 * @param {number} horizon  地平线 y（地面顶边）—— 天空一直铺到这里
 * @param {string} timeOfDay 主题名："day" 或 "night"（未知值回退 day）
 */
const buildSky = (W, skyH, horizon, timeOfDay) => {
    const th = SKY_THEMES[normTheme(timeOfDay)] || SKY_THEMES.day;
    const out = [];
    /* 天空：色带自上而下由天顶过渡到地平线；每条多画 0.6px 免得露出缝 */
    const BANDS = 24;
    for (let i = 0; i < BANDS; i++) {
        const y0 = horizon * i / BANDS;
        const y1 = horizon * (i + 1) / BANDS + 0.6;
        out.push({
            k: "sky", f: mix(th.top, th.bottom, i / (BANDS - 1)),
            d: dstr([["M", 0, r2(y0)], ["L", W, r2(y0)], ["L", W, r2(y1)], ["L", 0, r2(y1)], ["Z"]]),
        });
    }
    /* 太阳：一圈淡光晕 + 本体 */
    if (th.sun) {
        const cx = W * th.sun.x;
        const cy = skyH * th.sun.y;
        out.push({k: "sun", f: th.sun.halo, o: th.sun.haloO, d: dstr(ellipse(cx, cy, th.sun.r * th.sun.haloK, th.sun.r * th.sun.haloK))});
        out.push({k: "sun", f: th.sun.f, d: dstr(ellipse(cx, cy, th.sun.r, th.sun.r))});
    }
    /* 月亮：两层月晕（先大后小）→ 月体 → 月海暗斑 */
    if (th.moon) {
        const m = th.moon;
        const cx = W * m.x;
        const cy = skyH * m.y;
        (m.halos || []).forEach((hl) => {
            out.push({k: "moon", f: m.halo, o: hl.o, d: dstr(ellipse(cx, cy, m.r * hl.k, m.r * hl.k))});
        });
        out.push({k: "moon", f: m.f, d: dstr(ellipse(cx, cy, m.r, m.r))});
        out.push({k: "moon", f: m.spot, o: 0.5, d: dstr(ellipse(cx - m.r * 0.32, cy - m.r * 0.2, m.r * 0.28, m.r * 0.22))});
        out.push({k: "moon", f: m.spot, o: 0.45, d: dstr(ellipse(cx + m.r * 0.26, cy + m.r * 0.3, m.r * 0.2, m.r * 0.16))});
    }
    /* 星星：固定种子随机撒点，避开月亮周围，免得和月晕糊在一起 */
    if (th.stars) {
        const rnd = mulberry32(th.stars.seed >>> 0);
        const maxY = Math.max(8, Math.min(horizon - 12, skyH * th.stars.maxY));
        const palette = ["#ffffff", "#dbe8ff", "#ffe9b8"];
        const mcx = th.moon ? W * th.moon.x : -999;
        const mcy = th.moon ? skyH * th.moon.y : -999;
        const clearR = th.moon ? th.moon.r * 2.6 : 0;
        let placed = 0;
        for (let tries = 0; tries < th.stars.count * 6 && placed < th.stars.count; tries++) {
            const x = r2(W * (0.04 + rnd() * 0.92));
            const y = r2(3 + rnd() * maxY);
            if (Math.hypot(x - mcx, y - mcy) < clearR) {
                continue;
            }
            placed++;
            if (placed % 7 === 1) {
                out.push({k: "star", f: "#eef4ff", o: 0.9, d: starBurstPath(x, y, 2.6)});
            } else {
                out.push({
                    k: "star",
                    f: palette[Math.floor(rnd() * palette.length)],
                    o: r2(0.35 + rnd() * 0.55),
                    d: dstr(ellipse(x, y, 0.9 + rnd() * 0.6, 0.9 + rnd() * 0.6)),
                });
            }
        }
    }
    /* 云 */
    (th.clouds || []).forEach((c) => {
        out.push({k: "cloud", f: th.cloud.f, o: th.cloud.o, d: cloudPath(W * c.x, skyH * c.y, c.s)});
    });
    /* 远山：由远到近画，最后一层离地平线最近 */
    (th.hills || []).forEach((hl) => {
        const baseY = horizon - skyH * hl.lift;
        out.push({k: "hill", f: hl.f, d: ridgePath(W, baseY, skyH * hl.amp, hl.seed, hl.step, horizon + 2)});
    });
    return out;
};

/**
 * 量一棵树的「尺寸」：先按 scale=1 生成一次，量出冠宽 / 冠高，布局才有依据。
 *
 * 结果按词卡对象缓存（WeakMap）：自动分页要对**全部页**反复试每页树数，
 * 不缓存就是几千次 generateTree —— 683 张卡的实测从几百毫秒降到几十毫秒。
 *
 * 缓存带指纹：词卡对象是同一个但字段被改了（改词缀、改阶段、摘了果），
 * 指纹就变了，尺寸重新量 —— 否则「改一棵树只影响那棵树」会被缓存吃掉。
 */
const dimsCache = new WeakMap();

/** 参与形态 / 生长的字段（card.text 那些展示文本不影响树，不必进指纹）。 */
const SHAPE_FIELDS = [
    "id", "word", "pos", "syl", "affix", "etym", "root", "phyl", "graft", "graftLeaf",
    "refs", "pickedIdx", "fn", "fv", "fo", "stage", "leafTier", "overdue",
];
const fingerprint = (card) => JSON.stringify(SHAPE_FIELDS.map((f) => card[f]));

const dimsOf = (card) => {
    const fp = fingerprint(card);
    let d = dimsCache.get(card);
    if (!d || d.fp !== fp) {
        const p = Object.assign(cardToParams(card), {lod: "detail", withSoil: false, decor: false});
        const t = generateTree(p);
        const b = t.bounds;
        d = {
            fp, p, t,
            cw: b.maxX - b.minX, ch: -b.minY,
            vigor: 0.74 + 0.26 * clamp(p.growth, 0, 1),
            bminX: b.minX, bmaxX: b.maxX, bminY: b.minY, bmaxY: b.maxY,
        };
        dimsCache.set(card, d);
    }
    return d;
};

/**
 * 词卡 → 布局求解器要的 item。
 *
 * 注意 `t`（生成好的树）是**共享**的：谁要改它的图元，先复制（见 buildStand 里的 cloneTree）。
 */
const itemsOf = (cards) => cards.map((card, i) => Object.assign({}, dimsOf(card), {
    card, zone: "all", idx: i,
}));

/** 复制一棵树（图元数组另起一份），免得改图元时污染缓存里那棵。 */
const cloneTree = (t) => Object.assign({}, t, {prims: t.prims.slice()});

/**
 * 林分视图的落影尺寸。
 *
 * 阴影原先对所有阶段都用同一只椭圆（22 × 4.5）。发芽阶段只有种子 + 两片子叶，
 * 植株可见宽度只有十几单位，按成树尺寸画阴影会比芽本身还宽；一片新种的林子里
 * 每棵树又挨得很近，阴影便互相叠成一条黑带。
 *
 * 这里只收窄发芽阶段的阴影（×0.35，宽度约 15 单位，正好贴着芽的可见宽度），
 * 幼苗及以上阶段保持原尺寸 —— 它们的树冠已经撑得起原来的落影。
 */
const SHADOW_RX = 22;
const SHADOW_RY = 4.5;
const SPROUT_SHADOW_K = 0.35;
const shadowOf = (p) => {
    const sprout = clamp(+p.growth, 0, 1) < 0.1;
    const k = sprout ? SPROUT_SHADOW_K : 1;
    return {k, rx: SHADOW_RX * k, ry: SHADOW_RY * k, sprout};
};

/** layoutForest 的最大缩放（与 core 一致）—— 自适应阈值要用它估「自然冠宽」。 */
const MAX_SCALE = 1.7;

/**
 * 自动每页树数：给定画布宽度，求「放几棵还能保持可辨」。
 *
 * 做法与 core.autoPageSize 一致：二分试每页树数，用同一个求解器实测，
 * 测**全部页里最坏的一页**（每页的词不同，冠宽差异很大）。
 * 推算时用比验收更严的阈值 —— 不留余量会卡在边界上。
 *
 * 与原型唯一的差别是**按页的幼苗兜底**：
 * 46px 是按成树量的经验值，可一片刚种下的幼苗天生就小 —— 实测 683 张新卡
 * 即使放到最大缩放也只有 35px 冠宽，拿成树的尺子量幼苗，二分会一路退到
 * 「每页 1 棵」，683 页根本没法看。
 * 所以每一页各自定下限：整页树放到最大缩放**够得着**严格阈值就用严格阈值（成树页一步不让），
 * 够不着才放宽到「该页自然冠宽 × 0.75」（且不低于 24px）。
 * 遮挡与露出率不放松 —— 放宽的只是「树本身小」，不是「排得密」。
 */
const solvePageSize = (cards, W, opt) => {
    opt = opt || {};
    const minCrown = opt.minCrown || 46;      // 可辨下限（实测结论）
    const minVis = opt.minVis || 0.34;
    const maxOv = opt.maxOv || 0.45;
    const margin = opt.margin == null ? 0.03 : opt.margin;
    const H = +opt.height || 0;               // 目标高度：求解时按真实行数实测
    const N = cards.length;
    const avgNat = N
        ? cards.reduce((a, c) => {
            const d = dimsOf(c);
            return a + d.cw * d.vigor;
        }, 0) / N
        : 0;
    const natural = avgNat * MAX_SCALE;       // 这批树放到最大缩放时，冠宽大概多少
    const strict = minCrown + 2;
    const limVis = minVis + margin;
    const limOv = maxOv - margin;

    const measure = (per) => {
        const pages = Math.max(1, Math.ceil(N / per));
        let worstCrown = 1e9;
        let worstVis = 1;
        let worstOv = 0;
        let relaxed = false;
        for (let pg = 1; pg <= pages; pg++) {
            const items = itemsOf(cards.slice((pg - 1) * per, pg * per));
            if (!items.length) {
                continue;
            }
            const L = layoutForest(items, W, {order: "alpha", targetH: H});
            const crown = items.reduce((a, it) => a + it.cw * it.vigor * L.scale * (it.rowF || 1), 0) / items.length;
            /* 这一页的可辨下限：整页树放到最大缩放都够不着严格阈值（一片幼苗）才放宽，
               够得着就用严格阈值 —— 成树页一步都不让。 */
            const pageNat = items.reduce((a, it) => a + it.cw * it.vigor, 0) / items.length * MAX_SCALE;
            const limPage = pageNat >= strict ? strict : Math.max(24, pageNat * 0.75);
            if (limPage < strict) {
                relaxed = true;
            }
            worstCrown = Math.min(worstCrown, crown);
            worstVis = Math.min(worstVis, L.minVis);
            /* 一票否决：这一页已经不达标，二分只需要「per 不可行」这个结论，
               剩下的页没必要再算 —— 大 per 时每页上百棵，省下的是主要开销。 */
            if (L.warn || crown < limPage || L.minVis < limVis) {
                return {per, pages, worstCrown, worstVis, worstOv, relaxed, ok: false};
            }
            /* 同排重叠要实测，不能只看求解器的目标值。按 row 分组再两两比对：
               一页上百棵时全量两两是 O(per²)，分组后只剩同行之间的那一点。 */
            const byRow = {};
            items.forEach((it) => {
                (byRow[it.row] = byRow[it.row] || []).push(it);
            });
            Object.keys(byRow).forEach((r) => {
                const arr = byRow[r];
                const bs = arr.map((it) => ({
                    x0: it.x - it.cw * it.vigor * it.scale / 2,
                    x1: it.x + it.cw * it.vigor * it.scale / 2,
                    y1: it.y,
                }));
                for (let i = 0; i < bs.length; i++) {
                    for (let j = i + 1; j < bs.length; j++) {
                        const w = Math.min(bs[i].x1, bs[j].x1) - Math.max(bs[i].x0, bs[j].x0);
                        if (w > 0) {
                            worstOv = Math.max(worstOv, w / Math.min(bs[i].x1 - bs[i].x0, bs[j].x1 - bs[j].x0));
                        }
                    }
                }
            });
            if (worstOv > limOv) {
                return {per, pages, worstCrown, worstVis, worstOv, relaxed, ok: false};
            }
        }
        return {per, pages, worstCrown, worstVis, worstOv, relaxed, ok: true};
    };

    /* per 越大冠宽越小，单调，可以二分。
       上限原写死 60（按 4 行估的）；给了目标高度后行数变多，一页要放得下更多树
       才能既铺满面板又保持行内密度，所以用 N 做上限，由指标自己收敛。
       没给高度时仍守住 60 —— 保持旧的每页树数不变，不打扰没传高度的调用方。 */
    const search = () => {
        let lo = 1;
        let hi = H ? N : Math.min(N, 60);
        let best = 1;
        let info = null;
        while (lo <= hi) {
            const mid = (lo + hi) >> 1;
            const r = measure(mid);
            if (r.ok) {
                best = mid;
                info = r;
                lo = mid + 1;
            } else {
                hi = mid - 1;
            }
        }
        if (!info) {
            info = measure(best);
        }
        return {best, info};
    };

    const {best, info} = search();

    return {
        per: best, crown: info.worstCrown, pages: Math.max(1, Math.ceil(N / best)),
        relaxed: info.relaxed, natural, strict,
    };
};

/**
 * 生成林分视图模型。
 *
 * @param {Card[]} cards 词卡（任意顺序，内部按字母 A→Z 排）
 * @param {Object} opt
 * @param {number}  opt.width      画布宽度（像素）
 * @param {number}  opt.height     目标画布高度（像素）：面板可用高度，让整片林子铺满面板
 * @param {boolean} opt.autoPage   是否自动求每页树数（默认 true）
 * @param {number}  opt.pageSize   手动指定每页树数（0 = 不分页）
 * @param {number}  opt.page       第几页（从 1 起）
 * @param {boolean} opt.aerial     空气透视（林分档要认树，透视比森林档弱）
 * @param {number}  opt.aerialK    透视强度
 * @param {boolean} opt.lod        是否按落位缩放降档（园内档抽稀叶片）
 * @param {boolean} opt.mycelium   是否画地下菌丝
 * @param {number}  opt.sky        天空带高度（像素，默认 0 = 不启用）：整片林子下移这么多，
 *                                 带内不放树，渲染层在这里画天空与远山，悬停的单词提示也落在这里
 * @param {string}  opt.timeOfDay  主题："day"（默认）或 "night"（夜空、月亮星星、暗地面、夜色透视）
 */
/** 夜间调色：非纯色（如阴影的 rgba(...)）原样保留，hex 才做混色，避免 hex2rgb 算出 NaN */
const nightTint = (f, dp, akF) => {
    if (typeof f !== "string" || f[0] !== "#") {
        return f;
    }
    const dark = mix(f, NIGHT_SHADE, 0.34);
    const far = dp > 0 && akF > 0 ? clamp(dp * akF * 0.5, 0, 0.55) : 0;
    return far > 0 ? mix(dark, NIGHT_HAZE, far) : dark;
};

const buildStand = (cards, opt) => {
    opt = opt || {};
    const W = +opt.width || 720;
    const Htarget = +opt.height || 0;
    /* 天空带：整片林子下移这么多像素，带内不放树 —— 悬停的单词提示落在这里，不会盖住树苗。
       0 = 不启用（旧行为：树顶贴着画布上沿），面板渲染时传 SKY_H。 */
    const sky = Math.max(0, Math.round(+opt.sky || 0));
    const timeOfDay = normTheme(opt.timeOfDay);
    const isNight = timeOfDay === "night";
    const forestH = Htarget > 0 ? Math.max(0, Htarget - sky) : 0;
    const u = W / 720;
    const trees = [];
    const labels = [];
    const hot = [];
    const ground = [];
    const myc = [];

    /* 按字母 A→Z 排序：一眼能按字母找词（分页也按这个顺序切） */
    const sorted = cards.slice().sort((a, b) => {
        const x = String(a.word).toLowerCase();
        const y = String(b.word).toLowerCase();
        return x < y ? -1 : x > y ? 1 : 0;
    });
    const N = sorted.length;

    /* 分页：一屏只画得下一页。不分页时几百棵会被压到几像素冠宽，
       指标全都「达标」但完全不可辨 —— 那种达标没有意义。 */
    let per = (+opt.pageSize > 0) ? Math.min(+opt.pageSize, N) : N;
    let auto = null;
    if (opt.autoPage !== false && N > 0) {
        /* 自动分页按「森林区」的高度求每页树数：天空带不种树，不能算进去 */
        auto = solvePageSize(sorted, W, Object.assign({}, opt, {height: forestH}));
        per = Math.min(N, auto.per);
    }
    per = Math.max(1, per);
    const pages = Math.max(1, Math.ceil(N / per));
    const page = Math.min(pages, Math.max(1, +opt.page || 1));
    const slice = sorted.slice((page - 1) * per, page * per);

    const items = itemsOf(slice);
    const L = layoutForest(items, W, {
        aerial: opt.aerial !== false, order: "alpha", targetH: forestH,
    });
    /* 画布总高 = 森林区 + 天空带；地平线、树的落位、菌丝、热区一律跟着下移 sky */
    const H = L.H + sky;
    const gy = L.gy + sky;

    /* 地面：整片连续，只有一种颜色（方案 §4.2：土地统一一色） */
    const gTop = isNight ? NIGHT_GROUND.top : GROUND.top;
    ground.push({f: gTop, d: dstr([["M", 0, gy], ["L", W, gy], ["L", W, H], ["L", 0, H], ["Z"]])});
    ground.push({
        f: isNight ? NIGHT_GROUND.edge : mix(GROUND.top, "#ffffff", 0.2),
        d: dstr([["M", 0, gy], ["L", W, gy], ["L", W - 10 * u, gy + 34 * u], ["L", 10 * u, gy + 34 * u], ["Z"]]),
    });

    /* 落位：按最终缩放决定 LOD，再生成一次（园内档抽稀叶片） */
    const akF = opt.aerial === false ? 0 : clamp(opt.aerialK == null ? 1 : +opt.aerialK, 0, 2) * 0.75;
    items.forEach((it) => {
        const lod = (opt.lod !== false && it.scale * 100 < 80) ? "garden" : "detail";
        /* 缓存里的树是共享的：要么复制一份再改图元，要么按 LOD 重新生成 */
        const t = lod === "detail" ? cloneTree(it.t) : generateTree(Object.assign({}, it.p, {lod}));
        const shadow = shadowOf(it.p);
        t.prims.unshift({
            k: "shadow", z: 1, f: "rgba(0,0,0,0.10)",
            d: dstr(ellipse(0, 2, shadow.rx, shadow.ry)),
            /* rx / ry 只供测试与调试读取；渲染层只吃 d / f */
            rx: shadow.rx, ry: shadow.ry, sprout: shadow.sprout,
        });
        /* 空气透视由「颜色」承担：远排更亮更灰更冷，不用半透明（半透明会把树糊成一片）。
           夜间换成「夜色透视」：先把整体往深靛蓝压暗（保留色相、果实仍可辨），
           远排再往夜色大气 #2b3d63 靠 —— 白天那套混 #cfe2ea 浅雾，夜里会把远树混成发白的雾树。 */
        const dp = L.R > 1 ? 1 - it.row / (L.R - 1) : 0;
        if (isNight) {
            t.prims = t.prims.map((p) => {
                const q = Object.assign({}, p, {f: nightTint(p.f, dp, akF)});
                if (q.g && Array.isArray(q.g.stops)) {
                    q.g = Object.assign({}, q.g, {
                        stops: q.g.stops.map((st) => [st[0], nightTint(st[1], dp, akF)]),
                    });
                }
                return q;
            });
        } else if (akF > 0) {
            t.prims = aerialPrims(t.prims, dp, akF);
        }
        trees.push(Object.assign(t, {
            x: it.x, y: r2(it.y + sky), scale: it.scale, opacity: 1,
            id: "f" + it.idx, row: it.row, depth: r2(dp),
            info: {
                cardId: it.card.id,
                word: it.card.word,
                stage: stageName(it.p),
                fam: it.card.fam || "",
                pos: it.card.pos,
                etym: it.card.etym || "",
                leaves: t.stats.visible + "/" + t.stats.leaves,
            },
        }));
    });

    /* 关键：按 y 全局排序后绘制 —— 否则会出现「远景盖住近景」的遮挡错误 */
    trees.sort((a, b) => a.y - b.y || a.x - b.x);

    /* 林分视图不显示单词文字/字母标签：树就是树，悬停或点开才看词。
       labels 字段保留为空数组，兼容下游对模型结构的预期。 */

    /* 地下菌丝：只连同排同族的近邻（方案 §13.1：只连水平距离 ≤ 150px 的近邻） */
    if (opt.mycelium !== false) {
        const fams = {};
        trees.forEach((t) => {
            (fams[t.info.fam] = fams[t.info.fam] || []).push(t);
        });
        Object.keys(fams).forEach((f) => {
            const arr = fams[f].sort((a, b) => a.y - b.y || a.x - b.x);
            for (let i = 1; i < arr.length; i++) {
                const a = arr[i - 1];
                const b = arr[i];
                if (Math.abs(a.y - b.y) > 6 || Math.abs(a.x - b.x) > 150 * u) {
                    continue;
                }
                const y1 = a.y + 7 * u;
                const y2 = b.y + 7 * u;
                const my = Math.max(y1, y2) + 10 * u + Math.abs(b.x - a.x) * 0.05;
                myc.push({
                    d: dstr([["M", a.x, y1], ["Q", (a.x + b.x) / 2, my, b.x, y2]]),
                    stroke: isNight ? NIGHT_GROUND.mycelium : mix(GROUND.top, "#ffffff", 0.6),
                    w: 1.5 * u, o: isNight ? 0.45 : 0.8, fam: f,
                });
            }
        });
    }

    /* 交互热区：按树冠包围盒 */
    trees.forEach((t) => {
        const b = t.bounds;
        hot.push({
            id: t.id,
            x: t.x + b.minX * t.scale,
            y: t.y + b.minY * t.scale,
            w: (b.maxX - b.minX) * t.scale,
            h: (b.maxY - b.minY) * t.scale,
        });
    });

    const model = {
        w: W, h: H, trees, labels, hotspots: hot, ground, mycelium: myc,
        /* 天空带图元（天空色带 + 太阳 + 云 + 远山）；sky=0 时为空数组，渲染层直接跳过 */
        sky: sky > 0 ? buildSky(W, sky, gy, timeOfDay) : [],
        skyH: sky,
        timeOfDay,
        layout: Object.assign({}, L, {gy, H}),
        paging: {total: N, per, pages, page, shown: slice.length, auto},
    };
    model.metrics = forestMetrics(model);
    return model;
};

module.exports = {buildStand, solvePageSize, itemsOf, buildSky, SKY_THEMES, timeOfDayAt, NIGHT_GROUND};
