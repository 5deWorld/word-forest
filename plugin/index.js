/**
 * word-forest —— 思源插件「词林」的构建产物。
 *
 * 由 build.mjs 从 src/ 拼接生成，请不要手改；
 * 改 src/ 下的源码，然后运行 `node build.mjs`。
 *
 * 结构：每个 src/*.js 被包成一个模块，登记进 __mods；
 * require("./x.js") 走注册表，require("siyuan") 走思源注入的 require。
 */
(function () {
    "use strict";
    var __mods = Object.create(null);
    var __cache = Object.create(null);
    var __outerRequire = typeof require === "function" ? require : null;

    function __require(id) {
        if (id === "siyuan") {
            if (!__outerRequire) {
                throw new Error("[word-forest] 当前环境没有思源插件 API（require('siyuan') 不可用）");
            }
            return __outerRequire("siyuan");
        }
        var key = String(id).replace(/^\.\//, "");
        if (!(key in __mods)) {
            throw new Error("[word-forest] 模块未找到：" + id);
        }
        if (key in __cache) {
            return __cache[key].exports;
        }
        var module = {exports: {}};
        __cache[key] = module;
        __mods[key](module, module.exports, __require);
        return module.exports;
    }

    /* ==================== src/api.js ==================== */
    __mods["api.js"] = function (module, exports, require) {
        /**        
         * 思源内核接口的薄封装。        
         *        
         * 对用户笔记**只读不写**；唯一的写操作是闪卡卡包（建卡包 / 制卡 / 移除），        
         * 而且只由用户点按钮触发，绝不写用户笔记正文。见《词林-闪卡成长方案》§2.3。        
         *        
         * 统一走 fetchSyncPost：它返回 Promise，错误由我们自己处理，        
         * 不弹思源自带的错误提示（process 传 false），免得同一个错误弹两遍。        
         */        
        const {fetchSyncPost} = require("siyuan");        
                
        /** 调一次内核接口；code !== 0 视为失败并抛错。 */        
        const post = async (url, data) => {        
            const res = await fetchSyncPost(url, data || {}, undefined, false);        
            if (!res || res.code !== 0) {        
                throw new Error((res && res.msg) || (url + " 调用失败"));        
            }        
            return res.data;        
        };        
                
        module.exports = {        
            post,        
                
            /** 笔记本列表 → [{id, name, closed, sortMode, icon}] */        
            lsNotebooks: () => post("/api/notebook/lsNotebooks"),        
                
            /**        
             * 某路径下的文档 → {box, path, files: [{id, name, path, subFileCount, icon, ...}]}        
             * 思源里「文件夹」就是带子文档的文档，递归时把子文档的 path 再传进来即可。        
             */        
            listDocsByPath: (notebook, path) => post("/api/filetree/listDocsByPath", {        
                notebook,        
                path: path || "/",        
            }),        
                
            /** 文档内容（kramdown） */        
            getBlockKramdown: (id) => post("/api/block/getBlockKramdown", {id}),        
                
            /** 文档信息（标题、标签、块数等） */        
            getDocInfo: (id) => post("/api/block/getDocInfo", {id}),        
                
            /** 反向链接（果实的来源：每引用一次结一颗） */        
            getBacklinkDoc: (id) => post("/api/ref/getBacklinkDoc", {id}),        
                
            /** 按标签搜块（词性/*、语源/*、词缀/* 都走这里） */        
            searchTag: (keyword) => post("/api/search/searchTag", {keyword}),        
                
            /**        
             * 跑一条 SQL（只读）。解析器靠它批量取数 —— 逐篇 getBlockKramdown 要几百次请求，        
             * 一次 SQL 能把整片词林的块全拉回来。        
             *        
             * 注意：内核默认最多返回 500 行（响应里 truncated=true），要更多得自己在语句里写 LIMIT。        
             */        
            sql: (stmt) => post("/api/query/sql", {stmt}),        
                
            /* ---------- 闪卡（思源 3.8.x 起就有，3.9.0 仍保留） ---------- */        
                
            /** 列出全部卡包 → [{id, name, size, created, updated}] */        
            getRiffDecks: () => post("/api/riff/getRiffDecks", {}),        
                
            /** 建专属卡包 → {id, name, size} */        
            createRiffDeck: (name) => post("/api/riff/createRiffDeck", {name}),        
                
            /** 批量制卡：blockIDs 就是词卡文档 ID → {id, name, size} */        
            addRiffCards: (deckID, blockIDs) => post("/api/riff/addRiffCards", {deckID, blockIDs}),        
                
            /** 从卡包移除闪卡（需用户确认后调用，删卡不可逆） */        
            removeRiffCards: (deckID, blockIDs) => post("/api/riff/removeRiffCards", {deckID, blockIDs}),        
                
            /**        
             * 按卡包分页列卡（**快照与钉卡的唯一数据源**）        
             * → {blocks: [{id, riffCardID, riffCard: {due, reps, lapses, state, lastReview}}], total, pageCount}        
             *        
             * 为什么不用 `/api/riff/getRiffCardsByBlockIDs`：内核那个接口只读**内置卡包**        
             * （kernel/model/flashcard.go 的 GetFlashcardsByBlockIDs 用的是 Decks[builtinDeckID]），        
             * 而词林的卡全在「词林」卡包里 —— 用它取快照永远取不到东西。        
             *        
             * page 从 1 开始（内核不校验，page=0 会越界）；pageSize 不传时内核默认 20。        
             */        
            getRiffCards: (deckID, page, pageSize) => post("/api/riff/getRiffCards", {        
                id: deckID,        
                page: page || 1,        
                pageSize: pageSize || 200,        
            }),        
                
            /**        
             * 3.9.0 起：查闪卡 V2 迁移状态 → {state, ...}。        
             *        
             * state="active"（另有 preparing / legacy_diverged）表示内核已切到 V2 会话，        
             * 旧 riff 接口由兼容层代理、`updateCards` 钩子与 `click-flashcard-action` 都不再走。        
             * 3.8.x 没有这个接口，调用会失败 —— 调用方据此回退到旧的钉卡路径。        
             */        
            getFlashcardMigrationStatus: () => post("/api/flashcard/getMigrationStatus", {}),        
                
            /**        
             * 3.9.0 起：按查询表达式只读查闪卡（不开始复习、不改卡片状态）。        
             * → {cards: [搜索结果...], total?}        
             *        
             * 用途：「复习这张卡」前预检这张卡此刻能不能被强化会话取到。强化模式虽跳过每日额度，        
             * 但仍按 suspended / buried / paused / editLater / 冲突过滤；openTab 不透传 include 开关，        
             * 命中这些状态就会开出「当前学习范围内暂无可复习卡片」的空会话。内核自己在        
             * flashcardV2ReinforcementAvailability 里就是用这个接口 + 下面这套 query 判断可用性的。        
             */        
            queryFlashcards: (query, options) => post("/api/flashcard/queryCards", {        
                query,        
                options: options || {},        
            }),        
                
            /**        
             * 3.9.0 起：列出闪卡实体（reviewSet / card / source 等）。        
             * → {entities: [{entityType, entityID, revisionID, updatedAt, deleted, payload}], total}        
             */        
            listFlashcardEntities: (entityType, options) => post("/api/flashcard/listEntities", {        
                entityType,        
                options: options || {},        
            }),        
                
            /** 3.9.0 起：原子提交闪卡实体变更（带 expectedRevisionID 防并发覆盖）。 */        
            mutateFlashcardEntities: (operationID, mutations) => post("/api/flashcard/mutateEntities", {        
                operationID,        
                mutations,        
            }),        
        };
    };

    /* ==================== src/cards.js ==================== */
    __mods["cards.js"] = function (module, exports, require) {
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
    };

    /* ==================== src/core.js ==================== */
    __mods["core.js"] = function (module, exports, require) {
        /**
         * core.js —— 由 tools/extract-core.mjs 从 prototype/tree-generator.html 自动生成。
         *
         * 请不要手改这个文件：改原型，然后重新跑 `node tools/extract-core.mjs`。
         *
         * 内容 = 原型脚本里与界面无关的部分（工具 / 素材 / 色板 / 骨架 / 树干 / 叶片摆位 /
         * 两套生成器 / 渲染器 / 词卡预设 / 视图模型 / 两个布局求解器 / 森林视图 / 仓库视图）。
         * 生成器只输出「图元列表」，与渲染后端无关；渲染器（buildSVG / drawCanvas）另算。
         */
        'use strict';
        /* ============================================================
         * 0. 工具
         * ============================================================ */
        const TAU=Math.PI*2, NS='http://www.w3.org/2000/svg';
        const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
        const lerp=(a,b,t)=>a+(b-a)*t;
        const r2=v=>Math.round(v*100)/100;
        function hashStr(s){let h=2166136261>>>0;for(let i=0;i<s.length;i++){h^=s.charCodeAt(i);h=Math.imul(h,16777619);}return h>>>0;}
        function mulberry32(a){return function(){a|=0;a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;};}
        /* 种子 = 单词本身。规范化后才能保证「同一个词永远长出同一棵树」：
           去首尾空白、折叠连续空白、统一小写 —— 'Normality' / ' normality ' / 'NORMALITY' 是同一颗种子。 */
        function normSeed(s){return String(s==null?'':s).trim().replace(/\s+/g,' ').toLowerCase();}
        function hex2rgb(h){const n=parseInt(h.slice(1),16);return[(n>>16)&255,(n>>8)&255,n&255];}
        function mix(a,b,t){const A=hex2rgb(a),B=hex2rgb(b);return'#'+[0,1,2].map(i=>Math.round(lerp(A[i],B[i],clamp(t,0,1))).toString(16).padStart(2,'0')).join('');}
        
        /* ============================================================
         * 1. 素材库（矢量部件，一次性做完）
         *    叶形：基部在原点，叶尖在 (1,0)，单位长度
         * ============================================================ */
        const LEAF={
          ellipse:[['M',0,0],['C',0.18,-0.34,0.72,-0.36,1,0],['C',0.72,0.36,0.18,0.34,0,0],['Z']],
          broad:[['M',0,0],['C',0.02,-0.5,0.68,-0.56,1,0],['C',0.68,0.56,0.02,0.5,0,0],['Z']],
          lance:[['M',0,0],['C',0.3,-0.2,0.8,-0.15,1,0],['C',0.8,0.15,0.3,0.2,0,0],['Z']],
          needle:[['M',0,-0.07],['L',1,0],['L',0,0.07],['Z']],
          fan:[['M',0,0],['L',0.72,-0.46],['C',0.94,-0.34,1.02,-0.1,0.92,0],['C',1.02,0.1,0.94,0.34,0.72,0.46],['Z']]
        };
        const LEAF_NAMES={ellipse:'椭圆',broad:'阔叶',lance:'尖叶',needle:'针叶',fan:'扇叶'};
        function xf(cmds,ox,oy,ang,sx,sy){
          if(sy===undefined)sy=sx;
          const c=Math.cos(ang),s=Math.sin(ang);
          return cmds.map(seg=>{const o=[seg[0]];for(let i=1;i<seg.length;i+=2){const x=seg[i]*sx,y=seg[i+1]*sy;o.push(r2(ox+x*c-y*s),r2(oy+x*s+y*c));}return o;});
        }
        function dstr(cmds){return cmds.map(s=>s.length===1?s[0]:s[0]+s.slice(1).join(',')).join(' ');}
        function ellipse(cx,cy,rx,ry){const k=0.5523;return[['M',cx,cy-ry],['C',cx+rx*k,cy-ry,cx+rx,cy-ry*k,cx+rx,cy],['C',cx+rx,cy+ry*k,cx+rx*k,cy+ry,cx,cy+ry],['C',cx-rx*k,cy+ry,cx-rx,cy+ry*k,cx-rx,cy],['C',cx-rx,cy-ry*k,cx-rx*k,cy-ry,cx,cy-ry],['Z']];}
        function circle(cx,cy,r){return ellipse(cx,cy,r,r);}
        /* 过一串点的平滑曲线（Catmull-Rom → 三次贝塞尔）。树干轮廓用它，放大后才不会露出折线 */
        function smoothPath(pts,closed){
          const n=pts.length;if(n<2)return [];
          const c=[['M',r2(pts[0][0]),r2(pts[0][1])]];
          for(let i=0;i<n-1;i++){
            const p0=pts[i===0?0:i-1],p1=pts[i],p2=pts[i+1],p3=pts[i+2<n?i+2:n-1];
            c.push(['C',r2(p1[0]+(p2[0]-p0[0])/6),r2(p1[1]+(p2[1]-p0[1])/6),
                      r2(p2[0]-(p3[0]-p1[0])/6),r2(p2[1]-(p3[1]-p1[1])/6),r2(p2[0]),r2(p2[1])]);
          }
          if(closed)c.push(['Z']);
          return c;
        }
        /* 左右两条轮廓线 → 一条闭合的「带子」（左线自下而上，右线自上而下） */
        function ribbonPath(L,Rr){
          const c=smoothPath(L,false),r=smoothPath(Rr.slice().reverse(),false);
          if(!c.length||!r.length)return c;
          c.push(['L',r[0][1],r[0][2]]);
          for(let i=1;i<r.length;i++)c.push(r[i]);
          c.push(['Z']);
          return c;
        }
        /* 只数字母：空白与标点不算进「长度」 */
        function lettersOf(s){return String(s==null?'':s).toLowerCase().replace(/[^a-z]/g,'');}
        /* 最大素因子：12 → 3，8 → 2，13 → 13，25 → 5 */
        function largestPrimeFactor(n){
          n=Math.floor(Math.abs(n));if(n<2)return 0;
          let best=1,m=n;
          for(let f=2;f*f<=m;f++){while(m%f===0){best=f;m/=f;}}
          if(m>1)best=m;
          return best;
        }
        
        /* ---------- 花：只表示「特殊词形」，不再是装饰 ----------
           名词的特殊词形 → 五瓣梅；动词的特殊词形 → 蝶形花；其他词性 → 铃形花。
           三种花形在 7px 下也要分得清：梅花是放射状圆星，蝶形花左右不对称，铃形花是下垂的水滴。 */
        const FLOWER_KINDS={
          noun:{key:'plum',name:'五瓣梅',col:'#f6b6c9',core:'#f3c64b',hint:'名词特殊词形（复数等）'},
          verb:{key:'papilion',name:'蝶形花',col:'#8f7fe0',core:'#f6f1e6',hint:'动词特殊词形（过去式 / 分词等）'},
          other:{key:'bell',name:'铃形花',col:'#f3c64b',core:'#c9772b',hint:'其他词性的特殊词形'}
        };
        function flowerPrims(kind,x,y,r,ang,col,core){
          const K=FLOWER_KINDS[kind]||FLOWER_KINDS.noun;
          if(K.key==='plum'){
            let c=[];
            for(let i=0;i<5;i++)c=c.concat(xf(LEAF.ellipse,x,y,ang+i*TAU/5,r*1.25,r*0.86));
            return [{d:dstr(c),f:col},{d:dstr(circle(x,y,r*0.42)),f:core}];
          }
          if(K.key==='papilion'){
            /* 蝶形花：上方大旗瓣 + 两侧翼瓣 + 下方龙骨瓣 —— 轮廓明显不对称 */
            const up=xf(LEAF.broad,x,y+r*0.15,ang-Math.PI/2,r*1.9,r*1.5);
            const wl=xf(LEAF.ellipse,x,y+r*0.2,ang+Math.PI-0.42,r*1.4,r*0.82);
            const wr=xf(LEAF.ellipse,x,y+r*0.2,ang+0.42,r*1.4,r*0.82);
            const keel=xf(LEAF.ellipse,x,y+r*0.3,ang+Math.PI/2,r*1.05,r*0.62);
            return [{d:dstr(keel),f:mix(col,'#000000',0.18)},
                    {d:dstr(wl.concat(wr)),f:mix(col,'#ffffff',0.16)},
                    {d:dstr(up),f:col},
                    {d:dstr(circle(x,y+r*0.2,r*0.26)),f:core}];
          }
          const c=[['M',x-r*0.52,y+r*0.25],['C',x-r*0.66,y-r*0.55,x-r*0.14,y-r*0.95,x,y-r*1.0],
                   ['C',x+r*0.14,y-r*0.95,x+r*0.66,y-r*0.55,x+r*0.52,y+r*0.25],
                   ['C',x+r*0.3,y+r*0.6,x-r*0.3,y+r*0.6,x-r*0.52,y+r*0.25],['Z']];
          return [{d:dstr(c),f:col},{d:dstr(circle(x,y+r*0.12,r*0.22)),f:core}];
        }
        
        /* ---------- 果实：只表示「文章引用」，可被摘取 ----------
           果形不是装饰，是算出来的：取「单词 / 短语的字母数」的最大素因子，
           2→苹果 3→梨 5→樱桃 7→浆果 11→柑橘 13→无花果 17→豆荚 19→橡果。
           字母不会太长，所以 2…19 这八个素数覆盖了绝大多数词；
           字母数不足 2（没有素因子）或最大素因子超过 19（如 23 / 29）时落到石榴（兜底）。 */
        const FRUIT_PRIMES=[2,3,5,7,11,13,17,19];
        const FRUIT_KINDS=[
          {key:'apple', name:'苹果',   col:'#d5554f',prime:2},
          {key:'pear',  name:'梨',     col:'#c9b94f',prime:3},
          {key:'cherry',name:'樱桃',   col:'#c2334a',prime:5},
          {key:'berry', name:'浆果',   col:'#6b55b8',prime:7},
          {key:'citrus',name:'柑橘',   col:'#e6964a',prime:11},
          {key:'fig',   name:'无花果', col:'#7a4a7e',prime:13},
          {key:'pod',   name:'豆荚',   col:'#c9a23a',prime:17},
          {key:'acorn', name:'橡果',   col:'#a8753f',prime:19},
          {key:'pomegranate',name:'石榴',col:'#b8394f',prime:0}
        ];
        const FRUIT_STEM='#6b4a35',FRUIT_LEAF='#6f9e4a';
        function fruitCol(kind){return (FRUIT_KINDS[kind]||FRUIT_KINDS[0]).col;}
        /* 字母数 → 最大素因子 → 果形序号 */
        function fruitKindOfLen(len){
          const i=FRUIT_PRIMES.indexOf(largestPrimeFactor(len));
          return i>=0?i:FRUIT_KINDS.length-1;
        }
        /* 果实 = 主体（暗）+ 受光面（主色）+ 高光 + 果柄；小尺寸（<4px）只画主体与果柄。
           ax / ay = 挂点，果实由一根果柄吊在挂点下方。 */
        function fruitPrims(kind,x,y,r,ang,col,detail,ax,ay){
          const K=FRUIT_KINDS[kind]||FRUIT_KINDS[0];
          const dark=mix(col,'#000000',0.22),lite=mix(col,'#ffffff',0.46);
          const out=[];
          const stalk=(sx,sy)=>{
            const w=Math.max(0.5,r*0.2);
            const tx=(ax!==undefined)?ax:sx,ty=(ay!==undefined)?ay:sy-r*0.6;
            out.push({d:dstr([['M',sx-w/2,sy],['L',tx-w*0.3,ty],['L',tx+w*0.3,ty],['L',sx+w/2,sy],['Z']]),f:FRUIT_STEM});
          };
          const shaded=(cx,cy,rx,ry)=>{
            out.push({d:dstr(ellipse(cx,cy,rx,ry)),f:dark});
            out.push({d:dstr(ellipse(cx-rx*0.10,cy-ry*0.12,rx*0.86,ry*0.80)),f:col});
            if(detail)out.push({d:dstr(ellipse(cx-rx*0.38,cy-ry*0.36,rx*0.24,ry*0.17)),f:lite});
          };
          const drop=(pts)=>{out.push({d:dstr(pts),f:col});};
          switch(K.key){
            case 'pear':{
              drop([['M',x,y-r*1.28],['C',x+r*0.40,y-r*1.06,x+r*0.34,y-r*0.46,x+r*0.74,y-r*0.04],
                ['C',x+r*1.10,y+r*0.44,x+r*0.72,y+r*1.02,x,y+r*1.02],
                ['C',x-r*0.72,y+r*1.02,x-r*1.10,y+r*0.44,x-r*0.74,y-r*0.04],
                ['C',x-r*0.34,y-r*0.46,x-r*0.40,y-r*1.06,x,y-r*1.28],['Z']]);
              if(detail)out.push({d:dstr(ellipse(x+r*0.26,y+r*0.28,r*0.54,r*0.54)),f:mix(col,'#000000',0.14)});
              if(detail)out.push({d:dstr(ellipse(x-r*0.26,y-r*0.06,r*0.19,r*0.30)),f:lite});
              stalk(x,y-r*1.24);
              break;
            }
            case 'cherry':{
              const rr=r*0.56;
              [[-1,0],[1,1]].forEach(([sx,sy])=>{
                const cx=x+sx*r*0.58,cy=y+r*0.34+sy*r*0.10;
                out.push({d:dstr(circle(cx,cy,rr)),f:dark});
                out.push({d:dstr(circle(cx-rr*0.12,cy-rr*0.14,rr*0.82)),f:col});
                if(detail)out.push({d:dstr(circle(cx-rr*0.36,cy-rr*0.38,rr*0.22)),f:lite});
              });
              out.push({d:dstr([['M',x-r*0.56,y-r*0.16],['L',x-r*0.06,y-r*1.06],['L',x+r*0.06,y-r*1.06],['L',x+r*0.56,y-r*0.10],
                ['L',x+r*0.44,y-r*0.04],['L',x,y-r*0.76],['L',x-r*0.44,y-r*0.04],['Z']]),f:FRUIT_STEM});
              break;
            }
            case 'berry':{
              const rr=r*0.46;
              [[0,-0.5],[-0.55,0.1],[0.55,0.1],[0,0.62]].forEach(([px,py],i)=>{
                const cx=x+px*r,cy=y+py*r;
                out.push({d:dstr(circle(cx,cy,rr)),f:i%2?col:dark});
                if(detail)out.push({d:dstr(circle(cx-rr*0.3,cy-rr*0.3,rr*0.24)),f:lite});
              });
              stalk(x,y-r*0.92);
              break;
            }
            case 'citrus':{
              shaded(x,y,r,r*0.94);
              if(detail)out.push({d:dstr(xf(LEAF.ellipse,x,y-r*0.94,-0.6,r*1.05,r*0.46)),f:FRUIT_LEAF});
              stalk(x,y-r*0.90);
              break;
            }
            case 'fig':{
              drop([['M',x,y-r*1.16],['C',x+r*0.30,y-r*0.95,x+r*0.26,y-r*0.55,x+r*0.62,y-r*0.10],
                ['C',x+r*1.02,y+r*0.36,x+r*0.70,y+r*1.05,x,y+r*1.05],
                ['C',x-r*0.70,y+r*1.05,x-r*1.02,y+r*0.36,x-r*0.62,y-r*0.10],
                ['C',x-r*0.26,y-r*0.55,x-r*0.30,y-r*0.95,x,y-r*1.16],['Z']]);
              if(detail)out.push({d:dstr(ellipse(x+r*0.24,y+r*0.30,r*0.50,r*0.56)),f:mix(col,'#000000',0.16)});
              if(detail)out.push({d:dstr(ellipse(x-r*0.24,y+r*0.06,r*0.17,r*0.30)),f:lite});
              stalk(x,y-r*1.12);
              break;
            }
            case 'pod':{
              const c=Math.cos(ang),s=Math.sin(ang),L=r*1.25,W=r*0.46;
              const pt=(u,v)=>[x+u*c-v*s,y+u*s+v*c];
              drop([['M'].concat(pt(-L,0)),['C'].concat(pt(-L*0.5,-W*1.25),pt(L*0.5,-W*1.25),pt(L,0)),
                ['C'].concat(pt(L*0.5,W*1.25),pt(-L*0.5,W*1.25),pt(-L,0)),['Z']]);
              if(detail)out.push({d:dstr([['M'].concat(pt(-L*0.78,0)),['C'].concat(pt(-L*0.4,W*0.45),pt(L*0.4,W*0.45),pt(L*0.78,0)),
                ['C'].concat(pt(L*0.4,W*0.95),pt(-L*0.4,W*0.95),pt(-L*0.78,0)),['Z']]),f:mix(col,'#000000',0.16)});
              const t0=pt(-L*0.98,0);stalk(t0[0],t0[1]);
              break;
            }
            case 'acorn':{
              out.push({d:dstr(ellipse(x,y+r*0.20,r*0.72,r*0.84)),f:col});
              if(detail)out.push({d:dstr(ellipse(x+r*0.18,y+r*0.32,r*0.48,r*0.60)),f:mix(col,'#000000',0.16)});
              if(detail)out.push({d:dstr(ellipse(x-r*0.22,y+r*0.04,r*0.15,r*0.26)),f:lite});
              out.push({d:dstr([['M',x-r*0.82,y-r*0.26],['C',x-r*0.72,y-r*0.94,x+r*0.72,y-r*0.94,x+r*0.82,y-r*0.26],
                ['C',x+r*0.40,y-r*0.44,x-r*0.40,y-r*0.44,x-r*0.82,y-r*0.26],['Z']]),f:mix(FRUIT_STEM,'#000000',0.14)});
              stalk(x,y-r*0.72);
              break;
            }
            case 'pomegranate':{
              shaded(x,y+r*0.08,r*0.94,r*0.88);
              /* 石榴的「冠」：顶部一圈小尖齿 —— 兜底果形，靠这圈冠和别的圆果区分 */
              const tw=r*0.36,ty=y-r*0.74;
              out.push({d:dstr([['M',x-tw,ty+r*0.16],['L',x-tw*0.72,ty-r*0.30],['L',x-tw*0.22,ty+r*0.02],
                ['L',x,ty-r*0.42],['L',x+tw*0.22,ty+r*0.02],['L',x+tw*0.72,ty-r*0.30],['L',x+tw,ty+r*0.16],['Z']]),f:dark});
              stalk(x,y-r*0.86);
              break;
            }
            default:{
              shaded(x,y,r,r*0.92);
              if(detail)out.push({d:dstr(xf(LEAF.ellipse,x,y-r*0.98,-0.5,r*0.95,r*0.42)),f:FRUIT_LEAF});
              stalk(x,y-r*0.88);
            }
          }
          return out;
        }
        
        /* ============================================================
         * 2. 色板（插画固定色板；界面跟随主题）
         * ============================================================ */
        const TONES=[
          {key:'fresh',name:'嫩绿',dark:'#3f8a4b',mid:'#5db25e',bright:'#8fd982'},
          {key:'emerald',name:'翠绿',dark:'#2c7a55',mid:'#45a071',bright:'#72c79b'},
          {key:'deep',name:'墨绿',dark:'#235f3f',mid:'#347d53',bright:'#529e70'},
          {key:'teal',name:'青绿',dark:'#27787f',mid:'#3f9ea3',bright:'#70c4c2'},
          {key:'olive',name:'橄榄',dark:'#66792b',mid:'#869a38',bright:'#b0c058'}
        ];
        const TRUNK={main:'#6b4a35',dark:'#4f3526',dead:'#8c7d70',stake:'#b79b78',band:'#eadfc6',plaque:'#e8dcc0',seed:'#8a6a4a'};
        const WITHER={yellow:'#c9a13d',grey:'#a39c90'};
        /* 土地只有一种颜色。语源不再决定土地（语源改去决定树干骨架）：
           土地若再按语源分色，同一片园子会被切成五块互不相干的色块，反而看不出这是一片林子。 */
        const GROUND={name:'园土（统一）',top:'#b08c66',side:'#8c6a48'};
        const DECOR={grass:'#86b05a',stone:'#b8b2a6'};
        /* 词缀 → 叶色。词缀归成 5 族，一族对应色板里的一种绿。
           原先「词根 → 叶色」已作废：词根改去决定树干（见 §树干生成器）。 */
        const AFFIX_FAMILIES=[
          {key:'none',name:'无词缀',    tone:0,eg:'单纯词：norm / real / able'},
          {key:'vsuf',name:'动词后缀',  tone:1,eg:'-ize / -ify / -en / -ate'},
          {key:'nsuf',name:'名词后缀',  tone:2,eg:'-ity / -tion / -ment / -ness / -ance / -ence / -ship / -dom / -hood'},
          {key:'pre', name:'前缀',      tone:3,eg:'un- / in- / dis- / ab- / re- / pre- / ex- / sub- / over-'},
          {key:'asuf',name:'形容词后缀',tone:4,eg:'-able / -ible / -al / -ous / -ive / -ful / -less'}
        ];
        function affixTone(fam){const F=AFFIX_FAMILIES.find(f=>f.key===fam);return F?F.tone:0;}
        
        /* ============================================================
         * 2b. 空气透视 —— 按画画的方式处理远近
         * ------------------------------------------------------------
         * 画远处的树，靠的不是「缩小 + 半透明」，而是颜色本身：
         *   远处：暗部最先变浅 → 三层明暗对比收窄；饱和度下降；色相向大气色（偏冷）靠拢
         *   近处：暗部压实、饱和度略提、略微偏暖
         * 所以同一片林子，近景浓而实，远景淡而冷，层次自然拉开。
         *
         * d    = 0（最近）… 1（最远）
         * k    = 透视强度（0 = 关掉，1 = 标准，>1 更强）
         * lift = 该图元「随距离变浅」的相对速度：暗部 1.0 > 主色 0.86 > 亮部 0.7
         *        —— 远景的暗部被大气吃掉得最多，亮部变化最小，三层明暗因此收窄
         * ============================================================ */
        const ATMOS={haze:'#cfe2ea'};
        function rgb2hex(r,g,b){return'#'+[r,g,b].map(v=>Math.round(clamp(v,0,255)).toString(16).padStart(2,'0')).join('');}
        function lumOf(c){const a=hex2rgb(c);return 0.299*a[0]+0.587*a[1]+0.114*a[2];}
        function satOf(c){const a=hex2rgb(c),mx=Math.max(a[0],a[1],a[2]),mn=Math.min(a[0],a[1],a[2]);return mx?(mx-mn)/mx:0;}
        function aerial(c,d,opt){
          opt=opt||{};
          const k=opt.k==null?1:opt.k,lift=opt.lift==null?1:opt.lift;
          if(typeof c!=='string'||c[0]!=='#'||c.length!==7)return c;      // rgba 等非色板颜色原样返回
          d=clamp(d,0,1);
          let r=hex2rgb(c)[0],g=hex2rgb(c)[1],b=hex2rgb(c)[2];
          /* 近景：压实 + 提饱和 + 偏暖（只在前 42% 景深内起作用） */
          const near=clamp((0.42-d)/0.42,0,1)*Math.min(k,1);
          if(near>0){
            const L=0.299*r+0.587*g+0.114*b,s=1+0.12*near;
            r=L+(r-L)*s;g=L+(g-L)*s;b=L+(b-L)*s;
            const dk=1-0.10*near*(1-L/255);                               // 只压暗部，亮部不动
            r*=dk;g*=dk;b*=dk;
            r+=5*near;b-=5*near;
          }
          /* 远景：去饱和 → 向大气色靠拢（明度抬高 + 冷调）。
             k 作用在「强度」上而不是景深上，所以 k>1 仍然有效（不会被 clamp 吃掉） */
          const far=clamp(d,0,1);
          if(far>0&&k>0){
            const ds=clamp(0.42*far*k,0,0.9),L1=0.299*r+0.587*g+0.114*b;
            r=lerp(r,L1,ds);g=lerp(g,L1,ds);b=lerp(b,L1,ds);
            const hz=clamp(0.40*far*k*lift,0,0.92),H=hex2rgb(ATMOS.haze);
            r=lerp(r,H[0],hz);g=lerp(g,H[1],hz);b=lerp(b,H[2],hz);
          }
          return rgb2hex(r,g,b);
        }
        /* 整棵树的图元一次性做透视：按图元类型给不同的变浅速度 */
        const LIFT_BY_K={trunk:1.05,stake:1.0,plaque:0.8,twig:1.0,flower:0.7,fruit:0.7,grass:0.9,clump:0.86,shadow:1.0,bark:1.0,knot:1.0};
        function aerialPrims(prims,d,k){
          if(d<=0&&!(k>0))return prims;
          return prims.map(p=>{
            const lift=p.shade!==undefined?[1,0.86,0.7][p.shade]:(LIFT_BY_K[p.k]||0.9);
            return Object.assign({},p,{f:aerial(p.f,d,{k:k,lift:lift})});
          });
        }
        
        /* ============================================================
         * 3. 骨架模板（词性决定）
         * ============================================================ */
        const SK={
          n:{name:'n. 圆冠',H:100,trunkH:0.40,w0:7.4,w1:3.0,flare:3.4,leafSize:12.5,density:0.34,spread:0.95},
          adj:{name:'adj. 锥冠',H:106,trunkH:0.30,w0:6.8,w1:2.2,flare:3.2,leafSize:11,density:0.36,spread:0.85},
          v:{name:'v. 藤本',H:108,trunkH:0,w0:0,w1:0,flare:0,leafSize:11.5,density:0.30,spread:1.05},
          phr:{name:'phr. 灌木',H:74,trunkH:0,w0:0,w1:0,flare:0,leafSize:14.5,density:0.26,spread:0.9,
              baseN:12,baseW:22,baseSize:1.5,baseSpread:0.52},
          pn:{name:'专名 纪念树',H:112,trunkH:0.52,w0:9,w1:4.4,flare:4.2,leafSize:13,density:0.48,spread:0.9}
        };
        
        function quadPts(x1,y1,cx,cy,x2,y2,n){const o=[];for(let i=0;i<=n;i++){const t=i/n,m=1-t;o.push([m*m*x1+2*m*t*cx+t*t*x2,m*m*y1+2*m*t*cy+t*t*y2]);}return o;}
        function polyLen(b){let L=0;for(let i=1;i<b.pts.length;i++)L+=Math.hypot(b.pts[i][0]-b.pts[i-1][0],b.pts[i][1]-b.pts[i-1][1]);return L;}
        function polyAt(b,t){const p=b.pts,n=p.length,f=clamp(t,0,1)*(n-1),i=Math.min(n-2,Math.floor(f)),u=f-i,a=p[i],c=p[i+1];
          return{x:lerp(a[0],c[0],u),y:lerp(a[1],c[1],u),ang:Math.atan2(c[1]-a[1],c[0]-a[0])};}
        function polyCmds(pts,w1,w2){
          const n=pts.length,L=[],Rr=[];
          for(let i=0;i<n;i++){
            const p=pts[i],a=pts[Math.max(0,i-1)],b=pts[Math.min(n-1,i+1)];
            let dx=b[0]-a[0],dy=b[1]-a[1];const len=Math.hypot(dx,dy)||1;dx/=len;dy/=len;
            const w=lerp(w1,w2,n>1?i/(n-1):0)/2;
            L.push([p[0]-dy*w,p[1]+dx*w]);Rr.push([p[0]+dy*w,p[1]-dx*w]);
          }
          const c=[['M',L[0][0],L[0][1]]];
          for(let i=1;i<n;i++)c.push(['L',L[i][0],L[i][1]]);
          for(let i=n-1;i>=0;i--)c.push(['L',Rr[i][0],Rr[i][1]]);
          c.push(['Z']);return c;
        }
        /* ============================================================
         * 3b. 树干生成器（语源 + 词根 → 树干骨架）
         * ------------------------------------------------------------
         * 树干不再由词性决定（词性只管冠形与叶形），改由「语源 + 词根」共同决定：
         *   · 语源 → 干型基型：把 6 种干型收窄到 2 种；语源缺失时由词根在全部 6 种里推定
         *   · 词根 → 细节：树皮纹理、根颈张开、倾斜角与弯曲、节疤、分叉位置
         * 两者都可能有不确定性（词卡可能没标语源，词根写法可能不统一），
         * 所以生成器对缺失值一律有确定性兜底 —— 同一个输入永远得到同一根树干。
         *
         * 离散组合：6 干型 × 5 树皮 × 3 根颈档 × 节疤 0–3 个 ≈ 360 种，
         * 再叠加连续的倾斜 / 弯曲 / 粗细，样式足够多。
         * ============================================================ */
        const TRUNK_FORMS={
          buttress:{name:'板根直干',lean:[0,0.04],bends:1,amp:[0.03,0.06],twist:0,flare:[0.95,1.45],clump:0,fork:0},
          straight:{name:'通直干',  lean:[0,0.05],bends:1,amp:[0.02,0.05],twist:0,flare:[0.30,0.60],clump:0,fork:0},
          twist:   {name:'扭旋干',  lean:[0,0.06],bends:2,amp:[0.09,0.15],twist:1,flare:[0.50,0.85],clump:0,fork:0},
          lean:    {name:'斜曲干',  lean:[0.16,0.30],bends:2,amp:[0.05,0.09],twist:0,flare:[0.50,0.90],clump:0,fork:0},
          clump:   {name:'丛生多干',lean:[0,0.03],bends:1,amp:[0.03,0.05],twist:0,flare:[0.60,0.95],clump:[2,3],fork:0},
          fork:    {name:'双叉干',  lean:[0,0.05],bends:1,amp:[0.03,0.06],twist:0,flare:[0.50,0.85],clump:0,fork:1}
        };
        const TRUNK_ETYM={
          latin:   {name:'拉丁系',  forms:['buttress','straight']},
          greek:   {name:'希腊系',  forms:['twist','fork']},
          germanic:{name:'日耳曼系',forms:['clump','straight']},
          oriental:{name:'东方语系',forms:['lean','twist']},
          other:   {name:'其他',    forms:['fork','clump']},
          unknown: {name:'未标注（按词根推定）',forms:['straight','buttress','lean','fork','twist','clump']}
        };
        const BARK_KINDS={
          smooth:{name:'光滑'},
          ring:  {name:'横环纹'},
          stripe:{name:'纵裂纹'},
          spot:  {name:'斑皮'},
          ridge: {name:'纵脊'}
        };
        const TRUNK_FORM_KEYS=Object.keys(TRUNK_FORMS),BARK_KEYS=Object.keys(BARK_KINDS);
        
        /* 语源 + 词根 → 树干方案（纯数据，不含几何）。opt.form / opt.bark 仅供素材库强制展示用 */
        function trunkPlan(etym,root,opt){
          opt=opt||{};
          const e=TRUNK_ETYM[etym]?etym:'unknown';
          const r=normSeed(root)||'∅';                       // 词根缺失 → 固定占位，仍是确定性的
          const E=TRUNK_ETYM[e];
          const pick=(arr,tag)=>arr[hashStr('trunk:'+tag+':'+r)%arr.length];
          const rng=mulberry32(hashStr('trunk:geo:'+r));
          const R=(a,b)=>a+(b-a)*rng();
          const form=(opt.form&&TRUNK_FORMS[opt.form])?opt.form:pick(E.forms,'form');
          const F=TRUNK_FORMS[form];
          const bark=(opt.bark&&BARK_KINDS[opt.bark])?opt.bark:pick(BARK_KEYS,'bark');
          const sign=rng()<0.5?-1:1;
          const lean=sign*R(F.lean[0],F.lean[1]);
          const bends=[];
          for(let i=0;i<F.bends;i++)bends.push({amp:R(F.amp[0],F.amp[1])*(i%2?-sign:sign),freq:0.5+i*0.5,ph:R(0,TAU)});
          const flare=R(F.flare[0],F.flare[1]);
          const twist=F.twist?R(0.035,0.060):0,twistFreq=R(1.2,2.0);
          const splitT=F.clump?R(0.16,0.26):F.fork?R(0.46,0.60):0;
          const clumpN=F.clump?F.clump[0]+Math.floor(rng()*(F.clump[1]-F.clump[0]+1)):0;
          const forkSide=rng()<0.5?-1:1;
          const knots=[];const nk=Math.floor(rng()*4);
          for(let i=0;i<nk;i++)knots.push({t:R(0.22,0.86),side:rng()<0.5?-1:1,r:R(1.5,2.6)});
          const flareBand=flare<0.7?0:flare<1.0?1:2;
          return{etym:e,etymName:E.name,root:r,form,formName:F.name,bark,barkName:BARK_KINDS[bark].name,
            lean,bends,flare,flareBand,twist,twistFreq,splitT,clumpN,fork:F.fork,forkSide,knots,
            inferred:e==='unknown'};
        }
        /* 中心线偏移：t = 0（根颈）… 1（干顶）→ 相对干高的水平偏移 */
        function trunkOff(plan,t){
          let x=Math.tan(plan.lean)*t;
          plan.bends.forEach(b=>{x+=b.amp*Math.sin(t*TAU*b.freq*0.5+b.ph)*Math.min(1,t*2.2);});
          if(plan.twist)x+=plan.twist*Math.sin(t*TAU*plan.twistFreq);
          return x;
        }
        function trunkLeader(plan,h,N){
          const pts=[];
          for(let i=0;i<=N;i++){const t=i/N;pts.push([r2(h*trunkOff(plan,t)),r2(-h*t)]);}
          return pts;
        }
        /* 干宽：根颈处按 flare 张开（板根），向上收细 */
        function trunkW(plan,wBase,wTop){
          return t=>lerp(wBase,wTop,Math.pow(clamp(t,0,1),0.85))*(1+plan.flare*Math.exp(-clamp(t,0,1)*10));
        }
        /* 中心线上的取样：位置、切向、法向（指向右侧）、该处干宽 */
        function trunkAt(cl,wFn,t){
          const n=cl.length,f=clamp(t,0,1)*(n-1),i=Math.min(n-2,Math.floor(f)),u=f-i;
          const a=cl[i],b=cl[i+1];
          let dx=b[0]-a[0],dy=b[1]-a[1];const len=Math.hypot(dx,dy)||1;dx/=len;dy/=len;
          return{x:lerp(a[0],b[0],u),y:lerp(a[1],b[1],u),tx:dx,ty:dy,nx:-dy,ny:dx,w:wFn(t)};
        }
        function trunkBody(cl,wFn,wr){
          const n=cl.length,L=[],Rr=[],S=[];
          for(let i=0;i<n;i++){
            const q=trunkAt(cl,wFn,i/(n-1)),w=q.w/2;
            L.push([q.x-q.nx*w,q.y-q.ny*w]);
            Rr.push([q.x+q.nx*w,q.y+q.ny*w]);
            S.push([q.x+q.nx*w*0.14,q.y+q.ny*w*0.14]);
          }
          const main=mix(TRUNK.main,TRUNK.dead,wr*0.8),dark=mix(TRUNK.dark,TRUNK.dead,wr*0.8);
          return[{k:'trunk',z:2,f:main,d:dstr(ribbonPath(L,Rr))},
                 {k:'trunk',z:2.1,f:dark,d:dstr(ribbonPath(S,Rr))}];
        }
        function barkPrims(plan,cl,wFn,wr){
          const dark=mix(TRUNK.dark,TRUNK.dead,wr*0.8);
          const pale=mix(TRUNK.main,'#ffffff',0.34);
          const rng=mulberry32(hashStr('bark:'+plan.root+':'+plan.bark));
          const out=[];
          /* 沿中心线拉一条细带：off = 横向偏移（占干宽的比例），half = 半宽（占干宽的比例） */
          const ribbon=(t0,t1,off,half)=>{
            const Lp=[],Rp=[];
            for(let k=0;k<=6;k++){
              const t=lerp(t0,t1,k/6),q=trunkAt(cl,wFn,t);
              const o=q.w*off,h=half*q.w*(0.6+0.4*Math.sin(k/6*Math.PI));
              Lp.push([q.x+q.nx*(o-h),q.y+q.ny*(o-h)]);
              Rp.push([q.x+q.nx*(o+h),q.y+q.ny*(o+h)]);
            }
            return dstr(ribbonPath(Lp,Rp));
          };
          if(plan.bark==='ring'){
            const cnt=5;
            for(let i=0;i<cnt;i++){
              const t=0.10+0.82*(i+rng()*0.5)/cnt,q=trunkAt(cl,wFn,t),hw=q.w*0.46,th=Math.max(0.5,q.w*0.10);
              out.push({k:'bark',z:2.3,f:dark,d:dstr([['M',r2(q.x-q.nx*hw),r2(q.y-q.ny*hw)],
                ['Q',r2(q.x-q.ty*th*1.7),r2(q.y+q.tx*th*1.7),r2(q.x+q.nx*hw),r2(q.y+q.ny*hw)],
                ['Q',r2(q.x-q.ty*th*0.2),r2(q.y+q.tx*th*0.2),r2(q.x-q.nx*hw),r2(q.y-q.ny*hw)],['Z']])});
            }
          }else if(plan.bark==='stripe'){
            [-0.30,0,0.30].forEach(off=>out.push({k:'bark',z:2.3,f:dark,d:ribbon(0.06,0.92,off,0.05)}));
          }else if(plan.bark==='spot'){
            const cnt=6+Math.floor(rng()*4);
            for(let i=0;i<cnt;i++){
              const t=0.10+0.80*rng(),q=trunkAt(cl,wFn,t),off=(rng()-0.5)*0.66,rr=q.w*0.15*(0.6+rng()*0.7);
              out.push({k:'bark',z:2.3,f:pale,d:dstr(ellipse(r2(q.x+q.nx*q.w*off),r2(q.y+q.ny*q.w*off),r2(rr),r2(rr*0.72)))});
            }
          }else if(plan.bark==='ridge'){
            [-0.30,0.32].forEach(off=>out.push({k:'bark',z:2.3,f:dark,d:ribbon(0.05,0.93,off,0.13)}));
          }
          plan.knots.forEach(k=>{
            const q=trunkAt(cl,wFn,k.t),rr=Math.min(k.r,q.w*0.30);
            const cx=q.x+q.nx*q.w*0.26*k.side,cy=q.y+q.ny*q.w*0.26*k.side;
            out.push({k:'knot',z:2.4,f:dark,d:dstr(ellipse(r2(cx),r2(cy),r2(rr),r2(rr*0.8)))});
            out.push({k:'knot',z:2.5,f:mix(TRUNK.main,'#000000',0.12),d:dstr(ellipse(r2(cx),r2(cy),r2(rr*0.5),r2(rr*0.4)))});
          });
          return out;
        }
        /* 丛生 / 双叉：额外的「干」作为一级枝条加入结构 —— 它们会自动获得叶片，
           所以丛生与双叉在树冠上也能一眼看出来，而不只是干上多了两根棍子 */
        function trunkStems(plan,cl,wFn,h){
          const out=[];
          if(plan.clumpN>0){
            const base=trunkAt(cl,wFn,plan.splitT);
            for(let i=0;i<plan.clumpN;i++){
              const f=(i+1)/(plan.clumpN+1),a=(f-0.5)*1.15;
              const len=h*(1-plan.splitT)*(0.80+0.14*((i*7)%3)/2);
              out.push({pts:quadPts(base.x,base.y,base.x+len*0.5*Math.sin(a*1.25),base.y-len*0.5*Math.cos(a*1.25),
                base.x+len*Math.sin(a),base.y-len*Math.cos(a),7),
                w1:wFn(plan.splitT)*0.62,w2:1.2,level:0,t0:0.14,t1:1,id:'stem'+i});
            }
          }
          if(plan.fork){
            const base=trunkAt(cl,wFn,plan.splitT);
            const len=h*(1-plan.splitT)*0.96,a=plan.forkSide*0.44;
            out.push({pts:quadPts(base.x,base.y,base.x+len*0.5*Math.sin(a*0.6),base.y-len*0.5*Math.cos(a*0.6),
              base.x+len*Math.sin(a),base.y-len*Math.cos(a),7),
              w1:wFn(plan.splitT)*0.78,w2:1.3,level:0,t0:0.16,t1:1,id:'fork0'});
          }
          return out;
        }
        /* 一根完整的树干（素材库用）：干身 + 树皮 + 丛生 / 分叉的额外干 */
        function trunkAll(plan,h,wBase,wTop,wr){
          const cl=trunkLeader(plan,h,14),wFn=trunkW(plan,wBase,wTop);
          const prims=trunkBody(cl,wFn,wr||0).concat(barkPrims(plan,cl,wFn,wr||0));
          const brc=mix(TRUNK.main,TRUNK.dead,(wr||0)*0.85);
          trunkStems(plan,cl,wFn,h).forEach(b=>prims.push({k:'branch',z:3,f:brc,d:dstr(polyCmds(b.pts,b.w1,b.w2))}));
          return prims;
        }
        
        /* 结构：只依赖静态参数 + 生长；随机数用独立流，保证动态参数不改变形态 */
        function buildStructure(p,sk,rng,g){
          const R=(a,b)=>a+(b-a)*rng();
          const gs=clamp((g-0.28)/0.72,0,1);          // 结构成熟度
          const lenF=0.24+0.76*gs;                    // 枝长系数
          const hF=0.45+0.55*clamp(g/0.85,0,1);       // 树干高度系数
          const nb=clamp(Math.round(p.syllables),1,4); // 主枝数（封顶 4）
          const top=p.syllables>4?Math.min(0.15,(p.syllables-4)*0.06):0; // 5 音节以上：顶梢加高（封顶 +15%）
          const H=sk.H*(1+top);
          const brs=[];let trunk=null;const extras=[];
          const addPts=(pts,w1,w2,level,t0,t1,id)=>{brs.push({pts,w1,w2,level,t0,t1,id});};
          const add=(x1,y1,x2,y2,w1,w2,bend,level,t0,t1,id)=>{
            const dx=x2-x1,dy=y2-y1,len=Math.hypot(dx,dy)||1,nx=-dy/len,ny=dx/len;
            addPts(quadPts(x1,y1,(x1+x2)/2+nx*bend,(y1+y2)/2+ny*bend,x2,y2,7),w1,w2,level,t0,t1,id);
          };
          const addC=(x1,y1,cx,cy,x2,y2,w1,w2,level,t0,t1,id)=>addPts(quadPts(x1,y1,cx,cy,x2,y2,7),w1,w2,level,t0,t1,id);
          const wf=0.5+0.5*g;
          const tw=f=>lerp(sk.w0,sk.w1,f)*wf;
        
          /* ---------- 树干：由「语源 + 词根」生成（与词性无关） ----------
             词性只决定「冠形 + 叶形 + 干高占比」，干长什么样完全交给树干生成器。
             主枝因此不再从 x=0 出发，而是从中心线上对应高度的位置出发 —— 斜干 / 扭干才不会脱节。 */
          const plan=trunkPlan(p.etym,p.root);
          const hasTrunk=(p.skeleton==='n'||p.skeleton==='adj'||p.skeleton==='pn');
          const th=sk.trunkH*H*hF;
          let cl=null,wFn=null;
          const ax=t=>hasTrunk?trunkAt(cl,wFn,t).x:0;      // 中心线在高度比例 t 处的 x
          if(hasTrunk){
            const k=p.skeleton==='pn'?0.55+0.45*g:wf;
            const wBase=sk.w0*k,wTop=sk.w1*k;
            cl=trunkLeader(plan,th,14);
            wFn=trunkW(plan,wBase,wTop);
            trunk={h:th,w0:wBase,w1:wTop,cl,wFn,plan};
            trunkStems(plan,cl,wFn,th).forEach(b=>brs.push(b));
          }
          const lean=Math.tan(plan.lean);
        
          if(p.skeleton==='n'){
            const A={1:[0],2:[-0.62,0.62],3:[-0.92,0,0.92],4:[-1.12,-0.48,0.48,1.12]}[nb];
            const L={1:[0.5],2:[0.48,0.48],3:[0.44,0.54,0.44],4:[0.42,0.52,0.52,0.42]}[nb];
            A.forEach((a,i)=>{
              const sf=1-0.42*Math.abs(a)/1.12;
              const len=L[i]*H*lenF*R(0.94,1.06);
              const y1=-th*sf,x1=ax(sf);
              add(x1,y1,x1+len*Math.sin(a),y1-len*Math.cos(a),Math.min(tw(sf),sk.w1*1.15),1.1,len*R(-0.07,0.07),0,0.28,1,'m'+i);
              const main=brs[brs.length-1];
              const subN=Math.abs(a)>0.3?2:1;
              for(let k=0;k<subN;k++){
                const q=polyAt(main,0.5+k*0.14);
                const sa=k===0?a*0.35:a*1.32;
                const sl=len*(k===0?0.46:0.34)*(0.6+0.4*gs);
                const bend=sl*R(-0.06,0.06);
                if(gs>0.3+k*0.2)add(q.x,q.y,q.x+sl*Math.sin(sa),q.y-sl*Math.cos(sa),1.5,0.9,bend,1,0.15,1,'m'+i+'s'+k);
              }
            });
            /* 顶梢：树干在冠内的延续，不计入主枝数（与「5 音节以上顶梢加高」同一机制） */
            if(nb>1)add(ax(1),-th,ax(1),-th-0.34*H*lenF,sk.w1,1.1,0,0,0.22,1,'top');
          }else if(p.skeleton==='adj'){
            const cfg={1:[[1,0,0.62]],2:[[0.6,-1,0.46],[0.6,1,0.46]],3:[[0.5,-1,0.46],[0.5,1,0.46],[0.88,1,0.26]],
                       4:[[0.42,-1,0.50],[0.42,1,0.50],[0.78,-1,0.30],[0.78,1,0.30]]}[nb];
            cfg.forEach((c,i)=>{
              const sf=c[0],side=c[1];
              const a=side*lerp(1.0,0.5,clamp((sf-0.42)/0.56,0,1));
              const len=c[2]*H*lenF*R(0.94,1.06);
              const x1=ax(sf),y1=-th*sf;
              add(x1,y1,x1+len*Math.sin(a),y1-len*Math.cos(a),sk.w1*0.9,1.0,len*0.06*side,0,0.12,1,'c'+i);
            });
            if(nb>1)add(ax(1),-th,ax(1),-th-0.15*H*lenF,sk.w1,0.8,0,0,0.35,1,'ctop');
          }else if(p.skeleton==='v'){
            /* 藤本没有树干，但语源 + 词根仍然留下痕迹：倾斜角与弯曲会作用在藤茎上 */
            const hh=H*hF;
            extras.push({k:'stake',z:1.8,f:TRUNK.stake,d:dstr([['M',-1.2,0],['L',-1.2,-hh*0.96],['L',1.2,-hh*0.96],['L',1.2,0],['Z']])});
            const N=26,pts=[],ph=R(0,TAU);
            for(let i=0;i<=N;i++){const t=i/N;pts.push([Math.sin(t*TAU*1.4+ph)*5.5*(0.35+0.65*t)+hh*lean*t*0.6,-t*hh]);}
            addPts(pts,2.9,1.2,0,0.08,1,'vstem');
            const stem=brs[0];
            for(let i=0;i<nb;i++){
              const q=polyAt(stem,lerp(0.3,0.85,(i+0.5)/nb));
              const side=i%2?-1:1,sl=H*0.17*lenF*R(0.9,1.1),a=q.ang+side*1.15;
              add(q.x,q.y,q.x+sl*Math.cos(a),q.y+sl*Math.sin(a),1.5,0.8,sl*side*0.25,1,0.25,1,'v'+i);
            }
          }else if(p.skeleton==='phr'){
            /* 灌木没有树干：语源 + 词根的倾斜角作用在整丛枝条上，根部仍由基生叶遮住 */
            const cnt=Math.min(7,3+nb);
            for(let i=0;i<cnt;i++){
              const f=i/(cnt-1),a=lerp(-0.95,0.95,f)+R(-0.07,0.07);
              const L=sk.H*lerp(0.66,0.86,1-Math.abs(a))*lenF*R(0.92,1.08);
              const x0=(f-0.5)*(sk.baseW||4.5)*0.5;
              addC(x0,0,x0+L*0.5*Math.sin(a*1.25)+L*0.5*lean,-L*0.5*Math.cos(a*1.25),
                x0+L*Math.sin(a)+L*lean,-L*Math.cos(a),3.0,1.0,0,0.10,1,'s'+i);
            }
          }else{ // pn 纪念树
            const A={1:[0],2:[-0.5,0.5],3:[-0.78,0,0.78],4:[-0.95,-0.34,0.34,0.95]}[nb];
            A.forEach((a,i)=>{
              const sf=1-0.22*Math.abs(a)/0.95,len=sk.H*0.30*lenF*R(0.95,1.05);
              const x1=ax(sf),y1=-th*sf;
              add(x1,y1,x1+len*Math.sin(a),y1-len*Math.cos(a),sk.w1*0.8,1.1,len*R(-0.05,0.05),0,0.3,1,'p'+i);
            });
            add(ax(1),-th,ax(1),-th-0.2*H*lenF,sk.w1,1.1,0,0,0.25,1,'ptop');
            const pq=trunkAt(cl,wFn,0.42);
            extras.push({k:'plaque',z:3.2,f:TRUNK.plaque,d:dstr([['M',pq.x-2.6,pq.y-4],['L',pq.x+2.6,pq.y-4],['L',pq.x+2.6,pq.y+4],['L',pq.x-2.6,pq.y+4],['Z']])});
          }
          return{trunk,brs,extras,H,gs,lenF,hF,nb,plan,hasTrunk};
        }
        
        /* ============================================================
         * 4. 叶片摆位
         * ============================================================ */
        function genSites(st,sk,p,rngL){
          const R=(a,b)=>a+(b-a)*rngL();
          const sites=[];
          const sideN=p.phyl==='opp'?2:p.phyl==='whorl'?3:1;
          /* 基生叶：灌木（及任何 baseN>0 的骨架）从根颈放射的大叶片，
             专门用来遮住枝条基部 —— 灌木没有树干，根部裸露会像一把插在地上的柴 */
          if(sk.baseN&&st.gs>0.02){
            const n=sk.baseN,half=(n-1)/2;
            for(let i=0;i<n;i++){
              const f=(i-half)/half;                       // -1 … 1
              const ang=-Math.PI/2+f*1.3+R(-0.06,0.06);    // 中心朝上，两侧外倾
              sites.push({x:f*(sk.baseW||18)*0.5+R(-1.2,1.2),y:1.6-R(0,2.6),ang,
                size:sk.leafSize*(sk.baseSize||1.25)*R(0.92,1.1)*(1-0.14*Math.abs(f)),
                bid:'base',o:0,keep:true,shade:Math.abs(f)>0.55?0:(i%2?1:0)});
            }
          }
          st.brs.forEach(b=>{
            const len=polyLen(b);
            /* 密度按叶序归一：对生 / 轮生每节多片叶，但总叶数与互生保持同一量级，
               否则「叶量 = 记忆强度读数」会被叶序污染 */
            const cnt=Math.max(2,Math.round(len*(b.t1-b.t0)*sk.density/sideN));
            for(let i=0;i<cnt;i++){
              const t=lerp(b.t0,b.t1,(i+0.5)/cnt),q=polyAt(b,t);
              const sides=p.phyl==='opp'?[-1,1]:p.phyl==='whorl'?[-1,0,1]:[(i%2?1:-1)];
              sides.forEach(sd=>{
                sites.push({x:q.x,y:q.y,ang:q.ang+sd*sk.spread*R(0.72,1.08),
                  size:sk.leafSize*R(0.86,1.14)*(1.1-0.32*t),bid:b.id,o:i});
              });
            }
            const q=polyAt(b,1);
            [-0.5,0,0.5].forEach(off=>sites.push({x:q.x,y:q.y,ang:q.ang+off,size:sk.leafSize*R(0.78,0.98),bid:b.id,o:cnt+1}));
          });
          return sites;
        }
        /* 生长顺序：基生叶最先长出（植物学如此，也保证任何叶量档位根部都不露柴），
           其余按主枝轮转、枝内由基到梢 → 任意前缀都均匀分布，且浇水后叶片不跳位 */
        function orderSites(sites){
          const by={};sites.forEach(s=>{(by[s.bid]=by[s.bid]||[]).push(s);});
          const out=[];
          if(by.base){out.push(...by.base);delete by.base;}
          const ids=Object.keys(by).sort();
          let more=true;
          while(more){more=false;ids.forEach(id=>{const arr=by[id];if(arr.length){out.push(arr.shift());more=true;}});}
          return out;
        }
        /* 明暗三层：光从左上来 → 左上亮、右下暗 */
        function shadeOf(sites,rngL){
          if(!sites.length)return;
          let minX=1e9,maxX=-1e9,minY=1e9,maxY=-1e9;
          sites.forEach(s=>{minX=Math.min(minX,s.x);maxX=Math.max(maxX,s.x);minY=Math.min(minY,s.y);maxY=Math.max(maxY,s.y);});
          sites.forEach(s=>{
            if(s.shade!==undefined)return;   // 基生叶已指定色阶（两侧压暗，根部才沉得下去）
            const up=(maxY-s.y)/((maxY-minY)||1),left=(maxX-s.x)/((maxX-minX)||1);
            const l=0.55*up+0.45*left+rngL()*0.24-0.12;
            s.shade=l<0.4?0:l<0.7?1:2;
          });
        }
        function droopAng(a,w){const down=Math.PI/2;let dd=down-a;while(dd>Math.PI)dd-=TAU;while(dd<-Math.PI)dd+=TAU;return a+dd*w*0.5;}
        function leafColor(tone,shade,wr){
          const base=[tone.dark,tone.mid,tone.bright][shade];
          if(wr<=0)return base;
          const y=mix(base,WITHER.yellow,0.75),gy=mix(base,WITHER.grey,0.8);
          return wr<0.5?mix(base,y,wr*2):mix(y,gy,(wr-0.5)*2);
        }
        function soilPrims(){
          const soil=GROUND;
          const top=dstr(ellipse(0,4,52,11)),side=dstr([['M',-52,4],['C',-52,10,-28,15,0,15],['C',28,15,52,10,52,4],['L',52,13],
            ['C',52,20,28,24,0,24],['C',-28,24,-52,20,-52,13],['Z']]);
          return[{k:'soil',z:0,f:soil.side,d:side},{k:'soil',z:0.5,f:soil.top,d:top},
                 {k:'shadow',z:1,f:mix(soil.top,'#000000',0.16),d:dstr(ellipse(0,2.5,25,5))}];
        }
        function decorPrims(rngD){
          const R=(a,b)=>a+(b-a)*rngD(),out=[];
          for(let i=0;i<4;i++){
            const x=R(-46,46),y=R(1,10);if(Math.abs(x)<9)continue;
            let c=[];
            for(let k=-1;k<=1;k++){const bx=x+k*2.2,h=R(4.5,7.5);c=c.concat([['M',bx-1.1,y],['L',bx+k*0.9,y-h],['L',bx+1.1,y],['Z']]);}
            out.push({k:'grass',z:1.5,f:DECOR.grass,d:dstr(c)});
          }
          for(let i=0;i<2;i++){
            const x=R(-44,44),y=R(3,11);if(Math.abs(x)<11)continue;
            out.push({k:'stone',z:1.6,f:DECOR.stone,d:dstr(ellipse(x,y,3.4,2.2))});
          }
          return out;
        }
        
        function fruitKindOf(p){
          const v=p.fruitKind;
          if(v!==undefined&&v!==null&&v!==''&&v!=='auto')return clamp(parseInt(v,10)||0,0,FRUIT_KINDS.length-1);
          return fruitKindOfLen(lettersOf(normSeed(p.seed)).length);   // 果形 = 字母数的最大素因子
        }
        
        /* ============================================================
         * 5. 生成器：参数 → 图元列表（与渲染后端无关）
         * ============================================================ */
        /* 挂点池：固定容量，按序号取用 —— 与「总共有几颗果 / 几朵花」无关。
           候选点用黄金比例序列铺在枝条上，再贪心挑出彼此留有最小间距的一批，
           这样 30 颗果也不会糊成一团；间距不够时逐轮放宽，保证池子一定填得满。
           dy = 果实 / 花相对挂点的垂挂偏移（间距按实际落点算，而不是按枝条上的点算）。 */
        const FRUIT_POOL=48,FLOWER_POOL=18;
        /* 已摘果实的序号集合。
           p.pickedIdx（数组）= 点哪颗摘哪颗的结果；没有这个字段时退回老语义：已摘 = 前 p.picked 颗。
           序号超出引用次数的部分会被丢掉 —— 引用次数被调小时，摘下来的果不会凭空多出来。 */
        function pickedIdxOf(p,refs){
          const out=new Set();
          if(Array.isArray(p.pickedIdx)){
            p.pickedIdx.forEach(i=>{const n=Math.round(+i);if(n>=0&&n<refs)out.add(n);});
          }else{
            const c=clamp(Math.round(+p.picked||0),0,refs);
            for(let i=0;i<c;i++)out.add(i);
          }
          return out;
        }
        function hangPool(st,seed,n,t0,minD,dy){
          const brs=(st.brs||[]).filter(b=>polyLen(b)>5);
          if(!brs.length)return [];
          const off=mulberry32(hashStr(seed+':pool'))();
          const cand=[];
          for(let j=0;j<n*8;j++){
            const b=brs[j%brs.length];
            const t=t0+(1-t0)*((j*0.6180339887+off)%1);
            const q=polyAt(b,t);
            cand.push({x:q.x,y:q.y,ang:q.ang});
          }
          const dyv=dy||0;
          let md=minD||1,out=[];
          for(let pass=0;pass<7;pass++){
            out=[];
            for(const c of cand){
              if(out.length>=n)break;
              let ok=true;
              for(const o of out){if(Math.hypot(o.x-c.x,(o.y+dyv)-(c.y+dyv))<md){ok=false;break;}}
              if(ok)out.push(c);
            }
            if(out.length>=n)break;
            md*=0.72;
          }
          out.md=md;          // 实际放得下的间距：树冠小、果多时果会画小一点，而不是糊成一坨
          return out;
        }
        function generateTree(p){
          const t0=Date.now();
          const sk=SK[p.skeleton]||SK.n;
          const seed=normSeed(p.seed);                 // 种子 = 单词本身，规范化后同词必同树
          const rngS=mulberry32(hashStr(seed+':struct'));
          const rngL=mulberry32(hashStr(seed+':leaf'));
          const rngG=mulberry32(hashStr(seed+':graft'));
          const rngD=mulberry32(hashStr(seed+':decor'));
          const g=clamp(+p.growth,0,1),wr=clamp(+p.wither,0,1);
          const lod=p.lod||'detail';
          const soil=GROUND,tone=TONES[p.tone]||TONES[0];
          const prims=[];
          const B={minX:-12,maxX:12,minY:-10,maxY:6};
        
          if(p.withSoil)prims.push(...soilPrims());
          if(p.withSoil&&p.decor)prims.push(...decorPrims(rngD));
        
          let total=0,vis=0,nFruit=0,nFlower=0;
          const fruitList=[];                         // {i,x,y,r}：树上实际渲染的每一颗果
          const st=g<0.1?null:buildStructure(p,sk,rngS,g);
          const plan=st?st.plan:trunkPlan(p.etym,p.root);
        
          if(!st){
            /* 发芽：种下即刻可见 —— 不存在「光秃秃一颗种子」这个状态，用户点下种就立刻有反馈 */
            const s=0.74+0.26*g/0.1;
            prims.push({k:'root',z:2.6,f:mix(TRUNK.seed,'#ffffff',0.38),
              d:dstr([['M',-0.6,0],['L',-0.2,3.6*s],['L',0.2,3.6*s],['L',0.6,0],['Z']])});
            prims.push({k:'seed',z:3,f:TRUNK.seed,d:dstr(xf(LEAF.ellipse,0,-2.0,-0.45,9.4*s,6.6*s))});
            prims.push({k:'sprout',z:4,f:leafColor(tone,1,0),
              d:dstr([['M',-0.9,-2],['L',-0.5,-9.4*s],['L',0.5,-9.4*s],['L',0.9,-2],['Z']])});
            prims.push({k:'sprout',z:4.1,f:leafColor(tone,1,0),d:dstr(xf(LEAF.ellipse,0,-9.2*s,-0.82,8.2*s,5.6*s))});
            prims.push({k:'sprout',z:4.2,f:leafColor(tone,2,0),d:dstr(xf(LEAF.ellipse,0,-9.2*s,-2.32,8.2*s,5.6*s))});
            B.minY=-17;B.minX=-14;B.maxX=14;
          }else{
            if(st.trunk){
              prims.push(...trunkBody(st.trunk.cl,st.trunk.wFn,wr));
              prims.push(...barkPrims(st.trunk.plan,st.trunk.cl,st.trunk.wFn,wr));
            }
            st.extras.forEach(e=>prims.push(e));
            const brCol=mix(TRUNK.main,TRUNK.dead,wr*0.85);
            st.brs.forEach(b=>{
              prims.push({k:'branch',z:3,f:brCol,d:dstr(polyCmds(b.pts,b.w1,b.w2))});
            });
            /* 叶片 */
            let sites=genSites(st,sk,p,rngL);
            shadeOf(sites,rngL);
            let ordered=orderSites(sites);
            ordered.forEach((s,i)=>{s.leaf=i;});   // 叶序号 = 生长顺序
            total=ordered.length;
            if(lod==='garden')ordered=ordered.filter((s,i)=>s.keep||i%2===0);
            const frac=clamp(+p.leafAmount,0,1)*clamp(0.22+g*1.1,0,1)*(1-wr);
            const shown=ordered.slice(0,Math.round(ordered.length*frac));
            vis=shown.length;
            const leafShape=LEAF[p.leafShape]||LEAF.ellipse;
            shown.slice().sort((a,b)=>a.shade-b.shade||b.y-a.y).forEach(s=>{
              prims.push({k:'leaf',z:4+s.shade,f:leafColor(tone,s.shade,wr),leaf:s.leaf,shade:s.shade,
                d:dstr(xf(leafShape,s.x,s.y,droopAng(s.ang,wr),s.size))});
            });
            /* ---------- 挂点池 ----------
               果实与花都从「固定容量的挂点池」里按序号取用：第 k 颗果永远挂在第 k 个挂点，
               第 k 朵花永远开在第 k 个挂点。新增引用 / 新增特殊词形只会让新果新花出现，
               已经挂着的果与花不会跳位 —— 与叶片的「只显隐、不重排」是同一条纪律。 */
            const fr=sk.leafSize*0.46;
            const fpool=hangPool(st,seed+':fruit',FRUIT_POOL,0.40,fr*2.1,fr*1.3);
            const lpool=hangPool(st,seed+':flower',FLOWER_POOL,0.62,fr*2.4,-fr*0.5);
            /* 抖动也按序号预先算好，与「总共有几颗」无关 */
            const jf=mulberry32(hashStr(seed+':fruit-jit')),jl=mulberry32(hashStr(seed+':flower-jit'));
            const fj=[],lj=[];for(let i=0;i<FRUIT_POOL;i++)fj.push([jf()*2-1,jf()*2-1,jf()]);
            for(let i=0;i<FLOWER_POOL;i++)lj.push([jl()*2-1,jl()*2-1,jl()]);
        
            /* 果实 = 文章引用次数，**点哪颗就摘哪颗**。
               摘走的果不再渲染；挂点按序号固定 —— 第 i 颗果（第 i+1 次引用）永远挂在挂点池第 i 位，
               所以无论摘掉哪一颗，剩下已经挂着的果都不会跳位。
               池子只有 FRUIT_POOL 个位子：序号 ≥ 48 的果要等它的位子空出来（i−48 被摘掉）才会渲染；
               位子还被占着就先不画 —— 宁可少画几颗，也不让两颗果叠在同一个挂点上。 */
            const kind=fruitKindOf(p);
            const refs=Math.max(0,Math.round(+p.fruits||0));
            const pickedSet=pickedIdxOf(p,refs);
            const picked=pickedSet.size;
            const maxShow=lod==='garden'?3:FRUIT_POOL;
            const fit=clamp((fpool.md||fr*2.1)/(fr*2.1),0.62,1);
            const taken=new Set();
            for(let i=0;i<refs&&nFruit<maxShow;i++){
              if(pickedSet.has(i))continue;            // 已摘的不再渲染
              if(!fpool.length)break;
              const slot=i%fpool.length;
              if(taken.has(slot))continue;             // 位子被序号更小的果占着：等它被摘掉再出现
              const a=fpool[slot];if(!a)break;
              taken.add(slot);
              const j=fj[i%FRUIT_POOL],rr=fr*(0.70+0.20*j[2])*fit;
              const fx=a.x+j[0]*rr*0.55,fy=a.y+rr*1.35+j[1]*rr*0.30;
              fruitPrims(kind,fx,fy,rr,(j[2]-0.5)*0.5,fruitCol(kind),lod==='detail'&&rr>3.6,a.x,a.y)
                .forEach(q=>prims.push({k:'fruit',z:10,f:q.f,d:q.d,fruit:i,fk:kind,len:lettersOf(seed).length}));
              fruitList.push({i,x:fx,y:fy,r:rr});       // 供交互层定位：点哪颗摘哪颗
              nFruit++;
            }
            /* 花 = 特殊词形。名词与动词用不同花形，颜色也不同，一眼能分开。 */
            [['noun',+p.formsNoun||0],['verb',+p.formsVerb||0],['other',+p.formsOther||0]].forEach(([kk,cnt],ci)=>{
              const FK=FLOWER_KINDS[kk];
              const n=lod==='garden'?Math.min(1,cnt):cnt;
              for(let k=0;k<n;k++){
                const idx=(k*3+ci)%Math.max(1,lpool.length),a=lpool[idx];if(!a)break;
                const j=lj[(k*3+ci)%FLOWER_POOL],sz=fr*(0.70+0.16*j[2])*(0.55+0.45*st.gs);
                flowerPrims(kk,a.x+j[0]*sz*0.4,a.y-sz*0.55+j[1]*sz*0.3,sz,a.ang+j[2]*0.5,FK.col,FK.core)
                  .forEach((q,qi)=>prims.push({k:'flower',z:11+qi*0.1,f:q.f,d:q.d,flower:kk,fl:k}));
                nFlower++;
              }
            });
            /* 嫁接枝：母词引用（树干中段绑带 + 母词叶形的小叶团）。绑带跟着中心线走，斜干 / 扭干上才对得上 */
            if(p.graft&&st.trunk){
              const gq=trunkAt(st.trunk.cl,st.trunk.wFn,0.5),gy=gq.y,gw=gq.w;
              prims.push({k:'band',z:7,f:TRUNK.band,d:dstr([['M',gq.x-gw/2-1,gy-1.8],['L',gq.x+gw/2+1,gy-1.8],['L',gq.x+gw/2+1,gy+1.8],['L',gq.x-gw/2-1,gy+1.8],['Z']])});
              const L=sk.H*0.22*st.lenF,a=-2.3,x1=gq.x-gw/2,y1=gy,x2=x1+L*Math.cos(a),y2=y1+L*Math.sin(a);
              const gb={pts:quadPts(x1,y1,(x1+x2)/2,(y1+y2)/2-2,x2,y2,5)};
              prims.push({k:'graft',z:6.5,f:brCol,d:dstr(polyCmds(gb.pts,1.9,1.0))});
              const gt=TONES[(+p.tone+2)%TONES.length],gl=LEAF[p.graftLeaf]||LEAF.broad;
              const gn=lod==='garden'?3:6;
              for(let i=0;i<gn;i++){
                const q=polyAt(gb,lerp(0.3,1,(i+0.5)/gn));
                const ang=q.ang+(i%2?1:-1)*0.9*(0.8+0.3*rngG());
                prims.push({k:'graftleaf',z:8,f:leafColor(gt,i%2?2:1,wr),d:dstr(xf(gl,q.x,q.y,droopAng(ang,wr),sk.leafSize*0.8))});
              }
            }
            B.minY=-st.H-6;
            if(st.trunk)st.trunk.cl.forEach((q,i)=>{
              const w=st.trunk.wFn(i/(st.trunk.cl.length-1))/2;
              B.minX=Math.min(B.minX,q[0]-w);B.maxX=Math.max(B.maxX,q[0]+w);
            });
            sites.forEach(s=>{B.minX=Math.min(B.minX,s.x-s.size);B.maxX=Math.max(B.maxX,s.x+s.size);B.minY=Math.min(B.minY,s.y-s.size);});
            fpool.forEach(a=>{B.minX=Math.min(B.minX,a.x-fr);B.maxX=Math.max(B.maxX,a.x+fr);B.maxY=Math.max(B.maxY,a.y+fr*2.6);});
            if(p.withSoil){B.minX=Math.min(B.minX,-54);B.maxX=Math.max(B.maxX,54);B.maxY=26;}
          }
          prims.sort((a,b)=>a.z-b.z);
          const colors=new Set(prims.map(q=>q.f));
          const refs=Math.max(0,Math.round(+p.fruits||0)),picked=pickedIdxOf(p,refs).size;
          return{prims,scale:0.34+0.66*g,bounds:B,fruits:fruitList,
            stats:{leaves:total,visible:vis,prims:prims.length,colors:colors.size,ms:Date.now()-t0,
              fruits:nFruit,flowers:nFlower,seed,refs,picked,shown:nFruit,
              pending:Math.max(0,refs-picked-nFruit),   // 引用太多、挂点被占而暂时画不出来的果
              fruitKind:fruitKindOf(p),plan}};
        }
        
        /* ============================================================
         * 5b. 森林生成器（与单树生成器完全独立）
         * ------------------------------------------------------------
         * 目标完全不同：单树要「认树识词」（每片叶可辨、形态是词的身份证）；
         * 森林要「遮天蔽日」—— 一排排树冠层层叠叠挤满画面，几乎看不到天，也几乎看不到地。
         *
         * 因此这里：
         *   · 不画单片叶。树冠 = 若干扁圆团簇（每层合并成一个 path），靠团与团重叠出体积
         *   · 树形是「伞形冠」：最宽处在冠的中上部，冠底收窄并压一块暗面 —— 绝不下大上小
         *   · 允许树与树大量重叠（单树档要求重叠 ≤42%，森林档反而追求重叠）
         *   · **不做景深**：所有排用同一族绿的三层明暗（暗 / 主 / 亮），远近只靠
         *     「后排不画树干 + 树更小 + 受光逐排递减」表达，不靠颜色变淡变冷，也没有雾
         *   · 光照与阴影只决定近处的深浅：亮层统一偏左上、暗层偏右下，全林受光方向一致
         *   · 词根配色与花果都不进森林（那是单树档的身份证与状态信号）
         *   · 短语与组合出的专有名词不进森林：它们站在前方的草原上，一律是低矮的灌木
         * ============================================================ */
        const GROVE_SK={
          n:  {name:'圆冠',rx:30,ry:22,trunkH:20,clumps:9,shape:'dome'},
          adj:{name:'尖冠',rx:16,ry:32,trunkH:14,clumps:9,shape:'spire'},
          v:  {name:'藤本',rx:24,ry:19,trunkH:0, clumps:8,shape:'dome',stake:true},
          phr:{name:'灌木',rx:28,ry:14,trunkH:0, clumps:7,shape:'dome'},
          /* 专名（组合出的专有名词，如 Shandong Normal University）与短语**画成同一种低矮灌木** ——
             它们都是多词条目，站在森林前方的草原上，不该是一根高树干顶着一个树冠。
             参数与 phr 完全一致（无树干、无牌），所以在草原上两者看起来一模一样。 */
          pn: {name:'灌木',rx:28,ry:14,trunkH:0, clumps:7,shape:'dome'}
        };
        const GROVE_RX=30;
        const GROVE_UNIT_H=Math.max.apply(null,Object.keys(GROVE_SK).map(k=>GROVE_SK[k].trunkH+GROVE_SK[k].ry*2));
        /* 冠形轮廓：t = 0（冠底）… 1（冠顶）→ 该高度上的半宽比例。
           伞形：最宽处在 t≈0.5，冠底只到 0.64 —— 树冠是「坐在树干上」的，不是倒三角团块 */
        function groveProfile(shape,t){
          if(shape==='spire')return t<0.28?lerp(0.70,1,Math.sin(t/0.28*Math.PI/2)):Math.pow(Math.max(0,1-(t-0.28)/0.72),0.9);
          return t<0.5?lerp(0.64,1,Math.sin(t/0.5*Math.PI/2)):Math.sqrt(Math.max(0,1-Math.pow((t-0.5)/0.5,2)));
        }
        /* 森林档只用一族绿，三层明暗：暗 #12382a / 主 #2a7236 / 亮 #63a23c。
           **不做景深** —— 远近不靠颜色变淡变冷，只靠「后排不画树干 + 树更小 + 受光逐排递减」。 */
        const GROVE_RAMP={s0:'#12382a',s1:'#2a7236',s2:'#63a23c'};
        const GROVE_SKY='#eaf3ef';
        /* 受光逐排递减：最前排 1，往后每退一排，强度向 GROVE_HL_FLOOR 指数衰减（每排 ×GROVE_HL_DECAY）。
           兜底值是**渐近线**而不是硬下限 —— 排与排之间永远严格递减，不会在某一排突然「断光」，
           再远的排也留一层微光。受光层一律画成渐变罩光，越远越淡。 */
        const GROVE_HL_DECAY=0.62,GROVE_HL_FLOOR=0.10;
        /* 森林档的绿：暗 / 主 / 亮三层。
           tv = 明暗差异（0–1）：近处的树「有深有浅」，远排 tv=0 一律基础主色（平涂，不做景深）。
           受光强度是另一个参数 hl（见 generateGroveTree）—— 两者分开：远排可以有很淡的受光，
           但底色不许被改。 */
        function groveGreen(light,shade,tv){
          const h=clamp(tv==null?1:tv,0,1);
          let c=GROVE_RAMP['s'+shade];
          /* 光照：受光的树整体向亮层靠、背阴的树整体向暗层靠 —— 同一片林子里有深有浅 */
          const L=(clamp(light,0,1)-0.5)*2*h;
          if(L>0)c=mix(c,GROVE_RAMP.s2,L*0.36);
          else if(L<0)c=mix(c,GROVE_RAMP.s0,-L*0.46);
          return c;
        }
        function generateGroveTree(p){
          const t0=Date.now();
          const gs=GROVE_SK[p.skeleton]||GROVE_SK.n;
          const seed=String(p.seed||'seed');
          const rng=mulberry32(hashStr(seed+':grove'));
          const R=(a,b)=>a+(b-a)*rng();
          const g=clamp(+p.growth,0,1),la=clamp(+p.leafAmount,0,1);
          /* 森林档不画枯萎：枯萎的橄榄灰绿树冠在密铺的林子里是一块脏斑，直接去掉。
             枯萎只留给单树档 / 林分档去表达（p.wither 传进来也不生效）。 */
          const wr=0;
          /* 森林档不做景深：远近只靠「后排不画树干 + 树更小」表达，不靠颜色变淡变冷。
             所以 depth / aerialK 一律归零（传进来也不生效），aerial() 变成恒等。 */
          const depth=0,ak=0;
          const light=clamp(p.light==null?0.5:+p.light,0,1);
          /* 受光强度 hl（0–1）：**逐排递减** —— 最前排 1，每退一排向 GROVE_HL_FLOOR 指数衰减（×GROVE_HL_DECAY）。
             受光层一律画成渐变罩光，越远越淡；再远的排也留一层微光，不会在某一排突然「断光」。
             明暗差异 tv（0–1）是另一回事：近处的树才「有深有浅」+ 画冠底暗面 / 暗边 / 叶团纹理；
             远排 tv=0，底色一律基础主色、不画暗层 —— 远排铺暗层会漏出黑绿碎片，树一多就成了噪点墙。 */
          const hl=clamp(p.hl==null?1:+p.hl,0,1);
          const tv=clamp(p.tv==null?1:+p.tv,0,1);
          const prims=[];
          /* trunk=false：后排的树只画树冠 —— 冠底直接压在林下阴影上，看不到树干。
             森林里只有最前排的树才交代树干（见 viewGrove）。 */
          const showTrunk=p.trunk!==false;
          const trunkH=showTrunk?gs.trunkH:0;
          const B={minX:-gs.rx,maxX:gs.rx,minY:-(trunkH+gs.ry*2),maxY:4};
          /* 冠幅随生长与叶量变化：稀疏档冠幅缩小、团簇变少，露出枝干 */
          const fullness=clamp(0.30+0.70*g,0,1)*clamp(0.45+0.55*la,0,1)*(1-0.45*wr);
          /* 森林档要靠树冠密铺成片：冠幅设一个下限（crownFloor），稀疏 / 枯萎的树也只缩到这么大，
             否则后排会漏出背景，密铺就断了 */
          const cf=p.crownFloor==null?0:clamp(+p.crownFloor,0,1);
          const ck=Math.max(0.58+0.42*fullness,cf);
          const rx=gs.rx*ck,ry=gs.ry*ck;
          const cy=-(trunkH+ry);                        // 冠心：冠底正好落在树干顶端（无树干时落在地面）
          if(g<0.08){
            /* 种子 / 幼苗：森林里就是一个小土包加一点绿 */
            prims.push({k:'mound',z:1,f:aerial(mix('#8a6a4a','#6f553d',0.4),depth,{k:ak,lift:1.0}),d:dstr(ellipse(0,0,7,3.2))});
            if(g>0.03)prims.push({k:'sprout',z:2,f:groveGreen(light,2,tv),d:dstr(xf(LEAF.ellipse,0,-4,-1.9,5.2))});
            B.minY=-9;B.minX=-8;B.maxX=8;
          }else{
            /* 树干：冠底以下露出一截，冠底以上埋进树冠里。
               森林档的树干粗细 / 高矮 / 倾斜都带一点随机 —— 前排才不像一排栅栏；
               专名的「牌」在森林档不画（太小，密铺的林子里像贴了一圈胶布） */
            if(showTrunk&&gs.trunkH>0){
              const tw=4.8*R(0.82,1.22),th=gs.trunkH*R(0.86,1.16)+ry*0.5,fl=1.4,lean=R(-1.6,1.6);
              const tc=mix(TRUNK.main,TRUNK.dead,wr*0.85);
              prims.push({k:'trunk',z:2,f:aerial(tc,depth,{k:ak,lift:1.05}),
                d:dstr([['M',-tw/2-fl,0],['L',-tw*0.34+lean,-th],['L',tw*0.34+lean,-th],['L',tw/2+fl,0],['Z']])});
              prims.push({k:'trunk',z:2.1,f:aerial(mix(TRUNK.dark,TRUNK.dead,wr*0.85),depth,{k:ak,lift:1.05}),
                d:dstr([['M',tw*0.10,0],['L',tw*0.08+lean,-th],['L',tw*0.34+lean,-th],['L',tw/2+fl,0],['Z']])});
            }
            if(showTrunk&&gs.stake)prims.push({k:'stake',z:1.8,f:aerial(TRUNK.stake,depth,{k:ak,lift:1.0}),
              d:dstr([['M',-1.5,0],['L',-1.2,-(gs.trunkH+ry*1.7)],['L',1.2,-(gs.trunkH+ry*1.7)],['L',1.5,0],['Z']])});
            /* 团簇：按冠形轮廓分层铺 —— 每一层左右各一团，再补三团把冠心填实。
               瓣更小更密（3–4 瓣）、冠顶起伏更碎：树冠要像一团叶子，不是三个大药丸 */
            const clumps=[];
            const levels=Math.max(4,Math.round(gs.clumps/2));
            for(let i=0;i<levels;i++){
              const t=(i+0.5)/levels,hw=rx*groveProfile(gs.shape,t);
              const y=lerp(cy+ry*0.80,cy-ry*0.86,t);
              const cr=Math.min(lerp(ry*0.48,ry*0.33,t)*R(0.92,1.14),hw*0.80+ry*0.16);
              [-1,1].forEach(sg=>clumps.push({x:sg*hw*R(0.52,0.80),y:y+R(-0.10,0.10)*ry,r:cr*R(0.90,1.08),t}));
            }
            for(let i=0;i<3;i++){
              const t=0.18+0.27*i;
              clumps.push({x:R(-0.20,0.20)*rx,y:lerp(cy+ry*0.78,cy-ry*0.84,t),r:ry*0.46,t});
            }
            clumps.forEach(c=>{
              const lobes=[{dx:0,dy:c.r*0.12,r:c.r*0.88}];           // 冠底：扁而平
              const ln=4+(rng()<0.5?1:0);
              for(let k=0;k<ln;k++){
                const la=(k+0.5)/ln*Math.PI+R(-0.20,0.20),ld=c.r*R(0.46,0.66);
                lobes.push({dx:Math.cos(la)*ld*1.15,dy:-Math.sin(la)*ld*0.62,r:c.r*R(0.46,0.66)});
              }
              c.lobes=lobes;
            });
            /* 稀疏时补几根枯枝，让「记得不牢」看得见（森林档靠冠幅下限密铺，不补枯枝 —— 枯枝会从密铺的冠面里戳出来） */
            if(fullness<0.55&&cf<=0){
              const bn=Math.round(3+(1-fullness)*5);
              for(let i=0;i<bn;i++){
                const a=lerp(-2.6,-0.55,i/(bn-1||1))+R(-0.12,0.12);
                const L=ry*R(0.95,1.35);
                prims.push({k:'twig',z:2.4,f:aerial(mix(TRUNK.dark,TRUNK.dead,0.5),depth,{k:ak,lift:1.0}),
                  d:dstr([['M',-0.9,cy+ry*0.2],['L',Math.cos(a)*L-0.5,cy+Math.sin(a)*L],['L',Math.cos(a)*L+0.5,cy+Math.sin(a)*L+0.4],['L',0.9,cy+ry*0.2],['Z']])});
              }
            }
            /* 明暗分层。光从左上来 —— 亮层统一偏左上、暗层偏右下，全林受光方向一致。
               近处的树（tv>0）：冠底压一块暗面 + 右下一圈**细**暗边 + 叶团纹理。
               远排（tv=0）：不画暗面、不画暗边 —— 远景林冠是一层层扇贝边，只在左上留一道极淡的亮边；
               以前远排也铺暗层，团簇缝里漏出来的黑绿碎片像划痕，树一多整片远景就成了噪点墙。 */
            const pass=(ox,oy,k,cf,lf)=>{
              let d='';
              clumps.forEach(c=>{
                if(cf&&!cf(c))return;
                c.lobes.forEach(lb=>{
                  if(lf&&!lf(c,lb))return;
                  d+=' '+dstr(ellipse(c.x+ox*c.r+lb.dx*k,c.y+oy*c.r+lb.dy*k,lb.r*k*1.14,lb.r*k*0.84));
                });
              });
              return d.trim();
            };
            /* 底色只看 tv（明暗差异），不看 hl —— 远排底色永远是基础主色，不做景深 */
            const mainC=groveGreen(light,1,tv),darkC=groveGreen(light,0,tv),liteC=groveGreen(light,2,tv);
            if(tv>0.02){
              /* 冠底暗面：树冠的「底」，也是它压在林下的一片阴影 —— 有了它树冠才有体积，才不像贴纸 */
              prims.push({k:'clump',z:2.8,f:darkC,d:dstr(ellipse(0,cy+ry*0.62,rx*0.82,ry*0.38))});
              const rimD=pass(0.07,0.09,1.03);
              if(rimD)prims.push({k:'clump',z:3,f:mix(mainC,darkC,0.85),d:rimD});
              /* 叶团纹理：右下的几团再压一层半暗，把「一整块绿」打散成叶团（必须压在冠体之上才看得见） */
              const texD=pass(0.16,0.20,0.60,c=>c.t<=0.62);
              if(texD)prims.push({k:'clump',z:4.4,f:mix(mainC,darkC,0.20),d:texD});
            }else{
              const rimD=pass(-0.06,-0.08,1.03);
              if(rimD)prims.push({k:'clump',z:3,f:mix(mainC,liteC,0.22),d:rimD});
            }
            const mainD=pass(0,0,1.0);
            if(mainD)prims.push({k:'clump',z:4,f:mainC,d:mainD});
            /* 受光层：**每一排都画，强度逐排递减**（hl 由 viewGrove 按排号算：最前排 1，往后每排 ×0.70，兜底 0.14）。
               一律画成**一片渐变罩光** —— 从左上（光来的方向）的亮层一路渐隐到右下角的主色：
               光是「漫」在树冠上的，不是贴上去的一块亮片；越远的排，亮层越淡，但不会在哪一排突然断光。 */
            if(hl>0.02){
              const litD=pass(-0.08,-0.14,0.86,c=>c.t>=0.24,(c,lb)=>lb.dy<=c.r*0.12);
              if(litD){
                const k=0.92*hl;                                  // 亮层强度：与 hl 成正比 → 逐排递减
                const top=mix(mainC,liteC,k);
                prims.push({k:'clump',z:5,f:mix(mainC,liteC,k),d:litD,
                  g:{x1:-rx*0.82,y1:cy-ry*0.98,x2:rx*0.40,y2:cy+ry*0.16,
                    stops:[[0,top],[0.58,mix(top,mainC,0.55)],[1,mainC]]}});
              }
            }
            /* 森林档不画花果 —— 花果只属于单树档（详情 / 阶梯），森林里画成小色点只会显脏 */
            clumps.forEach(c=>{B.minX=Math.min(B.minX,c.x-c.r*1.5);B.maxX=Math.max(B.maxX,c.x+c.r*1.5);
              B.minY=Math.min(B.minY,c.y-c.r*1.2);});
          }
          prims.sort((a,b)=>a.z-b.z);
          const colors=new Set(prims.map(q=>q.f));
          return{prims,scale:1,bounds:B,
            stats:{leaves:0,visible:0,prims:prims.length,colors:colors.size,ms:Date.now()-t0,fullness}};
        }
        /* 森林档的地面点缀：成片草丛，把地面「吃掉」 */
        function groveUndergrowth(rng,w){
          const R=(a,b)=>a+(b-a)*rng(),out=[];
          let grass='';
          const n=Math.round(w/9);
          for(let i=0;i<n;i++){
            const x=R(0,w),y=R(0,1);
            const h=R(4,8.5),bw=R(1.3,2.4);
            grass+=' '+dstr([['M',x-bw,y],['L',x+R(-1.6,1.6),y-h],['L',x+bw,y],['Z']]);
          }
          out.push({k:'grass',z:0.6,f:mix(groveGreen(0.8,2,1),'#2f6b33',0.45),d:grass.trim()});
          return out;
        }
        
        /* ============================================================
         * 6. 渲染器（SVG / Canvas 共用图元列表）
         * ============================================================ */
        function mergePrims(prims){
          const out=[];let cur=null;
          prims.forEach(p=>{
            /* 带渐变的图元不合并：渐变坐标系是树自身的局部坐标，合并后坐标就乱了 */
            if(cur&&!p.g&&!cur.g&&cur.f===p.f&&cur.z===p.z)cur.d+=' '+p.d;
            else{cur={k:p.k,f:p.f,z:p.z,d:p.d};if(p.g)cur.g=p.g;out.push(cur);}
          });
          return out;
        }
        let GRAD_SEQ=0;
        /* 线性渐变：g = {x1,y1,x2,y2,stops:[[offset,color],…]}，坐标是树自身的局部坐标 */
        function svgGrad(defs,g){
          const id='wtg'+(++GRAD_SEQ);
          const lg=svgEl('linearGradient',{id:id,gradientUnits:'userSpaceOnUse',x1:r2(g.x1),y1:r2(g.y1),x2:r2(g.x2),y2:r2(g.y2)});
          g.stops.forEach(s=>lg.appendChild(svgEl('stop',{offset:s[0],'stop-color':s[1]})));
          defs.appendChild(lg);return'url(#'+id+')';
        }
        function svgEl(tag,attrs){const e=document.createElementNS(NS,tag);for(const k in attrs)e.setAttribute(k,attrs[k]);return e;}
        function buildSVG(model,opt){
          const svg=svgEl('svg',{width:model.w,height:model.h,viewBox:'0 0 '+model.w+' '+model.h});
          const defs=svgEl('defs',{});svg.appendChild(defs);
          let nodes=0;
          (model.ground||[]).forEach(p=>{svg.appendChild(svgEl('path',{d:p.d,fill:p.f}));nodes++;});
          (model.mycelium||[]).forEach(m=>{
            const e=svgEl('path',{d:m.d,fill:'none',stroke:m.stroke,'stroke-width':m.w,'stroke-dasharray':'5 5','stroke-linecap':'round',opacity:m.o});
            e.dataset.fam=m.fam||'';
            svg.appendChild(e);nodes++;
          });
          model.trees.forEach(t=>{
            const list=opt.merge?mergePrims(t.prims):t.prims;
            const g=svgEl('g',{transform:'translate('+r2(t.x)+','+r2(t.y)+') scale('+r2(t.scale)+')'});
            if(t.opacity<1)g.setAttribute('opacity',t.opacity);
            g.dataset.id=t.id;
            list.forEach(p=>{
              const e=svgEl('path',{d:p.d,fill:p.g?svgGrad(defs,p.g):p.f});
              if(p.leaf!==undefined){e.setAttribute('class','leaf');e.dataset.leaf=p.leaf;e.dataset.shade=p.shade;}
              else if(p.fruit!==undefined){e.setAttribute('class','fruit');e.dataset.fruit=p.fruit;e.dataset.fruitKind=p.fk;e.dataset.len=p.len;}
              else if(p.flower!==undefined){e.setAttribute('class','flower');e.dataset.flower=p.flower;}
              g.appendChild(e);nodes++;
            });
            svg.appendChild(g);nodes++;
          });
          svg.dataset.nodes=nodes;
          return svg;
        }
        function drawCanvas(cv,model,opt){
          const dpr=window.devicePixelRatio||1;
          cv.width=model.w*dpr;cv.height=model.h*dpr;cv.style.width=model.w+'px';cv.style.height=model.h+'px';
          const ctx=cv.getContext('2d');ctx.setTransform(dpr,0,0,dpr,0,0);
          let nodes=0;
          (model.ground||[]).forEach(p=>{ctx.fillStyle=p.f;ctx.fill(new Path2D(p.d));nodes++;});
          (model.mycelium||[]).forEach(m=>{
            ctx.save();ctx.strokeStyle=m.stroke;ctx.lineWidth=m.w;ctx.globalAlpha=m.o;ctx.setLineDash([5,5]);ctx.lineCap='round';
            ctx.stroke(new Path2D(m.d));ctx.restore();nodes++;
          });
          model.trees.forEach(t=>{
            const list=opt.merge?mergePrims(t.prims):t.prims;
            ctx.save();ctx.translate(t.x,t.y);ctx.scale(t.scale,t.scale);ctx.globalAlpha=t.opacity;
            list.forEach(p=>{
              if(p.g){
                const gr=ctx.createLinearGradient(p.g.x1,p.g.y1,p.g.x2,p.g.y2);
                p.g.stops.forEach(s=>gr.addColorStop(s[0],s[1]));
                ctx.fillStyle=gr;
              }else ctx.fillStyle=p.f;
              ctx.fill(new Path2D(p.d));nodes++;
            });
            ctx.restore();
          });
          return nodes;
        }
        
        /* ============================================================
         * 7. 词卡预设（真实数据）
         * ============================================================ */
        /* refs = 文章引用次数（每引用一次结一颗果，可摘取）；fn / fv / fo = 名词 / 动词 / 其他词性的特殊词形个数（各开一朵花）。
           etym / root 决定树干（语源缺失、词根缺失都能跑，见 trunkPlan）；
           affixFam 决定叶色；phyl 决定叶序。 */
        const WORDS=[
         {w:'normality',pos:'n',syl:4,affixFam:'nsuf',affix:'-ity',graft:1,graftLeaf:'broad',etym:'latin',root:'norm',phyl:'alt',fam:'norma',refs:7,fn:1,fv:0,fo:0},
         {w:'normal',pos:'adj',syl:2,affixFam:'none',affix:'',graft:0,graftLeaf:'broad',etym:'latin',root:'norm',phyl:'alt',fam:'norma',refs:12,fn:0,fv:0,fo:0},
         {w:'norm',pos:'n',syl:1,affixFam:'none',affix:'',graft:0,graftLeaf:'broad',etym:'latin',root:'norm',phyl:'alt',fam:'norma',refs:3,fn:1,fv:0,fo:0},
         {w:'normalize',pos:'v',syl:3,affixFam:'vsuf',affix:'-ize',graft:1,graftLeaf:'broad',etym:'latin',root:'norm',phyl:'alt',fam:'norma',refs:4,fn:0,fv:3,fo:0},
         {w:'abnormal',pos:'adj',syl:3,affixFam:'pre',affix:'ab-',graft:1,graftLeaf:'broad',etym:'latin',root:'norm',phyl:'opp',fam:'norma',refs:5,fn:0,fv:0,fo:0},
         {w:'ordinary',pos:'adj',syl:3,affixFam:'none',affix:'',graft:0,graftLeaf:'broad',etym:'',root:'ordo',phyl:'alt',fam:'ordo',refs:4,fn:0,fv:0,fo:0},
         {w:'extraordinary',pos:'adj',syl:6,affixFam:'pre',affix:'extra-',graft:1,graftLeaf:'broad',etym:'latin',root:'ordo',phyl:'opp',fam:'ordo',refs:2,fn:0,fv:0,fo:0},
         {w:'ability',pos:'n',syl:4,affixFam:'nsuf',affix:'-ity',graft:1,graftLeaf:'ellipse',etym:'latin',root:'hab',phyl:'alt',fam:'hab',refs:9,fn:1,fv:0,fo:0},
         {w:'able',pos:'adj',syl:2,affixFam:'asuf',affix:'-able',graft:0,graftLeaf:'ellipse',etym:'latin',root:'hab',phyl:'alt',fam:'hab',refs:6,fn:0,fv:0,fo:0},
         {w:'capable',pos:'adj',syl:3,affixFam:'asuf',affix:'-able',graft:0,graftLeaf:'ellipse',etym:'greek',root:'cap',phyl:'alt',fam:'cap',refs:3,fn:0,fv:0,fo:0},
         {w:'reality',pos:'n',syl:4,affixFam:'nsuf',affix:'-ity',graft:1,graftLeaf:'lance',etym:'latin',root:'res',phyl:'alt',fam:'res',refs:8,fn:1,fv:0,fo:0},
         {w:'real',pos:'adj',syl:1,affixFam:'none',affix:'',graft:0,graftLeaf:'lance',etym:'latin',root:'res',phyl:'alt',fam:'res',refs:5,fn:0,fv:0,fo:0},
         {w:'be able to',pos:'phr',syl:4,affixFam:'none',affix:'',graft:1,graftLeaf:'ellipse',etym:'germanic',root:'',phyl:'opp',fam:'hab',refs:4,fn:0,fv:0,fo:1},
         {w:'Shandong Normal University',pos:'pn',syl:8,affixFam:'none',affix:'',graft:0,graftLeaf:'broad',etym:'oriental',root:'',phyl:'alt',fam:'pn',refs:2,fn:0,fv:0,fo:0}
        ];
        function wordParams(w){
          return{seed:w.w,skeleton:w.pos,leafShape:w.pos==='n'?'ellipse':w.pos==='adj'?'broad':w.pos==='v'?'lance':w.pos==='phr'?'fan':'broad',
            syllables:w.syl,phyl:w.phyl,etym:w.etym||'',root:w.root||'',affixFam:w.affixFam||'none',affix:w.affix||'',
            graft:w.graft,graftLeaf:w.graftLeaf,tone:affixTone(w.affixFam),
            fruits:w.refs||0,picked:0,pickedIdx:[],formsNoun:w.fn||0,formsVerb:w.fv||0,formsOther:w.fo||0,fruitKind:'auto'};
        }
        /* 状态阶梯只改记忆状态：花（特殊词形）与果（引用）都是静态数据，全程不变 ——
           这正好用来检验「静态 = 身份证、动态 = 健康读数」这条界线。 */
        const LADDER=[
          {name:'发芽',growth:0.0,leafAmount:0,wither:0},
          {name:'幼苗',growth:0.22,leafAmount:0.25,wither:0},
          {name:'小树',growth:0.5,leafAmount:0.5,wither:0},
          {name:'大树',growth:0.75,leafAmount:0.75,wither:0},
          {name:'成材',growth:1,leafAmount:1,wither:0},
          {name:'逾期',growth:0.8,leafAmount:0.75,wither:0.45},
          {name:'枯萎',growth:0.8,leafAmount:0.75,wither:1}
        ];
        const STAGES=[
          {name:'发芽',growth:0.0,leafAmount:0},
          {name:'幼苗',growth:0.22,leafAmount:0.25},
          {name:'小树',growth:0.5,leafAmount:0.5},
          {name:'大树',growth:0.75,leafAmount:0.75},
          {name:'成材',growth:1,leafAmount:1}
        ];
        const LEAF_STEPS=[['零',0],['稀疏',0.25],['正常',0.5],['茂密',0.75],['满冠',1]];
        
        /* ============================================================
         * 8. 视图模型
         * ============================================================ */
        function stageName(p){
          if(p.growth<0.1)return'发芽';
          if(p.wither>=0.95)return'枯萎';
          if(p.wither>0.2)return'逾期';
          if(p.growth<0.35)return'幼苗';
          if(p.growth<0.6)return'小树';
          if(p.growth<0.85)return'大树';
          return'成材';
        }
        function viewDetail(S){
          const p=Object.assign({},S,{lod:'detail',withSoil:true});
          const t=generateTree(p);
          return{w:560,h:600,trees:[Object.assign(t,{x:280,y:520,scale:4.4,opacity:1,id:'t0',info:{word:S.seed,stage:stageName(S)}})],
            labels:[],hotspots:[],single:true};
        }
        function viewLadder(S){
          const trees=[],labels=[];
          const soil=GROUND;
          /* 共用一条地面：土地只有一种颜色 */
          const rr=(x0,y0,x1,y1,r)=>dstr([['M',x0+r,y0],['L',x1-r,y0],['C',x1,y0,x1,y0+r,x1,y0+r*1.6],['C',x1,y1-r*1.6,x1,y1,x1-r,y1],
            ['L',x0+r,y1],['C',x0,y1,x0,y1-r*1.6,x0,y0+r*1.6],['C',x0,y0+r,x0,y0,x0+r,y0],['Z']]);
          const ground=[{f:soil.side,d:rr(10,350,990,392,10)},{f:soil.top,d:rr(10,346,990,378,10)}];
          const n=LADDER.length,step=(1000-128)/(n-1);
          LADDER.forEach((st,i)=>{
            const p=Object.assign({},S,st,{lod:'detail',withSoil:false,decor:false});
            const t=generateTree(p);
            t.prims.unshift({k:'shadow',z:1,f:mix(soil.top,'#000000',0.16),d:dstr(ellipse(0,2,24,5))});
            const x=64+i*step;
            trees.push(Object.assign(t,{x:x,y:356,scale:1.9,opacity:1,id:'l'+i,info:{word:st.name,stage:''}}));
            labels.push({x:x,y:396,text:st.name,sub:''});
          });
          return{w:1000,h:430,trees,labels,hotspots:[],ground};
        }
        /* ============================================================
         * 7. 林分布局求解器
         *    目标：给定 N 棵树与画布宽 W，保证「每棵树都认得出、点得到、不出画」。
         *    做法：按冠宽分配土壤分区 → 选行数 → 定全局缩放 → 行内排布 + 品字形错位
         *          → 松弛修同排重叠 → 行距保证后排露出冠顶 → 按 y 全局排序（遮挡关系才正确）
         * ============================================================ */
        function layoutForest(items,W,opt){
          opt=opt||{};
          const fill=opt.fill||0.94;            // 横向填充率（留一点呼吸）
          const maxOv=opt.maxOv==null?0.42:opt.maxOv;  // 同排相邻树冠允许的最大重叠比例（遮挡本身就是「林」的来源）
          const minScale=opt.minScale||0.5;     // 低于此值骨架与叶形不可辨
          const maxScale=opt.maxScale||1.7;
          const targetPx=opt.targetPx||66;      // 目标：每棵树冠在屏幕上至少这么宽，才认得出骨架与叶形
          const pad=opt.pad||8;
          /* 目标画布高度：插件把面板的可用高度传进来，让整片林子铺满面板，而不是缩在顶上一条。
             0 / 不传 = 旧行为（高度由行数自然算出），保护原型视图的既有构图。 */
          const targetH=Math.max(0,+opt.targetH||0);
          /* 1) 分区：v0.6 起土地统一，语源不再分块 —— 全园只有一个分区 */
          const zones=[];
          items.forEach(it=>{let z=zones.find(q=>q.key===it.zone);if(!z){z={key:it.zone,items:[]};zones.push(z);}z.items.push(it);});
          /* 2) 选行数与全局缩放：行数太少会挤成一条线、太多树会太小 */
          const rowF=(R,r)=>R>1?lerp(0.74,1,r/(R-1)):1;   // 近大远小
          /*    分行规则：
                · order='alpha'：严格按 A→Z 的顺序铺（后排 = 靠前的字母），这样一眼能按字母找词
                · 否则：区内按「有效高度」降序，高树排后排、矮树排前排 —— 前排矮树挡不住后排高树，行距可以很小 */
          const assign=R=>{
            const rows=[];for(let r=0;r<R;r++)rows.push([]);
            zones.forEach(z=>{
              const arr=opt.order==='alpha'?z.items.slice():z.items.slice().sort((a,b)=>b.ch*b.vigor-a.ch*a.vigor);
              arr.forEach((it,i)=>rows[Math.min(R-1,Math.floor(i*R/arr.length))].push(it));
            });
            /* 每（分区, 行）的「有效宽度」：同排相邻树冠允许重叠 maxOv，
               所以能放下的总宽比 Σ冠宽 小 —— 缩放预算与分区宽度必须用同一口径，否则分区装不下 */
            const zEff=zones.map(z=>rows.map((arr,r)=>{
              const list=arr.filter(it=>it.zone===z.key),m=list.length;
              if(!m)return 0;
              const sum=list.reduce((a,it)=>a+it.cw*it.vigor,0);
              return sum*(m>1?1-(m-1)/m*maxOv:1)*rowF(R,r);
            }));
            let need=0;
            for(let r=0;r<R;r++)need=Math.max(need,zEff.reduce((a,zz)=>a+zz[r],0));
            return{rows,zEff,need,scale:Math.min(maxScale,(W-2*pad)*fill/Math.max(1,need))};
          };
          const avgCw=items.reduce((a,it)=>a+it.cw*it.vigor,0)/Math.max(1,items.length);
          const avgCh=items.reduce((a,it)=>a+it.ch*it.vigor,0)/Math.max(1,items.length);
        
          /* 给定行数做一次「自然布局」：宽度定缩放（放不下就闭环降缩放），再按遮挡迭代定行距。
             所谓自然布局 = 行距没有被目标高度拉长或压扁，高度 H 只是排完之后算出来的。
             目标高度只参与两件事：① 选行数；② 最后把行距整体拉伸/收拢到目标高度。
             树的大小只由宽度与行数决定，与目标高度无关。 */
          const layoutWith=(Rr)=>{
            const R=Rr;
            const best=assign(R);
            const rows=best.rows;
            /* 3) 分区宽度按「该区最挤一行的有效宽度」分配 —— 不是按词数，
                  否则冠宽大的区会被挤扁、冠宽小的区会空着 */
            const zDemand=best.zEff.map(zz=>Math.max(...zz,46));
            const zSum=zDemand.reduce((a,b)=>a+b,0);
            const zX=[];let acc=0;zDemand.forEach(d=>{const w=W*d/zSum;zX.push([acc,acc+w]);acc+=w;});
            /* 4~6) 给定缩放求一次解：行内排布 + 品字形错位 → 松弛推开重叠 → 夹在分区与画布内。
                    夹紧会把树推进邻居怀里，所以解完要实测；不达标就降缩放重排（闭环保证） */
            const solve=scale=>{
              const slots=[],byRow=[];
              for(let r=0;r<R;r++)byRow.push([]);
              rows.forEach((arr,r)=>{
                zones.forEach((z,zi)=>{
                  const list=arr.filter(it=>it.zone===z.key);
                  if(!list.length)return;
                  const x0=zX[zi][0],x1=zX[zi][1],slotW=(x1-x0)/list.length;
                  list.forEach((it,j)=>{const sl={it,r,x:x0+(j+0.5)*slotW+(r%2?slotW*0.3:0),x0,x1};slots.push(sl);byRow[r].push(sl);});
                });
              });
              const wOf=s=>s.it.cw*s.it.vigor*rowF(R,s.r)*scale;
              /* 树冠在屏幕上的左右范围：必须用真实包围盒，而不是「冠宽的一半」——
                 斜干 / 扭干 / 丛生的树冠是偏的（实测纪念树的 bounds 是 −19.6 … +59.4），
                 按对称半宽夹紧会让整棵树探出画布。 */
              const ext=s=>{const f=rowF(R,s.r)*scale*s.it.vigor;return{l:s.it.bminX*f,r:s.it.bmaxX*f,w:s.it.cw*f};};
              /* 出画布保护：树冠允许溢出自身宽度的 10%（被格子框死就退回图标列表了），主干必须在画布内。
                 用 0.09 而不是 0.10：留一点余量，端点取整才不会刚好踩在判定线上 */
              const clampX=s=>{
                const e=ext(s),allow=0.09*e.w;
                const lo=Math.max(s.x0+pad*0.5,pad,-allow-e.l);
                const hi=Math.min(s.x1-pad*0.5,W-pad,W+allow-e.r);
                s.x=lo<=hi?clamp(s.x,lo,hi):(lo+hi)/2;
              };
              slots.forEach(clampX);
              /* 行内顺序只需第一次排好：推挤只把相邻两棵一左一右推开、夹紧是单调映射，不会打乱相对次序。
                 以前每轮都 filter+sort 全部槽位，一页上百棵时这里占了求解的大头。 */
              byRow.forEach(a=>a.sort((a,b)=>a.x-b.x));
              for(let k=0;k<40;k++){
                let moved=false;
                for(let r=0;r<R;r++){
                  const arr=byRow[r];
                  for(let i=1;i<arr.length;i++){
                    /* 用真实包围盒算间隙：偏冠的树（斜干 / 丛生）按对称半宽算是「没重叠」，
                       实际上已经压到邻居身上 46% 了 —— 与 forestMetrics 必须是同一把尺子 */
                    const a=arr[i-1],b=arr[i],ea=ext(a),eb=ext(b);
                    const cur=(b.x+eb.l)-(a.x+ea.r);                 // 实际间隙（负 = 重叠）
                    const want=-(maxOv-0.03)*Math.min(ea.w,eb.w);    // 允许的最小间隙（留 3% 余量：x 与 scale 都会取整）
                    if(cur<want-0.01){const push=(want-cur)/2;a.x-=push;b.x+=push;moved=true;}
                  }
                }
                slots.forEach(clampX);
                if(!moved)break;
              }
              let worst=0;
              for(let r=0;r<R;r++){
                const arr=byRow[r];
                for(let i=1;i<arr.length;i++){
                  const a=arr[i-1],b=arr[i],ea=ext(a),eb=ext(b);
                  const ov=(a.x+ea.r)-(b.x+eb.l);
                  if(ov>0)worst=Math.max(worst,ov/Math.min(ea.w,eb.w));
                }
              }
              /* 出界程度：冠宽的百分之多少探出画布（>0.10 算问题） */
              let outWorst=0;
              slots.forEach(s=>{const e=ext(s);outWorst=Math.max(outWorst,(-(s.x+e.l))/e.w,(s.x+e.r-W)/e.w);});
              return{slots,wOf,worst,outWorst};
            };
            let scale=best.scale,P=solve(scale);
            /* 闭环：实测最坏重叠超标、或有树冠探出画布，就降缩放重排。迭代次数要够 —— 14 次 ×0.94 只能降到 0.42 倍，
               窄画布 + 宽树冠时会降不到目标，重叠停在 0.46–0.51（实测）。
               阈值用 maxOv−0.005 而不是 maxOv+0.015：x 与 scale 落地时会取整（r2），
               松弛时留的 3% 余量就是给这一步的，验收线 42% 必须实测站得住 */
            for(let k=0;k<40&&(P.worst>maxOv-0.005||P.outWorst>0.095);k++){scale*=0.95;P=solve(scale);}
            const slots=P.slots;
            /* 7) 行距：保证后排树冠至少露出 40%，否则后排等于消失。
                  先按经验值给，再实测最坏的一对，不达标就加大行距 */
            const rowH=rows.map((arr,r)=>arr.reduce((a,it)=>Math.max(a,it.ch*it.vigor*rowF(R,r)*scale),0));
            const jrng=mulberry32(hashStr('forest-jitter'+items.length));
            slots.forEach(s=>{s.jy=(jrng()-0.5)*5;});      // 行内轻微前后错落，避免三行像尺子量出来的
            const gaps=[];for(let r=1;r<R;r++)gaps.push(Math.max(rowH[r]-0.55*rowH[r-1],0.42*rowH[r])+5);
            const ysOf=r=>{let v=0;for(let i=1;i<=r;i++)v+=gaps[i-1];return v;};
            const visOf=()=>{
              let minVis=1;
              for(let i=0;i<slots.length;i++)for(let j=i+1;j<slots.length;j++){
                const a=slots[i],b=slots[j];
                if(a.r===b.r)continue;
                const wa=a.it.cw*a.it.vigor*rowF(R,a.r)*scale,wb=b.it.cw*b.it.vigor*rowF(R,b.r)*scale;
                if(Math.abs(a.x-b.x)>=(wa+wb)/2)continue;       // 水平不重叠，不存在遮挡
                const back=a.r<b.r?a:b,front=back===a?b:a;
                const ya=ysOf(back.r)+back.jy,yf=ysOf(front.r)+front.jy;
                /* 与 forestMetrics 完全同一把尺子：用真实包围盒的顶与底（含垂挂的果实），
                   否则求解器以为露出 44%、实测只有 34% —— 两把尺子不一致会让「达标」变成一句空话 */
                const fb=rowF(R,back.r)*scale*back.it.vigor,ff=rowF(R,front.r)*scale*front.it.vigor;
                const bTop=ya+back.it.bminY*fb,bBot=ya+back.it.bmaxY*fb,fTop=yf+front.it.bminY*ff;
                const vis=clamp((fTop-bTop)/(bBot-bTop||1),0,1);
                if(vis<minVis)minVis=vis;
              }
              return minVis;
            };
            let ys=[];
            for(let k=0;k<24;k++){
              ys=[];for(let r=0;r<R;r++)ys.push(ysOf(r));
              if(visOf()>=0.41)break;
              /* 给定目标高度时，别为了让遮挡更好而无限拉行距 —— 一超目标就停手，
                 行数选择会拿实测高度去否决这个行数，而不是硬压行距。 */
              if(targetH>0&&ys[R-1]+rowH[0]+30>=targetH)break;
              for(let i=0;i<gaps.length;i++)gaps[i]*=1.07;
            }
            const yOff=rowH[0]+4;                // 远景行：树冠必须完整落在画布内（曾因 yOff 过小被顶边裁掉）
            return{R,rows,slots,scale,rowH,gaps,ysOf,visOf,ys,yOff,zX,gy:Math.round(yOff-0.45*rowH[0])};
          };
        
          let L;
          if(targetH>0){
            /* 目标高度：行数从「按高度估出的上限」一行行往下试，取第一个「自然行距真正装得进
               目标高度」的行数 —— 行数越多每行树越少、树冠越大、行距越自然；装不下才减行。
               减到可行后再由下面把行距整体摊到目标高度（只拉间距、不改树大小）。
               为什么不能按估算定死行数再把行距硬压进目标高度：树高参差时估算的行数偏多，
               自然行距超目标，一压后排就被前排遮没 → minVis 不达标 → 自动分页二分一路退到
               每页两三棵；每页只剩两三棵时行数掉到 1，而单行没有行距可摊，画布退回自然高度
               （只剩顶上一条），面板宽度一变触发重排，就会看到园子高度随宽度跳、整视图闪烁。 */
            const rowPx=Math.max(14,avgCh*maxScale*0.7);
            const startR=Math.max(1,Math.min(Math.floor(items.length/2),Math.round(targetH/rowPx)));
            /* 粗筛（只做 assign，不跑遮挡迭代与缩放闭环）：按初始行距都明显装不下的行数直接跳过，
               省掉一整次布局；估算偏乐观时由 layoutWith 的实测高度否决 */
            const est=Rr=>{
              const b=assign(Rr);
              const rh=b.rows.map((arr,r)=>arr.reduce((a,it)=>Math.max(a,it.ch*it.vigor*rowF(Rr,r)*b.scale),0));
              let span=0;
              for(let r=1;r<Rr;r++)span+=Math.max(rh[r]-0.55*rh[r-1],0.42*rh[r])+5;
              return{span,budget:targetH-(rh[0]+4)-26};
            };
            let pick=null;
            for(let Rr=startR;Rr>=1;Rr--){
              if(Rr>1){
                const e=est(Rr);
                /* 粗筛留 30% 余量：初始行距还没经遮挡迭代放大，估出来的跨度偏小 */
                if(!(e.budget>0&&e.span<=e.budget*1.05))continue;
              }
              const cur=layoutWith(Rr);
              if(Rr===1){pick=cur;break;}
              const budget=targetH-(cur.yOff+26);
              const span=cur.ys[Rr-1];
              /* 实测自然高度装得下才采用；装不下说明行数太多会被遮没，继续减行 */
              if(budget>0&&span<=budget+0.5){pick=cur;break;}
            }
            if(!pick)pick=layoutWith(1);
            L=pick;
          }else{
            /* 非目标高度：保持原型构图 —— 最多 4 行，按可辨冠宽往上加行 */
            let R=items.length>=12?3:items.length>=4?2:1,best=assign(R);
            const maxR=Math.min(4,Math.max(1,Math.floor(items.length/4)));
            while(R<maxR&&avgCw*best.scale<targetPx){R++;best=assign(R);}
            while(best.scale<minScale&&R<maxR){R++;best=assign(R);}
            L=layoutWith(R);
          }
        
          const R=L.R,rows=L.rows,slots=L.slots,scale=L.scale,rowH=L.rowH,gaps=L.gaps,ysOf=L.ysOf,visOf=L.visOf;
          let ys=L.ys, yOff=L.yOff;
          let H=Math.round(L.yOff+(R>1?ys[R-1]:0)+26);
          /* 园区尺寸固定：给定高度时画布严格等于它，不随内容 / 遮挡迭代 / 行数浮动。
             做法是按当前行距总跨度与目标跨度的比例整体缩放 gaps：只改行的上下间隔，
             不改树本身大小。行距不够（span < budget）就拉开铺满，超了（不该发生，选行数时已否决）
             才收拢。R=1 没有行距可摊，就把这一行连同地面一起下移到画布底部，仍然撑满。 */
          if(targetH>0){
            const budget=targetH-yOff-26;
            if(R>1){
              const span=ys[R-1];
              if(span>0&&budget>0){
                const f=budget/span;
                for(let i=0;i<gaps.length;i++)gaps[i]*=f;
                ys=[];for(let r=0;r<R;r++)ys.push(ysOf(r));
              }
            }else if(budget>0){
              yOff+=budget;
            }
            H=Math.round(targetH);
          }
          const gy=Math.round(yOff-0.45*rowH[0]);   // 地平线：远景树冠探出地平线之上
          slots.forEach(s=>{
            const it=s.it,f=rowF(R,s.r);
            it.x=r2(s.x);it.y=r2(yOff+ys[s.r]+s.jy);it.scale=r2(scale*f*it.vigor);
            it.row=s.r;it.rowF=f;
            it.opacity=opt.aerial?r2(lerp(0.52,1,R>1?s.r/(R-1):1)):1;
          });
          return{R,scale:r2(scale),zones,zX:L.zX,gy,H,rowH:rowH.map(v=>Math.round(v)),warn:scale<minScale,minVis:r2(visOf())};
        }
        
        /* 布局校验：把「显示效果」变成可断言的指标 */
        function forestMetrics(model){
          const bs=model.trees.map(t=>{const b=t.bounds;return{t,x0:t.x+b.minX*t.scale,x1:t.x+b.maxX*t.scale,y0:t.y+b.minY*t.scale,y1:t.y+b.maxY*t.scale};});
          const W=model.w,H=model.h;
          /* 同排判定用 row，不用包围盒底边 —— 果实垂挂会让同一排两棵树的底边差出好几个像素 */
          const sameRow=(a,b)=>(a.t.row!=null&&b.t.row!=null)?a.t.row===b.t.row:Math.abs(a.y1-b.y1)<6;
          let maxOv=0,sum=0,pairs=0,heavy=0,minVis=1;
          for(let i=0;i<bs.length;i++){
            for(let j=i+1;j<bs.length;j++){
              const a=bs[i],b=bs[j];
              const wa=a.x1-a.x0,wb=b.x1-b.x0;
              if(Math.abs(a.t.x-b.t.x)>=(wa+wb)/2)continue;      // 水平不重叠，不存在遮挡
              const w=Math.min(a.x1,b.x1)-Math.max(a.x0,b.x0);
              if(sameRow(a,b)){pairs++;const ratio=w/Math.min(wa,wb);sum+=ratio;maxOv=Math.max(maxOv,ratio);if(ratio>0.45)heavy++;}
              else{
                const back=a.y1<b.y1?a:b,front=back===a?b:a;
                const vis=clamp((front.y0-back.y0)/(back.y1-back.y0||1),0,1);
                if(vis<minVis)minVis=vis;
              }
            }
          }
          const out=bs.filter(b=>b.x1<0||b.x0>W||b.y0>H||b.y1<0).length;
          /* 裁切：树冠允许溢出自身宽度的 10%（设计如此），超出才算问题；纵向不允许裁切 */
          const cut=bs.filter(b=>b.x0<-0.1*(b.x1-b.x0)-2||b.x1>W+0.1*(b.x1-b.x0)+2||b.y0<-2).length;
          const sorted=model.trees.every((t,i)=>i===0||model.trees[i-1].y<=t.y+0.01);
          /* 可辨性：平均冠宽低于 46px 时骨架与叶形不可辨（实测结论）。
             这是最容易被漏掉的一条 —— 重叠 / 遮挡 / 出界在树被压得极小时全都「达标」，
             但那时画面已经是一堆色点。300 棵不分页时冠宽只剩 9px，五项指标全绿却完全不可读。 */
          const crown=bs.length?bs.reduce((a,b)=>a+(b.x1-b.x0),0)/bs.length:0;
          const legible=crown>=46;
          return{pairs,avgOv:pairs?sum/pairs:0,maxOv,heavy,minVis,out,cut,sorted,crown,legible,
            scale:model.layout.scale,rows:model.layout.R,warn:model.layout.warn};
        }
        /* 林分视图里树的记忆状态预设（循环使用，覆盖种子→枯萎各态） */
        /* 林分视图里每棵树的记忆状态（花果不在这里：它们是静态数据，来自词卡） */
        const DYN=[{g:0.9,la:0.9,w:0},{g:0.5,la:0.5,w:0},{g:0.8,la:0.75,w:0.45},
          {g:0.22,la:0.25,w:0},{g:0.66,la:0.75,w:0},{g:1,la:1,w:0},
          {g:0.8,la:0.75,w:1},{g:0.8,la:0.75,w:0}];
        /* 自动每页树数：给定画布宽度，求「放几棵还能保持可辨」。
           做法：二分试每页树数，用同一个求解器实测，全部硬指标达标就取它。
           之所以要实测而不是公式估算：冠宽随骨架 / 叶量 / 枯萎差异很大，
           公式估出来的值在窄画布上会偏乐观（实测 360px 放 16 棵就已经掉到 43px）。 */
        function autoPageSize(words,W,opt){
          opt=opt||{};
          const minCrown=opt.minCrown||46;      // 可辨下限（实测结论）
          const minVis=opt.minVis||0.34;
          const maxOv=opt.maxOv||0.45;
          /* 安全余量：推算时用比验收更严的阈值。实测证明不留余量会卡在边界上 ——
             推算用 0.45 / 46px 时，实际渲染仍会出现 0.46 / 45.9px 的边界越界 */
          const margin=opt.margin==null?0.03:opt.margin;
          const limCrown=minCrown+2,limVis=minVis+margin,limOv=maxOv-margin;
          const N=words.length;
          const toItems=sub=>sub.map((w,i)=>{
            const d=DYN[i%DYN.length];
            const p=Object.assign(wordParams(w),{growth:d.g,leafAmount:d.la,wither:d.w,
              lod:'detail',withSoil:false,decor:false});
            const t=generateTree(p),b=t.bounds;
            return{p,w,t,d,zone:'all',cw:b.maxX-b.minX,ch:-b.minY,vigor:0.74+0.26*d.g,idx:i,
              bminX:b.minX,bmaxX:b.maxX,bminY:b.minY,bmaxY:b.maxY};
          });
          /* 必须测「全部页里最坏的一页」，不能只测第一页 ——
             每页的词不同，冠宽差异很大（实测：720px 每页 35 棵时，有的页 46px、有的页只有 42px） */
          const measure=per=>{
            const pages=Math.max(1,Math.ceil(N/per));
            let worstCrown=1e9,worstVis=1,worstOv=0,ok=true;
            for(let pg=1;pg<=pages;pg++){
              const items=toItems(words.slice((pg-1)*per,pg*per));
              if(!items.length)continue;
              const L=layoutForest(items,W,{order:'alpha'});
              const crown=items.reduce((a,it)=>a+it.cw*it.vigor*L.scale*(it.rowF||1),0)/items.length;
              worstCrown=Math.min(worstCrown,crown);
              worstVis=Math.min(worstVis,L.minVis);
              if(L.warn)ok=false;
              /* 同排重叠要实测，不能只看求解器的目标值。同排判定用 row，不用包围盒底边 */
              const bs=items.map(it=>({x0:it.x-it.cw*it.vigor*it.scale/2,x1:it.x+it.cw*it.vigor*it.scale/2,y1:it.y,row:it.row}));
              for(let i=0;i<bs.length;i++)for(let j=i+1;j<bs.length;j++){
                if(bs[i].row!==bs[j].row)continue;
                const w=Math.min(bs[i].x1,bs[j].x1)-Math.max(bs[i].x0,bs[j].x0);
                if(w>0)worstOv=Math.max(worstOv,w/Math.min(bs[i].x1-bs[i].x0,bs[j].x1-bs[j].x0));
              }
            }
            return{per,pages,worstCrown,worstVis,worstOv,ok:ok&&worstCrown>=limCrown&&worstVis>=limVis&&worstOv<=limOv};
          };
          /* per 越大冠宽越小，单调，可以二分 */
          let lo=1,hi=Math.min(N,60),best=1,info=null;
          while(lo<=hi){
            const mid=(lo+hi)>>1,r=measure(mid);
            if(r.ok){best=mid;info=r;lo=mid+1;}else hi=mid-1;
          }
          if(!info)info=measure(best);
          return{per:best,crown:info.worstCrown,pages:Math.max(1,Math.ceil(N/best))};
        }
        function viewForest(S){
          const W=+S.forestW||720,N=+S.forestN,u=W/720,trees=[],labels=[],hot=[],ground=[],myc=[];
          const words=[];for(let i=0;i<N;i++)words.push(WORDS[i%WORDS.length]);
          /* 按字母 A→Z 排序：一眼能按字母找词（分页也按这个顺序切） */
          words.sort((a,b)=>a.w.toLowerCase()<b.w.toLowerCase()?-1:a.w.toLowerCase()>b.w.toLowerCase()?1:0);
          /* 分页：每页只排 pageSize 棵。树总数可以很大，但一屏只画得下一页 ——
             不分页时 300 棵会被压到 9px 冠宽，所有重叠 / 遮挡指标都「达标」但完全不可辨。
             pageSize = 0 时不分页（保留用于对照「不分页会退化成什么样」）。 */
          let per=(+S.pageSize>0)?Math.min(+S.pageSize,N):N;
          /* 自动每页树数：按画布宽度反推「能放几棵还保持可辨」。
             这是 300 棵这类规模的真正答案 —— 不是把 300 棵塞进一屏，而是让求解器决定一屏放几棵。 */
          let auto=null;
          if(S.autoPage){
            auto=autoPageSize(words,W);
            per=Math.min(N,auto.per);
          }
          const pages=Math.max(1,Math.ceil(N/per));
          const page=Math.min(pages,Math.max(1,+S.page||1));
          const slice=words.slice((page-1)*per,page*per);
          /* 先按 scale=1 生成一次，量出每棵树的冠宽 / 冠高，布局才有依据 */
          const items=slice.map((w,i)=>{
            const d=DYN[i%DYN.length];
            const p=Object.assign(wordParams(w),{growth:d.g,leafAmount:d.la,wither:d.w,
              lod:'detail',withSoil:false,decor:false});
            const t=generateTree(p),b=t.bounds;
            return{p,w,t,d,zone:'all',cw:b.maxX-b.minX,ch:-b.minY,vigor:0.74+0.26*d.g,idx:i,
              bminX:b.minX,bmaxX:b.maxX,bminY:b.minY,bmaxY:b.maxY};
          });
          const L=layoutForest(items,W,{aerial:S.aerial,order:'alpha'});
          const H=L.H,gy=L.gy;
          /* 地面：整片连续，只有一种颜色（v0.6：语源不再决定土地） */
          ground.push({f:GROUND.top,d:dstr([['M',0,gy],['L',W,gy],['L',W,H],['L',0,H],['Z']])});
          ground.push({f:mix(GROUND.top,'#ffffff',0.2),d:dstr([['M',0,gy],['L',W,gy],['L',W-10*u,gy+34*u],['L',10*u,gy+34*u],['Z']])});
          /* 落位：按最终缩放决定 LOD，再生成一次（园内档抽稀叶片） */
          const akF=S.aerial?clamp(S.aerialK==null?1:+S.aerialK,0,2)*0.75:0;   // 林分档要认树，透视比森林档弱
          items.forEach(it=>{
            const lod=(S.lod&&it.scale*100<80)?'garden':'detail';
            const t=lod==='detail'?it.t:generateTree(Object.assign({},it.p,{lod}));
            t.prims.unshift({k:'shadow',z:1,f:'rgba(0,0,0,0.10)',d:dstr(ellipse(0,2,22,4.5))});
            /* 空气透视改由「颜色」承担：远排更亮更灰更冷，不再用半透明（半透明会把树糊成一片） */
            const dp=L.R>1?1-it.row/(L.R-1):0;
            if(akF>0)t.prims=aerialPrims(t.prims,dp,akF);
            trees.push(Object.assign(t,{x:it.x,y:it.y,scale:it.scale,opacity:1,id:'f'+it.idx,row:it.row,depth:r2(dp),
              info:{word:it.w.w,stage:stageName(it.p),fam:it.w.fam,pos:it.w.pos,etym:it.w.etym,leaves:t.stats.visible+'/'+t.stats.leaves}}));
          });
          /* 关键：按 y 全局排序后绘制 —— 否则跨区会出现「远景盖住近景」的遮挡错误 */
          trees.sort((a,b)=>a.y-b.y||a.x-b.x);
          /* 标签：只标最近一行，按文字实际宽度贪心避让，放不下就不放（悬停可看） */
          const near=trees.filter(t=>t.row===L.R-1).sort((a,b)=>a.x-b.x);
          let lastX=-1e9;
          near.forEach(t=>{
            const txt=t.info.word.length>15?t.info.word.slice(0,14)+'…':t.info.word;
            const half=txt.length*3.5+4;
            if(t.x-lastX<half*2+6)return;
            lastX=t.x;
            labels.push({x:clamp(t.x,half+2,W-half-2),y:t.y+11*u,text:txt,sub:''});
          });
          /* 地下菌丝：只连同排同族的近邻 */
          if(S.mycelium){
            const fams={};trees.forEach(t=>{(fams[t.info.fam]=fams[t.info.fam]||[]).push(t);});
            Object.keys(fams).forEach(f=>{
              const arr=fams[f].sort((a,b)=>a.y-b.y||a.x-b.x);
              for(let i=1;i<arr.length;i++){
                const a=arr[i-1],b=arr[i];
                if(Math.abs(a.y-b.y)>6||Math.abs(a.x-b.x)>150*u)continue;
                const y1=a.y+7*u,y2=b.y+7*u,my=Math.max(y1,y2)+10*u+Math.abs(b.x-a.x)*0.05;
                myc.push({d:dstr([['M',a.x,y1],['Q',(a.x+b.x)/2,my,b.x,y2]]),
                  stroke:mix(GROUND.top,'#ffffff',0.6),w:1.5*u,o:0.8,fam:f});
              }
            });
          }
          trees.forEach(t=>{
            const b=t.bounds;
            hot.push({id:t.id,x:t.x+b.minX*t.scale,y:t.y+b.minY*t.scale,w:(b.maxX-b.minX)*t.scale,h:(b.maxY-b.minY)*t.scale});
          });
          const model={w:W,h:H,trees,labels,hotspots:hot,ground,mycelium:myc,layout:L,
            paging:{total:N,per,pages,page,shown:slice.length,auto}};
          model.metrics=forestMetrics(model);
          return model;
        }
        
        /* ============================================================
         * 8b. 森林视图（独立于林分视图）
         * ------------------------------------------------------------
         * 与林分视图的区别：
         *   林分视图 = 「每棵树都要认得出」，所以限制重叠、保证露出、冠宽 ≥46px
         *   森林视图 = 「整片林子郁郁葱葱」，所以追求重叠、允许遮挡、冠幅可以很小
         *
         * 森林树园是一张**近似正方形的卡片**：树多了往纵向（多排）长，不往横向长。
         *   · 卡片宽度有上限（滑块），高度由「行数 + 缩放」一起解出来，逼近目标高宽比
         *   · 只有**最前排**画树干；后排只画树冠（冠底压在林下阴影里，看不到树干）
         *   · **短语与组合出的专有名词（多词条目）不进森林**，站在森林前方的草原上，一棵一棵看得清；
         *     它们**一律是低矮的灌木**（贴地、无树干、无牌），不是高树干顶一个树冠
         * ============================================================ */
        const GROVE_FAR=0.55;                     // 远排相对近排的缩放
        const GROVE_BACK_GAP=0.36;                // 后排行距 = 该排冠高 × 0.36 —— 后排没有树干，行距只按冠高算，冠与冠大幅交叠
        const GROVE_FRONT_STEP=0;                 // 最前排（带树干）与后一排**同一条地平线**：后一排的树冠正好填满前排树干之间的空隙
        const GROVE_SLOT=2*GROVE_RX*0.78/2.25;    // 密排时一棵树在一排里占的槽宽（scale=1，冠宽≈槽宽×2.25 —— 冠与冠大幅交叠）
        const GROVE_H_FRONT=GROVE_UNIT_H;         // 前排树高（带树干）
        const GROVE_H_BACK=74;                    // 后排只画树冠：2 × 最大 ry，再留出瓣尖探出的余量
        const GROVE_ROWKEY=1e4;                   // 排序键：一排一个段，段内再按 y —— 排与排之间绝不互相穿插
        const GROVE_S_MAX=2.0,GROVE_S_MIN=0.26;   // 缩放上下限：再大就不像林子，再小就认不出树
        const GROVE_MEADOW='#79a54d',GROVE_MEADOW_HI='#93bb5e';
        const isPhraseWord=w=>w.pos==='phr'||w.pos==='pn';   // 多词条目 = 短语 + 组合出的专有名词（草原上都是低矮灌木）
        function groveRowScale(s,r,R){return s*(R>1?lerp(GROVE_FAR,1,r/(R-1)):1);}
        function groveRowH(r,R,s){return (r===R-1?GROVE_H_FRONT:GROVE_H_BACK)*groveRowScale(s,r,R);}
        /* 草原：短语与组合出的专有名词（多词条目）站在森林前方，一律是低矮的灌木。
           少 → 一排；多 → 自动分几小排（错落站位），草原相应变开阔，
           否则几十棵灌木会挤成一条绿篱。返回草地高度与站位参数。 */
        function groveMeadowPlan(s,nPhrase,W){
          if(!nPhrase)return{sc:s*0.72,perRow:1,sub:1,rowGap:0,gapAbove:0,h:Math.max(14,6+5*s)};
          const sc=s*0.72*clamp(1-nPhrase*0.006,0.74,1);          // 短语比森林前排小一号：草原是配角，森林才是主角
          const perRow=Math.max(1,Math.floor(W/(2*GROVE_RX*sc*0.85*0.85)));
          const sub=clamp(Math.ceil(nPhrase/perRow),1,3);
          const rowGap=GROVE_H_FRONT*sc*0.36;
          const gapAbove=0.22*GROVE_H_FRONT*sc;                    // 森林边缘留一条草带，短语才像是「站在草原上」
          return{sc,perRow,sub,rowGap,gapAbove,h:16+gapAbove+sub*rowGap+(sub>1?5:0)};
        }
        function groveMeadowH(s,nPhrase,W){return groveMeadowPlan(s,nPhrase,W).h;}
        /* 给定行数、缩放与排间距：各排落位线、天空带、草原高度。
           后排没有树干，行距**只按冠高算**（冠与冠大幅交叠，密铺成一片）；
           最前排要露出树干，所以它与后一排几乎贴在一起 —— 后一排的树冠正好填满前排树干之间的空隙。 */
        function groveRows(R,s,nPhrase,gap,W){
          const g=gap==null?GROVE_BACK_GAP:gap;
          const sky=Math.round(clamp(groveRowH(0,R,s)*0.26,6,20));
          const yOf=[];let yy=sky+groveRowH(0,R,s)*0.96;yOf.push(yy);
          for(let r=1;r<R;r++){
            yy+=groveRowH(r,R,s)*(r===R-1?GROVE_FRONT_STEP:g);
            yOf.push(yy);
          }
          return{sky,yOf,gap:g,meadow:groveMeadowH(s,nPhrase,W)};
        }
        /* 卡片布局求解：
           密排时「树数 = Σ 每排容量」，容量 ∝ 宽 / 缩放。行数越多 → 每排树越少 → 密排所需的缩放越大、卡片越高。
           于是对每个行数 R：
             sNeed = 宽度上限 × K_R / (槽宽 × N)   —— 密排恰好装下 N 棵所需的缩放
             s     = clamp(sNeed, S_MIN, S_MAX)
             Weff  = min(宽度上限, 槽宽 × N × s / K_R)  —— 树少时卡片跟着收窄，密排不破
           **高度只由行数决定**：排间距只在很窄的区间（0.32–0.44）里微调，
           不允许靠「把行距压扁 / 让草原吃掉差额」来凑比例 —— 那样森林会变矮、草原会占掉半张卡。
           最后挑「装得下 + 最接近目标比例 + 尽量用满可用宽度」的 R。
           树多了 → 行数增加、树变小，**卡片不会变宽**。 */
        function groveLayout(nForest,nPhrase,Wmax,aspect){
          const N=Math.max(1,nForest);
          let best=null;
          for(let R=2;R<=30;R++){
            let K=0;for(let r=0;r<R;r++)K+=1/(R>1?lerp(GROVE_FAR,1,r/(R-1)):1);
            const sNeed=Wmax*K/(GROVE_SLOT*N);
            const s=clamp(sNeed,GROVE_S_MIN,GROVE_S_MAX);
            const Weff=clamp(GROVE_SLOT*N*s/K,Math.min(Wmax,320),Wmax);
            const fit=sNeed>=GROVE_S_MIN-1e-9;              // 这一排数装不装得下
            /* 排间距只在窄区间里微调：高度主要由行数决定，行距不许被压扁去凑比例 */
            let rows=groveRows(R,s,nPhrase,GROVE_BACK_GAP,Weff);
            if(Math.abs((rows.yOf[R-1]+rows.meadow)/Weff-aspect)>0.01){
              let lo=0.32,hi=0.44;
              for(let i=0;i<18;i++){
                const mid=(lo+hi)/2,rr=groveRows(R,s,nPhrase,mid,Weff);
                if((rr.yOf[R-1]+rr.meadow)/Weff<aspect)lo=mid;else hi=mid;
              }
              rows=groveRows(R,s,nPhrase,(lo+hi)/2,Weff);
            }
            const H=rows.yOf[R-1]+rows.meadow;
            const d=Math.abs(H/Weff-aspect)*10+Math.max(0,(Wmax-Weff)/Wmax)*0.5+(fit?0:100);
            if(!best||d<best.d)best={R,s,K,Weff,H,yOf:rows.yOf,sky:rows.sky,gap:rows.gap,d,fit,sNeed};
          }
          return best;
        }
        function viewGrove(S){
          const Wmax=Math.round(+S.forestW||520);
          const aspect=clamp(S.forestK==null?1:+S.forestK,0.6,1.6);
          const N=Math.max(1,Math.round(+S.forestN||20));
          const trees=[],labels=[],hot=[],ground=[],myc=[];
          const words=[];for(let i=0;i<N;i++)words.push(WORDS[i%WORDS.length]);
          /* 按字母 A→Z 排序（与林分视图一致），层内从左到右就是字母顺序 */
          words.sort((a,b)=>a.w.toLowerCase()<b.w.toLowerCase()?-1:a.w.toLowerCase()>b.w.toLowerCase()?1:0);
          /* 森林档不做景深：远近只靠「后排不画树干 + 树更小 + 受光逐排递减」表达。
             面板上的空气透视 / 透视强度 / 林间雾气只对林分视图生效。 */
          const ak=0;
          const dk=()=>0;
          /* 短语不进森林：它们站在森林前方的草原上 */
          const phrases=words.filter(isPhraseWord),forestWords=words.filter(w=>!isPhraseWord(w));
          const L=groveLayout(forestWords.length,phrases.length,Wmax,aspect);
          const R=L.R,s=L.s,yOf=L.yOf,sky=L.sky,W=Math.round(L.Weff),H=Math.round(L.H);
          const u=W/720;
          const scOf=r=>groveRowScale(s,r,R),hOf=r=>groveRowH(r,R,s);
          const yNear=yOf[R-1];
          const meadowH=Math.max(8,H-yNear);
          /* 受光**逐排递减**：最前排满亮（1），每往后退一排向 GROVE_HL_FLOOR 指数衰减（×GROVE_HL_DECAY）——
             每一排都有光，越远越淡，不会在某一排突然断光。受光层一律是渐变罩光（见 generateGroveTree）。
             明暗差异 tv 只给近处两排：远排底色一律基础主色、也不画暗层（远排铺暗层会漏出黑绿碎片）。 */
          const hlOfRow=r=>GROVE_HL_FLOOR+(1-GROVE_HL_FLOOR)*Math.pow(GROVE_HL_DECAY,R-1-r);
          const tvOfRow=r=>r===R-1?1:(r===R-2?0.5:0);
          /* 天空 + 远景林带：最远处不画单棵树，画两条连绵的林冠剪影 ——
             画森林的人都是这么做的：远景 = 一条起伏的色带，近景才交代树形。
             它们的冠顶要顶进天空带里，只在瓣与瓣之间漏下几块天。
             不做景深，所以这两条剪影用的是和森林同一族绿（只按暗 / 主分层，不变淡变冷）。 */
          ground.push({f:GROVE_SKY,d:dstr([['M',0,0],['L',W,0],['L',W,H],['L',0,H],['Z']])});
          const backTops=[];
          [[GROVE_RAMP.s1,0.0],[GROVE_RAMP.s1,0.42]].forEach(([col,ky],bi)=>{
            const br=mulberry32(hashStr('grove-back'+bi+W));
            const n=Math.max(6,Math.round(W/(52*u*(bi?1.4:1))));
            const sw=W/n;
            const lineTop=bi?sky+hOf(0)*ky:sky*0.5;               // 这一条林冠剪影的冠顶线
            const span=bi?hOf(0)*0.22:sky*0.9;                     // 冠顶起伏幅度
            let d='';
            for(let i=0;i<n;i++){
              const rr=sw*lerp(0.62,0.92,br());
              const cx=(i+0.5)*sw+(br()-0.5)*sw*0.5;
              const top=lineTop+(br()-0.5)*span;
              d+=' '+dstr(ellipse(cx,top+rr*0.82,rr*1.25,rr*0.82));
              backTops.push({x0:cx-rr*1.25,x1:cx+rr*1.25,top});
            }
            const ry0=lineTop+span*0.5+sw*0.3;
            d+=' '+dstr([['M',-2,ry0],['L',W+2,ry0],['L',W+2,H],['L',-2,H],['Z']]);
            ground.push({f:col,d:d.trim()});
          });
          /* 每排的树数：按该排能装下的容量分配（后排树小、装得多），合计恰好等于森林树数 */
          const caps=[];for(let r=0;r<R;r++)caps.push(Math.max(1,W/(GROVE_SLOT*scOf(r))));
          const capTot=caps.reduce((a,b)=>a+b,0);
          const nRow=caps.map(c=>Math.max(1,Math.floor(c*forestWords.length/capTot)));
          let sum=nRow.reduce((a,b)=>a+b,0);
          while(sum<forestWords.length){
            let bi=-1,bm=0;nRow.forEach((v,r)=>{if(caps[r]-v>bm){bm=caps[r]-v;bi=r;}});
            if(bi<0)break;nRow[bi]++;sum++;
          }
          while(sum>forestWords.length){
            let bi=-1,bm=1;nRow.forEach((v,r)=>{if(v>bm){bm=v;bi=r;}});
            if(bi<0)break;nRow[bi]--;sum--;
          }
          const rng=mulberry32(hashStr('grove'+N+W));
          const lrng=mulberry32(hashStr('grove-light'+N+W));
          const slots=[];let idx=0;
          for(let r=0;r<R;r++){
            const cnt=nRow[r];if(cnt<=0)continue;
            const sw=W/cnt,sc=scOf(r),jit=Math.max(2,hOf(r)*0.07);
            for(let j=0;j<cnt;j++){
              const w=forestWords[idx];if(!w)break;
              const x=clamp((j+0.5)*sw+(r%2?sw*0.36:0)+(rng()-0.5)*sw*0.44,2,W-2);
              const y=yOf[r]+(rng()-0.5)*jit;
              slots.push({w,x,y,hl:hlOfRow(r),tv:tvOfRow(r),d:DYN[idx%DYN.length],r,idx,sc:sc*(0.90+rng()*0.22),
                trunk:r===R-1});                 // 只有最前排画树干
              idx++;
            }
          }
          /* 光照：光从左上来 —— 左侧整体亮一些，再叠几道横向「光斑」和单棵的随机差异。
             只有远近没有光照，森林会是一片均匀的绿；有深有浅才像画出来的林子。
             远排 tv=0，这份差异在远排不生效（远排底色一律基础主色）。 */
          slots.forEach(q=>{
            const patch=Math.sin(q.x/W*TAU*1.7+q.r*1.3)*0.14;
            q.light=clamp(0.52+(0.5-q.x/W)*0.26+patch+(lrng()-0.5)*0.58,0,1);
          });
          slots.forEach(q=>{
            const p=Object.assign(wordParams(q.w),{growth:q.d.g,leafAmount:q.d.la,wither:q.d.w,
              light:q.light,hl:q.hl,tv:q.tv,trunk:q.trunk,crownFloor:0.88});
            const t=generateGroveTree(p);
            const mid=t.prims.find(x=>x.k==='clump'&&x.z===4);
            trees.push(Object.assign(t,{kind:'tree',zone:'forest',x:r2(q.x),y:r2(q.y),scale:r2(q.sc),opacity:1,id:'g'+q.idx,row:q.r,
              hl:r2(q.hl),tv:r2(q.tv),
              sortY:r2(q.r*GROVE_ROWKEY+q.y),      // 排与排之间绝不穿插：一排一个段，段内再按 y
              toneMid:mid?mid.f:null,
              info:{word:q.w.w,stage:stageName(p),fam:q.w.fam,pos:q.w.pos,etym:q.w.etym,
                leaves:'冠幅 '+Math.round(t.stats.fullness*100)+'%'}}));
          });
          /* 雾：森林档不做景深，雾也一并去掉（雾是「远排变淡」的一种，和景深是一回事）。
             郁郁葱葱全靠树冠密铺出来。 */
          /* 草原：森林前方的开阔地，短语（多词条目）一棵一棵站在这里 */
          const fy=Math.round(yNear-3);
          const floorPrims=[];
          floorPrims.push({k:'soil',z:0.2,f:GROVE_MEADOW,d:dstr([['M',-2,fy],['L',W+2,fy],['L',W+2,H],['L',-2,H],['Z']])});
          const hiH=Math.max(4,meadowH*0.16);
          floorPrims.push({k:'soil',z:0.25,f:GROVE_MEADOW_HI,d:dstr([['M',-2,fy],['L',W+2,fy],['L',W+2,fy+hiH],['L',-2,fy+hiH],['Z']])});
          const under=groveUndergrowth(mulberry32(hashStr('grove-under'+W)),W);
          under.forEach(q=>{q.d=q.d.replace(/([ML])([\d.-]+),([\d.-]+)/g,(m,c,x,y)=>c+(+x)+','+(+y+fy+3));});
          trees.push({kind:'floor',prims:floorPrims.concat(under),x:0,y:0,scale:1,opacity:1,id:'floor',row:-1,sortY:-1,
            bounds:{minX:0,maxX:0,minY:0,maxY:0},
            stats:{leaves:0,visible:0,prims:floorPrims.length+under.length,colors:floorPrims.length+1,ms:0,fullness:0},
            info:{word:'',stage:'',fam:'',pos:''}});
          const ph=[];
          const MP=groveMeadowPlan(s,phrases.length,W);
          phrases.forEach((w,j)=>{
            const row=Math.floor(j/MP.perRow),col=j%MP.perRow;
            const inRow=Math.min(MP.perRow,phrases.length-row*MP.perRow);
            const sw=W/Math.max(1,inRow);
            const x=clamp((col+0.5)*sw+(row%2?sw*0.30:0)+(rng()-0.5)*sw*0.26,6,W-6);
            const y=fy+meadowH-6-(MP.sub-1-row)*MP.rowGap+(rng()-0.5)*MP.rowGap*0.14;
            ph.push({w,x,y,sc:MP.sc*(0.92+rng()*0.16),idx:j});
          });
          ph.sort((a,b)=>a.y-b.y);
          ph.forEach(q=>{
            const d=DYN[q.idx%DYN.length];
            const p=Object.assign(wordParams(q.w),{growth:Math.max(0.75,d.g),leafAmount:Math.max(0.70,d.la),wither:d.w,
              light:0.62,hl:1,trunk:true});
            const t=generateGroveTree(p);
            const gs=GROVE_SK[q.w.pos]||GROVE_SK.n;
            t.prims.unshift({k:'shadow',z:1,f:'rgba(24,58,34,0.24)',d:dstr(ellipse(0,1.6,gs.rx*0.88,3.4))});
            const mid=t.prims.find(x=>x.k==='clump'&&x.z===4);
            trees.push(Object.assign(t,{kind:'tree',zone:'meadow',x:r2(q.x),y:r2(q.y),scale:r2(q.sc),opacity:1,id:'p'+q.idx,row:R,hl:1,
              sortY:1e6+q.y,toneMid:mid?mid.f:null,
              info:{word:q.w.w,stage:stageName(p),fam:q.w.fam,pos:q.w.pos,etym:q.w.etym,
                leaves:'冠幅 '+Math.round(t.stats.fullness*100)+'%'}}));
          });
          /* 关键：按 y 全局排序后绘制 —— 遮挡关系才正确（远景被近景盖住） */
          const sortKey=t=>t.sortY==null?t.y:t.sortY;
          trees.sort((a,b)=>sortKey(a)-sortKey(b)||a.x-b.x);
          /* 热区：森林档仍要可点（按 y 排序后，近处的热区在上层） */
          trees.forEach(t=>{
            if(t.kind!=='tree')return;
            const b=t.bounds;
            hot.push({id:t.id,x:t.x+b.minX*t.scale,y:t.y+b.minY*t.scale,
              w:(b.maxX-b.minX)*t.scale,h:(b.maxY-b.minY)*t.scale});
          });
          /* 标签：森林视图一个词都不标 —— 树太密，标了也读不出来。
             指到哪棵树，哪棵树高亮并浮出它的单词（见 render 的交互层）；点树跳到那棵单词树。 */
          const model={w:W,h:H,trees,labels,hotspots:hot,ground,mycelium:myc,
            grove:{layers:R,rows:R,scaleNear:r2(s),scaleFar:r2(s*GROVE_FAR),sky,yOf,yNear:r2(yNear),backTops,
              gap:r2(L.gap),
              meadowH:r2(meadowH),forest:forestWords.length,phrases:phrases.length,fit:L.fit,sNeed:r2(L.sNeed),wmax:Wmax,aspect:r2(H/W)}};
          model.metrics=groveMetrics(model);
          return model;
        }
        /* 森林档的验收指标：不查重叠上限，查「够不够遮天蔽日」「后排有没有高亮」「有没有灰绿树冠」
           覆盖 / 天空封顶率只看森林里的树（草原上的短语树不参与，它们本来就在森林之外） */
        function groveMetrics(model){
          const W=model.w,H=model.h,info=model.grove;
          const real=model.trees.filter(t=>t.kind==='tree');
          const forest=real.filter(t=>t.zone!=='meadow');
          const box=t=>{const b=t.bounds;return{x0:t.x+b.minX*t.scale,x1:t.x+b.maxX*t.scale,
            y0:t.y+b.minY*t.scale,y1:t.y+b.maxY*t.scale};};
          const bs=forest.map(box),all=real.map(box);
          const yFront=info.yNear;
          /* 林冠覆盖：森林区里被树冠盖住的比例 —— 按网格采样，重复重叠只算一次 */
          const step=6;let covCells=0,totCells=0;
          for(let y=2;y<yFront;y+=step)for(let x=2;x<W;x+=step){
            totCells++;
            if(bs.some(b=>b.x0<=x&&b.x1>=x&&b.y0<=y&&b.y1>=y))covCells++;
          }
          const cover=totCells?covCells/totCells:0;
          /* 树冠之间的重叠程度：越高越像连绵林冠 */
          let pairs=0,ovSum=0;
          for(let i=0;i<bs.length;i++)for(let j=i+1;j<bs.length;j++){
            const a=bs[i],b=bs[j];
            const w=Math.max(0,Math.min(a.x1,b.x1)-Math.max(a.x0,b.x0));
            const h=Math.max(0,Math.min(a.y1,b.y1)-Math.max(a.y0,b.y0));
            if(w<=0||h<=0)continue;
            pairs++;ovSum+=w*h/Math.min((a.x1-a.x0)*(a.y1-a.y0),(b.x1-b.x0)*(b.y1-b.y0));
          }
          const avgOv=pairs?ovSum/pairs:0;
          const avgCrown=bs.length?bs.reduce((a,b)=>a+(b.x1-b.x0),0)/bs.length:0;
          /* 封顶率：最上面那条天空带里，被树冠（近处单棵树 + 远景林带）盖住的宽度比例 ——
             越高越「遮天蔽日」 */
          const back=info.backTops||[];
          let cov=0;
          for(let x=2;x<W;x+=4){
            if(bs.some(b=>b.y0<info.sky&&b.x0<=x&&b.x1>=x)||back.some(b=>b.top<info.sky&&b.x0<=x&&b.x1>=x))cov+=4;
          }
          const canopyTop=clamp(cov/W,0,1);
          /* 遮挡顺序：森林里的树按「排号 → y」递增绘制（排与排绝不穿插）；草原上的短语树整体压在森林之后 */
          const forestSeq=forest.every((t,i)=>i===0||forest[i-1].row<t.row||(forest[i-1].row===t.row&&forest[i-1].y<=t.y+0.01));
          const lastForest=real.reduce((a,t,i)=>t.zone!=='meadow'?i:a,-1);
          const firstMeadow=real.findIndex(t=>t.zone==='meadow');
          const sorted=forestSeq&&(firstMeadow<0||firstMeadow>lastForest);
          /* 密铺：林下阴影带已全部去掉（郁郁葱葱只靠树冠交叠），所以要查「冠与冠之间漏不漏底」 */
          const bands=model.trees.filter(t=>t.kind==='band').length;
          const out=all.filter(b=>b.x1<0||b.x0>W||b.y1<0).length;
          /* 顶边裁切：远排树冠探出地平线之上，必须完整留在画布内 —— 被削平的远排等于纵深消失 */
          const cut=all.filter(b=>b.y0<-1).length;
          /* 葱郁度：覆盖率 × 重叠度 综合。≥0.5 算郁郁葱葱 */
          const lush=clamp(cover*0.55+avgOv*0.9,0,1);
          /* 不做景深：所有排用同一族绿。远排（tv=0）主色必须就是基础主色 —— 变了就说明景深又漏回来了 */
          const withTone=forest.filter(t=>t.toneMid);
          const nearL=withTone.filter(t=>t.tv>=0.99),farL=withTone.filter(t=>t.tv<=0.01);
          const baseLum=lumOf(GROVE_RAMP.s1),baseSat=satOf(GROVE_RAMP.s1);
          const coolOf=c=>{const a=hex2rgb(c);return a[2]-a[0];};        // 蓝减红：越大越冷
          const baseCool=coolOf(GROVE_RAMP.s1);
          const farFlat=farL.length>0&&farL.every(t=>t.toneMid===GROVE_RAMP.s1);
          const dLum=farL.length?farL.reduce((a,t)=>a+lumOf(t.toneMid),0)/farL.length-baseLum:0;
          const dSat=farL.length?farL.reduce((a,t)=>a+satOf(t.toneMid),0)/farL.length-baseSat:0;
          const dCool=farL.length?farL.reduce((a,t)=>a+coolOf(t.toneMid),0)/farL.length-baseCool:0;
          const depthOk=farFlat&&Math.abs(dLum)<0.5&&Math.abs(dSat)<0.005&&Math.abs(dCool)<0.5;
          /* 受光逐排递减：按排取 hl（最前排 → 最后排），必须严格递减；每一层受光都必须是渐变（g），不许平涂亮斑；
             远排（tv=0）的受光必须很淡 —— 远排也受光，但只是罩一层微光 */
          const rowHl=[];for(let r=info.rows-1;r>=0;r--){const ts=forest.filter(t=>t.row===r);if(ts.length)rowHl.push(ts[0].hl);}
          const litMono=rowHl.every((v,i)=>i===0||v<rowHl[i-1]);
          const lit=forest.filter(t=>t.prims.some(q=>q.k==='clump'&&q.z===5));
          const litGrad=lit.filter(t=>t.prims.some(q=>q.k==='clump'&&q.z===5&&q.g)).length;
          const litAll=lit.length===forest.length;                       // 每一排都受光（没有哪一排断光）
          const farHl=farL.length?Math.max.apply(null,farL.map(t=>t.hl)):0;
          const farLitOk=farL.length===0||farHl<=0.5;
          /* 灰绿树冠：森林档不画枯萎，树冠里出现「红 > 蓝 + 饱和度低」的颜色就是脏斑（只看 clump） */
          const isOlive=c=>{if(typeof c!=='string'||c[0]!=='#'||c.length!==7)return false;
            const a=hex2rgb(c);return a[0]>a[2]+10&&satOf(c)<0.50;};
          const olive=real.filter(t=>t.prims.some(q=>q.k==='clump'&&isOlive(q.f))).length;
          /* 光影：近处的树必须有深有浅 —— 近排全是同一个绿，森林会是一片均匀的色块。
             树太少（近景不足 4 棵）时样本不够，不判这条 */
          const nearLums=nearL.map(t=>lumOf(t.toneMid));
          const spread=nearLums.length?Math.max.apply(null,nearLums)-Math.min.apply(null,nearLums):0;
          const lightOk=nearL.length<4||spread>=14;
          /* 卡片形状：近似正方形（高宽比落在 0.7–1.3 之内） */
          const aspect=H/W,cardOk=aspect>=0.7&&aspect<=1.3;
          /* 只有最前排画树干：后排的树不该带 trunk 图元 */
          const backTrunks=forest.filter(t=>t.row!==info.rows-1&&t.prims.some(q=>q.k==='trunk'||q.k==='stake')).length;
          return{cover,avgOv,pairs,avgCrown,canopyTop,sorted,out,cut,lush,bands,
            farFlat,dLum,dSat,dCool,depthOk,spread,lightOk,olive,
            rowHl,litMono,lit:lit.length,litGrad,litAll,farHl,farLitOk,
            layers:info.layers,rows:info.rows,scale:info.scaleNear,phrases:info.phrases,forest:info.forest,
            meadowH:info.meadowH,fit:info.fit,aspect,cardOk,backTrunks,gap:info.gap,
            lushOk:lush>=0.5&&avgCrown>=22&&depthOk&&cut===0&&lightOk&&canopyTop>=0.6&&olive===0&&
              litMono&&litAll&&litGrad===lit.length&&farLitOk};
        }
        function viewAssets(){
          const trees=[],labels=[],W=960,H=868;
          const put=(prims,x,y,s,id)=>trees.push({prims,x,y,scale:s,opacity:1,id:id,stats:{visible:0,leaves:0,ms:0}});
          /* 叶形：大尺寸 + 小尺寸（检验园内档可辨识度） */
          Object.keys(LEAF).forEach((k,i)=>{
            const cx=80+i*180,pr=[],T=TONES[0];
            pr.push({k:'leaf',z:5,f:T.mid,d:dstr(xf(LEAF[k],cx-58,60,-0.3,56))});
            [['dark',0],['mid',1],['bright',2]].forEach((a,j)=>pr.push({k:'leaf',z:4+j,f:T[a[0]],d:dstr(xf(LEAF[k],cx-58+j*22,106,-0.3,16))}));
            pr.push({k:'leaf',z:5,f:T.mid,d:dstr(xf(LEAF[k],cx-58,128,-0.3,10))});
            pr.push({k:'leaf',z:5,f:T.mid,d:dstr(xf(LEAF[k],cx-40,128,-0.3,7))});
            put(pr,0,0,1,'leaf'+i);
            labels.push({x:cx-28,y:140,text:LEAF_NAMES[k],sub:'56 / 16 / 10 / 7 px'});
          });
          /* 花：只表示特殊词形 —— 名词 / 动词 / 其他词性三种花形，各画 16 / 10 / 6 px 三档 */
          ['noun','verb','other'].forEach((kk,i)=>{
            const FK=FLOWER_KINDS[kk],cx=90+i*290,pr=[];
            [[16,0],[10,44],[6,74]].forEach(([r,dx])=>{
              flowerPrims(kk,cx+dx,200,r,0.3,FK.col,FK.core).forEach((q,j)=>pr.push({k:'flower',z:9+j*0.1,f:q.f,d:q.d}));
            });
            put(pr,0,0,1,'fl'+i);
            labels.push({x:cx+30,y:226,text:FK.name,sub:FK.hint});
          });
          /* 果：9 种果形，标注各自对应的素因子 —— 果形是算出来的，不是装饰 */
          FRUIT_KINDS.forEach((K,i)=>{
            const cx=60+i*100,pr=[];
            fruitPrims(i,cx,300,13,0,fruitCol(i),true,cx,278).forEach(q=>pr.push({k:'fruit',z:10,f:q.f,d:q.d}));
            fruitPrims(i,cx+30,306,6,0,fruitCol(i),false,cx+30,290).forEach(q=>pr.push({k:'fruit',z:10,f:q.f,d:q.d}));
            put(pr,0,0,1,'fr'+i);
            labels.push({x:cx+12,y:328,text:K.name,sub:K.prime?('素因子 '+K.prime):'兜底'});
          });
          /* 树干生成器：6 种干型（同一根干、同一种树皮，只换干型） */
          TRUNK_FORM_KEYS.forEach((key,i)=>{
            const cx=80+i*150;
            const plan=trunkPlan('latin','demo',{form:key,bark:'smooth'});
            put(trunkAll(plan,46,8,3.2,0),cx,470,1.5,'tf'+i);
            const E=Object.keys(TRUNK_ETYM).filter(k=>TRUNK_ETYM[k].forms.includes(key))
              .map(k=>TRUNK_ETYM[k].name.split('（')[0]).join(' / ');
            labels.push({x:cx,y:490,text:TRUNK_FORMS[key].name,sub:E});
          });
          /* 树皮：5 种纹理（同一干型）—— 行底比上一行的两行文字再低 30px，避免树皮顶到干型标注 */
          BARK_KEYS.forEach((key,i)=>{
            const cx=70+i*130;
            const plan=trunkPlan('latin','demo',{form:'straight',bark:key});
            put(trunkAll(plan,44,8.5,4.2,0),cx,620,1.5,'bk'+i);
            labels.push({x:cx,y:640,text:BARK_KINDS[key].name,sub:''});
          });
          /* 嫁接枝（母词） */
          const gpts=quadPts(-4,-24,-12,-28,-17,-32,5),gb={pts:gpts},gp=[];
          gp.push({k:'band',z:7,f:TRUNK.band,d:dstr([['M',-5,-26],['L',5,-26],['L',5,-22.4],['L',-5,-22.4],['Z']])});
          gp.push({k:'graft',z:6.5,f:TRUNK.main,d:dstr(polyCmds(gpts,1.9,1.0))});
          for(let i=0;i<6;i++){const q=polyAt(gb,lerp(0.3,1,(i+0.5)/6));
            gp.push({k:'graftleaf',z:8,f:leafColor(TONES[2],i%2,0),d:dstr(xf(LEAF.broad,q.x,q.y,q.ang+(i%2?1:-1)*0.9,8))});}
          put(gp,740,620,1.6,'graft');
          labels.push({x:734,y:640,text:'嫁接枝（母词）',sub:''});
          /* 地块点缀 */
          put(decorPrims(mulberry32(7)),880,612,1.6,'decor');
          labels.push({x:880,y:640,text:'草丛 + 石子',sub:''});
          /* 土块：只有一种颜色 */
          put(soilPrims(),480,704,1.25,'soil');
          labels.push({x:480,y:736,text:GROUND.name,sub:'语源不再决定土地颜色'});
          /* 插画色板 */
          const all=[];
          TONES.forEach(t=>all.push(t.dark,t.mid,t.bright));
          all.push(TRUNK.main,TRUNK.dark,TRUNK.dead,WITHER.yellow,WITHER.grey,DECOR.grass,DECOR.stone,TRUNK.band,TRUNK.stake);
          FRUIT_KINDS.forEach(K=>all.push(K.col));
          Object.keys(FLOWER_KINDS).forEach(k=>all.push(FLOWER_KINDS[k].col));
          all.push(GROUND.top,GROUND.side);
          const sw=[];
          all.forEach((c,i)=>{const x=20+(i%14)*66,y=798+Math.floor(i/14)*18;
            sw.push({k:'sw',z:1,f:c,d:dstr([['M',x,y-11],['L',x+13,y-11],['L',x+13,y+2],['L',x,y+2],['Z']])});});
          put(sw,0,0,1,'sw');
          labels.push({x:150,y:772,text:'插画色板（固定，不随主题变化）',sub:''});
          return{w:W,h:H,trees,labels,hotspots:[]};
        }
        
        /* ============================================================
         * 8c. 仓库：摘下来的果实 = 「这个词被哪些文章引用过」
         * ------------------------------------------------------------
         * 摘走的果不再回到树上 —— 树上只渲染还没摘的果。
         * 想查「这个词到底被哪些文章用过」，只能来仓库看。
         * （原型里文章名是按 词 + 引用序号 确定性生成的占位数据。）
         * ============================================================ */
        const ARTICLES=['英语写作课笔记','精读 Unit 3 · 课文','口语表达：日常对话','词根词缀整理','真题阅读 2021',
          '听力材料摘录','写作模板积累','外刊精读','语法笔记：时态','翻译练习','阅读笔记 · 长难句','词汇辨析专题'];
        function refTitle(word,i){return ARTICLES[(hashStr('ref:'+normSeed(word))+i*13)%ARTICLES.length];}
        /* 经营统计：跨词累计。摘果 / 浇水 / 施肥都记在这里。 */
        const ledger={water:0,fert:0,fruits:[]};
        function viewStore(S){
          const W=960,trees=[],labels=[];
          const put=(prims,x,y,s,id)=>trees.push({prims,x,y,scale:s,opacity:1,id:id,stats:{visible:0,leaves:0,ms:0}});
          const items=ledger.fruits;
          const cols=Math.max(1,Math.floor((W-40)/156)),cw=(W-40)/cols;
          const rows=Math.ceil(items.length/cols);
          /* 抬头两行（各带一行副标题）占掉约 80px，果柄从 y-20 起画 —— 首行果必须让开抬头 */
          const H=Math.max(200,124+rows*106+26);
          labels.push({x:W/2,y:22,text:'仓库 · 已摘果实 '+items.length+' 颗',sub:'每颗果 = 一次文章引用；摘下来就只在这里看，树上不再渲染'});
          labels.push({x:W/2,y:52,text:'浇水 '+ledger.water+' 次 · 施肥 '+ledger.fert+' 次',
            sub:items.length?('累计摘果 '+items.length+' 颗，涉及 '+new Set(items.map(f=>f.word)).size+' 个词'):'累计摘果 0 颗'});
          items.forEach((it,i)=>{
            const c=i%cols,r=Math.floor(i/cols);
            const x=20+(c+0.5)*cw,y=128+r*106;
            const pr=[];
            fruitPrims(it.kind,x,y,14,0,fruitCol(it.kind),true,x,y-20).forEach(q=>pr.push({k:'fruit',z:10,f:q.f,d:q.d}));
            put(pr,0,0,1,'st'+i);
            labels.push({x:x,y:y+24,text:it.word,sub:'《'+it.title+'》· 第 '+(it.idx+1)+' 次引用'});
          });
          if(!items.length)labels.push({x:W/2,y:150,text:'仓库还是空的',sub:'到「单树详情」里点一颗果就能摘下来'});
          return{w:W,h:H,trees,labels,hotspots:[],single:true};
        }
        
        module.exports = {generateTree,generateGroveTree,GROVE_SK,WORDS,wordParams,SK,LEAF,TONES,GROUND,AFFIX_FAMILIES,affixTone,FRUIT_KINDS,FRUIT_PRIMES,FLOWER_KINDS,FRUIT_POOL,FLOWER_POOL,TRUNK_FORMS,TRUNK_ETYM,BARK_KINDS,TRUNK_FORM_KEYS,BARK_KEYS,trunkPlan,trunkLeader,trunkW,trunkAt,trunkBody,barkPrims,trunkStems,trunkAll,viewForest,viewGrove,viewLadder,viewDetail,viewStore,viewAssets,mergePrims,autoPageSize,layoutForest,forestMetrics,groveMetrics,DYN,aerial,aerialPrims,lumOf,satOf,ATMOS,normSeed,lettersOf,largestPrimeFactor,fruitKindOf,fruitKindOfLen,fruitCol,fruitPrims,flowerPrims,hangPool,pickedIdxOf,ledger,refTitle,ARTICLES,buildSVG,drawCanvas,dstr,ellipse,circle,xf,mix,hex2rgb,clamp,lerp,r2,hashStr,mulberry32,stageName,STAGES,LEAF_STEPS};
    };

    /* ==================== src/flashcard.js ==================== */
    __mods["flashcard.js"] = function (module, exports, require) {
        /**        
         * 闪卡 → 树的投影（纯函数，不碰网络 / DOM / 插件状态）。        
         *        
         * 依据《词林-闪卡成长方案》§4–§5：        
         *   · 树是思源闪卡状态的**只读投影**，词林不再自己算到期时间；        
         *   · S 取「历史最长成功间隔」，单调不降 —— 复习只可能让树长大；        
         *   · again 是努力，不是惩罚：不倒扣 S、不掉叶、不增加枯萎，只刷新 lastReview 停枯；        
         *   · 枯萎用 lastReview + S 作为投影到期日，不直接用闪卡的 due（again 会把它压到分钟级）。        
         *        
         * 「今天 / 现在」一律由调用方传进来，保证 Node 里能重复测。        
         */        
        const DAY_MS = 86400000;        
                
        /* 阶段与叶量档位一一对应：发芽 zero / 幼苗 sparse / 小树 normal / 大树 dense / 成材 full。 */        
        const TIER_SPARSE = 3;        
        const TIER_NORMAL = 7;        
        const TIER_DENSE = 30;        
                
        const STAGE_ORDER = {"发芽": 0, "幼苗": 1, "小树": 2, "大树": 3, "成材": 4};        
        const LEAF_ORDER = {zero: 0, sparse: 1, normal: 2, dense: 3, full: 4};        
                
        /** 每张卡的闪卡投影字段（与旧的 srs 并存，srs 一个字节都不动）。 */        
        const newFc = () => ({        
            cardID: "",        
            s: 0,        
            reps: 0,        
            lapses: 0,        
            due: "",        
            lastReview: "",        
            stage: "发芽",        
            leafTier: "zero",        
            syncedAt: "",        
        });        
                
        /** RFC3339 字符串 / 毫秒数 → 毫秒；无效返回 0。 */        
        const parseTime = (v) => {        
            if (v === null || v === undefined || v === "") {        
                return 0;        
            }        
            if (typeof v === "number") {        
                return Number.isFinite(v) && v > 0 ? v : 0;        
            }        
            const t = Date.parse(String(v));        
            /* 内核对「从没复习过」的卡不会把 lastReview 置空，而是序列化成零时间        
               （0001-01-01T00:00:00Z）—— 解析出来是个负数。必须当成 0，        
               否则 due − lastReview 会算出天文数字的间隔，把树直接顶成成材。 */        
            return Number.isFinite(t) && t > 0 ? t : 0;        
        };        
                
        /** 阶段 / 叶量只由 S 决定，阶段与叶量档位共用同一套阈值。 */        
        const stageOf = (s) => {        
            const x = Number(s) || 0;        
            if (x <= 0) {        
                return "发芽";        
            }        
            if (x < TIER_SPARSE) {        
                return "幼苗";        
            }        
            if (x < TIER_NORMAL) {        
                return "小树";        
            }        
            if (x < TIER_DENSE) {        
                return "大树";        
            }        
            return "成材";        
        };        
                
        const leafTierOf = (s) => {        
            const x = Number(s) || 0;        
            if (x <= 0) {        
                return "zero";        
            }        
            if (x < TIER_SPARSE) {        
                return "sparse";        
            }        
            if (x < TIER_NORMAL) {        
                return "normal";        
            }        
            if (x < TIER_DENSE) {        
                return "dense";        
            }        
            return "full";        
        };        
                
        /**        
         * `/api/riff/getRiffCards`（按卡包列卡）返回的单个块 → 归一化快照。        
         * riffCardID 为空表示这块在这个卡包里没制卡，返回 null（调用方据此退回发芽并提示）。        
         */        
        const snapshotOf = (block) => {        
            if (!block || typeof block !== "object") {        
                return null;        
            }        
            const rc = block.riffCard || {};        
            const cardID = block.riffCardID || "";        
            if (!cardID) {        
                return null;        
            }        
            const due = rc.due || "";        
            const lastReview = rc.lastReview || "";        
            return {        
                blockID: block.id || "",        
                cardID,        
                reps: Math.max(0, Number(rc.reps) || 0),        
                lapses: Math.max(0, Number(rc.lapses) || 0),        
                state: Number(rc.state) || 0,        
                due,        
                lastReview,        
                dueMs: parseTime(due),        
                lastReviewMs: parseTime(lastReview),        
            };        
        };        
                
        /** {blocks: []} → {blockID: snapshot}。接口不保证返回顺序，必须按 id 对号入座。 */        
        const snapshotMap = (data) => {        
            const out = {};        
            const blocks = (data && data.blocks) || [];        
            blocks.forEach((b) => {        
                const s = snapshotOf(b);        
                if (s && s.blockID) {        
                    out[s.blockID] = s;        
                }        
            });        
            return out;        
        };        
                
        /**        
         * 快照 → 新的 fc 投影。        
         *        
         * 关键规则：`intervalDays >= 1` 才允许抬 S。FSRS 对 again 会把 due 压到分钟级，        
         * 这道门槛让 again 既不成长也不倒扣；冷路径没有事件时同样适用，不需要反推评分。        
         */        
        const project = (snapshot, prev, nowMs) => {        
            const p = Object.assign(newFc(), prev || {});        
            const t = typeof nowMs === "number" ? nowMs : Date.now();        
            const syncedAt = new Date(t).toISOString();        
            if (!snapshot || !snapshot.cardID || !snapshot.lastReviewMs) {        
                return Object.assign(p, {        
                    cardID: "", s: 0, reps: 0, lapses: 0, due: "", lastReview: "",        
                    stage: "发芽", leafTier: "zero", syncedAt,        
                });        
            }        
            const intervalDays = (snapshot.dueMs - snapshot.lastReviewMs) / DAY_MS;        
            let s = Number(p.s) || 0;        
            if (intervalDays >= 1) {        
                s = Math.max(s, intervalDays);        
            }        
            return Object.assign(p, {        
                cardID: snapshot.cardID,        
                s,        
                reps: snapshot.reps,        
                lapses: snapshot.lapses,        
                due: snapshot.due,        
                lastReview: snapshot.lastReview,        
                stage: stageOf(s),        
                leafTier: leafTierOf(s),        
                syncedAt,        
            });        
        };        
                
        /**        
         * 枯萎比例：projectedDue = lastReview + S 天。        
         * 来复习（含 again）会刷新 lastReview → 立刻停枯；只跟"多久没来"有关。        
         */        
        const overdueOf = (fc, nowMs) => {        
            const s = Number(fc && fc.s) || 0;        
            const lr = parseTime(fc && fc.lastReview);        
            if (!s || !lr) {        
                return 0;        
            }        
            const t = typeof nowMs === "number" ? nowMs : Date.now();        
            const projectedDue = lr + s * DAY_MS;        
            return Math.max(0, Math.min(1, (t - projectedDue) / (Math.max(1, s) * DAY_MS)));        
        };        
                
        /** 把投影写进词卡：fc 与 stage / leafTier / overdue 保持同步。不改入参。 */        
        const applyToCard = (card, fc, nowMs) => Object.assign({}, card, {        
            fc,        
            stage: fc.stage,        
            leafTier: fc.leafTier,        
            overdue: overdueOf(fc, nowMs),        
        });        
                
        /** click-flashcard-action 的 type → 评分名；-1/-2/-3 等非评分返回 null。 */        
        const RATING_BY_TYPE = {"1": "again", "2": "hard", "3": "good", "4": "easy"};        
        const ratingOf = (type) => RATING_BY_TYPE[String(type)] || null;        
                
        /**        
         * 评分事件 → 评分名，兼容两代思源：        
         *   · 3.8.x `click-flashcard-action`：{type: "1".."4", card: {blockID}}        
         *   · 3.9.0 `flashcard-review-rating-submitted`：{rating: "again"/"hard"/"good"/"easy", cardID}        
         * 翻面 / 跳过等非评分事件返回 null。        
         */        
        const RATING_NAMES = {again: 1, hard: 1, good: 1, easy: 1};        
        const eventRatingOf = (detail) => {        
            if (!detail || typeof detail !== "object") {        
                return null;        
            }        
            if (typeof detail.rating === "string" && RATING_NAMES[detail.rating]) {        
                return detail.rating;        
            }        
            return ratingOf(detail.type);        
        };        
                
        /** stage / leafTier 是否有升档（施肥判定必须用回查后的新投影比旧投影）。 */        
        const isUpgrade = (before, after) => {        
            const b = before || newFc();        
            const a = after || newFc();        
            const bs = STAGE_ORDER[b.stage] || 0;        
            const as = STAGE_ORDER[a.stage] || 0;        
            const bl = LEAF_ORDER[b.leafTier] || 0;        
            const al = LEAF_ORDER[a.leafTier] || 0;        
            return as > bs || al > bl;        
        };        
                
        /**        
         * 评分 → 反馈动作（只决定动画与账本，不决定树状态）。        
         * good/easy → 浇水；hard 升档 → 施肥，hard 未升档 → 浇水；again → 无动作。        
         */        
        const actionOf = (rating, before, after) => {        
            if (rating === "good" || rating === "easy") {        
                return "water";        
            }        
            if (rating === "hard") {        
                return isUpgrade(before, after) ? "fert" : "water";        
            }        
            return null;        
        };        
                
        module.exports = {        
            DAY_MS,        
            newFc,        
            parseTime,        
            stageOf,        
            leafTierOf,        
            snapshotOf,        
            snapshotMap,        
            project,        
            applyToCard,        
            overdueOf,        
            ratingOf,        
            eventRatingOf,        
            isUpgrade,        
            actionOf,        
        };
    };

    /* ==================== src/growth.js ==================== */
    __mods["growth.js"] = function (module, exports, require) {
        /**        
         * 双轨成长（纯函数）：闪卡复习攒「浇水次数 / 施肥次数」，用户手动浇与施；词林答题也能浇水。        
         *        
         * 规则（用户 2026-12-17 定，2026-12-30 拆分施肥次数来源）：        
         *   · **每次闪卡评分**给对应的树攒 **一次浇水次数（bank +1）**，        
         *     含 again / hard —— 来复习就是努力，不白跑；**浇水次数没有上限**，一天攒几次、库存多少都不封顶；        
         *     强化复习只送浇水次数，不再送施肥次数；        
         *   · **施肥次数只来自词林内置的单词填空题**：答对 → fertBank +1，        
         *     **每棵树每天最多攒 QUIZ_FERT_MAX(=3) 次**，答错不攒也不占名额；库存无上限；        
         *   · **评分决定这棵树有多渴**：easy −1 / good 0 / hard +1 / again +2 加到本阶段浇水门槛上，        
         *     掌握越好越省水，掌握差要浇更多次；只调门槛、不扣已有进度，升级后清零；        
         *   · **浇水有两条路**：        
         *       a) 答题浇水（插件内置出题）——答对立刻 water +1、播动画，**每天最多浇对 3 次**，答错不浇也不占名额；        
         *       b) 次数浇水——用户点按钮消耗一次 bank → water +1、播动画，次数无上限；        
         *   · **施肥**：用户点按钮消耗一次 fertBank → fert +1；**浇水满本阶段门槛才解锁施肥**，次数无上限；        
         *   · 浇水与施肥都满才升下一阶段；门槛递进：发芽→幼苗 3 浇 1 施；幼苗→小树 5 浇 2 施；        
         *     小树→大树 8 浇 3 施；大树→成材 12 浇 4 施；成材封顶。        
         *        
         * 当日计数按「词卡 + 当天」：quizDay/quizToday 记答题浇对几次（硬上限 3）、        
         * fertEarnDay/fertEarnToday 记答对填空题攒了几次施肥次数（硬上限 3）、        
         * bankDay/bankToday 记当天闪卡攒了几次、waterDay/waterToday 记当天浇了几次（两条路合计），        
         * 跨天自动归零；除两条答题硬上限外，其余计数只用于面板展示、不是闸门；升级不重置当日计数。        
         * 树的形态（stage / leafTier）只由 grow.stage 决定 —— 不再由闪卡的 S 投影驱动。        
         * 枯萎只跟「多久没照料」有关：浇水 / 施肥 / 任何一次闪卡评分都会刷新 lastCare。        
         *        
         * 「今天 / 现在」一律由调用方传进来，保证 Node 里可重复测。        
         */        
                
        const DAY_MS = 86400000;        
        const STAGES = ["发芽", "幼苗", "小树", "大树", "成材"];        
        const LEAF_TIERS = ["zero", "sparse", "normal", "dense", "full"];        
        const STEPS = [{water: 3, fert: 1}, {water: 5, fert: 2}, {water: 8, fert: 3}, {water: 12, fert: 4}];        
        const GRACE_DAYS = [7, 14, 30, 45, 60];        
        /** 闪卡评分 → 本阶段额外需水量的调整：掌握越好越省水，越差越渴。 */        
        const THIRST_DELTA = {easy: -1, good: 0, hard: 1, again: 2};        
        /** 额外需水量上下限：最多省 1 次、最多多浇 4 次，避免连续重试把门槛拉爆。 */        
        const THIRST_MIN = -1;        
        const THIRST_MAX = 4;        
        /** 答题浇水每天最多浇对 3 次；跨天归零。 */        
        const QUIZ_WATER_MAX = 3;        
        /** 每棵树每天最多通过答对填空题攒 3 次施肥次数；跨天归零。 */        
        const QUIZ_FERT_MAX = 3;        
                
        const clampThirst = (n) => Math.max(THIRST_MIN, Math.min(THIRST_MAX, Number(n) | 0));        
                
        /** 每张卡的成长字段（与旧 srs / fc 并存，旧数据一个字节不动）。 */        
        const newGrow = () => ({        
            stage: 0,        
            water: 0,        
            fert: 0,        
            /** 本阶段额外需水量：由闪卡评分累积调整，升级时清零。 */        
            thirst: 0,        
            /** 浇水次数余额：每次闪卡评分攒一次，点「次数浇水」消耗一次；无上限。 */        
            bank: 0,        
            /** 施肥次数余额：答对单词填空题攒一次，点「施肥」消耗一次；库存无上限。 */        
            fertBank: 0,        
            /** 当日答题浇对次数（硬上限 3）：与 quizDay 配对，跨天归零。 */        
            quizDay: "",        
            quizToday: 0,        
            /** 当日答对填空题攒的施肥次数（硬上限 3）：与 fertEarnDay 配对，跨天归零。 */        
            fertEarnDay: "",        
            fertEarnToday: 0,        
            /** 当日已攒次数（仅展示）：与 bankDay 配对，跨天归零。 */        
            bankDay: "",        
            bankToday: 0,        
            /** 当日已浇次数（仅展示，两条浇水路合计）：与 waterDay 配对，跨天归零。 */        
            waterDay: "",        
            waterToday: 0,        
            lastFertDay: "",        
            lastWaterDay: "",  // 浇水的同日去重（applyWater 才用）        
            lastCare: "",        
        });        
                
        /** 取成长字段（没有就当全新）—— 参数可以是词卡，也可以直接是 grow 对象。 */        
        const growOf = (x) => Object.assign(newGrow(), (x && x.grow) || (x && x.stage !== undefined && x.water !== undefined ? x : null) || {});        
                
        const clampStage = (n) => Math.max(0, Math.min(STAGES.length - 1, Number(n) | 0));        
                
        const stageName = (grow) => STAGES[clampStage(growOf(grow).stage)];        
        const leafTierOf = (grow) => LEAF_TIERS[clampStage(growOf(grow).stage)];        
        const isMature = (grow) => clampStage(growOf(grow).stage) >= STEPS.length;        
                
        /** 当日计数：日期对不上就当 0（跨天自动归零）。 */        
        const todayCount = (grow, dayField, countField, today) => {        
            const g = growOf(grow);        
            if (today !== undefined && g[dayField] !== today) {        
                return 0;        
            }        
            return Math.max(0, g[countField] | 0);        
        };        
        const bankTodayOf = (grow, today) => todayCount(grow, "bankDay", "bankToday", today);        
        const waterTodayOf = (grow, today) => todayCount(grow, "waterDay", "waterToday", today);        
        const quizTodayOf = (grow, today) => todayCount(grow, "quizDay", "quizToday", today);        
        const fertEarnTodayOf = (grow, today) => todayCount(grow, "fertEarnDay", "fertEarnToday", today);        
                
        /** 当前阶段门槛；成材返回 null。 */        
        const needOf = (grow) => {        
            const s = clampStage(growOf(grow).stage);        
            return s < STEPS.length ? STEPS[s] : null;        
        };        
                
        /** 掌握度调整后的实际浇水门槛（解锁 / 升级判定都用它）；成材返回 0。 */        
        const waterNeedOf = (grow) => {        
            const need = needOf(grow);        
            return need ? Math.max(1, need.water + clampThirst(growOf(grow).thirst)) : 0;        
        };        
                
        /** 双轨进度：给详情页 / 状态栏显示水肥进度、次数与今日统计。 */        
        const progressOf = (grow, today) => {        
            const g = growOf(grow);        
            const need = needOf(g);        
            const wNeed = waterNeedOf(g);        
            return {        
                stage: clampStage(g.stage),        
                water: g.water | 0,        
                fert: g.fert | 0,        
                bank: g.bank | 0,        
                fertBank: g.fertBank | 0,        
                thirst: clampThirst(g.thirst),        
                baseWaterNeed: need ? need.water : 0,        
                waterNeed: wNeed,        
                fertNeed: need ? need.fert : 0,        
                unlocked: !!need && g.water >= wNeed,        
                mature: !need,        
                /** 今日统计：答题浇对次数（上限 3）/ 填空攒施肥次数（上限 3）/ 闪卡攒次数 / 浇水次数。 */        
                quizToday: quizTodayOf(g, today),        
                quizLeft: Math.max(0, QUIZ_WATER_MAX - quizTodayOf(g, today)),        
                fertToday: fertEarnTodayOf(g, today),        
                fertLeft: Math.max(0, QUIZ_FERT_MAX - fertEarnTodayOf(g, today)),        
                bankToday: bankTodayOf(g, today),        
                waterToday: waterTodayOf(g, today),        
                /** 次数浇水能浇几次：只看 bank 余额，无上限。 */        
                canWater: Math.max(0, g.bank | 0),        
            };        
        };        
                
        /**        
         * 林分视图的「可照料」判定：这棵树现在能不能用攒下的次数推进成长。        
         * 浇水未满有效门槛且有浇水次数 → water；浇水已满解锁施肥且有施肥次数 → fert。        
         * 两条互斥（施肥需先浇满，所以同一时刻只需要一个角标）；成材返回空。        
         * 返回 water / fert 余额供悬停提示与筛选计数复用。        
         */        
        const careAction = (grow, today) => {        
            const g = progressOf(grow, today);        
            if (g.mature) {        
                return {kind: "", water: g.bank, fert: g.fertBank};        
            }        
            if (g.unlocked && g.fertBank > 0) {        
                return {kind: "fert", water: g.bank, fert: g.fertBank};        
            }        
            if (!g.unlocked && g.bank > 0) {        
                return {kind: "water", water: g.bank, fert: g.fertBank};        
            }        
            return {kind: "", water: g.bank, fert: g.fertBank};        
        };        
                
        /** 距最近一次照料超过宽限期才枯；新卡 / 没照料过的卡不枯。 */        
        const overdueOf = (grow, nowMs) => {        
            const g = growOf(grow);        
            if (!g.lastCare) {        
                return 0;        
            }        
            const t = Date.parse(g.lastCare);        
            if (!Number.isFinite(t)) {        
                return 0;        
            }        
            const now = typeof nowMs === "number" ? nowMs : Date.now();        
            const grace = GRACE_DAYS[clampStage(g.stage)] * DAY_MS;        
            return Math.max(0, Math.min(1, (now - t - grace) / grace));        
        };        
                
        /** 把 grow 写回卡：形态由 stage 决定，枯萎由 lastCare 决定。不改入参。 */        
        const applyToCard = (card, grow, nowMs) => {        
            const g = growOf(grow);        
            return Object.assign({}, card, {        
                grow: g,        
                stage: stageName(g),        
                leafTier: leafTierOf(g),        
                overdue: overdueOf(g, nowMs),        
            });        
        };        
                
        /**        
         * 一次闪卡评分 → 攒一次浇水次数（bank +1）+ 按掌握度调渴度。        
         * @param {string} rating again / hard / good / easy（其余当 good 处理）        
         *        
         * 强化复习只送浇水次数，不再送施肥次数（施肥次数改由 quizFert 填空题产出）。        
         * 浇水次数无上限：每次有效评分都 bank +1，不看当日、不看库存；成材后不再攒。        
         * 每次有效攒次数都调一次 thirst；刷新 lastCare（来复习就是照料）。        
         * 只改 bank / thirst 与当日计数，不改 water、fert、不升阶段、不播动画——        
         * 浇水与施肥都由用户在面板上手动触发。        
         */        
        const bankWater = (card, rating, today, nowMs) => {        
            const g = growOf(card);        
            const now = typeof nowMs === "number" ? nowMs : Date.now();        
            const next = Object.assign({}, g, {lastCare: new Date(now).toISOString()});        
            const bankToday = bankTodayOf(g, today);        
            let counted = false;        
            let reason = "ok";        
            if (isMature(g)) {        
                reason = "mature";        
            } else {        
                next.bank = (g.bank | 0) + 1;        
                next.bankDay = today;        
                next.bankToday = bankToday + 1;        
                next.thirst = clampThirst(clampThirst(g.thirst) + (THIRST_DELTA[rating] || 0));        
                counted = true;        
            }        
            return {        
                card: applyToCard(card, next, now), grow: next, counted, reason, leveled: false,        
                thirst: clampThirst(next.thirst), waterNeed: waterNeedOf(next),        
            };        
        };        
                
        /**        
         * 答题攒施肥次数（插件内置单词填空题）：答对 → fertBank +1、刷新 lastCare。        
         * 只攒次数、不直接施肥（不改 fert、不升阶段、不播动画）；用户点「施肥」时才消耗。        
         * 硬上限：每棵树每天最多攒 QUIZ_FERT_MAX(=3) 次（fertEarnToday），跨天归零；成材不攒。        
         * 答错（correct=false）不攒、不占名额，只走 touch 停枯。        
         */        
        const quizFert = (card, correct, today, nowMs) => {        
            if (!correct) {        
                return touch(card, nowMs);        
            }        
            const g = growOf(card);        
            const now = typeof nowMs === "number" ? nowMs : Date.now();        
            const next = Object.assign({}, g, {lastCare: new Date(now).toISOString()});        
            let counted = false;        
            let reason = "ok";        
            if (isMature(g)) {        
                reason = "mature";        
            } else if (fertEarnTodayOf(g, today) >= QUIZ_FERT_MAX) {        
                reason = "today";        
            } else {        
                next.fertBank = (g.fertBank | 0) + 1;        
                next.fertEarnDay = today;        
                next.fertEarnToday = fertEarnTodayOf(g, today) + 1;        
                counted = true;        
            }        
            return {card: applyToCard(card, next, now), grow: next, counted, leveled: false, reason};        
        };        
                
        /**        
         * 答题浇水（插件内置出题）：答对 → 立刻 water +1、刷新 lastCare、可能升阶段。        
         * 硬上限：每天最多浇对 QUIZ_WATER_MAX(=3) 次（quizToday），跨天归零；成材不浇。        
         * 浇水已满有效门槛时不计数、不占名额、不播动画，返回 reason=water-full（提示去施肥）。        
         * 答错（correct=false）不浇水、不占名额，只走 touch 停枯（来练过就算照料）。        
         * 不走 bank、不扣任何余额；浇水当日计数照常 +1（与次数浇水合计展示）。        
         */        
        const quizWater = (card, correct, today, nowMs) => {        
            if (!correct) {        
                return touch(card, nowMs);        
            }        
            const g = growOf(card);        
            if (isMature(g)) {        
                return {card: applyToCard(card, g, nowMs), grow: g, counted: false, leveled: false, reason: "mature"};        
            }        
            /* 浇水已满门槛：再浇不会推进成长，也不消耗任何次数 / 不播动画，提示去施肥。 */        
            if ((g.water | 0) >= waterNeedOf(g)) {        
                return {card: applyToCard(card, g, nowMs), grow: g, counted: false, leveled: false, reason: "water-full"};        
            }        
            if (quizTodayOf(g, today) >= QUIZ_WATER_MAX) {        
                return {card: applyToCard(card, g, nowMs), grow: g, counted: false, leveled: false, reason: "today"};        
            }        
            return settle(card, (next, eff, day) => {        
                next.water = (next.water | 0) + 1;        
                next.quizDay = day;        
                next.quizToday = quizTodayOf(g, day) + 1;        
                next.waterDay = day;        
                next.waterToday = waterTodayOf(g, day) + 1;        
                return {counted: true, reason: "ok"};        
            }, today, nowMs);        
        };        
                
        /**        
         * 次数浇水（按钮二）→ 消耗一次 bank：water +1、刷新 lastCare、可能升阶段。        
         * 次数无上限：只要还有 bank 就能浇，不看当日已浇；次数为 0 / 成材 / 浇水已满时不计数。        
         * 浇水满门槛后必须先施肥才能升级，再浇水不消耗 bank、不播动画，返回 reason=water-full。        
         * 消耗按次计数、不做「同日同卡」布尔去重：攒了几次就能连浇几次。        
         */        
        const useWater = (card, today, nowMs) => {        
            const g = growOf(card);        
            if (isMature(g)) {        
                return {card: applyToCard(card, g, nowMs), grow: g, counted: false, leveled: false, reason: "mature"};        
            }        
            /* 水已满门槛：不扣 bank、不播动画，交给界面提示去施肥。 */        
            if ((g.water | 0) >= waterNeedOf(g)) {        
                return {card: applyToCard(card, g, nowMs), grow: g, counted: false, leveled: false, reason: "water-full"};        
            }        
            if ((g.bank | 0) <= 0) {        
                return {card: applyToCard(card, g, nowMs), grow: g, counted: false, leveled: false, reason: "empty"};        
            }        
            return settle(card, (next, eff, day) => {        
                next.bank = (next.bank | 0) - 1;        
                next.water = (next.water | 0) + 1;        
                next.waterDay = day;        
                next.waterToday = waterTodayOf(g, day) + 1;        
                return {counted: true, reason: "ok"};        
            }, today, nowMs);        
        };        
                
        /**        
         * 记一次「照料」：刷新 lastCare（停枯），必要时升阶段。        
         * 浇水 / 施肥都要走这里；做题答错只走 touch（停枯不计数）。        
         */        
        const settle = (card, mutate, today, nowMs) => {        
            const g = growOf(card);        
            const now = typeof nowMs === "number" ? nowMs : Date.now();        
            const need = needOf(g);        
            const next = Object.assign({}, g, {lastCare: new Date(now).toISOString()});        
            let counted = false;        
            let leveled = false;        
            let reason = "ok";        
            if (!need) {        
                reason = "mature";        
            } else {        
                /* 施肥解锁、升级判定都用掌握度调整后的有效门槛。 */        
                const eff = {water: waterNeedOf(g), fert: need.fert};        
                const r = mutate(next, eff, today);        
                counted = !!r.counted;        
                reason = r.reason || (counted ? "ok" : "today");        
                if (counted && next.water >= eff.water && next.fert >= eff.fert) {        
                    next.stage = clampStage(next.stage + 1);        
                    next.water = 0;        
                    next.fert = 0;        
                    next.thirst = 0;   // 新阶段按之后的掌握度重新算，不把上一阶的「渴」带过去        
                    /* 当日攒次数 / 浇水计数不重置：只作今日展示，升级不打断统计。 */        
                    leveled = true;        
                    reason = "leveled";        
                }        
            }        
            return {card: applyToCard(card, next, now), grow: next, counted, leveled, reason};        
        };        
                
        /**        
         * 【远期自研 SRS 用】直接浇水：water 进度 +1（同日去重）。        
         * 当前主路径不用这个——闪卡答对改走 bankWater 攒次数、用户点浇水走 useWater。        
         * 留着供后期恢复 srs 模式时调用。        
         */        
        const applyWater = (card, today, nowMs) => settle(card, (g, need, day) => {        
            if (g.lastWaterDay === day) {        
                return {counted: false, reason: "today"};        
            }        
            g.water = (g.water | 0) + 1;        
            g.lastWaterDay = day;        
            g.waterDay = day;        
            g.waterToday = waterTodayOf(g, day) + 1;        
            return {counted: true, reason: "ok"};        
        }, today, nowMs);        
                
        /**        
         * 施肥（按钮）：消耗一次 fertBank（答对单词填空题攒的施肥次数）→ fert +1。        
         * 只有浇水已满才解锁施肥；次数无上限，有几次就能连施几次。        
         * 浇水未满 counted=false、reason=need-water；次数不足 reason=empty —— UI 据此提示。        
         */        
        const applyFert = (card, today, nowMs) => settle(card, (g, need, day) => {        
            if (g.water < need.water) {        
                return {counted: false, reason: "need-water"};        
            }        
            if ((g.fertBank | 0) <= 0) {        
                return {counted: false, reason: "empty"};        
            }        
            g.fertBank = (g.fertBank | 0) - 1;        
            g.fert = (g.fert | 0) + 1;        
            g.lastFertDay = day;        
            return {counted: true, reason: "ok"};        
        }, today, nowMs);        
                
        /** 只停枯不计数：做题答错走这条 —— 来练习了就是照料，答错不是惩罚。 */        
        const touch = (card, nowMs) => {        
            const g = growOf(card);        
            const now = typeof nowMs === "number" ? nowMs : Date.now();        
            g.lastCare = new Date(now).toISOString();        
            return {card: applyToCard(card, g, now), grow: g, counted: false, leveled: false, reason: "touch"};        
        };        
                
        module.exports = {        
            DAY_MS, STAGES, LEAF_TIERS, STEPS, GRACE_DAYS,        
            THIRST_DELTA, THIRST_MIN, THIRST_MAX, QUIZ_WATER_MAX, QUIZ_FERT_MAX, clampThirst,        
            newGrow, growOf, clampStage, stageName, leafTierOf, isMature,        
            bankTodayOf, waterTodayOf, quizTodayOf, fertEarnTodayOf,        
            needOf, waterNeedOf, progressOf, careAction, overdueOf, applyToCard,        
            bankWater, quizWater, quizFert, useWater, applyWater, applyFert, touch,        
        };
    };

    /* ==================== src/main.js ==================== */
    __mods["main.js"] = function (module, exports, require) {
        /**        
         * 插件入口。        
         *        
         * 思源只加载 index.js 这一个文件，并且 require 只认 "siyuan"（插件 API）——        
         * 相对 require 不可用，所以这个文件由 build.mjs 从 src/ 拼接生成，别直接改它。        
         *        
         * 里程碑一只做侧栏面板：园目录选择 + 林分视图 + 悬停 / 点击详情。        
         */        
        /* openTab 是 siyuan 导出的函数，**不是** Plugin 实例的方法（app/src/plugin/API.ts）。        
           它要的 options.app 也必须给：卡包页签的 init/update 靠 options.app.plugins 逐个调 updateCards。 */        
        const {Plugin, showMessage, openTab} = require("siyuan");        
        const {createStore} = require("./store.js");        
        const {createPanel} = require("./panel.js");        
        const {createSync} = require("./sync.js");        
        const {createWatcher} = require("./watch.js");        
        const {applyPin} = require("./pin.js");        
        const api = require("./api.js");        
        const srs = require("./srs.js");        
                
        const DOCK_TYPE = "word-forest";        
                
        /** 侧栏图标：一棵圆冠树（与插件里的树同一套配色） */        
        const ICON = '<svg viewBox="0 0 24 24" width="20" height="20" xmlns="http://www.w3.org/2000/svg">'        
            + '<rect x="10.6" y="13" width="2.8" height="8" rx="1" fill="#6b4a35"/>'        
            + '<circle cx="12" cy="9" r="6.4" fill="#2a7236"/>'        
            + '<circle cx="9.6" cy="7.2" r="3.2" fill="#63a23c"/>'        
            + "</svg>";        
                
        module.exports = class WordForest extends Plugin {        
            onload() {        
                this.store = createStore(this);        
                this.panel = null;        
                /* 面板没打开时听到的变化先攒着，等 dock 挂载后交给面板处理。 */        
                this.queuedChanges = [];        
                if (this.eventBus) {        
                    this.watcher = createWatcher({        
                        eventBus: this.eventBus,        
                        garden: () => this.store.data.garden,        
                        /* 改 / 删广播没有路径，靠已种下的卡片 ID 认领。 */        
                        cardIds: () => Object.keys(this.store.data.cards || {}),        
                        onNew: (batch) => {        
                            if (this.panel) {        
                                this.panel.onGardenChange(batch);        
                            } else {        
                                this.queuedChanges.push(...batch);        
                            }        
                        },        
                    });        
                }        
                
                /* 闪卡联动：3.8.x 订阅 click-flashcard-action；3.9.0 切到 V2 会话后改广播        
                   flashcard-review-rating-submitted（载荷 {cardID, rating: "again"/"hard"/"good"/"easy"}）。        
                   两个都订阅，由 sync.handleEvent 归一化；事件只在思源内复习时广播，        
                   外部复习靠 onLayoutReady 的冷对账兜底。 */        
                this.sync = createSync({        
                    store: this.store,        
                    api,        
                    getPanel: () => this.panel,        
                    showMessage,        
                    today: () => srs.todayStr(new Date()),        
                    /* 钉卡要打开原生闪卡复习页签 —— 用 siyuan 导出的 openTab，并补上 app。 */        
                    openTab: typeof openTab === "function" ? (opts) => {        
                        const options = Object.assign({app: this.app}, opts || {});        
                        /* 3.8.x 钉卡：已有卡包页签会被复用，复用时不会重跑 init → 不触发 updateCards。        
                           稍等一下看钉卡有没有被消费，没消费就刷新那个页签，让钩子重新跑一遍。        
                           3.9.0 V2 强化会话的 tab data 带 cardIDs，不同词不会复用；且没有 pin，        
                           hasPin() 为 false，这里什么都不会做。 */        
                        options.afterOpen = (model) => {        
                            setTimeout(() => {        
                                if (this.sync && typeof this.sync.hasPin === "function" && this.sync.hasPin()        
                                    && model && typeof model.update === "function") {        
                                    model.update();        
                                }        
                            }, 800);        
                        };        
                        return openTab(options);        
                    } : undefined,        
                });        
                /* 思源的 EventBus.emit(type, detail) 派发的是 CustomEvent：        
                   listener 拿到的是事件对象，载荷在 event.detail（plugin/EventBusCore.ts）。        
                   直接把事件对象交给 handleEvent 会让 rating / cardID 全部读不到，评分白做。        
                   少数测试桩或旧路径可能直接传 detail，这里两种都兼容。 */        
                this.flashHandler = (event) => {        
                    const detail = event && event.detail !== undefined ? event.detail : event;        
                    return this.sync.handleEvent(detail);        
                };        
                if (this.eventBus && typeof this.eventBus.on === "function") {        
                    this.eventBus.on("click-flashcard-action", this.flashHandler);        
                    this.eventBus.on("flashcard-review-rating-submitted", this.flashHandler);        
                }        
                
                this.addDock({        
                    config: {        
                        position: "LeftTop",        
                        size: {width: 360, height: 0},        
                        icon: ICON,        
                        title: "词林",        
                    },        
                    data: {},        
                    type: DOCK_TYPE,        
                    init: (custom) => {        
                        this.panel = createPanel({store: this.store, app: this.app, flashcard: this.sync});        
                        this.panel.mount(custom.element);        
                        if (this.queuedChanges.length) {        
                            const batch = this.queuedChanges;        
                            this.queuedChanges = [];        
                            this.panel.onGardenChange(batch);        
                        }        
                    },        
                    resize: () => {        
                        if (this.panel) {        
                            this.panel.resize();        
                        }        
                    },        
                    destroy: () => {        
                        if (this.panel) {        
                            this.panel.destroy();        
                            this.panel = null;        
                        }        
                    },        
                });        
            }        
                
            /**        
             * 思源在打开 / 刷新闪卡复习前调用（Plugin.updateCards 钩子）。        
             *        
             * 平时原样返回 —— 词林不改用户的复习队列。只有「刚从单词树点了复习这张卡」时才动：        
             * 把目标卡顶到第一位（已到期就挪到队首；没到期就注入队首并让 sync 拦下这次评分，        
             * 不写回闪卡）。pin 是一次性的，钉完这张之后的队列照常。        
             */        
            async updateCards(cardsData) {        
                if (!this.sync || typeof this.sync.takePin !== "function") {        
                    return cardsData;        
                }        
                const pin = this.sync.takePin();        
                if (!pin) {        
                    return cardsData;        
                }        
                const r = applyPin(cardsData, pin);        
                if (r.selfTest) {        
                    this.sync.armSelfTest(pin.cardID);        
                }        
                return r.cardsData;        
            }        
                
            /** 布局就绪后再读数据：面板可能已经挂上并渲染过默认值，这里补一次重绘。 */        
            async onLayoutReady() {        
                try {        
                    await this.store.load();        
                } catch (e) {        
                    console.error("[word-forest] 载入插件数据失败：", e);        
                }        
                if (this.sync && this.sync.isOn()) {        
                    /* 接入闪卡是必选项：先把加载时还没制卡的新词补制，再全量对账。 */        
                    try {        
                        await this.sync.ensureBound({notify: false});        
                    } catch (e) {        
                        console.error("[word-forest] 自动制卡失败：", e);        
                    }        
                    try {        
                        await this.sync.syncAll();        
                    } catch (e) {        
                        console.error("[word-forest] 闪卡对账失败：", e);        
                    }        
                }        
                if (this.panel) {        
                    this.panel.render();        
                }        
            }        
                
            onunload() {        
                if (this.eventBus && this.flashHandler && typeof this.eventBus.off === "function") {        
                    this.eventBus.off("click-flashcard-action", this.flashHandler);        
                    this.eventBus.off("flashcard-review-rating-submitted", this.flashHandler);        
                    this.flashHandler = null;        
                }        
                if (this.sync && typeof this.sync.destroy === "function") {        
                    this.sync.destroy();        
                }        
                if (this.watcher) {        
                    this.watcher.destroy();        
                    this.watcher = null;        
                    this.queuedChanges = [];        
                }        
                if (this.panel) {        
                    this.panel.destroy();        
                    this.panel = null;        
                }        
            }        
        };
    };

    /* ==================== src/panel.js ==================== */
    __mods["panel.js"] = function (module, exports, require) {
        /**        
         * 侧栏面板：园目录状态 + 扫描预览 / 确认种下 + 林分视图 + 单树详情 + 浇水复习。        
         *        
         * 原则 3「不打扰」：面板默认安静 —— 平时不标单词，指到哪棵树才高亮并浮出词形；        
         * 原则 4「外观与调度解耦」：这里只读词卡与设置，不改任何记忆状态 —— 除了浇水复习那一条路，        
         * 而那条路只调 srs.applyReview()，调度规则不在面板里另写一份。        
         *        
         * 里程碑一（看见自己的词）：目录选择 → 扫描预览 → 确认种下 → 林分视图 → 悬停 / 点击详情。        
         * 里程碑二（浇水复习）：详情页两条浇水路——「答题浇水」出题（认识 / 回忆）、答对立刻浇（每天 3 次）；        
         *   「次数浇水」消耗闪卡攒的浇水次数（无上限）。闪卡评分只送浇水次数；        
         *   施肥次数由「填空题 · 攒施肥次数」答对单词填空题获得（每棵树每天最多 3 次），施肥消耗这份次数。        
         *        
         * **预览不落盘**：扫描结果只停在面板的局部变量 pending 里，用户点「确认种下」之前        
         * store.data.cards 一个字节都不动。没种下之前面板显示示例词表，并在状态栏明说。        
         */        
        const core = require("./core.js");        
        const {buildStand, timeOfDayAt} = require("./stand.js");        
        const {sampleCards, cardToParams, FRUIT_FROM_STAGE, hasFruit} = require("./cards.js");        
        const {listDocs, scanGarden} = require("./parser.js");        
        const {mergeCards, previewGroups, pendingStats, sampleOf, freshCount} = require("./plant.js");        
        const srs = require("./srs.js");        
        const growth = require("./growth.js");        
        const api = require("./api.js");        
        const {Dialog, showMessage, openTab} = require("siyuan");        
                
        /** 思源文档 ID 的形状：20260203172307-865ooqk。示例词卡没有文档 ID，用它区分。 */        
        const DOC_ID_RE = /^\d{14}-[a-z0-9]{7}$/;        
                
        const h = (tag, cls, text) => {        
            const e = document.createElement(tag);        
            if (cls) {        
                e.className = cls;        
            }        
            if (text !== undefined && text !== null) {        
                e.textContent = String(text);        
            }        
            return e;        
        };        
                
        /* 动画用的 SVG 小工具。纯装饰，不参与任何逻辑；测试桩里 createElementNS 会回落到假元素。 */        
        const SVG_NS = "http://www.w3.org/2000/svg";        
        /**        
         * 林分视图顶部的天空带高度（像素）。        
         * 整片林子下移这么多、带内不放树：悬停的单词提示固定浮在左上角，落在天空里，        
         * 再也不会盖住靠近上边缘的树苗；带内画天空与远山（白天），不再是一片空白。        
         * 昼夜切换以后按显示时间选主题（stand.js 的 SKY_THEMES），这里只管高度。        
         */        
        const SKY_H = 72;        
        const svgEl = (tag, attrs, kids) => {        
            const e = document.createElementNS(SVG_NS, tag);        
            if (attrs) {        
                Object.keys(attrs).forEach((k) => e.setAttribute(k, attrs[k]));        
            }        
            if (kids) {        
                kids.forEach((c) => e.appendChild(c));        
            }        
            return e;        
        };        
                
        /**        
         * 动画插画的固定色板（方案 §9.6：插画用固定色，不跟主题走）。        
         * 只用纯色块：没有描边、没有渐变、没有投影 —— 体积感靠暗 / 主 / 亮三层色块叠出来。        
         */        
        const FX_COLORS = {        
            canDark: "#2f6f6a",        
            canMain: "#4f8f8a",        
            canLight: "#8fc4b9",        
            canHi: "#c9e6de",        
            water: "#6fb7d9",        
            waterLight: "#a9d8ee",        
            bagDark: "#8a6a3f",        
            bagMain: "#c9a66b",        
            bagLight: "#e6cf9a",        
            bagFold: "#f1e3bd",        
            leaf: "#5f9e77",        
            leafLight: "#a8d5b5",        
        };        
                
        /** 工具倾倒后，壶嘴 / 袋口相对工具左上角的落点（像素）。由 viewBox 坐标 + 旋转角实算。 */        
        const SPOUT_AT = {        
            water: {x: 3, y: 93},        
            fert: {x: 20, y: 88},        
        };        
                
        /**        
         * 一把扁平色块的洒水壶：提手 + 壶嘴 + 壶身 + 壶口沿 + 花洒头。        
         * 视角朝左（壶嘴在左），配 CSS 旋转成倾倒状。全程纯色块，无描边。        
         */        
        const makeWateringCan = () => {        
            const C = FX_COLORS;        
            const g = svgEl("g", null, [        
                /* 提手：外弧 + 内弧围成一条实心环带（描边画不出粗细均匀的环，直接用色块） */        
                svgEl("path", {d: "M46 28 C46 4 86 4 86 28 L80 28 C80 12 52 12 52 28 Z", fill: C.canDark}),        
                /* 壶嘴：上亮下暗两层 */        
                svgEl("path", {d: "M36 38 L8 27 L6 39 L36 60 Z", fill: C.canLight}),        
                svgEl("path", {d: "M36 52 L7 37 L6 39 L36 60 Z", fill: C.canMain}),        
                /* 壶身 */        
                svgEl("rect", {x: 34, y: 28, width: 58, height: 54, rx: 10, fill: C.canMain}),        
                /* 壶身暗面：右侧一块色块，体积感靠分层而不是渐变 */        
                svgEl("path", {d: "M74 28 h8 a10 10 0 0 1 10 10 v34 a10 10 0 0 1 -10 10 h-8 Z", fill: C.canDark}),        
                /* 壶口沿 */        
                svgEl("rect", {x: 30, y: 22, width: 66, height: 10, rx: 5, fill: C.canLight}),        
                /* 高光块 */        
                svgEl("rect", {x: 42, y: 38, width: 8, height: 26, rx: 4, fill: C.canHi, opacity: "0.7"}),        
                /* 花洒头 */        
                svgEl("ellipse", {cx: 6, cy: 33, rx: 6, ry: 10, transform: "rotate(18 6 33)", fill: C.canDark}),        
            ]);        
            [[4, 29], [7, 28], [3, 35], [7, 34]].forEach(([cx, cy]) => {        
                g.appendChild(svgEl("circle", {cx, cy, r: 1.3, fill: C.canHi}));        
            });        
            return svgEl("svg", {viewBox: "0 0 120 92", class: "wf-fx-art", "aria-hidden": "true"}, [g]);        
        };        
                
        /**        
         * 一袋扁平色块的肥料：袋身 + 右侧暗面 + 折边袋口 + 一片叶标。        
         * 不写文字（字在 100px 左右的尺寸上只剩色块），改用叶标表示「养分」。        
         */        
        const makeFertBag = () => {        
            const C = FX_COLORS;        
            return svgEl("svg", {viewBox: "0 0 120 92", class: "wf-fx-art", "aria-hidden": "true"}, [        
                svgEl("path", {d: "M32 30 L86 30 L80 82 L38 82 Z", fill: C.bagMain}),        
                svgEl("path", {d: "M68 30 L86 30 L80 82 L64 82 Z", fill: C.bagDark}),        
                svgEl("path", {d: "M29 23 L89 23 L86 31 L32 31 Z", fill: C.bagLight}),        
                svgEl("path", {d: "M29 23 L89 23 L88 27 L30 27 Z", fill: C.bagFold}),        
                svgEl("path", {d: "M56 42 C48 48 48 62 56 70 C64 62 64 48 56 42 Z", fill: C.leaf}),        
                svgEl("path", {d: "M55 46 h2 v22 h-2 Z", fill: C.leafLight}),        
            ]);        
        };        
                
        /**        
         * @param ctx {{store: Object, app: Object}}        
         */        
        const createPanel = (ctx) => {        
            const store = ctx.store;        
            const app = ctx.app;        
            /** 闪卡联动控制器（sync.js）；没接入时 legacy 行为完全不变。 */        
            const flashcard = ctx.flashcard || null;        
            /** 「今天」由外部注入（测试用），默认取本机日期。调度只看日期，不看时刻。 */        
            const today = () => (typeof ctx.today === "function" ? ctx.today() : ctx.today) || srs.todayStr(new Date());        
                
            let root = null;        
            let headEl = null;        
            let stage = null;        
            let canvas = null;        
            let hotLayer = null;        
            let labelLayer = null;        
            /* 浇水 / 施肥的动画层：只做视觉反馈，不参与调度、不碰 store。 */        
            let fxLayer = null;        
            let fxTimer = null;        
            let tip = null;        
            let statusEl = null;        
            let careBarEl = null;        
            let pagerEl = null;        
            let metricsEl = null;        
            let infoEl = null;        
            let footEl = null;        
            let previewEl = null;        
            let scanBtn = null;        
            let reviewAllBtn = null;        
            let ro = null;          // 监听面板尺寸：布局一就绪就按真实高度铺满        
            let roRaf = 0;          // ResizeObserver 的下一帧回调句柄（同一帧只排一次）        
            let nightTimer = null;  // 昼夜自动切换：每 30s 看一次本机时间，跨到夜间/白天才重绘        
            let lastTimeOfDay = null;        
            let lastFittedH = 0;    // 最近一次按真实高度铺满时的面板高度，避免重复重绘        
            /* 园区尺寸：第一次测量后钉死，后续复用。一台电脑上思源面板尺寸是定数，        
               园区没有理由每次重绘都重新测、重新求解。只有 ResizeObserver 检测到        
               面板真的变了（用户改 dock 大小）才重测。树苗成长导致的排布变化仍每次重算。 */        
            let gardenSize = null;  // {width, height}        
                
            let page = 1;        
            /** 林分视图的「只看可照料」筛选："" 全部 | "water" 可浇水 | "fert" 可施肥。 */        
            let careFilter = "";        
            let mode = "stand";          // 'stand' 林分 | 'detail' 单树详情 | 'preview' 扫描预览 | 'review' 浇水复习        
            let detailCard = null;        
            let sampleCache = null;        
            let lastModel = null;        
            let resizeTimer = null;        
            /** 扫描结果（未确认）：{garden, result, merged, at}。确认前不碰 store。 */        
            let pending = null;        
            /** 监听到新文档后台重扫后的待确认提示：{count, words}。仍走 pending → 确认种下。 */        
            let newHint = null;        
            let scanning = false;        
            let reviewAllBusy = false;        
            let autoScanning = false;   // 后台重扫串行，避免连续建文档时几次扫描互相覆盖        
            /** 复习卡状态：{cardId, kind, quiz, revealed, picked, result}。提交答案前不碰 store。        
             *  闪卡模式下只有 kind='water'（答题浇水，认识/回忆），答对立刻浇水、每天 3 次；        
             *  施肥不再出题，改为按钮直接消耗次数。legacy 模式仍保留 'fert' 填空施肥。 */        
            let review = null;        
                
            /* ---------- 数据来源 ---------- */        
                
            const cards = () => {        
                const own = Object.values(store.data.cards || {});        
                if (own.length) {        
                    return {list: own, source: "garden"};        
                }        
                if (!sampleCache) {        
                    sampleCache = sampleCards();        
                }        
                return {list: sampleCache, source: "sample"};        
            };        
                
            /** 按 ID 取当前那份卡（复习会换掉对象，所以每次都重新取，别缓存引用）。 */        
            const cardById = (id) => cards().list.find((c) => c.id === id);        
                
            /** 当前是否处于「思源闪卡主导」模式。legacy 下所有旧路径照旧。 */        
            const fcOn = () => !!(flashcard && typeof flashcard.isOn === "function" && flashcard.isOn());        
                
            /** 全园可浇水 / 可施肥的树数（不受当前筛选影响）。 */        
            const careCounts = () => {        
                const out = {water: 0, fert: 0, all: 0};        
                if (cards().source !== "garden") {        
                    return out;        
                }        
                cards().list.forEach((c) => {        
                    const k = growth.careAction(c.grow, today()).kind;        
                    if (k === "water" || k === "fert") {        
                        out[k]++;        
                        out.all++;        
                    }        
                });        
                return out;        
            };        
                
            /** 页脚的「全部 / 可浇水 / 可施肥」筛选：树多时不用逐页翻找攒了次数的树。 */        
            const renderCareBar = () => {        
                if (!careBarEl) {        
                    return;        
                }        
                careBarEl.replaceChildren();        
                const counts = careCounts();        
                const total = cards().list.length;        
                const note = h("span", "wf-care-bar-label", "林分筛选");        
                careBarEl.appendChild(note);        
                const pick = (kind) => {        
                    careFilter = kind;        
                    page = 1;        
                    mode = "stand";        
                    detailCard = null;        
                    review = null;        
                    render();        
                };        
                const chips = [        
                    ["all", "全部", total, false, "返回全量林分视图"],        
                    ["water", "可浇水", counts.water, true, "只看可浇水的树"],        
                    ["fert", "可施肥", counts.fert, true, "只看可施肥的树"],        
                ];        
                chips.forEach(([kind, label, n, filterable, tip]) => {        
                    const chip = h("button", "wf-care-chip wf-care-chip--" + kind        
                        + ((careFilter || "all") === kind ? " wf-care-chip--on" : ""), label + " " + n);        
                    chip.type = "button";        
                    chip.disabled = filterable && n <= 0;        
                    chip.title = filterable        
                        ? (n > 0 ? (tip + "（" + n + " 棵）") : ("当前没有" + label + "的树"))        
                        : tip;        
                    chip.addEventListener("click", () => {        
                        pick(filterable ? (careFilter === kind ? "" : kind) : "");        
                    });        
                    careBarEl.appendChild(chip);        
                });        
            };        
                
            /* ---------- 渲染：状态栏 ---------- */        
                
            const renderStatus = () => {        
                const {list, source} = cards();        
                const g = store.data.garden;        
                statusEl.replaceChildren();        
                if (source === "garden") {        
                    statusEl.appendChild(h("span", "wf-badge wf-badge--ok", "园"));        
                    const fresh = freshCount(store.data.cards || {});        
                    const tail = fresh === list.length        
                        ? " · 全部待复习（都还是幼苗）"        
                        : (fresh ? " · " + fresh + " 棵待复习" : "");        
                    statusEl.appendChild(h("span", "wf-status-text",        
                        (g ? g.name : "已选目录") + " · " + list.length + " 棵树" + tail));        
                } else {        
                    statusEl.appendChild(h("span", "wf-badge wf-badge--warn", "示例"));        
                    statusEl.appendChild(h("span", "wf-status-text",        
                        g ? ("已选「" + g.name + "」，尚未种下 —— 当前显示 " + list.length + " 棵示例树")        
                            : ("未选园目录 —— 当前显示 " + list.length + " 棵示例树")));        
                }        
                /* 接入闪卡是必选项：闪卡攒浇水次数、填空题攒施肥次数、浇水与施肥消耗各自次数。 */        
                statusEl.appendChild(h("span", fcOn() ? "wf-badge wf-badge--ok" : "wf-badge wf-badge--warn",        
                    fcOn() ? "闪卡攒次数 · 答题/次数浇水 · 次数施肥" : "闪卡待接入"));        
                /* 监听到新文档 → 后台重扫出待确认的树。这里只提示，不自动种下：        
                   点这一下才切到预览页，再点「确认种下」才写盘。 */        
                if (newHint && pending && !scanning) {        
                    const chip = h("button", "wf-badge wf-badge--new",        
                        (newHint.label || "词卡变化") + " " + newHint.count + " " + (newHint.unit || "处") + " · 点此查看");        
                    chip.type = "button";        
                    chip.title = "刚发现：" + newHint.words.slice(0, 8).join("、");        
                    chip.addEventListener("click", () => {        
                        if (!pending) {        
                            return;        
                        }        
                        mode = "preview";        
                        detailCard = null;        
                        review = null;        
                        render();        
                    });        
                    statusEl.appendChild(chip);        
                }        
                if (scanBtn) {        
                    scanBtn.disabled = scanning || !g;        
                    scanBtn.title = g ? "扫描园目录并预览解析结果" : "先选择园目录";        
                    scanBtn.textContent = scanning ? "扫描中…" : "扫描预览";        
                }        
                if (reviewAllBtn) {        
                    const usable = !!g && source === "garden";        
                    reviewAllBtn.hidden = !usable;        
                    reviewAllBtn.disabled = !usable || reviewAllBusy;        
                    reviewAllBtn.textContent = reviewAllBusy ? "打开中…" : "复习全部闪卡";        
                    reviewAllBtn.title = "打开「词林」卡包的闪卡复习（按到期队列）；每复习一次给对应树攒一次浇水次数";        
                }        
            };        
                
            /** 打开整个「词林」卡包的闪卡复习（按到期队列、不钉卡）；示例词表退回思源顶栏闪卡入口。 */        
            const openAllFlashcards = async () => {        
                if (flashcard && typeof flashcard.ensureBound === "function") {        
                    /* 卡包 ID 还没写入配置（首次建包 / 上次制卡失败）时先静默补齐，openDeck 才拿得到 deckID */        
                    try {        
                        await flashcard.ensureBound({notify: false});        
                    } catch (e) { /* 制卡补不齐不挡复习入口，照常往下尝试 */ }        
                }        
                if (flashcard && typeof flashcard.openDeck === "function" && flashcard.openDeck()) {        
                    return;        
                }        
                const bar = (typeof document !== "undefined" && document.getElementById)        
                    ? document.getElementById("barRiffCard") : null;        
                if (bar && typeof bar.click === "function") {        
                    bar.click();        
                } else {        
                    showMessage("请点思源顶栏的闪卡按钮（或用闪卡快捷键）开始复习", 6000, "info");        
                }        
            };        
                
            const reviewAllFlashcards = async () => {        
                if (reviewAllBusy) {        
                    return;        
                }        
                reviewAllBusy = true;        
                renderStatus();        
                try {        
                    await openAllFlashcards();        
                } finally {        
                    reviewAllBusy = false;        
                    renderStatus();        
                }        
            };        
                
            /* ---------- 浇水 / 施肥动画（纯外观，不参与调度） ---------- */        
                
            const FX_CLASSES = ["wf-fx--water", "wf-fx--fert", "wf-fx--grow", "wf-fx--wilt"];        
            let fxSeq = 0;        
                
            /** 清掉上一次动画残留。重绘树时也会调用，避免换树后还挂着水滴。 */        
            const clearFx = () => {        
                fxSeq++;        
                if (fxTimer) {        
                    clearTimeout(fxTimer);        
                    fxTimer = null;        
                }        
                if (fxLayer) {        
                    fxLayer.replaceChildren();        
                }        
                if (stage) {        
                    FX_CLASSES.forEach((c) => stage.classList.remove(c));        
                }        
            };        
                
            /**        
             * 答题提交后播一段动画：洒水壶倾倒浇水 / 肥料袋撒肥，树轻微晃 / 长。        
             * 只在视觉层加 DOM 与 class —— 不改 card、store、srs，调度完全不受影响。        
             *        
             * 动画遵守方案 §9.6 的两条纪律：        
             *   · 插画只用**纯色块**（无描边 / 无渐变 / 无投影），体积感靠暗、主、亮三层色块；        
             *   · 动画只用 **transform 与 opacity**，不动 top / left / filter —— 位置在 JS 里算成像素，        
             *     粒子从壶嘴到落点走一条 transform 抛物线。        
             */        
            const playFx = (kind, out, opts) => {        
                if (!fxLayer || !stage) {        
                    return false;        
                }        
                clearFx();        
                const isFert = kind === "fert";        
                stage.classList.add(isFert ? "wf-fx--fert" : "wf-fx--water");        
                const right = opts && opts.grow !== undefined        
                    ? !!opts.grow        
                    : !!(out && out.effective && out.effects && out.effects.rating >= srs.RATE.HAZY);        
                stage.classList.add(right ? "wf-fx--grow" : "wf-fx--wilt");        
                
                /* 舞台尺寸：真实布局读不到（测试桩 / 首帧）时退回一个合理值，动画照常播。 */        
                const W = fxLayer.clientWidth || stage.clientWidth || 560;        
                const H = fxLayer.clientHeight || stage.clientHeight || 420;        
                const toolRight = Math.round(W * 0.24);        
                const spout = SPOUT_AT[isFert ? "fert" : "water"];        
                /* 工具宽 118px、倾倒时停在 top:0 —— 壶嘴 / 袋口的绝对落点就是下面这个点。 */        
                const spoutX = W - toolRight - 118 + spout.x;        
                const spoutY = spout.y;        
                fxLayer.style.setProperty("--tool-right", toolRight + "px");        
                fxLayer.style.setProperty("--spout-x", spoutX + "px");        
                fxLayer.style.setProperty("--spout-y", spoutY + "px");        
                
                /* 壶 / 袋从右上探入并倾倒；停在树冠上方，动画结束自动退场。 */        
                const tool = h("div", "wf-fx-tool");        
                tool.appendChild(isFert ? makeFertBag() : makeWateringCan());        
                fxLayer.appendChild(tool);        
                
                /* 落点：水洒在树冠上，肥撒在树根处。 */        
                const landX = W * 0.5;        
                const landY = H * (isFert ? 0.72 : 0.58);        
                
                /* 从壶嘴洒出的水珠 / 从袋口撒出的颗粒：起点、途中、终点三个点都算成像素位移。 */        
                const n = isFert ? 9 : 11;        
                const tones = isFert        
                    ? [FX_COLORS.bagMain, FX_COLORS.bagDark, FX_COLORS.leaf]        
                    : [FX_COLORS.water, FX_COLORS.water, FX_COLORS.waterLight];        
                for (let i = 0; i < n; i++) {        
                    const p = h("i", isFert ? "wf-fx-mote" : "wf-fx-drop");        
                    /* 每条粒子独享一条抛物线：方向、跨度、时长都错开，避免整齐地把水滴排成一列。 */        
                    const spread = (i - (n - 1) / 2) / Math.max(1, n - 1);      // -0.5 ~ 0.5        
                    const sx = spread * 8;        
                    const sy = spread * 4;        
                    const ex = landX + spread * W * 0.12 - spoutX;        
                    const ey = landY + spread * (isFert ? 6 : 10) - spoutY;        
                    const mx = sx + (ex - sx) * 0.12;        
                    const my = sy + (ey - sy) * 0.12;        
                    p.style.setProperty("--sx", sx.toFixed(1) + "px");        
                    p.style.setProperty("--sy", sy.toFixed(1) + "px");        
                    p.style.setProperty("--mx", mx.toFixed(1) + "px");        
                    p.style.setProperty("--my", my.toFixed(1) + "px");        
                    p.style.setProperty("--ex", ex.toFixed(1) + "px");        
                    p.style.setProperty("--ey", ey.toFixed(1) + "px");        
                    p.style.setProperty("--c", tones[i % tones.length]);        
                    p.style.animationDelay = (0.42 + i * 0.075).toFixed(2) + "s";        
                    fxLayer.appendChild(p);        
                }        
                
                /* 落点反馈：一圈水渍 / 一点养分渗进土里 —— 同样是纯色块 + transform / opacity。 */        
                const land = h("i", isFert ? "wf-fx-soak" : "wf-fx-splash");        
                land.style.setProperty("left", landX.toFixed(1) + "px");        
                land.style.setProperty("top", landY.toFixed(1) + "px");        
                land.style.animationDelay = (isFert ? "1.05" : "1.0") + "s";        
                fxLayer.appendChild(land);        
                
                /* 动画播完后清理并回调：sync.js 把重绘挂在这里，让「先施肥/浇水，再长成下一阶段」        
                   的视觉顺序成立（drawTree 会 clearFx，若在动画中途重绘会把动画抹掉）。 */        
                const mine = fxSeq;        
                /* 工具倾倒 1.95s、落点反馈最晚 1.85s，等它们全部收尾再重绘，避免动画被截断。 */        
                const doneMs = 1950;        
                fxTimer = setTimeout(() => {        
                    if (mine === fxSeq) {        
                        clearFx();        
                        stage.classList.remove("wf-fx--water", "wf-fx--fert", "wf-fx--grow", "wf-fx--wilt");        
                        if (opts && typeof opts.onDone === "function") {        
                            opts.onDone();        
                        }        
                    }        
                }, doneMs);        
                return true;        
            };        
                
            /**        
             * 闪卡事件回传后的动画钩子。        
             * water / fert 播正向动画；again 传进来的是 null —— 重试是努力，不播掉叶。        
             * 动画仍然纯视觉，不碰 card / srs / fc，状态早在 sync.js 里回查快照算完了。        
             * 返回是否真的播了动画，没播时调用方应立刻重绘。        
             */        
            const flashFx = (action, opts) => {        
                if (action === "water" || action === "fert") {        
                    return playFx(action, null, Object.assign({grow: true}, opts || {}));        
                }        
                return false;        
            };        
                
            /** 闪卡投影写回后的重绘钩子。 */        
            const onProjection = () => {        
                if (root) {        
                    render();        
                }        
            };        
                
            /* ---------- 渲染：林分视图 ---------- */        
                
            /**        
             * 量出舞台能占的高度：面板内容高度减去头 / 状态 / 底栏与内边距。        
             * 让求解器把林子铺满这块高度，而不是只画顶上 90px、下面一大片白。        
             * 初次挂载（布局还没算出来）或测试桩里 clientHeight 为 0，退回 0 让求解器用自然高度。        
             */        
            const stageHeight = () => {        
                /* 用 offsetHeight 扣上下边框（不是 clientHeight）：横向滚动条一旦冒出来，        
                   clientHeight 会少 10px，园子高度跟着动，又可能把内容缩回去让滚动条消失 ——        
                   这正是「宽度一个值就闪」的振动源之一。offsetHeight 不受滚动条影响。 */        
                if (!root || !root.offsetHeight) {        
                    return 0;        
                }        
                let bd = 0;        
                if (typeof getComputedStyle === "function") {        
                    const cs = getComputedStyle(root);        
                    bd = (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.borderBottomWidth) || 0);        
                }        
                const box = root.offsetHeight - bd;        
                const chrome = (headEl ? headEl.offsetHeight : 0)        
                    + statusEl.offsetHeight + footEl.offsetHeight;        
                const padding = 22;   /* .wf-panel: padding 10px 12px 12px */        
                const gaps = 24;      /* flex gap 8px × 头/状态/舞台/底栏之间 3 处 */        
                return Math.max(240, Math.round(box - chrome - padding - gaps - 4));        
            };        
                
            /**        
             * 面板内容区的可用宽度（园子宽度）。        
             *        
             * 取舞台的可见内宽（stage.clientWidth，已扣边框与滚动条），园子宽度与它严格一致，        
             * 这样 CSS 的 `svg { width: 100%; height: auto }` 不会再把画布等比缩放 ——        
             * 之前园子宽度写死下限 320：面板比 320 窄时 svg 被 CSS 压到容器宽、高度跟着等比缩，        
             * 660px 的园子只显示出 560px，底下露出一截空白，看起来就是「窄的时候只画了上面一条」。        
             * 现在不再设 320 门槛：多宽的面板就画多宽的园子（至少 160px，再窄也排得下）。        
             * 高度则与宽度解耦（画布高度恒等于面板给的高度），所以滚动条显隐不会再带出        
             * 「宽度变 → 高度变 → 滚动条变」的循环。        
             */        
            const gardenWidth = () => {        
                const w = stage ? stage.clientWidth : 0;        
                if (w > 0) {        
                    return Math.max(160, Math.round(w));        
                }        
                return 560;        
            };        
                
            /**        
             * 园区尺寸：首次测量后缓存复用。面板高度没变就不重测 —— 翻页、详情往返、        
             * 浇水复习都不该让园区尺寸浮动，只有树的排布随成长变化。        
             */        
            /**        
             * 当前主题：settings.timeOfDay 手动指定（"day"/"night"）优先，其次 ctx.timeOfDay（测试用），        
             * 默认按本机时间 —— 19:00 到次日 07:00 为夜间。        
             */        
            const currentTimeOfDay = () => {        
                const s = (store && store.data && store.data.settings) || {};        
                if (s.timeOfDay === "night" || s.timeOfDay === "day") {        
                    return s.timeOfDay;        
                }        
                if (ctx.timeOfDay) {        
                    return typeof ctx.timeOfDay === "function" ? ctx.timeOfDay() : ctx.timeOfDay;        
                }        
                return timeOfDayAt(typeof ctx.now === "function" ? ctx.now() : new Date());        
            };        
                
            const measureGarden = () => {        
                if (!gardenSize) {        
                    gardenSize = {        
                        width: gardenWidth(),        
                        height: stageHeight(),        
                    };        
                }        
                return gardenSize;        
            };        
                
            const renderStand = (fitPass) => {        
                const {list} = cards();        
                const s = store.data.settings || {};        
                const size = measureGarden();        
                const tod = currentTimeOfDay();        
                lastTimeOfDay = tod;        
                const shown = careFilter        
                    ? list.filter((c) => growth.careAction(c.grow, today()).kind === careFilter)        
                    : list;        
                const model = buildStand(shown, {        
                    width: size.width,        
                    height: size.height,        
                    /* 天空带：带内不放树，悬停提示落在这里；背景画天空 + 远山 */        
                    sky: SKY_H,        
                    autoPage: s.autoPage !== false,        
                    pageSize: +s.pageSize || 0,        
                    page,        
                    aerial: s.aerial !== false,        
                    aerialK: s.aerialK == null ? 1 : +s.aerialK,        
                    lod: s.lod !== false,        
                    mycelium: s.mycelium !== false,        
                    timeOfDay: tod,        
                });        
                lastModel = model;        
                page = model.paging.page;        
                
                const svg = core.buildSVG(model, {merge: true});        
                /* 天空带插到最前面当背景：地面与树都画在它上面，远景树冠自然压在山前 */        
                if (model.sky && model.sky.length) {        
                    const skyG = svgEl("g", {"class": "wf-sky"}, model.sky.map((p) => {        
                        const attrs = {d: p.d, fill: p.f};        
                        if (p.o !== undefined && p.o < 1) {        
                            attrs.opacity = String(p.o);        
                        }        
                        return svgEl("path", attrs);        
                    }));        
                    svg.insertBefore(skyG, svg.firstChild || null);        
                }        
                canvas.replaceChildren(svg);        
                
                /* 热区：按树冠包围盒；model.trees 已按 y 排序，所以近处的热区自然压在上层 */        
                const frag = document.createDocumentFragment();        
                const byId = new Map(model.trees.map((t) => [t.id, t]));        
                model.hotspots.forEach((hs) => {        
                    const t = byId.get(hs.id);        
                    if (!t) {        
                        return;        
                    }        
                    const b = h("button", "wf-hot");        
                    b.type = "button";        
                    b.dataset.id = hs.id;        
                    b.style.left = hs.x + "px";        
                    b.style.top = hs.y + "px";        
                    b.style.width = Math.max(8, hs.w) + "px";        
                    b.style.height = Math.max(8, hs.h) + "px";        
                    b.setAttribute("aria-label", t.info.word + "，" + t.info.stage);        
                    b.addEventListener("mouseenter", () => hover(hs.id, t));        
                    b.addEventListener("mouseleave", () => hover(null));        
                    b.addEventListener("focus", () => hover(hs.id, t));        
                    b.addEventListener("blur", () => hover(null));        
                    b.addEventListener("click", () => openDetail(t.info.cardId));        
                    frag.appendChild(b);        
                });        
                hotLayer.replaceChildren(frag);        
                
                /* 林分视图不显示树对应的文字/字母标签；单词靠悬停提示与点击详情查看 */        
                labelLayer.replaceChildren();        
                
                renderCareBar();        
                renderPager(model);        
                renderMetrics(model);        
                infoEl.hidden = true;        
                tip.hidden = true;        
                stage.classList.remove("wf-dim");        
                if (tod === "night") {        
                    stage.classList.add("wf-night");        
                } else {        
                    stage.classList.remove("wf-night");        
                }        
                
                /* 页脚宽度一变（拖窄 dock）可能换行，高度跟着变；园子高度必须按换行后的        
                   实际 chrome 重算。否则内容会比面板高一截、冒出滚动条把宽度挤窄 → 闪烁。        
                   宽度已被 gardenWidth() 钉死、不受滚动条影响，所以重排一次就能收敛。 */        
                const pass = fitPass || 0;        
                if (pass < 2 && root.offsetHeight && gardenSize) {        
                    const fitH = stageHeight();        
                    if (fitH && fitH !== gardenSize.height) {        
                        gardenSize.height = fitH;        
                        renderStand(pass + 1);        
                        return;        
                    }        
                }        
            };        
                
            const renderPager = (model) => {        
                const p = model.paging;        
                pagerEl.replaceChildren();        
                if (p.pages <= 1) {        
                    pagerEl.hidden = true;        
                    return;        
                }        
                pagerEl.hidden = false;        
                const prev = h("button", "wf-btn", "‹");        
                prev.type = "button";        
                prev.disabled = p.page <= 1;        
                prev.title = "上一页";        
                prev.addEventListener("click", () => {        
                    page = Math.max(1, p.page - 1);        
                    render();        
                });        
                const next = h("button", "wf-btn", "›");        
                next.type = "button";        
                next.disabled = p.page >= p.pages;        
                next.title = "下一页";        
                next.addEventListener("click", () => {        
                    page = Math.min(p.pages, p.page + 1);        
                    render();        
                });        
                pagerEl.appendChild(prev);        
                pagerEl.appendChild(h("span", "wf-page", p.page + " / " + p.pages + "（共 " + p.total + " 棵）"));        
                pagerEl.appendChild(next);        
            };        
                
            const renderMetrics = (model) => {        
                const m = model.metrics;        
                metricsEl.replaceChildren();        
                if (!m) {        
                    return;        
                }        
                const items = [        
                    ["排数", m.rows],        
                    ["平均冠宽", Math.round(m.crown) + "px"],        
                    ["同排重叠", Math.round((m.avgOv || 0) * 100) + "%"],        
                    ["遮挡", Math.round((m.minVis || 0) * 100) + "%"],        
                ];        
                items.forEach(([k, v]) => {        
                    const d = h("span", "wf-metric");        
                    d.appendChild(h("span", "wf-metric-k", k));        
                    d.appendChild(h("span", "wf-metric-v", v));        
                    metricsEl.appendChild(d);        
                });        
                if (!m.legible) {        
                    /* 两种「不可辨」要分开说：排得太密（该少放几棵），还是树本身还小（幼苗） */        
                    const auto = model.paging && model.paging.auto;        
                    metricsEl.appendChild(h("span", "wf-metric wf-metric--warn",        
                        auto && auto.relaxed ? "树还小（多为幼苗），冠宽未达成树标准" : "树太密，已不可辨"));        
                }        
            };        
                
            /* ---------- 悬停：高亮这一棵，其余压暗，浮出词形 ---------- */        
                
            /** 距下一阶段还差几次浇水 / 施肥（含掌握度调整后的有效门槛），详情与悬停共用。 */        
            const nextStepNeed = (grow) => {        
                const g = growth.progressOf(grow, today());        
                if (g.mature) {        
                    return {mature: true, water: 0, fert: 0, short: "已成材",        
                        text: "已封顶，无需再浇"};        
                }        
                const water = Math.max(0, g.waterNeed - g.water);        
                const fert = Math.max(0, g.fertNeed - g.fert);        
                return {        
                    mature: false,        
                    water,        
                    fert,        
                    short: water > 0 ? ("还需浇水 " + water + " 次")        
                        : ("浇水已满 · 还需施肥 " + fert + " 次"),        
                    text: water > 0        
                        ? ("还需浇水 " + water + " 次，浇满后再施肥 " + fert + " 次")        
                        : ("浇水已满，还需施肥 " + fert + " 次"),        
                };        
            };        
                
            /** 浇水已满门槛时点浇水按钮的提示：引导去施肥，并说明不会消耗次数。 */        
            const waterFullTip = (grow) => {        
                const next = growth.STAGES[growth.clampStage((grow.stage | 0) + 1)];        
                const left = Math.max(0, (grow.fertNeed | 0) - (grow.fert | 0));        
                const step = left <= 1        
                    ? "点「施肥」就能长成「" + next + "」"        
                    : "还需施肥 " + left + " 次才能长成「" + next + "」";        
                return "这棵树的水已经浇满啦，再浇水也不会长大 —— " + step        
                    + (grow.fertBank > 0 ? "" : "；先答对单词填空题攒施肥次数")        
                    + "（本次不消耗浇水次数）。";        
            };        
                
            const hover = (id, t) => {        
                canvas.querySelectorAll("g.wf-on").forEach((g) => g.classList.remove("wf-on"));        
                if (!id) {        
                    stage.classList.remove("wf-dim");        
                    tip.hidden = true;        
                    return;        
                }        
                const g = canvas.querySelector('g[data-id="' + id + '"]');        
                if (g) {        
                    g.classList.add("wf-on");        
                }        
                const card = cardById(t.info.cardId);        
                stage.classList.add("wf-dim");        
                tip.replaceChildren();        
                tip.appendChild(h("span", "wf-tip-word", t.info.word));        
                tip.appendChild(h("span", "wf-tip-sub",        
                    [t.info.stage, t.info.pos, t.info.fam ? ("林分 " + t.info.fam) : ""].filter(Boolean).join(" · ")));        
                if (card) {        
                    tip.appendChild(h("span", "wf-tip-sub wf-tip-need", nextStepNeed(card.grow).short));        
                    const act = growth.careAction(card.grow, today());        
                    if (act.kind) {        
                        tip.appendChild(h("span", "wf-tip-sub wf-tip-care",        
                            act.kind === "water" ? ("可浇水 " + act.water + " 次") : ("可施肥 " + act.fert + " 次")));        
                    }        
                }        
                tip.hidden = false;        
            };        
                
            /* ---------- 渲染：单树详情 ---------- */        
                
            const openDetail = (cardId) => {        
                const card = cardById(cardId);        
                if (!card) {        
                    return;        
                }        
                mode = "detail";        
                detailCard = card;        
                review = null;        
                render();        
            };        
                
            /**        
             * 把一棵树画进画布。        
             *        
             * 详情页按**这棵树的实际包围盒**排版，不用 core.viewDetail 的固定画布。        
             *        
             * 原型的 viewDetail 是给成树设计的：画布恒为 560×600，树固定摆在 y=520（画布底部）、        
             * 放大 4.4 倍。可刚种下的幼苗只有二十几个单位高，放大后仍缩在画布最下面那一条；        
             * 面板高度有限，.wf-stage 又是 flex 项会被压缩并裁掉溢出部分 —— 结果就是「点进去一片空白」。        
             * 所以这里自己量：画布宽取面板实际宽度，缩放让树高不超过上限、冠宽不超画布，        
             * 树垂直居中，幼苗和成树都能完整显示。        
             */        
            const drawTree = (card) => {        
                clearFx();        
                const tree = core.generateTree(Object.assign(cardToParams(card), {lod: "detail", withSoil: true}));        
                const b = tree.bounds;        
                const W = Math.max(320, Math.round(stage.clientWidth || 560));        
                const PAD_X = 24;        
                const PAD_Y = 20;        
                const MAX_H = 420;        
                const natW = Math.max(1, b.maxX - b.minX);        
                const natH = Math.max(1, b.maxY - b.minY);        
                const scale = Math.min((W - PAD_X * 2) / natW, MAX_H / natH);        
                const H = Math.round(natH * scale + PAD_Y * 2);        
                const model = {        
                    w: W,        
                    h: H,        
                    trees: [Object.assign(tree, {        
                        x: W / 2 - (b.minX + b.maxX) / 2 * scale,        
                        y: PAD_Y - b.minY * scale,        
                        scale,        
                        opacity: 1,        
                        id: "t0",        
                        info: {word: card.word, stage: card.stage, cardId: card.id},        
                    })],        
                    labels: [],        
                    hotspots: [],        
                    single: true,        
                };        
                const svg = core.buildSVG(model, {merge: false});        
                /* 把「地块」（土块 / 投影 / 草石）与「植株」拆成两层：        
                   浇水 / 施肥动画只让植株动，土块必须钉在地上不跟着晃。        
                   buildSVG 在 merge:false 下按 tree.prims 顺序一图元一个 path，两边下标一一对应。 */        
                const treeG = Array.from(svg.children || []).find((c) => c && c.dataset && c.dataset.id === "t0");        
                if (treeG) {        
                    const still = svgEl("g", {class: "wf-tree-still"});        
                    const plant = svgEl("g", {class: "wf-tree-plant"});        
                    still.classList.add("wf-tree-still");        
                    plant.classList.add("wf-tree-plant");        
                    const STILL_KINDS = {soil: 1, shadow: 1, grass: 1, stone: 1};        
                    Array.from(treeG.children || []).forEach((node, i) => {        
                        const kind = (tree.prims[i] && tree.prims[i].k) || "";        
                        node.setAttribute("data-kind", kind);        
                        (STILL_KINDS[kind] ? still : plant).appendChild(node);        
                    });        
                    treeG.replaceChildren(still, plant);        
                }        
                canvas.replaceChildren(svg);        
                hotLayer.replaceChildren();        
                labelLayer.replaceChildren();        
                tip.hidden = true;        
                stage.classList.remove("wf-dim");        
                /* 页脚保持林分态的 DOM 与高度：stageHeight() 要在返回林分时读 footEl.offsetHeight。        
                   这里若把分页栏 hidden、指标清空，页脚高度会缩水，返回后 solvePageSize 重算出        
                   不同的每页树数，页码就变了。改为由 render() 用 CSS 类整体隐藏（保留布局高度）。 */        
            };        
                
            /** 浇水状态的人话（不暴露天数 —— 方案 §6.1）。 */        
            const waterStateText = (card) => {        
                const st = srs.dueState(card, today());        
                if (st === "new") {        
                    return "今天可以浇（还没复习过）";        
                }        
                if (st === "due") {        
                    return "今天可以浇";        
                }        
                if (st === "today") {        
                    return "今天已经浇过 —— 再练不会让树长高（防刷：同日重复不改变调度）";        
                }        
                return "还没到浇水的时候 —— 提前复习不会缩短间隔，树不变";        
            };        
                
            const renderDetail = () => {        
                const card = cardById(detailCard.id) || detailCard;        
                detailCard = card;        
                
                drawTree(card);        
                
                infoEl.replaceChildren();        
                infoEl.hidden = false;        
                const rec = srs.srsOf(card);        
                const fc = card.fc || {};        
                const grow = growth.progressOf(card.grow, today());        
                /* 浇水行只给当前阶段的已浇 / 应浇总数；掌握度已体现在 waterNeed 里，        
                   今日剩余额度都在下面两个按钮上，不再堆在同一行里。 */        
                const waterLine = grow.mature        
                    ? "已成材，无需再浇"        
                    : ("浇水 " + grow.water + " / " + grow.waterNeed);        
                const fertLine = grow.mature        
                    ? "已成材，无需再施"        
                    : (grow.unlocked        
                        ? "施肥 " + grow.fert + " / " + grow.fertNeed + "（可施 " + grow.fertBank + " 次）"        
                        : "浇水满 " + grow.waterNeed + " 次后解锁施肥");        
                const reviewRow = fcOn()        
                    ? ["闪卡", fc.reps        
                        ? ("复习 " + fc.reps + " 次 · 重试 " + fc.lapses + " 次")        
                        : "还没复习过"]        
                    : ["复习", rec.reps + rec.lapses > 0        
                        ? ("答对 " + rec.reps + " 次 · 答错 " + rec.lapses + " 次")        
                        : "还没复习过"];        
                const rows = [        
                    ["词形", card.word],        
                    ["词性", card.pos],        
                    ["阶段", card.stage],        
                    ["叶量", card.leafTier],        
                    ["浇水", waterLine],        
                    ["施肥", fertLine],        
                    ["距下一阶段", nextStepNeed(card.grow).text, "wf-row--next"],        
                    ["逾期", card.overdue > 0 ? Math.round(card.overdue * 100) + "%" : "无"],        
                    ["引用", card.refs + " 次" + (hasFruit(card.stage)        
                        ? ("（果 " + card.refs + " 颗，已摘 " + (card.pickedIdx || []).length + "）")        
                        : ("（长成" + FRUIT_FROM_STAGE + "后结果）"))],        
                    ["词根", card.root || "—"],        
                    ["语源", card.etym || "—"],        
                    ["词缀", card.affix || "—"],        
                    reviewRow,        
                ];        
                if (!fcOn()) {        
                    /* legacy 仍要告诉用户「今天能不能浇」，那套调度提示原样保留。 */        
                    rows.push(["复习状态", waterStateText(card)]);        
                }        
                rows.forEach(([k, v, cls]) => {        
                    const r = h("div", "wf-row" + (cls ? " " + cls : ""));        
                    r.appendChild(h("span", "wf-row-k", k));        
                    r.appendChild(h("span", "wf-row-v", v));        
                    infoEl.appendChild(r);        
                });        
                
                /* 解析出来的原文：种下之后才看得到（示例词表没有 text） */        
                const t = card.text || {};        
                const textRows = [];        
                if (t.ipa) {        
                    textRows.push(["音标", t.ipa]);        
                }        
                if (t.sense && t.sense.length) {        
                    textRows.push(["释义", t.sense.join("；")]);        
                }        
                if (t.memo) {        
                    textRows.push(["记忆", t.memo]);        
                }        
                if (t.collocation && t.collocation.length) {        
                    textRows.push(["搭配", t.collocation.slice(0, 4).join("；")]);        
                }        
                if (card.extra && card.extra.length) {        
                    textRows.push(["未识别", card.extra.map((e) => e.title).join("、")]);        
                }        
                textRows.forEach(([k, v]) => {        
                    const r = h("div", "wf-row wf-row--text");        
                    r.appendChild(h("span", "wf-row-k", k));        
                    r.appendChild(h("span", "wf-row-v", v));        
                    infoEl.appendChild(r);        
                });        
                
                const actions = h("div", "wf-actions");        
                const back = h("button", "wf-btn", "返回林分");        
                back.type = "button";        
                back.addEventListener("click", () => {        
                    mode = "stand";        
                    detailCard = null;        
                    review = null;        
                    render();        
                });        
                actions.appendChild(back);        
                
                const own = cards().source === "garden";        
                let reinforceHint = null;        
                if (fcOn()) {        
                    /* 两条浇水路：① 答题浇水（词林出题，答对立刻浇，每天 3 次）；        
                       ② 次数浇水（消耗闪卡攒的次数，无上限）。        
                       闪卡评分只送浇水次数；施肥次数由填空题答对获得，每棵树每天最多 3 次。 */        
                
                    /* ---- 按钮一：答题浇水 ---- */        
                    const canQuiz = own && !grow.mature && grow.quizLeft > 0 && !!flashcard;        
                    const quizBtn = h("button", "wf-btn wf-btn--primary", grow.mature ? "已成材"        
                        : ("答题浇水（今日还可 " + grow.quizLeft + " 次）"));        
                    quizBtn.type = "button";        
                    quizBtn.disabled = !canQuiz;        
                    quizBtn.title = !own        
                        ? "示例词表没有对应闪卡 —— 先种下自己的词"        
                        : (grow.mature ? "这棵树已经成材，不用再浇"        
                            : (grow.unlocked ? waterFullTip(grow)        
                                : (grow.quizLeft <= 0 ? "今天答题浇水已浇满 3 次，明天再来"        
                                    : "用词林出的认识/回忆题复习，答对立刻给这棵树浇水；每天最多浇对 3 次，答错不占名额")));        
                    quizBtn.addEventListener("click", () => {        
                        if (grow.unlocked) {        
                            showMessage(waterFullTip(grow), 6000, "info");        
                            return;        
                        }        
                        startReview(card, "water");        
                    });        
                    actions.appendChild(quizBtn);        
                
                    /* ---- 按钮二：次数浇水 ----        
                       次数来自每一次闪卡评分（含 again/hard），没有上限；攒了几次就能连浇几次。        
                       没次数时这个按钮变成「去复习这张卡」的入口（钉卡，见 sync.reviewCard）。 */        
                    const canWater = own && !grow.mature && grow.canWater > 0 && !!flashcard;        
                    const noBank = own && !grow.mature && grow.bank <= 0        
                        && !!flashcard && typeof flashcard.reviewCard === "function";        
                    const waterLabel = grow.mature ? "已成材"        
                        : (grow.bank > 0 ? "次数浇水（可浇 " + grow.canWater + " 次）"        
                            : "没水了 · 复习这张卡（送浇水次数）");        
                    const water = h("button", "wf-btn", waterLabel);        
                    water.type = "button";        
                    water.disabled = !(canWater || noBank);        
                    water.title = !own        
                        ? "示例词表没有对应闪卡 —— 先种下自己的词"        
                        : (grow.mature        
                            ? "这棵树已经成材，不用再浇"        
                            : (grow.unlocked        
                                ? waterFullTip(grow)        
                                : (grow.bank > 0        
                                    ? "消耗一次浇水次数给这棵树浇水；次数在思源闪卡每次复习后获得，没有上限"        
                                    : "没有可浇水次数 —— 点这里打开思源闪卡强化复习，只复习这一张卡；"        
                                      + "每次评分送 1 次浇水次数（无上限）；施肥次数请答单词填空题获得")));        
                    /* 钉卡入口：打开原生复习并把这棵树对应的卡顶到第一位；失败时按原因给提示。 */        
                    const reviewThisCard = () => {        
                        if (!flashcard || typeof flashcard.reviewCard !== "function") {        
                            showMessage("请点思源顶栏的闪卡按钮（或用闪卡快捷键）开始复习", 6000, "info");        
                            return;        
                        }        
                        Promise.resolve(flashcard.reviewCard(card.id)).then((r) => {        
                            if (r && r.ok) {        
                                return;        
                            }        
                            /* 强化会话仍按卡片状态过滤：这张卡被暂停/埋藏/搁置时会开出空会话，        
                               sync 预检后在这里给出可操作的提示，而不是让用户对着空页面发懵。 */        
                            const tips = {        
                                off: "还没接入闪卡",        
                                nocard: "这张词卡还没做成闪卡 —— 稍等自动制卡后再试",        
                                deck: "还没建好词林卡包",        
                                noopen: "请点思源顶栏的闪卡按钮（或用闪卡快捷键）开始复习",        
                                /* 卡还在，只是被闪卡状态挡住 —— 告诉用户去哪里恢复。 */        
                                inactive: "这张卡目前在闪卡里处于暂停 / 埋藏 / 搁置状态，复习取不到它。"        
                                    + "请到闪卡管理里恢复这张卡（取消暂停 / 埋藏 / 搁置）后再点本按钮；"        
                                    + "或点顶部的「复习全部闪卡」用其它卡攒浇水次数。",        
                                /* 卡在闪卡里取不到（稍后编辑 / 冲突 / 未生成）—— 同样说清楚。 */        
                                none: "这张卡当前无法进入复习（可能被标为稍后编辑、有冲突或还没生成好）。"        
                                    + "请到闪卡管理里检查这张卡；或点顶部的「复习全部闪卡」用其它卡攒浇水次数。",        
                            };        
                            const tip = !r ? "打开闪卡复习失败"        
                                : (tips[r.reason] || r.message || "打开闪卡复习失败");        
                            showMessage(tip, 8000, "info");        
                        }).catch((e) => showMessage("打开闪卡复习失败：" + e.message, 6000, "error"));        
                    };        
                    water.addEventListener("click", () => {        
                        /* 水满时也要能进强化复习攒浇水次数（为下一阶段预备）；        
                           若有余额则走 useWater，sync 的 water-full 守卫会拦住不扣次数。 */        
                        if (!canWater && noBank) {        
                            reviewThisCard();        
                            return;        
                        }        
                        /* sync 先播水壶动画，落点后再重绘；升级播报也跟着重绘一起出现。 */        
                        const r = flashcard && flashcard.useWater(card.id, {        
                            onLeveled: () => showMessage(        
                                "这棵树长成了「" + growth.stageName(r && r.card && r.card.grow) + "」！", 4000, "info"),        
                        });        
                        if (!r || !r.counted) {        
                            const tip = r && r.reason === "mature" ? "这棵树已经成材"        
                                : (r && r.reason === "water-full" ? waterFullTip(grow)        
                                    : "没有可浇水次数，先去闪卡复习攒次数");        
                            showMessage(tip, 5000, "info");        
                            return;        
                        }        
                    });        
                    actions.appendChild(water);        
                
                    /* 整包复习入口统一放在顶部头部（「复习全部闪卡」），详情里只留针对这棵树的复习。 */        
                
                    /* ---- 按钮三：答单词填空题攒施肥次数 ----        
                       每棵树每天最多答对 3 次，答错不攒也不占名额；库存无上限，攒够后点「施肥」生效。 */        
                    const canQuizFert = own && !grow.mature && grow.fertLeft > 0 && !!flashcard;        
                    const fertQuizBtn = h("button", "wf-btn", grow.mature ? "已成材"        
                        : ("填空题 · 攒施肥次数（今日还可 " + grow.fertLeft + " 次）"));        
                    fertQuizBtn.type = "button";        
                    fertQuizBtn.disabled = !canQuizFert;        
                    fertQuizBtn.title = !own        
                        ? "示例词表没有对应闪卡 —— 先种下自己的词"        
                        : (grow.mature        
                            ? "这棵树已经成材，不用再施肥"        
                            : (grow.fertLeft <= 0        
                                ? "今天这棵树的填空题已经攒满 " + growth.QUIZ_FERT_MAX + " 次施肥次数了，明天再来"        
                                : "答对单词填空题攒 1 次施肥次数，每棵树每天最多攒 " + growth.QUIZ_FERT_MAX        
                                  + " 次；攒够后点「施肥」给这棵树用，答错不占名额"));        
                    fertQuizBtn.addEventListener("click", () => startReview(card, "fert"));        
                    actions.appendChild(fertQuizBtn);        
                
                    /* 施肥 = 消耗填空题攒的施肥次数；浇水进度未满则先提示浇水，次数用完提示去答填空题。 */        
                    const canFert = own && !grow.mature && grow.unlocked && grow.fertBank > 0 && !!flashcard;        
                    const fert = h("button", "wf-btn", grow.mature ? "已施肥满"        
                        : ("施肥（可施 " + grow.fertBank + " 次）"));        
                    fert.type = "button";        
                    fert.disabled = !canFert;        
                    fert.title = !own        
                        ? "示例词表不能施肥 —— 先种下自己的词"        
                        : (grow.mature        
                            ? "这棵树已经成材"        
                            : (!grow.unlocked        
                                ? "先把这棵树浇满 " + grow.waterNeed + " 次水，才解锁施肥"        
                                : (grow.fertBank > 0        
                                    ? "消耗一次施肥次数给这棵树施肥；次数由答对单词填空题获得，库存没有上限"        
                                    : "没有施肥次数了 —— 答对单词填空题攒次数，每棵树每天最多攒 "        
                                      + growth.QUIZ_FERT_MAX + " 次")));        
                    fert.addEventListener("click", () => {        
                        if (!grow.unlocked) {        
                            showMessage("先把这棵树浇满 " + grow.waterNeed + " 次水，才能施肥", 5000, "info");        
                            return;        
                        }        
                        const r = flashcard && flashcard.useFert(card.id, {        
                            onLeveled: () => showMessage(        
                                "这棵树长成了「" + growth.stageName(r && r.card && r.card.grow) + "」！", 4000, "info"),        
                        });        
                        if (!r || !r.counted) {        
                            const tip = r && r.reason === "empty" ? "没有施肥次数了，答对单词填空题攒次数"        
                                : (r && r.reason === "need-water" ? "先把这棵树浇满水才能施肥" : "这棵树已经成材");        
                            showMessage(tip, 5000, "info");        
                            return;        
                        }        
                    });        
                    actions.appendChild(fert);        
                    if (noBank) {        
                        /* 强化复习的回报直接写在界面上，不用悬停才能看到。 */        
                        reinforceHint = h("div", "wf-actions-note",        
                            "强化复习这张卡：每次评分送 1 次浇水次数（无上限）；施肥次数请答单词填空题获得");        
                    }        
                } else {        
                    /* 浇水 = 复习（legacy）。示例词表不是用户的词，不让浇。 */        
                    const st = srs.dueState(card, today());        
                    const water = h("button", "wf-btn wf-btn--primary", st === "new" || st === "due" ? "浇水" : "再练一次");        
                    water.type = "button";        
                    water.disabled = !own;        
                    water.title = own ? "浇水就是复习：先答题，答对才让树变化" : "示例词表不能浇水 —— 先种下自己的词";        
                    water.addEventListener("click", () => startReview(card, "water"));        
                    actions.appendChild(water);        
                
                    /* 施肥 = 填空复习（单词挖空，把空填好）。与浇水共用防刷规则，题型不同。 */        
                    const fert = h("button", "wf-btn", st === "new" || st === "due" ? "施肥" : "再填一次");        
                    fert.type = "button";        
                    fert.disabled = !own;        
                    fert.title = own ? "施肥就是拼写复习：把单词里挖掉的一段填上" : "示例词表不能施肥 —— 先种下自己的词";        
                    fert.addEventListener("click", () => startReview(card, "fert"));        
                    actions.appendChild(fert);        
                }        
                
                if (DOC_ID_RE.test(card.id)) {        
                    const open = h("button", "wf-btn", "打开词卡文档");        
                    open.type = "button";        
                    open.addEventListener("click", () => {        
                        openTab({app, doc: {id: card.id}});        
                    });        
                    actions.appendChild(open);        
                }        
                infoEl.appendChild(actions);        
                if (reinforceHint) {        
                    infoEl.appendChild(reinforceHint);        
                }        
            };        
                
            /* ---------- 浇水复习 ---------- */        
                
            /**        
             * 出题。**提交答案之前不碰 store** —— 题只是摆在面板上。        
             * 出不了题（没有释义栏 / 园里没有别的词当干扰项）就明说，不编题。        
             */        
            const startReview = (card, kind) => {        
                kind = kind === "fert" ? "fert" : "water";        
                const quiz = kind === "fert"        
                    ? srs.buildFillQuiz(card, store.data.cards || {}, today())        
                    : srs.buildQuiz(card, store.data.cards || {}, today());        
                if (!quiz.ok) {        
                    showMessage(quiz.reason === "noSense"        
                        ? "这张卡没有解释栏，出不了题 —— 先去笔记里补上释义"        
                        : quiz.reason === "noDistractor"        
                            ? "园里没有别的词可以当干扰项，先多种几棵再来"        
                            : "这张卡挖不出唯一的空，暂时出不了填空题", 5000, "error");        
                    return;        
                }        
                review = {cardId: card.id, kind, quiz, revealed: false, picked: null, result: null, input: ""};        
                mode = "review";        
                render();        
            };        
                
            /** 提交答案：闪卡模式下浇水走 quizWater、填空题走 quizFert；legacy 才用 srs.applyReview()。 */        
            const submitReview = async (rating) => {        
                if (!review || review.result) {        
                    return;        
                }        
                const card = cardById(review.cardId);        
                if (!card) {        
                    review = null;        
                    mode = "stand";        
                    render();        
                    return;        
                }        
                const right = rating >= srs.RATE.HAZY;        
                if (fcOn() && flashcard) {        
                    const isFert = review.kind === "fert";        
                    /* 答题浇水：答对立刻 water +1（每天最多 3 次）；填空题：答对攒 1 次施肥次数（每天最多 3 次）。        
                       两条路答错都只 touch 停枯、不占名额。 */        
                    const r = (isFert        
                        ? flashcard.quizFert(card.id, right)        
                        : flashcard.quizWater(card.id, right, {quiet: true})) || {};        
                    const prog = growth.progressOf(r.card && r.card.grow, today());        
                    review.result = {        
                        effective: !!r.counted,        
                        counted: !!r.counted,        
                        card: r.card,        
                        reason: r.reason || (right ? "ok" : "wrong"),        
                        effects: {        
                            rating,        
                            kind: review.kind,        
                            grow: !isFert,        
                            leveled: !!r.leveled,        
                            waterNeed: prog.waterNeed,        
                            fertNeed: prog.fertNeed,        
                            fertLeft: prog.fertLeft,        
                        },        
                    };        
                    review.picked = rating;        
                    render();        
                    if (mode === "review" && right && !isFert) {        
                        playFx("water", null, {grow: true});        
                    }        
                    return;        
                }        
                /* legacy：保留原来的自出题复习，srs 那一套照旧。 */        
                const out = srs.applyReview(card, rating, today());        
                if (out.effective) {        
                    store.data.cards[card.id] = out.card;        
                    store.data.ledger = store.data.ledger || {water: 0, fert: 0, fruits: []};        
                    const key = review.kind === "fert" ? "fert" : "water";        
                    store.data.ledger[key] = (store.data.ledger[key] | 0) + 1;        
                    try {        
                        await store.save();        
                    } catch (e) {        
                        showMessage("保存失败：" + e.message, 6000, "error");        
                    }        
                }        
                review.result = out;        
                review.picked = rating;        
                render();        
                if (mode === "review") {        
                    playFx(review && review.kind, out);        
                }        
            };        
                
            const renderReview = () => {        
                const card = cardById(review.cardId);        
                if (!card) {        
                    review = null;        
                    mode = "stand";        
                    renderStand();        
                    return;        
                }        
                /* 树上不显示词形；回忆题翻面前也不显示 —— 面板上的词形一律不画 */        
                drawTree(card);        
                
                const q = review.quiz;        
                infoEl.replaceChildren();        
                infoEl.hidden = false;        
                
                const isFert = review.kind === "fert";        
                const box = h("div", "wf-quiz");        
                box.appendChild(h("div", "wf-quiz-title", (isFert ? "攒施肥次数 · " : "浇水 · ") + q.type));        
                box.appendChild(h("div", "wf-quiz-note", fcOn()        
                    ? (isFert        
                        ? "答对填空题攒 1 次施肥次数，每棵树每天最多 " + growth.QUIZ_FERT_MAX        
                          + " 次；答错不攒、也不占名额。攒够后点「施肥」给这棵树用。"        
                        : "答对立刻给这棵树浇水，每天最多浇对 3 次；答错不浇、也不占名额。")        
                    : "答对才让树变化。"));        
                
                if (review.result) {        
                    const out = review.result;        
                    const eff = out.effects;        
                    box.appendChild(h("div", "wf-quiz-prompt", isFert ? q.prompt : (q.type === "认识" ? q.word : q.prompt)));        
                    if (isFert) {        
                        box.appendChild(h("div", "wf-quiz-answer", "填：" + q.answer + " → " + q.word));        
                    } else if (q.type === "认识") {        
                        box.appendChild(h("div", "wf-quiz-answer", "释义：" + q.answer));        
                    } else {        
                        box.appendChild(h("div", "wf-quiz-answer", "词形：" + q.word + (q.ipa ? "  " + q.ipa : "")));        
                    }        
                    const right = review.picked >= srs.RATE.HAZY;        
                    box.appendChild(h("div", "wf-quiz-result" + (right ? " wf-quiz-result--ok" : " wf-quiz-result--bad"),        
                        resultText(out, isFert)));        
                    const actions = h("div", "wf-actions");        
                    const again = h("button", "wf-btn wf-btn--primary", "看看这棵树");        
                    again.type = "button";        
                    again.addEventListener("click", () => {        
                        const id = review.cardId;        
                        review = null;        
                        mode = "detail";        
                        detailCard = cardById(id);        
                        render();        
                    });        
                    actions.appendChild(again);        
                    const toStand = h("button", "wf-btn", "返回林分");        
                    toStand.type = "button";        
                    toStand.addEventListener("click", () => {        
                        review = null;        
                        mode = "stand";        
                        detailCard = null;        
                        render();        
                    });        
                    actions.appendChild(toStand);        
                    box.appendChild(actions);        
                    infoEl.appendChild(box);        
                    return;        
                }        
                
                if (isFert) {        
                    /* 填空：词形挖掉一段，填回去。提示给词性与释义，音标作为辅助。 */        
                    box.appendChild(h("div", "wf-quiz-word wf-quiz-mask", q.prompt));        
                    if (q.pos) {        
                        box.appendChild(h("div", "wf-quiz-sub", q.pos));        
                    }        
                    if (q.hint) {        
                        const hint = q.hint.length > 90 ? q.hint.slice(0, 89) + "…" : q.hint;        
                        box.appendChild(h("div", "wf-quiz-sub", hint));        
                    }        
                    if (q.ipa) {        
                        box.appendChild(h("div", "wf-quiz-sub", q.ipa));        
                    }        
                    const input = h("input", "wf-fill-input");        
                    input.type = "text";        
                    input.placeholder = "填入挖掉的 " + q.blanks + " 个字母";        
                    input.autocomplete = "off";        
                    input.spellcheck = false;        
                    input.value = review.input || "";        
                    input.addEventListener("input", () => {        
                        review.input = input.value;        
                    });        
                    const go = () => {        
                        const inputEl = box.querySelector(".wf-fill-input");        
                        const val = inputEl ? inputEl.value : (review.input || "");        
                        const right = srs.checkFill(q, val);        
                        submitReview(right ? srs.RATE.GOOD : srs.RATE.LOST);        
                    };        
                    input.addEventListener("keydown", (e) => {        
                        if (e.key === "Enter") {        
                            go();        
                        }        
                    });        
                    box.appendChild(input);        
                    const bar = h("div", "wf-actions");        
                    const ok = h("button", "wf-btn wf-btn--primary", "提交");        
                    ok.type = "button";        
                    ok.addEventListener("click", go);        
                    bar.appendChild(ok);        
                    box.appendChild(bar);        
                } else if (q.type === "认识") {        
                    box.appendChild(h("div", "wf-quiz-word", q.word));        
                    if (q.pos) {        
                        box.appendChild(h("div", "wf-quiz-sub", q.pos));        
                    }        
                    const list = h("div", "wf-quiz-options");        
                    q.options.forEach((opt) => {        
                        const b = h("button", "wf-quiz-opt", opt.text);        
                        b.type = "button";        
                        b.addEventListener("click", () => submitReview(opt.correct ? srs.RATE.GOOD : srs.RATE.LOST));        
                        list.appendChild(b);        
                    });        
                    box.appendChild(list);        
                } else {        
                    box.appendChild(h("div", "wf-quiz-prompt", q.prompt));        
                    if (q.pos) {        
                        box.appendChild(h("div", "wf-quiz-sub", q.pos));        
                    }        
                    if (!review.revealed) {        
                        const flip = h("button", "wf-btn wf-btn--primary", "翻面");        
                        flip.type = "button";        
                        flip.addEventListener("click", () => {        
                            review.revealed = true;        
                            render();        
                        });        
                        const bar = h("div", "wf-actions");        
                        bar.appendChild(flip);        
                        box.appendChild(bar);        
                    } else {        
                        box.appendChild(h("div", "wf-quiz-word", q.word));        
                        if (q.ipa) {        
                            box.appendChild(h("div", "wf-quiz-sub", q.ipa));        
                        }        
                        const bar = h("div", "wf-actions");        
                        [[srs.RATE.GOOD, "记得"], [srs.RATE.HAZY, "模糊"], [srs.RATE.LOST, "忘了"]].forEach(([rate, label]) => {        
                            const b = h("button", "wf-btn", label);        
                            b.type = "button";        
                            b.addEventListener("click", () => submitReview(rate));        
                            bar.appendChild(b);        
                        });        
                        box.appendChild(bar);        
                    }        
                }        
                
                const quit = h("div", "wf-actions");        
                const cancel = h("button", "wf-btn", isFert ? "不填了" : "不浇了");        
                cancel.type = "button";        
                cancel.addEventListener("click", () => {        
                    const id = review.cardId;        
                    review = null;        
                    mode = "detail";        
                    detailCard = cardById(id);        
                    render();        
                });        
                quit.appendChild(cancel);        
                box.appendChild(quit);        
                
                infoEl.appendChild(box);        
            };        
                
            /** 结算结果的人话。闪卡模式讲双轨进度，legacy 讲阶段 / 叶量。 */        
            const resultText = (out, isFert) => {        
                if (fcOn()) {        
                    const e = out.effects || {};        
                    if (e.leveled) {        
                        return "浇水与施肥都攒够了 —— 这棵树长成了「" + (out.card ? out.card.stage : "下一阶段") + "」！";        
                    }        
                    if (isFert) {        
                        if (out.reason === "today") {        
                            return "今天这棵树已经攒满 " + growth.QUIZ_FERT_MAX        
                                + " 次施肥次数了，明天再来 —— 已攒的施肥次数还可以继续用。";        
                        }        
                        if (out.reason === "mature") {        
                            return "这棵树已经成材，不需要再攒施肥次数了。";        
                        }        
                        if (!out.counted) {        
                            return "这次没填对，不攒施肥次数、也不占今天的 "        
                                + growth.QUIZ_FERT_MAX + " 次名额 —— 再想想。";        
                        }        
                        return "答对了 —— 攒了 1 次施肥次数（今日还可 " + e.fertLeft        
                            + " 次），点「施肥」给这棵树用。";        
                    }        
                    if (!out.counted) {        
                        return out.reason === "water-full"        
                            ? "这棵树的水已经浇满啦，不消耗浇水次数 —— 点「施肥」才能长成下一阶段。"        
                            : (out.reason === "today"        
                                ? "今天的答题浇水已经浇满 3 次了，明天再来 —— 还可以用闪卡攒的次数继续浇。"        
                                : "这次没答对，不浇水、也不占今天的 3 次名额 —— 再想想。");        
                    }        
                    return "答对了 —— 浇水 +1，攒够水就能解锁施肥。";        
                }        
                if (!out.effective) {        
                    return out.reason === "today"        
                        ? (isFert ? "今天已经施过肥了" : "今天已经浇过这棵树了")        
                            + " —— 再练不会让它长高（同日重复复习不改变调度）。"        
                        : "还没到复习的时候 —— 提前复习不会缩短间隔，树不变。";        
                }        
                const e = out.effects;        
                if (e.rating < srs.RATE.HAZY) {        
                    return "没记住 —— 掉了几片叶（" + e.leafFrom + " → " + e.leafTo + "），明天再来。";        
                }        
                if (e.direction === "up") {        
                    return "答对了 —— 这棵树长了一点（" + e.stageFrom + " → " + e.stageTo        
                        + "，叶量 " + e.leafFrom + " → " + e.leafTo + "）。";        
                }        
                return "答对了 —— 记下了，间隔拉长后下次再浇（阶段 " + e.stageFrom + "，叶量 " + e.leafFrom + "）。";        
            };        
                
            /* ---------- 总渲染 ---------- */        
                
            const render = () => {        
                if (!root) {        
                    return;        
                }        
                renderStatus();        
                const isPreview = mode === "preview" && pending;        
                const quietFoot = mode === "detail" || mode === "review";        
                const hideFoot = !!isPreview || quietFoot;        
                previewEl.hidden = !isPreview;        
                stage.hidden = !!isPreview;        
                footEl.hidden = hideFoot;        
                /* 详情/复习态页脚直接脱离布局（display:none），不再用 visibility 占位 ——        
                   占位会在信息卡下方留一截看不见的空白。页脚内部 DOM（分页/指标/筛选）保持不动，        
                   返回林分前这里已同步把 hidden 置回 false，stageHeight() 读到的 footEl.offsetHeight        
                   与进详情前完全一致，分页高度不会变。wf-detail 类让信息卡撑满剩余高度。 */        
                if (hideFoot) {        
                    root.classList.add("wf-detail");        
                } else {        
                    root.classList.remove("wf-detail");        
                }        
                if (isPreview) {        
                    infoEl.hidden = true;        
                    renderPreview();        
                    return;        
                }        
                if (mode === "review" && review) {        
                    renderReview();        
                    return;        
                }        
                if (mode === "detail" && detailCard) {        
                    renderDetail();        
                } else {        
                    mode = "stand";        
                    renderStand();        
                }        
            };        
                
            /* ---------- 扫描预览 → 确认种下 ---------- */        
                
            /**        
             * 扫一遍园目录，把解析结果停在 pending 里给用户看。        
             * 这一步**不写 store** —— 预览页上点「确认种下」才写。        
             */        
            const scan = async () => {        
                const g = store.data.garden;        
                if (!g) {        
                    showMessage("先选择园目录", 3000, "error");        
                    return;        
                }        
                if (scanning) {        
                    return;        
                }        
                scanning = true;        
                renderStatus();        
                try {        
                    const result = await scanGarden(g.notebook, g.path);        
                    pending = {        
                        garden: g,        
                        result,        
                        merged: mergeCards(store.data.cards, result.cards),        
                        at: Date.now(),        
                    };        
                    newHint = null;        
                    mode = "preview";        
                    detailCard = null;        
                    review = null;        
                } catch (e) {        
                    console.error("[word-forest] 扫描失败：", e);        
                    showMessage("扫描失败：" + e.message, 6000, "error");        
                } finally {        
                    scanning = false;        
                }        
                render();        
            };        
                
            /** 用户点头：把预览里的结果写进插件状态并落盘。 */        
            const confirmPlant = async () => {        
                if (!pending) {        
                    return;        
                }        
                const {garden, result, merged} = pending;        
                const n = Object.keys(merged.cards).length;        
                store.data.cards = merged.cards;        
                store.data.garden = Object.assign({}, garden, {        
                    plantedAt: new Date().toISOString(),        
                    plantedCount: n,        
                    lastStats: result.stats,        
                });        
                try {        
                    await store.save();        
                } catch (e) {        
                    showMessage("保存失败：" + e.message, 6000, "error");        
                    return;        
                }        
                pending = null;        
                newHint = null;        
                review = null;        
                mode = "stand";        
                page = 1;        
                detailCard = null;        
                render();        
                showMessage("新种下 " + merged.added.length + " 棵（园内共 " + n + " 棵"        
                    + " · 形态有变 " + merged.updated.length + " · 园里已删（树已移除）" + merged.removed.length + "）", 5000, "info");        
                
                /* 接入闪卡是必选项：种下后立刻把新词卡做成思源闪卡，不等用户点按钮。 */        
                if (flashcard && merged.added.length) {        
                    flashcard.ensureBound().catch((e) => {        
                        showMessage("自动制卡失败：" + e.message + "（下次启动会自动重试，点「复习这张卡」也会补制）", 6000, "error");        
                    });        
                }        
            };        
                
            const cancelPreview = () => {        
                pending = null;        
                newHint = null;        
                review = null;        
                mode = "stand";        
                render();        
            };        
                
            /**        
             * 监听到新增 / 修改 / 删除：        
             *   · 删除是确定信号（watch 已按已种下的 ID 过滤）→ 立刻删树并落盘，不等确认；        
             *   · 新增 / 修改 → 后台重扫，真有形态变化才停在 pending 里提示确认。        
             */        
            const onGardenChange = async (events) => {        
                if (!root || !events || !events.length) {        
                    return;        
                }        
                
                /* 1) 删除：词卡没了，树也没了。不依赖重扫、不弹确认，直接删并保存。 */        
                const deleteIds = new Set();        
                events.forEach((e) => {        
                    if (!e || e.kind !== "delete") {        
                        return;        
                    }        
                    (e.ids || (e.id ? [e.id] : [])).forEach((id) => deleteIds.add(String(id)));        
                });        
                const gone = [];        
                deleteIds.forEach((id) => {        
                    if (store.data.cards[id]) {        
                        delete store.data.cards[id];        
                        gone.push(id);        
                    }        
                });        
                if (gone.length) {        
                    let saved = true;        
                    try {        
                        await store.save();        
                    } catch (e) {        
                        saved = false;        
                        showMessage("保存失败：" + e.message, 6000, "error");        
                    }        
                    /* 预览 / 详情 / 复习里还留着被删的树，一并清掉，免得确认时复活或点开空卡。 */        
                    if (pending && pending.merged && pending.merged.cards) {        
                        gone.forEach((id) => {        
                            delete pending.merged.cards[id];        
                        });        
                    }        
                    if (detailCard && deleteIds.has(detailCard.id)) {        
                        detailCard = null;        
                        mode = "stand";        
                    }        
                    if (review && deleteIds.has(review.cardId)) {        
                        review = null;        
                        mode = "stand";        
                    }        
                    render();        
                    if (saved) {        
                        showMessage("词林：" + gone.length + " 张词卡已删除，对应的树一并移除", 4000, "info");        
                    }        
                }        
                
                /* 2) 新增 / 修改：照旧后台重扫 → 预览 → 点「确认种下」才写 store。 */        
                const g = store.data.garden;        
                /* 已有待确认结果（可能是用户自己扫出来的）就不覆盖；正在看预览更不打扰。 */        
                if (!g || autoScanning || pending || mode === "preview") {        
                    return;        
                }        
                const rest = events.filter((e) => e && e.kind !== "delete");        
                if (!rest.length) {        
                    return;        
                }        
                autoScanning = true;        
                try {        
                    const result = await scanGarden(g.notebook, g.path);        
                    const merged = mergeCards(store.data.cards, result.cards);        
                    const ids = new Set();        
                    rest.forEach((e) => {        
                        (e.ids || (e.id ? [e.id] : [])).forEach((id) => ids.add(String(id)));        
                    });        
                    const hasCreate = rest.some((e) => e && e.kind === "create");        
                    /* 首次扫描时 merged.added 是整片园 —— 提示里只报这次事件新建的那几张。 */        
                    const added = ids.size ? merged.added.filter((id) => ids.has(id)) : merged.added;        
                    const changed = added.concat(merged.updated);        
                    if (!changed.length) {        
                        return;     // 分组 / 空文档，或只是没改到形态        
                    }        
                    const onlyNew = hasCreate && !merged.updated.length && changed.length === added.length;        
                    pending = {garden: g, result, merged, at: Date.now()};        
                    newHint = {        
                        count: changed.length,        
                        words: changed.map((id) => merged.cards[id] && merged.cards[id].word).filter(Boolean),        
                        label: onlyNew ? "新单词" : "词卡变化",        
                        unit: onlyNew ? "棵" : "处",        
                    };        
                    renderStatus();        
                    showMessage("词林：发现 " + changed.length + (onlyNew ? " 棵新树" : " 处词卡变化")        
                        + "，点侧栏提示查看并种下", 6000, "info");        
                } catch (e) {        
                    console.error("[word-forest] 词卡变化后台重扫失败：", e);        
                } finally {        
                    autoScanning = false;        
                }        
            };        
                
            const renderPreview = () => {        
                const {garden, result, merged} = pending;        
                const stats = result.stats || {};        
                /* 预览与按钮都只算「待种下」的新卡，已种下的树不重复计入。        
                   诊断组（引用 / 漂移 / 缺栏）仍展示整园解析情况，那是解析器体检，不是种树清单。 */        
                const toPlant = merged.added.length;        
                const freshStats = pendingStats(result.cards, merged.added);        
                previewEl.replaceChildren();        
                previewEl.appendChild(h("div", "wf-preview-title", "扫描结果预览 · " + garden.name));        
                previewEl.appendChild(h("div", "wf-preview-note", "确认之前不会写入任何数据。"));        
                
                const gridOf = (rows) => {        
                    const grid = h("div", "wf-preview-grid");        
                    rows.forEach(([k, v]) => {        
                        const cell = h("div", "wf-preview-cell");        
                        cell.appendChild(h("span", "wf-preview-k", k));        
                        cell.appendChild(h("span", "wf-preview-v", String(v)));        
                        grid.appendChild(cell);        
                    });        
                    return grid;        
                };        
                
                const groups = previewGroups(stats);        
                /* 第一组换成「待种下」口径：只数这次要点确认才新增的卡。        
                   后面的诊断组（跳过 / 引用 / 漂移 / 缺栏）仍用全园 stats —— 那是解析器体检表。 */        
                groups[0] = {        
                    key: "cards",        
                    title: "待种下的新词卡",        
                    rows: [        
                        ["文档", freshStats.docs],        
                        ["词卡", freshStats.cards],        
                        ["单词", freshStats.words],        
                        ["短语", freshStats.phrases],        
                        ["专有名词", freshStats.properNouns],        
                    ],        
                    note: "只统计这次要点确认才新增的卡；已种下的 " + Object.keys(store.data.cards || {}).length + " 棵树不计入。",        
                };        
                groups.forEach((g) => {        
                    const box = h("div", "wf-preview-group");        
                    box.appendChild(h("div", "wf-preview-gtitle", g.title));        
                    box.appendChild(gridOf(g.rows));        
                    if (g.note) {        
                        box.appendChild(h("div", "wf-preview-note", g.note));        
                    }        
                    previewEl.appendChild(box);        
                });        
                
                /* 与已种下的卡合并的预演 —— 重扫不该丢复习进度 */        
                const have = Object.keys(store.data.cards || {}).length;        
                if (have) {        
                    const box = h("div", "wf-preview-group");        
                    box.appendChild(h("div", "wf-preview-gtitle", "与已种下的 " + have + " 棵合并"));        
                    box.appendChild(gridOf([        
                        ["新增", merged.added.length],        
                        ["形态有变", merged.updated.length],        
                        ["原样保留", merged.kept.length],        
                        ["园里已删（树将移除）", merged.removed.length],        
                    ]));        
                    box.appendChild(h("div", "wf-preview-note",        
                        "复习进度（阶段 / 叶量 / 逾期 / 已摘果）保留，只更新形态参数；园里删掉的文档，其树会一并移除。"));        
                    previewEl.appendChild(box);        
                }        
                
                /* 抽样只看这次要新种的卡 —— 已种下的树不该混进来。 */        
                const newCards = {};        
                merged.added.forEach((id) => {        
                    if (result.cards[id]) {        
                        newCards[id] = result.cards[id];        
                    }        
                });        
                const sample = sampleOf(newCards, 6);        
                if (sample.length) {        
                    const box = h("div", "wf-preview-group");        
                    box.appendChild(h("div", "wf-preview-gtitle", "新词抽样：看看认得对不对"));        
                    sample.forEach((s) => {        
                        const row = h("div", "wf-preview-sample");        
                        row.appendChild(h("span", "wf-preview-word", s.word));        
                        row.appendChild(h("span", "wf-preview-pos", s.pos));        
                        row.appendChild(h("span", "wf-preview-sense", [s.ipa, s.sense].filter(Boolean).join("  ")));        
                        box.appendChild(row);        
                    });        
                    previewEl.appendChild(box);        
                }        
                
                const actions = h("div", "wf-actions");        
                /* 主数字只报未播种的新卡。没有新卡但形态有变 / 有删卡时仍要能确认（否则变更落不了盘），        
                   这时文案写明「只更新 / 移除、不新种」，按钮文案仍以「确认种下 0 棵」开头保持可预期。 */        
                const changes = merged.updated.length + merged.removed.length;        
                let okLabel;        
                if (toPlant > 0) {        
                    okLabel = "确认种下 " + toPlant + " 棵";        
                } else if (changes > 0) {        
                    okLabel = "确认种下 0 棵（只更新 / 移除 " + changes + " 处）";        
                } else {        
                    okLabel = "没有新词可种";        
                }        
                const ok = h("button", "wf-btn wf-btn--primary", okLabel);        
                ok.type = "button";        
                ok.disabled = toPlant <= 0 && changes <= 0;        
                ok.addEventListener("click", confirmPlant);        
                const cancel = h("button", "wf-btn", "取消");        
                cancel.type = "button";        
                cancel.addEventListener("click", cancelPreview);        
                actions.appendChild(ok);        
                actions.appendChild(cancel);        
                previewEl.appendChild(actions);        
            };        
                
            /* ---------- 选园目录 ---------- */        
                
            const openPicker = async () => {        
                let notebooks = [];        
                try {        
                    const d = await api.lsNotebooks();        
                    notebooks = ((d && d.notebooks) || []).filter((n) => !n.closed);        
                } catch (e) {        
                    showMessage("读取笔记本失败：" + e.message, 6000, "error");        
                    return;        
                }        
                if (!notebooks.length) {        
                    showMessage("没有可用的笔记本", 4000, "error");        
                    return;        
                }        
                
                const dialog = new Dialog({        
                    title: "选择园目录（词卡所在的目录）",        
                    content: '<div class="wf-picker" data-role="picker"></div>',        
                    width: "560px",        
                    height: "480px",        
                });        
                const box = dialog.element.querySelector('[data-role="picker"]');        
                const side = h("div", "wf-picker-side");        
                const main = h("div", "wf-picker-main");        
                box.appendChild(side);        
                box.appendChild(main);        
                
                let notebook = notebooks[0];        
                let path = "/";        
                let trail = [];        
                
                const choose = async () => {        
                    const name = trail.length ? trail[trail.length - 1].name : notebook.name;        
                    store.data.garden = {        
                        notebook: notebook.id,        
                        notebookName: notebook.name,        
                        path,        
                        name,        
                    };        
                    try {        
                        await store.save();        
                    } catch (e) {        
                        showMessage("保存失败：" + e.message, 6000, "error");        
                        return;        
                    }        
                    dialog.destroy();        
                    pending = null;        
                    newHint = null;        
                    page = 1;        
                    mode = "stand";        
                    render();        
                    showMessage("已选园目录：" + name + " —— 点「扫描预览」看解析结果，确认后种下", 4000, "info");        
                };        
                
                const drawMain = async () => {        
                    main.replaceChildren();        
                    main.appendChild(h("div", "wf-picker-path",        
                        notebook.name + (trail.length ? " / " + trail.map((t) => t.name).join(" / ") : "")));        
                    const bar = h("div", "wf-actions");        
                    const here = h("button", "wf-btn wf-btn--primary", "就选这里");        
                    here.type = "button";        
                    here.addEventListener("click", choose);        
                    bar.appendChild(here);        
                    if (trail.length) {        
                        const up = h("button", "wf-btn", "上一级");        
                        up.type = "button";        
                        up.addEventListener("click", () => {        
                            trail.pop();        
                            path = trail.length ? trail[trail.length - 1].path : "/";        
                            drawMain();        
                        });        
                        bar.appendChild(up);        
                    }        
                    main.appendChild(bar);        
                
                    const list = h("div", "wf-picker-list");        
                    main.appendChild(list);        
                    let docs = [];        
                    try {        
                        docs = await listDocs(notebook.id, path);        
                    } catch (e) {        
                        list.appendChild(h("div", "wf-empty", "读取文档失败：" + e.message));        
                        return;        
                    }        
                    const here2 = docs.filter((d) => d.depth === (trail.length ? trail.length : 0));        
                    if (!here2.length) {        
                        list.appendChild(h("div", "wf-empty", "这里没有文档"));        
                        return;        
                    }        
                    here2.forEach((d) => {        
                        const row = h("button", "wf-picker-row");        
                        row.type = "button";        
                        row.appendChild(h("span", "wf-picker-name", d.name));        
                        row.addEventListener("click", () => {        
                            trail.push({name: d.name, path: d.path});        
                            path = d.path;        
                            drawMain();        
                        });        
                        list.appendChild(row);        
                    });        
                };        
                
                const drawSide = () => {        
                    side.replaceChildren();        
                    side.appendChild(h("div", "wf-picker-title", "笔记本"));        
                    notebooks.forEach((n) => {        
                        const row = h("button", "wf-picker-row" + (n.id === notebook.id ? " wf-on" : ""));        
                        row.type = "button";        
                        row.appendChild(h("span", "wf-picker-name", n.name));        
                        row.addEventListener("click", () => {        
                            notebook = n;        
                            path = "/";        
                            trail = [];        
                            drawSide();        
                            drawMain();        
                        });        
                        side.appendChild(row);        
                    });        
                };        
                
                drawSide();        
                await drawMain();        
            };        
                
            /* ---------- 挂载 / 卸载 ---------- */        
                
            const mount = (element) => {        
                root = h("div", "wf-panel");        
                
                const head = h("div", "wf-head");        
                head.appendChild(h("div", "wf-title", "词林"));        
                const actions = h("div", "wf-actions");        
                const pick = h("button", "wf-btn", "选择园目录");        
                pick.type = "button";        
                pick.addEventListener("click", openPicker);        
                actions.appendChild(pick);        
                scanBtn = h("button", "wf-btn wf-btn--primary", "扫描预览");        
                scanBtn.type = "button";        
                scanBtn.addEventListener("click", scan);        
                actions.appendChild(scanBtn);        
                reviewAllBtn = h("button", "wf-btn", "复习全部闪卡");        
                reviewAllBtn.type = "button";        
                reviewAllBtn.addEventListener("click", reviewAllFlashcards);        
                actions.appendChild(reviewAllBtn);        
                head.appendChild(actions);        
                headEl = head;        
                root.appendChild(head);        
                
                statusEl = h("div", "wf-status");        
                root.appendChild(statusEl);        
                
                stage = h("div", "wf-stage");        
                canvas = h("div", "wf-canvas");        
                fxLayer = h("div", "wf-fx-layer");        
                hotLayer = h("div", "wf-hot-layer");        
                labelLayer = h("div", "wf-label-layer");        
                tip = h("div", "wf-tip");        
                tip.hidden = true;        
                stage.appendChild(canvas);        
                stage.appendChild(fxLayer);        
                stage.appendChild(hotLayer);        
                stage.appendChild(labelLayer);        
                stage.appendChild(tip);        
                root.appendChild(stage);        
                
                infoEl = h("div", "wf-info");        
                infoEl.hidden = true;        
                root.appendChild(infoEl);        
                
                previewEl = h("div", "wf-preview");        
                previewEl.hidden = true;        
                root.appendChild(previewEl);        
                
                footEl = h("div", "wf-foot");        
                careBarEl = h("div", "wf-care-bar");        
                pagerEl = h("div", "wf-pager");        
                metricsEl = h("div", "wf-metrics");        
                footEl.appendChild(careBarEl);        
                footEl.appendChild(pagerEl);        
                footEl.appendChild(metricsEl);        
                root.appendChild(footEl);        
                
                element.replaceChildren(root);        
                render();        
                
                /* 首帧：能读到高度就直接铺满；读不到就交给 ResizeObserver 在布局就绪那一刻补绘。        
                   两条路都走 ensureStandFits 的去重，不会重复渲染。 */        
                ensureStandFits();        
                if (typeof ResizeObserver !== "undefined") {        
                    /* 回调里不能同步重排：改 DOM 会让 ResizeObserver 在同一帧再次收到通知，        
                       浏览器报 "ResizeObserver loop completed with undelivered notifications"，        
                       在临界宽度下还可能来回抖。甩到下一帧再量、再画。 */        
                    ro = new ResizeObserver(() => {        
                        if (roRaf) {        
                            return;        
                        }        
                        roRaf = (typeof requestAnimationFrame === "function")        
                            ? requestAnimationFrame(() => {        
                                roRaf = 0;        
                                ensureStandFits();        
                            })        
                            : setTimeout(() => {        
                                roRaf = 0;        
                                ensureStandFits();        
                            }, 16);        
                    });        
                    ro.observe(root);        
                }        
                /* 昼夜切换不靠定时重排，只在「主题真的变了」的那一刻重画一次林分 */        
                if (typeof setInterval === "function") {        
                    nightTimer = setInterval(() => {        
                        if (root && mode === "stand" && currentTimeOfDay() !== lastTimeOfDay) {        
                            render();        
                        }        
                    }, 30000);        
                    if (nightTimer && typeof nightTimer.unref === "function") {        
                        nightTimer.unref();        
                    }        
                }        
                return root;        
            };        
                
            /**        
             * 面板高度一就绪就按真实高度重绘林分。        
             * mount 那一刻 root.clientHeight 常为 0（dock 还没量好），stageHeight() 退回 0，        
             * 求解器只能画自然高度的几行。这里等到布局稳定再绘一次，用户看到的「第一帧」        
             * 就是铺满整块面板的版本，而不是先薄薄几行再跳变。        
             */        
            const ensureStandFits = () => {        
                if (!root || mode !== "stand") {        
                    return;        
                }        
                const h = Math.round(root.offsetHeight || 0);        
                const w = gardenWidth();        
                const changed = h !== lastFittedH || !gardenSize || w !== gardenSize.width;        
                if (!h || !changed) {        
                    return;        
                }        
                lastFittedH = h;        
                /* 面板真的变了尺寸（首次就绪 / 用户拖 dock）：丢弃旧园区尺寸，下一次绘制重测。        
                   翻页与详情往返不会走到这里（h 没变），园区缓存保持不动。 */        
                gardenSize = null;        
                clearTimeout(resizeTimer);        
                render();        
            };        
                
            const resize = () => {        
                if (!root || mode !== "stand") {        
                    return;        
                }        
                /* dock 报尺寸变化时给浏览器一帧完成布局；但首次拿到高度要立刻铺满 */        
                clearTimeout(resizeTimer);        
                resizeTimer = setTimeout(ensureStandFits, 20);        
            };        
                
            const destroy = () => {        
                clearTimeout(resizeTimer);        
                if (nightTimer) {        
                    clearInterval(nightTimer);        
                    nightTimer = null;        
                }        
                if (roRaf) {        
                    clearTimeout(roRaf);        
                    if (typeof cancelAnimationFrame === "function") {        
                        cancelAnimationFrame(roRaf);        
                    }        
                    roRaf = 0;        
                }        
                if (ro) {        
                    ro.disconnect();        
                    ro = null;        
                }        
                lastFittedH = 0;        
                gardenSize = null;        
                pending = null;        
                review = null;        
                reviewAllBusy = false;        
                if (root && root.parentNode) {        
                    root.parentNode.removeChild(root);        
                }        
                root = null;        
            };        
                
            return {mount, render, resize, destroy, flashFx, onProjection, onGardenChange};        
        };        
                
        module.exports = {createPanel, DOC_ID_RE};
    };

    /* ==================== src/parser.js ==================== */
    __mods["parser.js"] = function (module, exports, require) {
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
    };

    /* ==================== src/pin.js ==================== */
    __mods["pin.js"] = function (module, exports, require) {
        /**        
         * 钉卡：把「这棵树对应的闪卡」顶到思源原生复习队列的第一位。        
         *        
         * 背景（用户 2026-12-16 定）：从单词树详情页去复习时，闪卡是随机抽到期卡的，        
         * 未必抽得到想学的那个词。思源留了两个口子：        
         *   · 插件 API `openTab({card: {type: "all", id: 卡包ID}})` 打开原生复习页签；        
         *   · 插件可重写 `Plugin.updateCards(cardsData)`，在渲染前改写这一轮队列        
         *     （app/src/card/openCard.ts、newCardTab.ts 每次渲染前都会调用）。        
         * 所以「第一张就是这棵树的卡」= 把目标卡放到 `cardsData.cards[0]`。        
         *        
         * 两种情况：        
         *   · 目标卡**已到期** → 只把它挪到队首，其余原样；评分照常写回闪卡（本来就是该复习的卡）。        
         *   · 目标卡**没到期** → 它不在到期队列里，只能注入队首；这次评分**不写回闪卡**        
         *     （由 sync.js 的自测拦截短路 `/api/riff/reviewRiffCard`），只影响词林自己。        
         *        
         * 纯函数：不碰网络 / DOM / 插件状态，Node 里能直接测。        
         */        
                
        /** 注入卡在评分按钮上显示的「下次间隔」文案（自测不改动闪卡调度，没有真实间隔）。 */        
        const SELF_TEST_DUE = "自测";        
                
        /** 钉卡有效期：点完按钮到页签渲染之间的窗口，过期作废（避免误钉到别的复习会话）。 */        
        const PIN_TTL_MS = 60000;        
                
        /** 毫秒时间戳：接受 RFC3339 字符串 / 数字，无效返回 0。 */        
        const msOf = (v) => {        
            if (typeof v === "number") {        
                return Number.isFinite(v) && v > 0 ? v : 0;        
            }        
            const t = Date.parse(String(v || ""));        
            return Number.isFinite(t) ? t : 0;        
        };        
                
        /**        
         * `/api/riff/getRiffCards` 返回的块 → 钉卡需要的卡片信息。        
         * 没有 `riffCardID` = 这块在这个卡包里没制卡，返回 null。        
         */        
        const deckCardOf = (block) => {        
            if (!block || typeof block !== "object" || !block.riffCardID) {        
                return null;        
            }        
            const rc = block.riffCard || {};        
            return {        
                blockID: block.id || "",        
                cardID: block.riffCardID,        
                state: Number(rc.state) || 0,        
                reps: Math.max(0, Number(rc.reps) || 0),        
                lapses: Math.max(0, Number(rc.lapses) || 0),        
                lastReview: msOf(rc.lastReview),        
                due: rc.due || "",        
            };        
        };        
                
        /** 在一页卡包结果里找某个块的卡。 */        
        const findDeckCard = (blocks, blockID) => {        
            const list = Array.isArray(blocks) ? blocks : [];        
            for (let i = 0; i < list.length; i++) {        
                const info = deckCardOf(list[i]);        
                if (info && info.blockID === blockID) {        
                    return info;        
                }        
            }        
            return null;        
        };        
                
        /**        
         * 注入用的卡片对象（思源前端 `ICard` 的形状）。        
         *        
         * `state` 一律填 0（新卡）：原生界面在 `state !== 0` 时会多一个「重置」菜单项，        
         * 那会真的调用 `/api/riff/resetRiffCards` 改动闪卡 —— 自测卡不该有这个入口。        
         * `nextDues` 必须给全 0..4：原生界面显示评分按钮时直接读 `nextDues[btnIndex - 1]`。        
         */        
        const buildPinCard = (deckID, info) => {        
            const nextDues = {};        
            for (let i = 0; i <= 4; i++) {        
                nextDues[i] = SELF_TEST_DUE;        
            }        
            return {        
                deckID,        
                cardID: info.cardID,        
                blockID: info.blockID,        
                nextDues,        
                lapses: info.lapses,        
                lastReview: info.lastReview,        
                reps: info.reps,        
                state: 0,        
            };        
        };        
                
        /**        
         * 把钉卡应用到这一轮队列上。**原地改** `cardsData` 并把它原样返回。        
         *        
         * @returns {{cardsData: object, mode: "none"|"reorder"|"inject", selfTest: boolean}}        
         *   mode=reorder 表示目标卡本来就在到期队列里（已到期）；mode=inject 表示没到期、注入了队首，        
         *   此时 selfTest=true，调用方必须拦下这次评分，不让它写回闪卡。        
         */        
        const applyPin = (cardsData, pin) => {        
            if (!cardsData || !Array.isArray(cardsData.cards) || !pin || !pin.cardID) {        
                return {cardsData, mode: "none", selfTest: false};        
            }        
            const cards = cardsData.cards;        
            const at = cards.findIndex((c) => c && (c.cardID === pin.cardID || (pin.blockID && c.blockID === pin.blockID)));        
            if (at === 0) {        
                return {cardsData, mode: "reorder", selfTest: false};        
            }        
            if (at > 0) {        
                const [card] = cards.splice(at, 1);        
                cards.unshift(card);        
                return {cardsData, mode: "reorder", selfTest: false};        
            }        
            if (!pin.card) {        
                return {cardsData, mode: "none", selfTest: false};        
            }        
            cards.unshift(pin.card);        
            /* 计数只影响这一轮界面上的「x / y」显示，不写回任何数据。 */        
            cardsData.unreviewedCount = (cardsData.unreviewedCount | 0) + 1;        
            cardsData.unreviewedNewCardCount = (cardsData.unreviewedNewCardCount | 0) + 1;        
            return {cardsData, mode: "inject", selfTest: true};        
        };        
                
        module.exports = {SELF_TEST_DUE, PIN_TTL_MS, deckCardOf, findDeckCard, buildPinCard, applyPin};
    };

    /* ==================== src/plant.js ==================== */
    __mods["plant.js"] = function (module, exports, require) {
        /**        
         * 种下：把一次扫描的结果并进插件状态。        
         *        
         * 纯函数模块 —— 不碰思源接口、不碰 DOM，Node 里能直接测。        
         * 面板只负责「扫描 → 预览 → 用户点头 → 调这里的 mergeCards() → 存盘」。        
         *        
         * 三条规矩：        
         *   · **预览不落盘**：扫描结果只停在面板的局部变量里，用户确认之前 store.data.cards 一个字节都不动。        
         *   · **重扫不丢记忆**：形态参数（词性 / 音节 / 词缀 / 语源 / 引用 …）一律用新解析的覆盖，        
         *     记忆状态（阶段 / 叶量 / 逾期 / 已摘果）保留旧值 —— 重新扫描不该把人刚复习出来的进度抹掉。        
         *   · **删卡即删树**：园里已经删掉的文档不再留在结果里，对应的树连同成长进度一起移除。        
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
         * @returns {{cards: Object, added: string[], updated: string[], kept: string[], removed: string[]}}        
         */        
        const mergeCards = (prev, scanned) => {        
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
                
            /* 删了词卡就删树：园里已无此文档，结果里不再带这棵树的成长进度。 */        
            const removed = Object.keys(old).filter((id) => !(id in fresh));        
                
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
    };

    /* ==================== src/srs.js ==================== */
    __mods["srs.js"] = function (module, exports, require) {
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
         * 阶段与叶量档位一一对应，共用同一套 S 阈值：
         * 发芽 zero / 幼苗 sparse / 小树 normal / 大树 dense / 成材 full。
         */
        const TIER_SPARSE = 3;
        const TIER_NORMAL = 7;
        const TIER_DENSE = 30;
        
        const stageOf = (x) => {
            const r = srsOf(x);
            if (!r.reps) {
                return "发芽";
            }
            if (r.s < TIER_SPARSE) {
                return "幼苗";
            }
            if (r.s < TIER_NORMAL) {
                return "小树";
            }
            if (r.s < TIER_DENSE) {
                return "大树";
            }
            return "成材";
        };
        
        const leafTierOf = (x) => {
            const r = srsOf(x);
            if (!r.reps) {
                return "zero";
            }
            if (r.s < TIER_SPARSE) {
                return "sparse";
            }
            if (r.s < TIER_NORMAL) {
                return "normal";
            }
            if (r.s < TIER_DENSE) {
                return "dense";
            }
            return "full";
        };
        
        /* ---------- 结算一次复习 ---------- */
        
        /** 阶段 / 叶量的先后顺序：用来判断一次复习让树「长了」还是「掉了」。 */
        const STAGE_ORDER = {发芽: 0, 幼苗: 1, 小树: 2, 大树: 3, 成材: 4};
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
    };

    /* ==================== src/stand.js ==================== */
    __mods["stand.js"] = function (module, exports, require) {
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
    };

    /* ==================== src/store.js ==================== */
    __mods["store.js"] = function (module, exports, require) {
        /**        
         * 插件自己的状态。        
         *        
         * 存在思源给插件的数据目录里（plugin.loadData / saveData），**不写用户的笔记**。        
         * 方案 §15：插件对笔记只读不写；游戏层的状态（哪棵树的 S / R、摘了哪些果、        
         * 经营统计）都属于插件自己。        
         *        
         * 约定：        
         *   · 记忆状态与调度相关的字段以后只由复习流程改，游戏层只读（原则 4：外观与调度解耦）；        
         *   · 每次 save 都是整份覆盖，所以改完记得调 save()；        
         *   · 数据结构升级走 version 字段，读到旧版本就按默认值补齐，不做破坏性迁移。        
         */        
        const STORAGE_NAME = "word-forest";        
                
        /** 当前数据结构的版本号。改字段含义时 +1，并在 migrate() 里补迁移。 */        
        const DATA_VERSION = 5;        
                
        const {newSrs} = require("./srs.js");        
        const {newFc} = require("./flashcard.js");        
        const {newGrow} = require("./growth.js");        
                
        const defaults = () => ({        
            version: DATA_VERSION,        
            /** 园：用户选的目录 {notebook, path, name}；null 表示还没选 */        
            garden: null,        
            /** 词卡：文档 ID → Card（形态参数 + 记忆状态）。解析器就绪后由导入流程写入 */        
            cards: {},        
            /** 经营统计：按有效动作跨词累计，浇几次记几次，账本不做按天去重 */        
            ledger: {water: 0, fert: 0, fruits: [], lastLedgerDay: {}},        
            /**        
             * 闪卡联动设置。接入闪卡是**必选项**：确认种下后自动制卡，默认就是 flashcard 模式。        
             * mode=legacy 只作为「制卡还没成功」的临时过渡态保留，不再是用户可选项。        
             * 详见《词林-闪卡成长方案》。        
             */        
            flashcard: {        
                mode: "flashcard",        
                deckID: "",        
                deckName: "词林",        
                boundIds: [],        
                lastSyncDay: "",        
            },        
            /** 视图设置（只影响外观） */        
            settings: {width: 0, autoPage: true, pageSize: 0, aerial: true, aerialK: 1, lod: true, mycelium: true},        
        });        
                
        /** 旧数据补齐到当前结构：只补缺，不改已有的值。 */        
        const migrate = (saved) => {        
            const base = defaults();        
            if (!saved || typeof saved !== "object") {        
                return base;        
            }        
            const out = Object.assign({}, base, saved);        
            out.version = DATA_VERSION;        
            out.ledger = Object.assign({}, base.ledger, saved.ledger || {});        
            if (!out.ledger.lastLedgerDay || typeof out.ledger.lastLedgerDay !== "object") {        
                out.ledger.lastLedgerDay = {};        
            }        
            out.flashcard = Object.assign({}, base.flashcard, saved.flashcard || {});        
            if (!Array.isArray(out.flashcard.boundIds)) {        
                out.flashcard.boundIds = [];        
            }        
            /* 接入闪卡是必选项：老数据一律升到 flashcard 模式，制卡由加载流程补齐。        
               legacy 只可能在「还没有卡 / 制卡失败」时短暂存在，不作为可选状态保留。 */        
            out.flashcard.mode = "flashcard";        
            out.settings = Object.assign({}, base.settings, saved.settings || {});        
            if (!out.cards || typeof out.cards !== "object") {        
                out.cards = {};        
            }        
            /* v1 → v2：补空复习记录；v2 → v3：补闪卡投影；v3 → v4：补双轨成长字段；        
               v4 → v5：攒次数 / 浇水从「同日只一次」改为「当日计数」（只作展示，次数无上限）。        
               迁移按 newGrow() 的字段列表补缺，后续新增字段（fertBank / quizDay / quizToday / fertEarnDay / fertEarnToday）        
               也自动补上，无需再升版本。只补缺，不动已有值 —— 老用户的进度一个字节都不能丢。 */        
            const d = new Date();        
            const localToday = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");        
            Object.keys(out.cards).forEach((id) => {        
                const c = out.cards[id];        
                if (c && typeof c === "object") {        
                    if (!c.srs) {        
                        c.srs = newSrs();        
                    }        
                    if (!c.fc || typeof c.fc !== "object") {        
                        c.fc = newFc();        
                    }        
                    if (!c.grow || typeof c.grow !== "object") {        
                        c.grow = newGrow();        
                    } else {        
                        /* 给已有的 grow 补新增字段（浇水/施肥次数、答题计数、掌握度需水量、每日计数），只补缺不覆盖。 */        
                        const hadBankDay = c.grow.bankDay !== undefined;        
                        const fresh = newGrow();        
                        Object.keys(fresh).forEach((k) => {        
                            if (c.grow[k] === undefined) {        
                                c.grow[k] = fresh[k];        
                            }        
                        });        
                        /* 旧字段 lastBankDay 是「同日只攒一次」的日期戳：若今天已攒过，        
                           就按已用 1 次额度迁移，免得重载插件后当天凭空多攒一次。 */        
                        if (!hadBankDay && c.grow.lastBankDay === localToday) {        
                            c.grow.bankDay = localToday;        
                            c.grow.bankToday = 1;        
                        }        
                    }        
                }        
            });        
            if (!out.garden || typeof out.garden !== "object") {        
                out.garden = null;        
            }        
            return out;        
        };        
                
        /**        
         * @param plugin 思源 Plugin 实例（用它的 loadData / saveData）        
         */        
        const createStore = (plugin) => {        
            let data = defaults();        
            return {        
                get data() {        
                    return data;        
                },        
                /** 读入并迁移；失败时退回默认值（首次运行、或者数据文件损坏）。 */        
                load: async () => {        
                    let saved = null;        
                    try {        
                        saved = await plugin.loadData(STORAGE_NAME);        
                    } catch (e) {        
                        console.error("[word-forest] 读取插件数据失败，改用默认值：", e);        
                    }        
                    data = migrate(saved);        
                    return data;        
                },        
                save: async () => {        
                    try {        
                        await plugin.saveData(STORAGE_NAME, data);        
                    } catch (e) {        
                        console.error("[word-forest] 保存插件数据失败：", e);        
                        throw e;        
                    }        
                },        
                /** 仅用于测试：直接替换整份数据。 */        
                replace: (next) => {        
                    data = migrate(next);        
                    return data;        
                },        
            };        
        };        
                
        module.exports = {createStore, defaults, migrate, STORAGE_NAME, DATA_VERSION};
    };

    /* ==================== src/sync.js ==================== */
    __mods["sync.js"] = function (module, exports, require) {
        /**        
         * 联动桥接层：把「思源闪卡」「词林面板 / 插件状态」接起来。        
         *        
         * 双轨成长（用户 2026-12-17 定，2026-12-30 拆分施肥次数来源）：        
         *   · **任何一次闪卡评分** → growth.bankWater 攒一次浇水次数（不播动画、不直接长树），        
         *     并按掌握度调整本阶段浇水门槛：easy −1 / good 0 / hard +1 / again +2；        
         *     掌握差要浇更多次水 → 得回闪卡多复习几次才攒得够次数（不扣已有进度，重试不是惩罚）；        
         *     浇水次数没有上限：同日想攒几次攒几次、库存不封顶；**强化复习不再送施肥次数**；        
         *   · **浇水两条路**：答题浇水 = 词林内置出题答对 → growth.quizWater 立刻 water +1（每天最多 3 次）；        
         *     次数浇水 = 用户点按钮 → growth.useWater 消耗一次 bank（无上限）；两条都播洒水壶动画；        
         *   · **攒施肥次数** = 词林内置单词填空题答对 → growth.quizFert 攒一次 fertBank        
         *     （每棵树每天最多 3 次，库存无上限，不播动画）；        
         *   · **施肥** = 用户点按钮 → growth.applyFert 消耗一次 fertBank（浇水满有效门槛才解锁，无上限）；        
         *   · 树的阶段 / 叶量只由 growth 的双轨进度决定，闪卡快照只作展示与对账。        
         *        
         * 三件事：        
         *   1. 自动制卡：确认种下 / 加载时把未绑定的词卡批量做成闪卡；        
         *   2. 冷对账：按「词林」卡包全量拉快照刷新 fc 展示数据、按 grow 重算枯萎；        
         *   3. 热联动：3.8.x 的 click-flashcard-action / 3.9.0 的 flashcard-review-rating-submitted，        
         *      攒浇水次数 / 调门槛；浇水与施肥由面板动作触发播动画。        
         *        
         * 快照一律走 `/api/riff/getRiffCards {id: 词林卡包ID}`：**不能**用 `getRiffCardsByBlockIDs`，        
         * 内核那个接口只读内置卡包，词林的卡不在里面（详见 deckBlocks 的注释）。        
         * 3.9.0 激活 V2 后该接口由兼容层代理，返回的 riffCardID 正是 V2 的 cardID。        
         *        
         * 依赖全部从外部注入，Node 里可以用假 api / 假 store 直接测。        
         */        
        const {        
            newFc, snapshotMap, project, eventRatingOf,        
        } = require("./flashcard.js");        
        const {growOf, applyToCard, bankWater, quizWater, quizFert, useWater, applyFert} = require("./growth.js");        
        const {findDeckCard, buildPinCard, PIN_TTL_MS} = require("./pin.js");        
                
        /** 思源文档 ID 的形状。示例词卡没有文档 ID，不能制卡。 */        
        const DOC_ID_RE = /^\d{14}-[a-z0-9]{7}$/;        
        /** 按卡包读卡时每页问多少张、最多翻多少页（词林几百张卡，一页就够，兜底防死循环）。 */        
        const DECK_PAGE_SIZE = 200;        
        const DECK_PAGE_MAX = 50;        
        /** 自测拦截只认这一个接口：评分写回闪卡调度。 */        
        const REVIEW_URL = "/api/riff/reviewRiffCard";        
                
        const createSync = (ctx) => {        
            const store = ctx.store;        
            const api = ctx.api;        
            const getPanel = ctx.getPanel;        
            const showMessage = ctx.showMessage || (() => {});        
            const today = ctx.today;        
                
            const day = () => {        
                const v = typeof today === "function" ? today() : today;        
                if (v) {        
                    return String(v);        
                }        
                const d = new Date();        
                return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");        
            };        
                
            const cfg = () => store.data.flashcard;        
            const isOn = () => !!(cfg() && cfg().mode === "flashcard");        
            const panel = () => {        
                const p = typeof getPanel === "function" ? getPanel() : getPanel;        
                return p || null;        
            };        
            const callPanel = (name, ...args) => {        
                const p = panel();        
                if (p && typeof p[name] === "function") {        
                    return p[name](...args);        
                }        
                return null;        
            };        
                
            /**        
             * 浇水 / 施肥的视觉收尾：先播动画，等落点（水渍 / 养分渗入）播完再重绘树，        
             * 让用户看到「先浇/施肥，再长成下一阶段」。drawTree 会 clearFx，所以不能在        
             * 动画期间重绘，否则动画立刻被抹掉；没有动画层时立即重绘，保证数据可见。        
             * @param {"water"|"fert"} action        
             * @param {() => void} [after] 重绘时一并执行的提示（如升级播报）        
             */        
            const careFx = (action, after) => {        
                const finish = () => {        
                    callPanel("onProjection");        
                    if (typeof after === "function") {        
                        after();        
                    }        
                };        
                const animated = action && callPanel("flashFx", action, {onDone: finish});        
                if (!animated) {        
                    finish();        
                }        
            };        
                
            /** 园里能制卡的词卡 ID（只认真实文档 ID，不认示例词）。 */        
            const cardIds = () => Object.keys(store.data.cards || {}).filter((id) => DOC_ID_RE.test(id));        
            /** 还没制卡的词卡 ID。 */        
            const unboundIds = () => {        
                const bound = Array.isArray(cfg().boundIds) ? cfg().boundIds : [];        
                return cardIds().filter((id) => !bound.includes(id));        
            };        
                
            /* ---------- 思源版本：3.9.0 闪卡 V2 ---------- */        
                
            /** 只在确认 V2 时缓存；没确认就每次再问一次（用户可能中途激活迁移）。 */        
            let v2 = false;        
                
            /**        
             * 是否已切到 3.9.0 的闪卡 V2 会话。        
             *        
             * 内核 `UseFlashcardV2Compatibility` 认为 Preparing / Active / LegacyDiverged        
             * 都走 V2 兼容层；3.8.x 没有 `/api/flashcard/getMigrationStatus`，调用失败即回退旧路径。        
             * V2 下：旧 riff 接口由兼容层代理、`updateCards` 钩子与 click-flashcard-action 都不再触发，        
             * 但 `openTab({card: {reviewMode: "reinforcement", cardIDs}})` 可以直接开「只学这一张」的会话。        
             */        
            const isV2 = async () => {        
                if (v2 || typeof api.getFlashcardMigrationStatus !== "function") {        
                    return v2;        
                }        
                try {        
                    const s = await api.getFlashcardMigrationStatus();        
                    /* 内核常量是首字母大写（kernel/flashcard/migration_lifecycle.go）：        
                       Legacy / Preparing / Active / LegacyDiverged。这里归一化后再比，        
                       免得大小写或下划线写法一变就整个判定失效。 */        
                    const state = String((s && s.state) || "").toLowerCase().replace(/[^a-z]/g, "");        
                    v2 = state === "active" || state === "preparing" || state === "legacydiverged";        
                } catch (e) {        
                    /* 3.8.x 没有这个接口，或内核还在启动：不缓存，下次再问一次。 */        
                }        
                return v2;        
            };        
                
            /* ---------- 读卡包：快照与钉卡的唯一数据源 ---------- */        
                
            /**        
             * 卡包 ID：校验配置里记的 ID 是否仍在内核卡包列表里，失效就按卡包名找回并自愈。        
             *        
             * 3.9.x 的「词林」卡包在闪卡 V2 下是旧卡包适配层；一旦在思源里重建卡包 / 重新制卡，        
             * 内核给的 deckID（review_sets.legacy_deck_id）会换掉，而插件配置里存的还是旧 ID。        
             * 若直接拿旧 ID 去读卡包，兼容层按 LegacyReviewSetID(旧 ID) 过滤会得到空列表，        
             * 随后补制卡又触发 `flashcard entity was not found`（内核 legacyReviewSet 找不到复习集）。        
             * 所以每次都拿 getRiffDecks 对一次账：列表非空且缓存 ID 不在其中 → 按名称更新缓存。        
             * 列表为空 / 接口失败 / 找不到同名卡包时保守保留原值，不误清配置。        
             */        
            const resolveDeckID = async () => {        
                const c = cfg();        
                if (!c) {        
                    return "";        
                }        
                let list = [];        
                try {        
                    const decks = await api.getRiffDecks();        
                    list = Array.isArray(decks) ? decks : [];        
                } catch (e) {        
                    return c.deckID || "";        
                }        
                if (c.deckID && (!list.length || list.some((d) => d && d.id === c.deckID))) {        
                    return c.deckID;        
                }        
                const found = list.find((d) => d && d.name === c.deckName);        
                if (found && found.id) {        
                    c.deckID = found.id;        
                    return found.id;        
                }        
                return c.deckID || "";        
            };        
                
            /**        
             * 给 3.9 闪卡 V2 下新建的卡包设「随机」排序。        
             *        
             * createRiffDeck 在 V2 下会同步建好对应的 reviewSet（legacyDeckID = deckID），        
             * 缺省排序是 priorityDue：对大量未复习的新卡会退化成按创建/字母顺序出卡，        
             * 词一多就很久轮不到 Z 开头的词。建包成功后立刻把它改成 random，        
             * 让每个安装词林的用户一建包就随机出卡，不必手动去闪卡管理里改。        
             *        
             * 已是 random 就不写；3.8.x 没 V2 接口、复习集还没出现或提交失败都只记日志，        
             * 绝不阻断制卡本身（排序只是体验，卡包能不能用更重要）。        
             */        
            const ensureRandomDeckOrder = async (deckID) => {        
                if (!deckID || typeof api.getFlashcardMigrationStatus !== "function"        
                    || typeof api.listFlashcardEntities !== "function"        
                    || typeof api.mutateFlashcardEntities !== "function") {        
                    return {ok: false, changed: false, reason: "unsupported"};        
                }        
                try {        
                    const st = await api.getFlashcardMigrationStatus();        
                    const state = String((st && st.state) || "").toLowerCase().replace(/[^a-z]/g, "");        
                    if (state !== "active") {        
                        return {ok: false, changed: false, reason: "inactive"};        
                    }        
                    let found = null;        
                    for (let offset = 0; !found; offset += 1000) {        
                        const data = await api.listFlashcardEntities("reviewSet", {offset, limit: 1000});        
                        const list = (data && data.entities) || [];        
                        found = list.find((e) => e && !e.deleted && e.payload        
                            && e.payload.legacyDeckID === deckID);        
                        if (found || list.length < 1000) {        
                            break;        
                        }        
                    }        
                    if (!found) {        
                        return {ok: false, changed: false, reason: "not-found"};        
                    }        
                    const payload = found.payload;        
                    if (payload.order && payload.order.mode === "random") {        
                        return {ok: true, changed: false, reason: "already-random"};        
                    }        
                    const op = "wf-random-order-" + Date.now() + "-" + Math.random().toString(36).slice(2);        
                    await api.mutateFlashcardEntities(op, [{        
                        entityType: "reviewSet",        
                        entityID: found.entityID,        
                        expectedRevisionID: found.revisionID,        
                        requireAbsent: false,        
                        updatedAt: Date.now(),        
                        payload: Object.assign({}, payload, {order: {mode: "random"}}),        
                    }]);        
                    return {ok: true, changed: true};        
                } catch (e) {        
                    console.warn("[word-forest] 设置卡包随机排序失败，不影响制卡：", e);        
                    return {ok: false, changed: false, reason: "error", error: e};        
                }        
            };        
                
            /**        
             * 读卡包里的卡（分页）。`stopAt` 命中就提前收工（单卡刷新 / 钉卡用）。        
             *        
             * 不能用 `/api/riff/getRiffCardsByBlockIDs`：内核那个接口只读**内置卡包**，        
             * 词林的卡在「词林」卡包里，用它永远取不到东西。        
             */        
            const deckBlocks = async (deckID, stopAt) => {        
                const out = [];        
                for (let page = 1; page <= DECK_PAGE_MAX; page++) {        
                    const data = await api.getRiffCards(deckID, page, DECK_PAGE_SIZE);        
                    const blocks = (data && data.blocks) || [];        
                    out.push.apply(out, blocks);        
                    if (stopAt && findDeckCard(blocks, stopAt)) {        
                        break;        
                    }        
                    const pageCount = Number(data && data.pageCount) || 1;        
                    if (page >= pageCount || !blocks.length) {        
                        break;        
                    }        
                }        
                return out;        
            };        
                
            /** 按卡包读快照 → {blockID: snapshot}。 */        
            const deckSnapshots = async (deckID, stopAt) => snapshotMap({blocks: await deckBlocks(deckID, stopAt)});        
                
            /**        
             * 拉快照刷新每张卡的 fc 展示数据（reps / lapses / due / lastReview / s）。        
             * **不再由 fc 驱动阶段** —— 阶段只看 grow；这里顺带按 grow 重算枯萎。        
             * 没有快照（含 riffCardID 为空）= 没制卡 / 卡被删了，fc 清空但不回退成长。        
             *        
             * 读卡包失败（网络 / 卡包被删）时整轮跳过、一个字都不改：        
             * 宁可展示数据旧一点，也不能把「读失败」误判成「卡没了」把 fc 全清空。        
             */        
            const syncIds = async (ids, now) => {        
                const t = typeof now === "number" ? now : Date.now();        
                const result = {applied: 0, missing: [], snapshots: {}};        
                if (!ids.length) {        
                    if (cfg()) {        
                        cfg().lastSyncDay = day();        
                    }        
                    return result;        
                }        
                let snaps = {};        
                try {        
                    const deckID = await resolveDeckID();        
                    if (deckID) {        
                        snaps = await deckSnapshots(deckID);        
                    }        
                } catch (e) {        
                    return {applied: 0, missing: [], snapshots: {}, skipped: true, error: e.message};        
                }        
                ids.forEach((id) => {        
                    const card = store.data.cards[id];        
                    if (!card) {        
                        return;        
                    }        
                    const snap = snaps[id] || null;        
                    if (snap) {        
                        result.snapshots[id] = snap;        
                    }        
                    const fc = project(snap, card.fc, t);        
                    /* 只换 fc，再按 grow 重算 stage / leafTier / overdue。 */        
                    const next = applyToCard(Object.assign({}, card, {fc}), card.grow, t);        
                    store.data.cards[id] = next;        
                    result.applied++;        
                    if (!snap) {        
                        result.missing.push(id);        
                    }        
                });        
                if (cfg()) {        
                    cfg().lastSyncDay = day();        
                }        
                return result;        
            };        
                
            /** 全量冷对账：事件会漏（面板关着、外部复习、枯萎随时间发生），必须能兜底。 */        
            const syncAll = async () => {        
                if (!isOn()) {        
                    return {skipped: true};        
                }        
                const ids = cardIds();        
                const result = ids.length ? await syncIds(ids) : {applied: 0, missing: [], snapshots: {}};        
                await store.save();        
                callPanel("onProjection");        
                return result;        
            };        
                
            /**        
             * 只刷一张卡的 fc 展示数据，返回卡本身；不落盘，由调用方决定。        
             * 读卡包失败时原样返回这张卡 —— 攒次数 / 调门槛不能因为读快照失败就不给。        
             */        
            const syncOne = async (id, now) => {        
                const card = store.data.cards[id];        
                if (!card) {        
                    return null;        
                }        
                const t = typeof now === "number" ? now : Date.now();        
                let snaps = {};        
                try {        
                    const deckID = await resolveDeckID();        
                    if (deckID) {        
                        snaps = await deckSnapshots(deckID, id);        
                    }        
                } catch (e) {        
                    return card;        
                }        
                const fc = project(snaps[id] || null, card.fc, t);        
                return applyToCard(Object.assign({}, card, {fc}), card.grow, t);        
            };        
                
            /** 账本按有效动作累计（浇几次记几次）；次数由 growth 管，账本不做按天去重。 */        
            const addLedger = (action) => {        
                const led = store.data.ledger;        
                const key = action === "fert" ? "fert" : "water";        
                led[key] = (led[key] | 0) + 1;        
                return true;        
            };        
                
            /**        
             * 批量制卡 / 补充制卡。把 unboundIds 的词卡做成闪卡，只写卡包与插件数据。        
             * @param {{notify?: boolean}} opts 静默补制时不弹提示（加载流程用）。        
             */        
            const bind = async (opts) => {        
                const notify = !opts || opts.notify !== false;        
                const ids = unboundIds();        
                if (!ids.length) {        
                    if (notify) {        
                        showMessage("园里的词卡都已制卡，没有需要新增的", 4000, "info");        
                    }        
                    return {added: 0};        
                }        
                
                let deckID = cfg().deckID;        
                if (!deckID) {        
                    const decks = await api.getRiffDecks();        
                    const found = (Array.isArray(decks) ? decks : []).find((d) => d && d.name === cfg().deckName);        
                    if (found) {        
                        deckID = found.id;        
                    } else {        
                        const created = await api.createRiffDeck(cfg().deckName);        
                        deckID = created && created.id;        
                        /* 仅在新建卡包时设随机排序：老卡包若已被用户手动改过排序，不覆盖。 */        
                        if (deckID) {        
                            await ensureRandomDeckOrder(deckID);        
                        }        
                    }        
                    if (!deckID) {        
                        throw new Error("没能建好闪卡卡包");        
                    }        
                }        
                
                await api.addRiffCards(deckID, ids);        
                const bound = Array.isArray(cfg().boundIds) ? cfg().boundIds : [];        
                cfg().deckID = deckID;        
                cfg().boundIds = bound.concat(ids);        
                cfg().mode = "flashcard";        
                const result = await syncIds(ids);        
                await store.save();        
                callPanel("onProjection");        
                if (notify && ids.length) {        
                    showMessage("已把 " + ids.length + " 张词卡做成思源闪卡", 4000, "info");        
                }        
                return Object.assign({added: ids.length, deckID}, result);        
            };        
                
            /** 确认种下 / 加载后自动把新卡补制为闪卡（接入是必选项，不是用户按钮）。 */        
            const ensureBound = async (opts) => {        
                if (!unboundIds().length) {        
                    return {added: 0, skipped: true};        
                }        
                return bind(opts);        
            };        
                
            /**        
             * 评分事件 → 词卡 ID（= 词卡文档块 ID）。        
             *        
             * 3.8.x 直接给 `card.blockID`；3.9.0 V2 给的是 `cardID`（卡实体 ID，哈希），        
             * `sourceID` 也不是块 ID（是 LegacyQuickSourceID(blockID)）。唯一可靠映射是        
             * 按卡包拉一次快照，用 `riffCardID` 反查 `id`：V2 兼容层下 riffCardID 就是 cardID。        
             */        
            const blockOfEvent = async (detail) => {        
                const legacy = detail.card && detail.card.blockID;        
                if (legacy && store.data.cards[legacy]) {        
                    return legacy;        
                }        
                const cid = detail.cardID || (detail.card && detail.card.cardID);        
                if (!cid) {        
                    return legacy || "";        
                }        
                if (store.data.cards[cid]) {        
                    return cid;        
                }        
                try {        
                    const deckID = await resolveDeckID();        
                    if (!deckID) {        
                        return "";        
                    }        
                    const blocks = await deckBlocks(deckID);        
                    const hit = blocks.find((b) => b && b.riffCardID === cid);        
                    return (hit && hit.id) || "";        
                } catch (e) {        
                    return "";        
                }        
            };        
                
            /**        
             * 评分事件处理器（3.8.x click-flashcard-action / 3.9.0 flashcard-review-rating-submitted）。        
             * 任何一次评分（again/hard/good/easy）都攒一次浇水次数，同时按掌握度调本阶段门槛；        
             * 翻面 / 跳过（eventRatingOf 返回 null）不碰这棵树。        
             * 真正的浇水由 useWater() 在用户点按钮时执行。快照只刷新 fc 展示数据。        
             */        
            const handleEvent = (detail) => {        
                if (!isOn() || !detail) {        
                    return Promise.resolve(null);        
                }        
                const rating = eventRatingOf(detail);        
                if (!rating) {        
                    return Promise.resolve(null);        
                }        
                return blockOfEvent(detail).then((id) => {        
                    if (!id || !store.data.cards[id]) {        
                        return null;        
                    }        
                    return bankFor(id, rating);        
                }).catch((e) => {        
                    showMessage("闪卡联动失败：" + e.message, 6000, "error");        
                    return null;        
                });        
            };        
                
            /** 攒一次次数 + 调门槛，写回并重绘；抽出来给两代事件共用。 */        
            const bankFor = (id, rating) => {        
                const now = Date.now();        
                return syncOne(id, now).then((fresh) => {        
                    if (!fresh) {        
                        return null;        
                    }        
                    /* 攒次数 + 调门槛，当日额度由 growth 把关；不记账本（浇水时才记）、不播动画。 */        
                    const outcome = bankWater(fresh, rating, day(), now);        
                    store.data.cards[id] = outcome.card;        
                    /* 只重绘（更新次数 / 门槛显示）；攒次数不播动画，浇水动作才是动画触发点。 */        
                    callPanel("onProjection");        
                    return store.save().then(() => ({        
                        action: null,        
                        rating,        
                        banked: outcome.counted,        
                        thirst: outcome.thirst,        
                        waterNeed: outcome.waterNeed,        
                        reason: outcome.reason,        
                        card: outcome.card,        
                    }));        
                });        
            };        
                
            /**        
             * 次数浇水（按钮二）：消耗一次 bank → water +1 → 可能升级，播洒水壶动画、记账本。        
             * 次数没有上限，攒几次就能连浇几次；返回 null 表示未接入闪卡。        
             * @param {string} id 词卡 ID        
             * @param {{quiet?: boolean}} opts quiet=true 时不通知面板（调用方自己重绘 + 播动画）。        
             */        
            const useWaterFor = (id, opts) => {        
                if (!isOn()) {        
                    return null;        
                }        
                const card = store.data.cards[id];        
                if (!card) {        
                    return null;        
                }        
                const outcome = useWater(card, day(), Date.now());        
                if (!outcome.counted) {        
                    return {action: null, counted: false, reason: outcome.reason, card: outcome.card};        
                }        
                store.data.cards[id] = outcome.card;        
                addLedger("water");        
                if (!opts || !opts.quiet) {        
                    careFx("water", () => {        
                        if (outcome.leveled && opts && typeof opts.onLeveled === "function") {        
                            opts.onLeveled();        
                        }        
                    });        
                }        
                store.save().catch((e) => showMessage("保存失败：" + e.message, 6000, "error"));        
                return {        
                    action: "water",        
                    counted: true,        
                    leveled: outcome.leveled,        
                    reason: outcome.reason,        
                    card: outcome.card,        
                };        
            };        
                
            /**        
             * 答题浇水（按钮一）：词林内置出题，答对立刻 water +1（每天最多 3 次），答错不浇、不占名额。        
             * @param {string} id 词卡 ID        
             * @param {boolean} correct 是否答对        
             * @param {{quiet?: boolean}} opts quiet=true 时不通知面板（调用方自己重绘 + 播动画）。        
             */        
            const quizWaterFor = (id, correct, opts) => {        
                if (!isOn()) {        
                    return null;        
                }        
                const card = store.data.cards[id];        
                if (!card) {        
                    return null;        
                }        
                const now = Date.now();        
                /* 答错只 touch 停枯；答对走 quizWater（含每天 3 次上限与「水已满」守卫）。 */        
                const outcome = quizWater(card, correct, day(), now);        
                /* 水已满：不写盘、不播动画、不记账，交给界面提示去施肥。 */        
                if (!outcome.counted && outcome.reason === "water-full") {        
                    return {action: null, counted: false, reason: outcome.reason, card: outcome.card};        
                }        
                store.data.cards[id] = outcome.card;        
                let action = null;        
                if (outcome.counted) {        
                    action = "water";        
                    addLedger("water");        
                }        
                if (!opts || !opts.quiet) {        
                    careFx(action);        
                }        
                store.save().catch((e) => showMessage("保存失败：" + e.message, 6000, "error"));        
                return {        
                    action,        
                    counted: outcome.counted,        
                    leveled: outcome.leveled,        
                    reason: outcome.reason,        
                    card: outcome.card,        
                };        
            };        
                
            /**        
             * 填空题攒施肥次数（按钮三）：答对 → fertBank +1（每棵树每天最多 3 次），答错不攒不占名额。        
             * 只是攒次数，不直接施肥、不播动画、不记账本；用户点「施肥」时才消耗。        
             * @param {string} id 词卡 ID        
             * @param {boolean} correct 是否答对填空题        
             */        
            const quizFertFor = (id, correct) => {        
                if (!isOn()) {        
                    return null;        
                }        
                const card = store.data.cards[id];        
                if (!card) {        
                    return null;        
                }        
                const outcome = quizFert(card, correct, day(), Date.now());        
                if (!outcome.counted) {        
                    return {action: null, counted: false, reason: outcome.reason, card: outcome.card};        
                }        
                store.data.cards[id] = outcome.card;        
                store.save().catch((e) => showMessage("保存失败：" + e.message, 6000, "error"));        
                return {        
                    action: null,        
                    counted: true,        
                    leveled: false,        
                    reason: outcome.reason,        
                    card: outcome.card,        
                };        
            };        
                
            /**        
             * 施肥（施肥按钮）：消耗一次 fertBank（答对填空题攒的施肥次数）→ fert +1。        
             * 浇水满门槛才解锁；次数无上限。与答题无关，故不需要 correct 参数。        
             * @param {string} id 词卡 ID        
             * @param {{quiet?: boolean}} opts        
             */        
            const useFertFor = (id, opts) => {        
                if (!isOn()) {        
                    return null;        
                }        
                const card = store.data.cards[id];        
                if (!card) {        
                    return null;        
                }        
                const outcome = applyFert(card, day(), Date.now());        
                if (!outcome.counted) {        
                    return {action: null, counted: false, reason: outcome.reason, card: outcome.card};        
                }        
                store.data.cards[id] = outcome.card;        
                addLedger("fert");        
                if (!opts || !opts.quiet) {        
                    careFx("fert", () => {        
                        if (outcome.leveled && opts && typeof opts.onLeveled === "function") {        
                            opts.onLeveled();        
                        }        
                    });        
                }        
                store.save().catch((e) => showMessage("保存失败：" + e.message, 6000, "error"));        
                return {        
                    action: "fert",        
                    counted: true,        
                    leveled: outcome.leveled,        
                    reason: outcome.reason,        
                    card: outcome.card,        
                };        
            };        
                
            /* ---------- 钉卡：从单词树直接复习「这棵树对应的卡」 ---------- */        
                
            /** 待钉的卡（点完按钮到页签渲染之间有效）；takePin() 一次性取走。 */        
            let pin = null;        
            /** 自测拦截：{cardID, expiresAt}，命中一次即失效。 */        
            let selfTest = null;        
            let origFetch = null;        
            const g = typeof window !== "undefined" ? window : (typeof globalThis !== "undefined" ? globalThis : null);        
                
            /** 假的成功响应：让原生界面以为评分已落库，从而翻到下一张并照常广播事件。 */        
            const fakeOK = () => {        
                const body = {code: 0, msg: "", data: null};        
                return {        
                    ok: true,        
                    status: 200,        
                    statusText: "OK",        
                    headers: {get: (k) => (String(k).toLowerCase() === "content-type" ? "application/json" : null)},        
                    json: () => Promise.resolve(body),        
                    text: () => Promise.resolve(JSON.stringify(body)),        
                };        
            };        
                
            /**        
             * 只拦一张卡：没到期的卡被钉进队列后，这次评分**不写回闪卡**（不改 FSRS 调度、        
             * 不动复习队列），只让词林自己记账（攒浇水次数 / 调需水量）。        
             * 其余请求一律原样透传。        
             */        
            const installGuard = () => {        
                if (!g || typeof g.fetch !== "function" || origFetch) {        
                    return;        
                }        
                origFetch = g.fetch;        
                g.fetch = function (input, init) {        
                    const armed = selfTest;        
                    if (armed && Date.now() <= armed.expiresAt) {        
                        const url = typeof input === "string" ? input : ((input && (input.url || input.href)) || "");        
                        if (url.indexOf(REVIEW_URL) >= 0 && init && typeof init.body === "string") {        
                            let body = null;        
                            try {        
                                body = JSON.parse(init.body);        
                            } catch (e) {        
                                body = null;        
                            }        
                            if (body && body.cardID === armed.cardID) {        
                                selfTest = null;        
                                return Promise.resolve(fakeOK());        
                            }        
                        }        
                    }        
                    return origFetch.apply(this, arguments);        
                };        
            };        
                
            /** 武装自测拦截：这一张卡的评分请求本地短路。 */        
            const armSelfTest = (cardID) => {        
                if (!cardID) {        
                    return false;        
                }        
                installGuard();        
                selfTest = {cardID, expiresAt: Date.now() + PIN_TTL_MS * 2};        
                return true;        
            };        
                
            /** 取走待钉的卡（一次性；过期作废，避免误钉到别的复习会话）。 */        
            const takePin = () => {        
                const p = pin;        
                pin = null;        
                if (!p || Date.now() > p.expiresAt) {        
                    return null;        
                }        
                return p;        
            };        
                
            /** 还有没有等着被钉的卡（不消费）；判断页签是否需要主动刷新。 */        
            const hasPin = () => !!(pin && Date.now() <= pin.expiresAt);        
                
            /** 按卡包分页找某个块的卡（拿 riffCardID）。 */        
            const deckCard = async (deckID, blockID) => findDeckCard(await deckBlocks(deckID, blockID), blockID);        
                
            /**        
             * 从单词树直接复习这张卡。两条路径：        
             *        
             * · **3.9.0 V2（强化复习）**：`openTab({card: {reviewMode: "reinforcement", cardIDs: [cardID]}})`。        
             *   内核 `StartStudySession` 用 cardIDs 构造 `cardID in [...]` 查询，队列就这一张卡；        
             *   reinforcement 跳过 `limitStudyQueueByPreset`（今天的排期预设额度），前端还会带        
             *   `reinforcementLimit: 500` 覆盖新旧卡限额；`ReviewCard` 在强化模式下**不改正常调度**        
             *   （只记练习事件）—— 正好就是「只学这一个词、不打乱闪卡计划、不受额度拦截」。        
             *   不需要 updateCards / pin / 自测拦截。        
             * · **3.8.x（钉卡）**：记下 pin → 打开卡包页签 → updateCards 把目标卡顶到队首。        
             *        
             * @returns {Promise<{ok: boolean, reason?: string, cardID?: string, deckID?: string, mode?: string}>}        
             */        
            const reviewCard = async (id) => {        
                if (!isOn()) {        
                    return {ok: false, reason: "off"};        
                }        
                if (!store.data.cards[id]) {        
                    return {ok: false, reason: "missing"};        
                }        
                if (typeof ctx.openTab !== "function") {        
                    return {ok: false, reason: "noopen"};        
                }        
                try {        
                    await ensureBound({notify: false});        
                    const deckID = await resolveDeckID();        
                    if (!deckID) {        
                        return {ok: false, reason: "deck"};        
                    }        
                    let info = await deckCard(deckID, id);        
                    if (!info) {        
                        /* boundIds 说制过卡、但卡包里找不到（卡被删 / 卡包重建）→ 补制一次再找。        
                           addRiffCards 在内核里是幂等的：一个块在一个卡包里只能有一张卡。 */        
                        await api.addRiffCards(deckID, [id]);        
                        info = await deckCard(deckID, id);        
                    }        
                    if (!info) {        
                        return {ok: false, reason: "nocard"};        
                    }        
                    const deckName = cfg().deckName;        
                    if (await isV2()) {        
                        /* 强化会话仍受卡片状态过滤，而 openTab 不透传 include 开关。        
                           先按内核同款口径预检，取不到就别开空会话（否则用户只看到        
                           「当前学习范围内暂无可复习卡片」，不知道这张卡被埋了/暂停了）。 */        
                        const eligible = await reviewEligibility(info.cardID);        
                        if (eligible === "inactive" || eligible === "none") {        
                            return {ok: false, reason: eligible, cardID: info.cardID, deckID};        
                        }        
                        ctx.openTab({        
                            card: {        
                                type: "all",        
                                id: deckID,        
                                title: deckName,        
                                reviewMode: "reinforcement",        
                                cardIDs: [info.cardID],        
                            },        
                        });        
                        return {ok: true, mode: "reinforcement", cardID: info.cardID, deckID};        
                    }        
                    pin = {        
                        cardID: info.cardID,        
                        blockID: id,        
                        deckID,        
                        card: buildPinCard(deckID, info),        
                        expiresAt: Date.now() + PIN_TTL_MS,        
                    };        
                    ctx.openTab({card: {type: "all", id: deckID, title: deckName}});        
                    return {ok: true, mode: "pin", cardID: info.cardID, deckID};        
                } catch (e) {        
                    pin = null;        
                    showMessage("打开闪卡复习失败：" + e.message, 6000, "error");        
                    return {ok: false, reason: "error", message: e.message};        
                }        
            };        
                
            /**        
             * 预检：这张 V2 卡此刻能不能被「强化复习」会话取到。        
             *        
             * 内核的强化会话（`StartStudySession`，kernel/flashcard/session.go）跳过每日额度与到期限制，        
             * 但仍按卡片状态过滤：暂停 / 埋藏 / 搁置 / editLater / 未解决冲突的卡都被挡在队列外。        
             * 而插件 openTab 不透传 includeSuspended / includeBuried / includePaused，于是这张卡一旦        
             * 处于这些状态，强化会话队列就是空的 —— 前端显示「当前学习范围内暂无可复习卡片」。        
             *        
             * 所以照抄内核 `flashcardV2ReinforcementAvailability`（app/src/card/flashcardV2ReinforceScope.ts）        
             * 的判定口径：先按正常状态查一次，取不到再放开状态查一次。        
             *   · "available" → 能取到，照常开会话；        
             *   · "inactive"  → 卡在，但被暂停/埋藏/搁置，需要用户先在闪卡管理里恢复；        
             *   · "none"      → 卡根本取不到（editLater / 冲突 / 生成中），同样给明确提示。        
             *        
             * 接口不存在 / 报错（老内核、查询语法漂移）时一律返回 "unknown" —— 放行原行为，        
             * 宁可偶尔开空会话，也不能因为预检失败就挡住正常复习。        
             */        
            const reviewEligibility = async (cardID) => {        
                if (!cardID || typeof api.queryFlashcards !== "function") {        
                    return "unknown";        
                }        
                /* 与内核同款查询：editLater == false 且 cardID in [这一张]。 */        
                const query = {        
                    version: 1,        
                    root: {operator: "and", children: [        
                        {operator: "predicate", field: "editLater", comparator: "equal", value: false},        
                        {operator: "predicate", field: "cardID", comparator: "in", value: [cardID]},        
                    ]},        
                };        
                const hasCards = async (includeInactive) => {        
                    const data = await api.queryFlashcards(query, {        
                        now: Date.now(),        
                        limit: 1,        
                        includeBuried: includeInactive,        
                        includeSuspended: includeInactive,        
                        includePaused: includeInactive,        
                    });        
                    return !!(data && Array.isArray(data.cards) && data.cards.length > 0);        
                };        
                try {        
                    if (await hasCards(false)) {        
                        return "available";        
                    }        
                    if (await hasCards(true)) {        
                        return "inactive";        
                    }        
                    return "none";        
                } catch (e) {        
                    return "unknown";        
                }        
            };        
                
            /** 打开词林卡包的原生复习（不钉卡，按到期队列复习）。 */        
            const openDeck = () => {        
                if (!isOn() || typeof ctx.openTab !== "function") {        
                    return false;        
                }        
                const deckID = cfg().deckID;        
                if (!deckID) {        
                    return false;        
                }        
                ctx.openTab({card: {type: "all", id: deckID, title: cfg().deckName}});        
                return true;        
            };        
                
            /** 卸载时还原：把 fetch 还回去、清掉钉卡与自测状态。 */        
            const destroy = () => {        
                if (origFetch && g) {        
                    g.fetch = origFetch;        
                    origFetch = null;        
                }        
                selfTest = null;        
                pin = null;        
            };        
                
            return {        
                isOn, bind, ensureBound, unboundIds, syncAll, syncOne, handleEvent,        
                quizWater: quizWaterFor, quizFert: quizFertFor,        
                useWater: useWaterFor, useFert: useFertFor,        
                addLedger, cardIds,        
                reviewCard, openDeck, reviewEligibility, takePin, hasPin, armSelfTest, destroy,        
            };        
        };        
                
        module.exports = {createSync, DOC_ID_RE};
    };

    /* ==================== src/watch.js ==================== */
    __mods["watch.js"] = function (module, exports, require) {
        /**
         * 监听园里词卡文档的新增 / 修改 / 删除。
         *
         * 只做三件事：
         *   1. 从 ws-main 里挑出内核广播的相关事件，归一化成 {kind, id, ids, path, box}；
         *   2. 判断事件跟不跟 —— 新建按园目录 + 笔记本过滤，修改 / 删除按「已种下的卡片 ID」过滤；
         *   3. 把短时间内的多个事件攒成一次回调（建文档 → 写卡片、连续打字都有先后，太早扫会被半成品误导）。
         *
         * 这里不扫、不写 store、不碰 DOM —— 真正的「后台重扫 → 提示 → 点确认才生效」在 panel。
         * 纯模块：事件总线、定时器都能从外面注入，Node 里直接测。
         */
        
        /** 内核广播命令 → 事件类别。见 kernel/model/push_reload.go、util/websocket.go、model/file.go。 */
        const EVENT_KINDS = {
            create: "create", createdailynote: "create", li2doc: "create",
            savedoc: "change", rename: "change",
            removeDoc: "delete",
        };
        const CREATE_CMDS = ["create", "createdailynote", "li2doc"];
        const CHANGE_CMDS = ["savedoc", "rename"];
        const DELETE_CMDS = ["removeDoc"];
        
        /** 建完文档到卡片内容落库之间留的缓冲时间。 */
        const DEFAULT_DELAY = 1200;
        
        /**
         * 路径是否落在园内。园根用思源的 ID 路径（/文档ID），"/" 表示整本笔记本。
         * 用「同路径或子路径」判断，不做包含匹配 —— 别把 /英语/单词2 也算进 /英语/单词。
         */
        const inGarden = (root, path) => {
            const p = String(path || "");
            if (!p) {
                return false;
            }
            const r = String(root || "/");
            if (r === "/" || r === "") {
                return true;
            }
            const base = r.replace(/\/+$/, "");
            return p === base || p.startsWith(base + "/");
        };
        
        /** 思源的文档路径末段就是文档 ID（xxx.sy），内核的 create 广播里没带 id 时从这里取。 */
        const idFromPath = (path) => {
            const parts = String(path || "").split("/").filter(Boolean);
            return (parts[parts.length - 1] || "").replace(/\.sy$/i, "");
        };
        
        /** box 字段可能是对象（create / rename）也可能是纯 ID 字符串。 */
        const boxIdOf = (box) => String((box && typeof box === "object" ? box.id : box) || "");
        
        /**
         * 一条 ws-main 事件归一化成 {kind, id, ids, path, box}；跟词卡无关的返回 null。
         */
        const createInfo = (detail) => {
            const d = detail || {};
            const kind = EVENT_KINDS[d.cmd];
            if (!kind) {
                return null;
            }
            const data = d.data || {};
        
            if (kind === "create") {
                if (data.listDocTree === false) {
                    return null;      // 隐藏文档不是词卡
                }
                const box = boxIdOf(data.box);
                const path = String(data.path || "");
                if (!box || !path) {
                    return null;
                }
                const id = String(data.id || idFromPath(path));
                return {kind, id, ids: [id], path, box};
            }
        
            if (kind === "change") {
                /* savedoc：{rootID}；rename：{id, box, path, title}。都不带园路径，
                   所以由调用方按「已种下的卡片 ID」过滤。 */
                const id = String(d.cmd === "rename" ? data.id : data.rootID || "");
                if (!id) {
                    return null;
                }
                return {
                    kind, id, ids: [id],
                    path: String(data.path || ""),
                    box: boxIdOf(data.box),
                };
            }
        
            /* removeDoc：{ids: [...]}。删除事件没有路径与笔记本，只能按卡片 ID 过滤。 */
            const ids = Array.isArray(data.ids) ? data.ids.map(String).filter(Boolean) : [];
            if (!ids.length) {
                return null;
            }
            return {kind, id: ids[0], ids, path: "", box: ""};
        };
        
        /**
         * @param ctx {{
         *   eventBus: Object,                  // 思源插件的 eventBus，需有 on/off
         *   garden: Function|Object,           // 当前园 {notebook, path}；函数则每次事件都读最新的
         *   cardIds: Function|Array|Object,    // 已种下的卡片 ID；修改 / 删除事件靠它过滤
         *   onNew: Function,                   // flush 时回调，参数是本次攒下的事件数组
         *   delay?: number, setTimeout?: Function, clearTimeout?: Function
         * }}
         */
        const createWatcher = (ctx) => {
            const eventBus = ctx.eventBus;
            const delay = typeof ctx.delay === "number" ? ctx.delay : DEFAULT_DELAY;
            const setTimer = ctx.setTimeout || ((fn, ms) => setTimeout(fn, ms));
            const clearTimer = ctx.clearTimeout || ((id) => clearTimeout(id));
            const gardenOf = () => (typeof ctx.garden === "function" ? ctx.garden() : ctx.garden);
            const cardIdsOf = () => {
                const v = typeof ctx.cardIds === "function" ? ctx.cardIds() : ctx.cardIds;
                if (!v) {
                    return null;
                }
                if (Array.isArray(v)) {
                    return new Set(v.map(String));
                }
                if (v instanceof Set) {
                    return new Set(Array.from(v, String));
                }
                if (typeof v === "object") {
                    return new Set(Object.keys(v));
                }
                return null;
            };
        
            let queued = [];
            let timer = null;
            let stopped = false;
        
            const flush = () => {
                if (stopped || !queued.length) {
                    return;
                }
                const batch = queued;
                queued = [];
                timer = null;
                return ctx.onNew(batch);
            };
        
            const arm = () => {
                if (timer) {
                    clearTimer(timer);
                }
                timer = setTimer(flush, delay);
            };
        
            const handler = (event) => {
                if (stopped) {
                    return;
                }
                const info = createInfo(event && event.detail);
                if (!info) {
                    return;
                }
                if (info.kind === "create") {
                    const g = gardenOf();
                    if (!g || !g.notebook || String(g.notebook) !== info.box) {
                        return;
                    }
                    if (!inGarden(g.path, info.path)) {
                        return;
                    }
                } else {
                    /* 改 / 删事件没有可靠的路径信息：只认已经种下的卡片。
                       这样别的文件怎么改都不会惊动这片林子。 */
                    const known = cardIdsOf();
                    if (!known || !info.ids.some((id) => known.has(id))) {
                        return;
                    }
                }
                queued.push(info);
                arm();
            };
        
            eventBus.on("ws-main", handler);
            return {
                handler,
                flush,
                /** 供测试与状态显示：还没 flush 的事件。 */
                pending: () => queued.slice(),
                destroy: () => {
                    stopped = true;
                    if (timer) {
                        clearTimer(timer);
                        timer = null;
                    }
                    queued = [];
                    if (eventBus && typeof eventBus.off === "function") {
                        eventBus.off("ws-main", handler);
                    }
                },
            };
        };
        
        module.exports = {
            EVENT_KINDS, CREATE_CMDS, CHANGE_CMDS, DELETE_CMDS, DEFAULT_DELAY,
            inGarden, idFromPath, boxIdOf, createInfo, createWatcher,
        };
    };

    var __entry = __require("./main.js");
    if (true && typeof module !== "undefined") {
        /* 插件入口要把类交给思源：module.exports = 插件类 */
        module.exports = __entry;
    }
    if (false && typeof window !== "undefined") {
        /* 开发预览页要用：把 require 暴露给页面上的驱动脚本 */
        window.__require = __require;
    }
})();
