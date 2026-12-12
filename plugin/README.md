# word-forest · 词林（思源插件）

在思源里种一片词林。每个单词是一棵树，复习是浇水，逾期会落叶枯萎。

**词卡模板**：本插件专门配合思源模板 [word-forest-wordcard](https://github.com/5deWorld/word-forest-wordcard) 使用。模板定义词卡的栏位结构与填写规范，是解析器识别词卡的"输入契约"；按它建卡后，才能被本插件扫描并种成树、用于浇水 / 施肥复习。模板已上架思源集市，可在「设置 → 集市 → 模板」中搜索「**词林词卡模板**」安装。

## 安装

插件已上架思源集市：思源 → 设置 → 集市 → 插件，搜索「**词林**」→ 安装 → 在「已下载」里打开开关。后续新版本也会通过集市推送更新。

其他安装方式：

- **手动装包**：`node build.mjs` 生成 `package.zip`，到 设置 → 集市 → 已下载 → **手动安装插件** 选它。
- **开发期直放目录**：把 `plugin.json` / `index.js` / `index.css` / `README.md` 复制到工作空间的 `data/plugins/word-forest/`，重启思源后启用。

## 使用

1. 面板头部 **选择园目录** → **扫描预览** → **确认种下**（确认前不写盘）
2. 点开一棵树 → 详情页点「浇水」或「施肥」开始复习

**园目录**要选到覆盖单词卡与短语卡的层级：短语卡的「组成单词」要撞单词卡的标题，只扫单词子目录这条关联会连不上。

- **浇水**：看词选释义（早期）或看释义想词（后期），答对才推进；干扰项取自你自己词库里的近义词 / 反义词。
- **施肥**：单词填空，挖掉一段连续字母（答案唯一），填对才生效；短词、没有释义栏的卡也能练。
- 同日重复或提前复习都不改变调度；界面不暴露天数，只说「今天可以浇 / 已经浇过 / 还没到时候」。

提交答案后会有一段纯外观动画：洒水壶倾倒浇水、肥料袋撒颗粒，树轻轻晃动 / 回弹；答错只晃不"长"。动画只在视觉层，不改调度、不碰笔记，遵循系统「减少动态效果」设置。

**重扫不丢记忆**：形态参数（词性 / 词缀 / 语源 / 引用 …）用新解析覆盖，记忆状态（阶段 / 叶量 / 逾期 / 已摘果）保留旧值；园里删掉的卡随之移除。新卡的记忆状态一律默认（发芽 / 零叶）——解析器只给形态，不替用户编造复习记录。

**词卡解析**：`src/parser.js` 规则表驱动，按栏位名识别（洗掉 emoji、只看文字）、按 `parent_id` 归属小节、认不出的小节原样收进 `card.extra`，格式漂移以 `stats` 暴露，不静默导入。某台机器的具体统计用 `node tools/dump-garden.mjs` 在本地查看即可。

## 开发

```bash
node build.mjs                # 生成 index.js / index.css + package.zip
node build.mjs --check        # 提交前自检：产物与 src 一致
node tests/run.mjs            # 全部测试
node tools/extract-core.mjs   # 改了原型后重新生成 src/core.js
```

思源前端只加载 `index.js`、插件目录内相对 `require` 不可用，所以 `build.mjs` 零依赖拼接 `src/*.js`；`src/core.js` 从 `prototype/tree-generator.html` 自动切片生成，不手改。

## 版本发布

插件已在 [社区集市仓库](https://github.com/siyuan-note/bazaar) 的 `plugins.txt` 中登记（`5deWorld/word-forest`）。发新版：提升 `plugin.json` 的 `version`（semver）→ `node build.mjs` → 在 GitHub 建 Release（tag 用版本号，如 `v1.0.0`）并上传 `package.zip`。集市读 Latest Release，预发布不会被索引；`name` 须与仓库名一致，语言键用 BCP 47（`zh-CN`）。

## 许可证

AGPL-3.0，全文见 [LICENSE](../LICENSE)。
