# word-tree / word-forest 项目长期记忆

## 环境
- 思源 3.8.12：`D:/Learning/SiYuan`；工作空间 `D:/Home/Notes/SiYuan`（5 个笔记本：收集箱/项目/领域/资源/项目归档）
- 思源内核常驻 `http://127.0.0.1:6806`，本机免 token 可调
- Git 远程：GitHub `git@github-muji_a:5deWorld/word-forest.git`、AtomGit `git@gitee-muji_a:muji_a/word-forest.git`
  （`insteadOf` 把 `git@github.com:` / `git@atomgit.com:` 映射到上述 Host 别名；AtomGit 的 HostName 是 `atomgit.com`）

## 用户的词卡数据（真实存在，别再说不存在）
- 笔记本「领域」`20260203172324-fz7sd60` → `/英语/` `20260205141503-75nw2ad`
  - `/英语/单词/` `20251231145129-qwrg8je`：24 个字母文档（无 X、Z），约 634 张卡
  - `/英语/短语汇总/` `20251223184137-f98gc10`：48 张短语卡（2 张中文占位卡应跳过）
  - 另有 单词分类汇总（下面全是中文标题文档，解析时按占位卡跳过）、日常口语库、区别解释、固定句式、英语缩写
- 卡片小节**按标题文字识别，emoji 不可靠**（解释 🥭/🍍/🍓，记忆方式 🥭/🥝）
- 标签只有 `词性/*`、`词缀/*`；`语源/*` 标签全库为 0（规范里的目标状态，解析器不可依赖）
- 所有卡片**零块引用**：母词/近义/反义/组成单词都是纯文本
- 3 字母卡（apt、era、ex…）实际存在，照常导入；中文标题占位卡跳过
- 园目录要选 `/英语` 而不是 `/英语/单词`，否则短语卡的「组成单词」连不上单词卡

## 约定
- 短语与专有名词在林分里画成**低矮灌木**，不画成树
- 插件交付形态：思源只加载单个 `index.js` + `index.css`，`src/` 多文件经 `build.mjs` 零依赖拼接
- `src/core.js` 由 `tools/extract-core.mjs` 从 `prototype/tree-generator.html` 自动切片生成，不手改、不写死行号
- 改完跑 `node plugin/tests/run.mjs`（8 个文件共 162 项：core 一致性 / 解析器 / 种下 / 调度出题 / 面板 / 林分 / 打包产物 / package.zip），
  再跑 `node plugin/build.mjs --check` 确认 index.js、index.css、package.zip 三者与 src 一致
- **预览不落盘**：扫描结果只停在面板局部变量里，点「确认种下」才写 `store.data.cards`；重扫保留记忆状态
- **浇水 = 复习**（方案 §16 MVP 第 4 条）：`src/srs.js` 纯函数管调度与出题，**答对才生效**；
  防刷两条写死（同日重复、提前复习都不改调度、不落盘）；阶段/叶量由 S 推导，界面不暴露天数；
  记录在 `card.srs`，store 数据版本 2。施肥暂不做（方案只写效果没写成本）；只做单棵交互，无今日队列与逾期枯萎
- 调试解析器用 `node plugin/tools/dump-garden.mjs`（对着运行中的思源跑真实解析；Git Bash 下传 `/` 开头的路径要加 `MSYS_NO_PATHCONV=1`）
