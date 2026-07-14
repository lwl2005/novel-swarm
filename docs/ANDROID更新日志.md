# 小说台 Android 更新日志

> **安装方式：直接覆盖安装，不要卸载。**  
> 卸载会清空应用私有目录里的书稿。同签名 debug 包，只要 `versionCode` 更高，系统会覆盖更新并保留数据。

当前包（带版本号，推荐认这个）：

```
release/小说台-v0.6.6-c12.apk
```

同时仍生成固定名别名：`release/小说台-android-debug.apk`  
`release/VERSION.txt` 写明版本与构建时间。  
App 内顶栏 / 更多 / 设置显示 **v0.6.6 (12)**。

当前版本：**0.6.6**（versionCode **12**）

---

## 0.6.6（versionCode 12）— 四项能力补齐：自动获取模型 / 技能内置全量 / 热梗接 Agent / BookControlBar 适配

### 自动获取模型
- 桌面 + 手机 SettingsPage「默认模型」字段改为「下拉 + 手输」复合控件；点击「获取」按钮调 `GET {baseUrl}/models` 拉列表填充下拉
- 拉取失败仍允许手输，不阻断配置流程——对应「自动获取模型」诉求
- 新增 `config.listModels` 契约 + IPC + preload 桥接 + 手机 `listModelsMobile` 实现（裸 fetch `/models`，15s 超时）

### 手机技能库内置全量
- 把桌面 `skills.ts` 的 15 条核心技能正文迁移到 `mobile/skillsStore.ts` 的 `ensureBuiltin`：chapter-cycle / continuous-write / checkpoint-resume / relation-genealogy / foreshadow-ledger / style-hook / timeline-spine / dialogue-voice / tension-pacing / character-arc / world-rule-lock / scene-beats / anti-ai-style / meme-fusion / hook-open / chapter-end-hook
- 新书一次写入全部 17 条（含原手机 2 条种子）；老项目仅补齐缺失项，已存在的保留用户改动不覆盖
- 手机 Agent 现在有完整桌面级技能库可 `apply_skill` 调用

### 热梗接 Agent（不靠搜索）
- 手机 Agent 新增 `extract_meme` 工具：Agent 读完近章后自主分析当前叙述的口语/梗气息，提炼成 `tag/summary/fuseHint` 存入 `meme_bank`
- 工具只负责存储，"分析理解"由 LLM 在参数里完成——不调外网搜索
- `meme-fusion` 技能正文已新增 `extract_meme` 引用，提示 Agent 何时调用

### BookControlBar 手机端适配
- 手机端隐藏「打开门禁 / 打开评分」两按钮（手机无外部编辑器，点击只 readFile 到预览面板，体验弱且易误以为「打不开」）
- 门禁失败状态仍在状态行展示，不丢失信息

### 桌面页与手机页适配一致性核查
- 结论：桌面与手机共用同一组件渲染（`SettingsPage`/`SkillsPage`/`MemeBankPage`/`GenealogyPage`），路由层无 bug
- 差异仅在导航入口：桌面顶栏 7 按钮，手机窄屏塞进「更多」——这是设计决策，非缺陷
- 本轮 BookControlBar 的按钮过滤属页面内 `isMobile` 分支，非路由层改动

---

## 0.6.5（versionCode 11）— 子夜闭环全审计：10 类 40 处缺陷修复

> 双端（桌面 + 手机）三轮 explore 审计，能力对齐诊断结论：手机"用不了"的真正根因 90% 是闭环缺陷而非能力缺口。本轮修复后桌面与手机三线冒烟通过。

### 网络 / 超时兜底
- 桌面 `electron.ts` fetch 回退路径加 `AbortController` + 30s 超时 + 错误日志（原先无超时、catch 空体吞错）
- 手机 `runAgentTurn` / `chatJsonOnce` 加 per-fetch 60s/30s 超时（原先仅 cancel signal，慢 LLM 会无限等待）
- 抽 `shared/core/constants.ts`：`DEFAULT_FETCH_TIMEOUT_MS` / `MOBILE_AGENT_FETCH_TIMEOUT_MS` / `MOBILE_JSON_FETCH_TIMEOUT_MS` 等统一引用

### 门禁闭环与防绕过
- 手机 `write_chapter` 草稿写 `.draft` 后缀，`commit_chapter_lite` 通过后才 rename 到 `chapters/`（原先草稿直接入册，门禁失败仍落盘）
- `commit_chapter_lite` premise / prevTail 读失败暴露 `warning`（原先静默吞，门禁降级不可见）
- 无 API key 直接 `paused` 不进入连写轮询（原先裸 throw 后轮询继续空耗）

