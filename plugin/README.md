# word-forest · 词林（思源插件）

在思源里种一片词林。每个单词是一棵树，复习是浇水，逾期会落叶枯萎。

设计依据：仓库根目录的《词林-游戏设计方案.md》；形态与渲染的试验场：`prototype/tree-generator.html`。

## 当前状态（里程碑一）

- [x] 插件骨架：侧栏面板、状态存储、思源接口封装
- [x] 从原型抽取核心（两套生成器 + 渲染器 + 布局求解器 + 指标），并有逐字节一致性测试
- [x] 林分视图：按字母 A→Z 排布、自动分页、深度排序、空气透视、地下菌丝
- [x] 悬停高亮并浮出词形；点树看单树详情
- [x] 选园目录（文档树导航）
- [ ] **词卡解析器** —— 等《单词卡片规范》或样例词卡（见下）
- [ ] 解析预览 → 确认种下
- [ ] 浇水复习、露水、森林视图、监听新增（方案 §16 MVP 的其余几条）

面板里现在显示的是**示例词表**（原型的 14 张预设词卡），状态栏会标明「示例」。
解析器就绪后换成用户自己的词卡 —— 在那之前不假装那是用户的词。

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
│  ├─ parser.js         词卡解析器（接口已定，实现待规范）
│  ├─ store.js          插件状态（loadData / saveData，不写用户笔记）
│  ├─ api.js            思源内核接口的薄封装（只包读接口）
│  ├─ main.js           插件入口
│  └─ style.css         面板样式（颜色走思源主题变量）
├─ tools/
│  ├─ extract-core.mjs  从原型切片生成 src/core.js
│  ├─ registry.mjs      模块注册表（build 与 preview 共用）
│  └─ preview.mjs       生成开发预览页 preview.html
└─ tests/
   ├─ core-parity.mjs   core.js 与原型逐字节一致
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

## 词卡解析器还缺什么

方案 §2 / §15 已经定下规矩（结构关系走思源原生、栏位按标题关键字定位、容错留空、
先预览再种下、3 个字母及以下的词不建卡），但**栏位的具体写法在《单词卡片规范》里**，
而那份规范目前不在仓库中。解析器需要其中这些：

- 各栏位的标题关键字：解释栏、英英释义、发音、构成栏、特殊词形栏、记忆方式栏、
  短语搭配栏、语法要点栏、词源栏（三段式）、词根栏
- 标签的取值：`词性/*`、`语源/*`、`词缀/*` 的实际写法
- 短语卡与专名卡的识别方式

拿到规范或几张真实词卡（导出件 / 思源里的文档）之后，`src/parser.js` 的 `scanGarden()`
按 `cards.js` 的 `Card` 结构返回结果即可，面板不用改。
