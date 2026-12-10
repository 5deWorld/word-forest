# word-forest · 词林（思源插件）

在思源里种一片词林。每个单词是一棵树，复习是浇水，逾期会落叶枯萎。

设计依据：仓库根目录的《词林-游戏设计方案.md》；形态与渲染的试验场：`prototype/tree-generator.html`。

## 当前状态（里程碑一）

- [x] 插件骨架：侧栏面板、状态存储、思源接口封装
- [x] 从原型抽取核心（两套生成器 + 渲染器 + 布局求解器 + 指标），并有逐字节一致性测试
- [x] 林分视图：按字母 A→Z 排布、自动分页、深度排序、空气透视、地下菌丝
- [x] 悬停高亮并浮出词形；点树看单树详情
- [x] 选园目录（文档树导航）
- [x] **词卡解析器**：规则表驱动，对着真实词库 683 张卡跑通（见下）
- [ ] 解析预览 → 确认种下（面板还没接 `scanGarden()`，现在仍显示示例词表）
- [ ] 浇水复习、露水、森林视图、监听新增（方案 §16 MVP 的其余几条）

面板里现在显示的仍是**示例词表**（原型的 14 张预设词卡），状态栏会标明「示例」。
解析器已经能读出用户自己的词，但面板还没接上 —— 在那之前不假装那是用户的词。

## 词卡解析器

`src/parser.js` 不假设卡片格式固定，四层识别，**宁可多认、绝不静默丢数据**：

1. **规则表 `FIELD_RULES`**：栏位名 → 字段。先精确匹配，再排除容器标题
   （`词汇关系` / `语义关系` / `词根词缀` 这类只装子标题的），最后才做包含匹配。
   匹配前洗掉 emoji 与 markdown 记号 —— **只看文字**。实测同一栏位的 emoji 有
   🥭/🍍/🍓/🥝 多种，靠 emoji 认必错。
2. **结构归属**：块按 `parent_id` 找「最近的标题祖先」归入小节，不依赖文档顺序
   （思源 `blocks.sort` 在同一父块下会撞值）。
3. **内容特征兜底**：认不出的小节原样收进 `card.extra`；已知字段缺失时，再从无标题行里
   按内容特征救回（长得像音标的行、带词性前缀的行）。
4. **关系词双通道**：`markdown` 里有块引用就用引用（拿得到 ID）；没有就把纯文本切开、
   逐个去撞现有卡片标题，撞不上只记进 `unresolved`，不报错也不丢。

每个字段都记来源（`exact` / `loose` / `heuristic` / `missing`），`stats` 给出预览口径：
词卡数、跳过原因、疑似重复、无标签、词性靠默认、未知小节、连边与撞不上的关系词。
格式漂移靠这份统计暴露，不做静默导入。

对真实词库（笔记本「领域」→ `/英语`）跑出来的情况：

| 项 | 数 |
| --- | --- |
| 文档 → 词卡 | 762 → 683（单词 616 / 短语 59 / 专名 8） |
| 跳过 | 分组 32、中文占位卡 42、重复标题 5 |
| 引用 | 225 张卡被引用，共 382 次 |
| 连边 | 759 条；撞不上标题的关系词 2359 个（多数本来就没建卡） |
| 格式漂移 | 未知小节 6 个（🍍句式、可替换成分）、靠包含匹配 1 张、靠内容特征救回 1 张 |
| 词性靠默认 | 2 张（`delicious`、`tasty`） |

几条和《单词卡片规范》对不上的实测结论，解析器按实际处理：

- **`语源/*` 标签一张卡都没有**，语源只写在「词源」栏文本里 → 从文本认语种，标签有就优先。
- **关系词全是纯文本，零块引用** → 走纯文本撞标题，不等引用落地。
- **3 个字母的卡（apt、era、ex…）实际存在** → 照常导入；「3 字母不建卡」是建卡约束，不是导入过滤。
- **中文标题的占位卡**（`表示没问题`、`表示能够做某事`）→ 跳过。
- **园目录建议选 `/英语` 而不是 `/英语/单词`**：短语卡的「组成单词」要撞单词卡的标题，
  只扫单词目录时这条边连不上（分开扫时 `parts` 边 0 条，一起扫 28 条）。

```bash
# 对着正在运行的思源跑真实解析（走和插件完全相同的 api.js + scanGarden）
node tools/dump-garden.mjs                                   # 默认 /英语/单词
node tools/dump-garden.mjs <notebookId> <docPath>            # 指定园目录
node tools/dump-garden.mjs --json                            # 顺便写出 garden-dump.json
```