### 资源闭环 / 监听器清理
- `createMobileApi` 幂等（`mobileApiInstance` guard），导出 `destroyMobileApi()` 清 `backButton` / `appStateChange` handle
- `App.tsx` backButton 注册加 `cancelled` 守卫，避免异步竞态残留
- `fs.ts` 暴露 `clearDirCache()`，`appStateChange` resume 时调（避免目录缓存跨生命周期堆积）
- 桌面 `abortAllRuns()` 在 `window-all-closed` 前 abort 所有活跃 run，避免半途脏文件
- `registerIpc` 入口 `removeHandler` 幂等保护，避免 HMR / 重启二次注册让整个 IPC 崩盘
- `BookControlBar` / `ChatPanel` timer → `useRef` + unmount 清理

### 异步竞态守卫
- `appStore` `run_start` / `done` / `file_changed` / `openProject` 全部加 sessionId / project / seq 校验，丢弃过期 resolve
- `ShelfPage` `busyPath` 改 `busyCount` 计数，支持并发 guard
- 手机连写超时标 `lastError` + `paused`，不静默 resolve

### 路由一致性
- `closeToShelf` 先同步 `set({ mobileMore:false, page:'shelf' })` 再异步 cancel/close（原先 await 期间 `mobileMore` 仍渲染，触发闪烁）

### 常量集中 + wall-clock 断路器
- 抽 `shared/core/constants.ts`：`MAX_AGENT_STEPS` / `BOOK_TURN_WAIT_MS` / `BOOK_POLL_TICK_MS` / `DEFAULT_RUN_TIMEOUT_MS` / `MAX_CONCURRENCY` / `BOOK_LOOP_WALL_MS` 等
- 桌面 `runBookLoop` 加 30min wall-clock 断路器，超时则 `pause` 并落盘原因（防 LLM 死循环永不返回）
- `loadBookRun` 版本漂移 / 解析失败 `console.warn` 留痕；`saveBookRun` 写新状态前备份 `.prev.yaml` 一份（N=1 滚动）
- `llm/client.ts` stream 模式 `maxRetries = 0`：旧 delta 已渲染无法回滚，重试会重复发送

### UI 接入适配
- `mobilePane` 提升到 `appStore`；`openFile` 自动切到 `preview` pane（原先点击 `open_gate` / `open_score` 在手机 readFile 后 pane 不切换，内容看不到）
- `WorkspaceLayout` 接 store 取代 local state；`closeToShelf` 一并重置 pane 到 `chat`

### 类型 / 错误吞没
- `pickFile.ts:315` TS2783 `length` 重复 → `Array.from(dt)` 移除 spread
- `file_changed` 守卫收紧：project 已切走则丢弃过时事件

### 不做（护栏）
- 不移植完整 puppeteer 到手机（trend/market/web research 3 工具留 Sprint 4，feature-flag 关闭）
- 不重构桌面 BookRunner 整体架构
- 不软绕过门禁、不 force commit

### 安装
- 覆盖安装，装完顶栏应为 **v0.6.5 (11)**

---

## 0.6.4（versionCode 10）— 开书选文件真·可打开（子夜闭环）

### 根因（闭环审计）
1. **手势断链**：原生 FilePicker 取消/失败后降级程序化 `input.click()`，WebView 静默不弹窗  
2. **读盘断链**：插件返回 `content://`，`fetch(convertFileSrc)` 读失败 → 选了当没选  
3. **编码**：`atob` 非 UTF-8 → 中文网文损坏  

### 修复
- 开书「选择小说文件 / 多选」改为手机 **真 label+input**（同步手势 → Capacitor `onShowFileChooser`）  
- 原生路径：`content://` → copy 到 Cache → UTF-8 读 → 删临时文件  
- 取消不再误开二次选择器；错误文案明确可恢复  
- 继续带版本号 APK + App 内版本显示  

### 安装
- 覆盖安装，装完顶栏应为 **v0.6.4 (10)**

---

## 0.6.3（versionCode 9）— 安装包与 App 内可见版本号

### 改动
- 打包产物改为 **带版本号文件名**：`小说台-v{versionName}-c{versionCode}.apk`
- 仍复制一份固定名 `小说台-android-debug.apk` 方便旧文档引用
- `release/VERSION.txt` 记录本次版本与构建时间
- App 内顶栏 / 更多页 / 设置页显示同一版本（与 `android/app/build.gradle` 同步）
- 延续 0.6.2：原生系统文件管理器选文件

### 安装
- 覆盖安装即可，勿卸载；装完看顶栏 **v0.6.3 (9)**

---

## 0.6.2（versionCode 8）— 真机打开系统文件管理器