## 目录

```
plugin/
├─ plugin.json          插件清单
├─ index.js             构建产物（思源只加载这一个文件，别手改）
├─ index.css            构建产物
├─ build.mjs            零依赖拼接：src/ → index.js + index.css
├─ src/
│  ├─ core.js           自动生成：原型的纯逻辑（生成器 / 渲染器 / 求解器 / 指标）
│  ├─ cards.js          词卡模型 + 「词卡 → 生成器参数」映射 + 示例词表
│  ├─ stand.js          林分视图模型（词表来自参数，不是原型预设）
│  ├─ panel.js          侧栏面板：状态栏 / 林分 / 详情 / 选目录
│  ├─ parser.js         词卡解析器（规则表驱动，纯函数 + SQL 批量取数）
│  ├─ store.js          插件状态（loadData / saveData，不写用户笔记）
│  ├─ api.js            思源内核接口的薄封装（只包读接口）
│  ├─ main.js           插件入口
│  └─ style.css         面板样式（颜色走思源主题变量）
├─ tools/
│  ├─ extract-core.mjs  从原型切片生成 src/core.js
│  ├─ registry.mjs      模块注册表（build 与 preview 共用）
│  ├─ preview.mjs       生成开发预览页 preview.html
│  └─ dump-garden.mjs   对着运行中的思源跑真实解析，打印统计与异常
└─ tests/
   ├─ core-parity.mjs   core.js 与原型逐字节一致
   ├─ parser.test.mjs   解析器：真实数据夹具 + 合成用例
   ├─ fixtures/         真实词库快照（文档行 / 典型卡片块 / 引用计数）
   ├─ stand.test.mjs    林分视图的结构与不变量
   ├─ bundle.test.mjs   按思源的方式 eval index.js
   └─ run.mjs           跑全部测试
```

## 为什么是「拼接」而不是打包器

思源前端插件只加载 `index.js` 这一个文件（内核只读 `pluginDir/index.js` 与 `index.css`），
而且插件代码被包成 `(function(require, module, exports){ ... })` 后 eval ——
其中的 `require` 只认 `"siyuan"`（返回插件 API），其余走 Electron 的 `window.require`，
**插件目录内的相对 require 不可用**。

所以多文件开发必须自己拼。`build.mjs` 不引入任何依赖，只做一件事：
把每个 `src/*.js` 包成一个模块登记进注册表，`require("./x.js")` 走注册表、
`require("siyuan")` 走思源注入的那个。改完源码跑一次 `node build.mjs` 即可。

`src/core.js` 是**从原型自动切片生成**的，不要手改 —— 改原型，然后：

```bash
node tools/extract-core.mjs      # 重新生成 src/core.js
node build.mjs                   # 重新拼 index.js / index.css
node tests/run.mjs               # 跑全部测试
```

## 开发

```bash
node build.mjs            # 生成 index.js / index.css
node build.mjs --check    # 只比对（提交前自检）
node tools/preview.mjs    # 生成 preview.html，浏览器里看面板
node tests/run.mjs        # 全部测试
```

预览页用假的 `siyuan` API，所以「选目录」这类要调内核接口的功能在预览页里点不动；
看渲染、交互、配色足够。`preview.html#detail` 会直接打开第一棵树的详情。

## 安装到思源

把整个 `plugin/` 目录复制到工作空间的 `data/plugins/word-forest/`，重启思源，
在「设置 → 插件」里启用。开发期可以软链接：

```bash
# Windows（管理员 PowerShell）
New-Item -ItemType Junction -Path "$env:USERPROFILE\SiYuan\data\plugins\word-forest" -Target "<仓库路径>\plugin"
```

## 词卡解析器下一步

解析器已经能跑通，接下来是把它接进面板：

- 面板调 `scanGarden()` → 展示 `stats` 预览（词卡 N、短语 N、跳过原因、疑似重复、缺字段）
  → 用户确认后才写进 `store.data.cards`，不做静默导入。
- 导入后的**初始生长阶段**：解析器只给形态参数，记忆状态一律留默认（发芽 / 零叶），
  不替用户编造复习记录 —— 所以刚种下会是一片幼苗。
- 监听新增词卡、浇水复习、露水、森林视图（方案 §16 MVP 的其余几条）。