### 修复（开书 → 导入抽卡）
- **「选择小说文件 / 选择文件夹」点了不弹文件管理器**：WebView 程序化 `input.click()` 在多数 Android 上静默失败
- 改为 **原生 SAF**（`@capawesome/capacitor-file-picker`）调起系统文件选择器；失败再降级 HTML
- 「选择文件夹」不再先试无效的 `webkitdirectory`（会表现为卡住/无反应），直接多选 `.txt/.md`
- 文案：明确手机靠系统文件管理器选文件，不能拖拽

### 安装
- 覆盖安装即可，勿卸载

---

## 0.6.1（versionCode 7）— 修复开书导入抽卡 / 文件夹

### 修复
- **导入抽卡选文件无反馈**：Android 回窗时遮罩鬼点击会关掉开书面板；选文件中/拆书中禁止点遮罩关闭，并强制保持面板
- **文件选择器**：修正 WebView `input` 选文件生命周期（不提前 remove、焦点回窗判定取消、扩大 accept）
- **文件夹**：手机多数无真目录选择 → 「多选/文件夹」自动降级为多选 `.txt/.md`；文案同步
- 选章后底部主按钮在 idle 显示「先选小说文件」，选完后明确「开始拆书」

---

## 0.6.0（versionCode 6）— Sprint2 全量 + 能力加深

### UI
- **系统返回键**：更多 → 子页 → 工作台 → 书架；文件/正文叠层、技能/热梗详情、族谱速查优先关闭
- **Skills / 热梗 master-detail**：手机列表全屏，点进详情；返回列表
- **族谱**：缩放钮 ≥40px；关系速查 bottom sheet
- **热梗批量删除**：列表勾选 + 批量删（桌面/手机共用 `removeMany`）

### 能力
- **Seed 开书**：配置 API 后走真实 LLM 拆书生成开书卡（失败回落本地模板）
- **门禁 lite 增强**（`shared/core/gateLite`）：刷字/重复/premise 人名线索/与上章重复
- **族谱可写**：`upsert_relation` 同步写入 `state/relation_graph.yaml`（族谱页权威源）+ 笔记
- **分卷导出**：`exportVolumes` 按卷切分 + 可选全书
- **后台自动暂停连写**：App 切后台时 pause 手机连写，避免空耗

### 说明
- 仍非桌面全量 BookRunner / 15 维门禁；手机为同构 API + 本地 Agent 闭环
- 覆盖安装即可，勿卸载

---

## 0.5.0（versionCode 5）— Sprint1 Android 能力与 UI

### UI
- **去重**顶栏「更多」里双份「上传小说」；统一为「上传小说（选文件）」+「从手机文件夹导入」
- 顶栏 `min-h` + 刘海 safe-area；Toast 抬到底栏上方
- 书架空态文案 / 导出·删除热区加大
- 聊天发送/工具钮 ≥40px；写书条主按钮加高
- 「更多」页增加：上传 / 文件夹导入 / 导出快捷入口

### 能力（手机本地）
- **技能库**：项目内 `agent/skills/` CRUD、导入导出包、评价；打开书即有内置种子技能
- **热梗库**：`state/meme_bank.json` 增删改 / 挑选；口语种子；手机「抓取」= 补种子（非桌面联网扫榜）
- **Agent 工具扩展**：list/read/write、章节、premise、角色、lore、`commit_chapter_lite`、搜索、技能、热梗、关系笔记
- **写章门禁 lite**：字数 + 禁 force/占位；失败须修改重试
- **连写**：控制条「开始写书」= 会话内串行写 N 章（可暂停/继续/停止）；非桌面全量 BookRunner
- 书架 `chapterCount` / `sessionCount` 真实扫描
- 新书 scaffold 补 lore/continuity/skills 等目录

---

## 0.4.0（versionCode 4）

- 版本号规范落地（发包同步递增）
- 延续 0.3.x：文件夹导入、选文件、导出分享、连通测试

## 0.3.0（versionCode 3）

- 从手机文件夹导入 / 选文件拆章 / 导出分享 / 书架导出
- CapacitorHttp + 明文 HTTP；覆盖安装说明

## 0.2.0（versionCode 2）

- 修复导入空返回；粘贴/选文件；连通测试

## 0.1.0（versionCode 1）

- 首发侧载：底栏 / 单栏工作台 / 本机 Agent

---

## 版本号约定

| 字段 | 位置 | 规则 |
|------|------|------|
| `versionCode` | `android/app/build.gradle` | 整数，**每次发 APK 必须 +1** |
| `versionName` | 同上 | 与本日志标题一致 |

打包：`npm run mobile:apk` → 覆盖安装即可。