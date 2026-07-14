# novel-swarm

OpenClaw 风格的桌面 / 移动端 AI 小说创作 Agent。用户以自然语言驱动 Agent，Agent 通过本地工具读写小说项目文件，并在长篇小说创作中维持较强的篇章连贯性。

## 核心能力

- **一句话开书 / 导入拆解抽卡开书**
- **聊天主入口**：自然语言 → Agent 自动调用本地工具写章、查设定、抽灵感
- **多角色编排**：`plan_tasks` → `spawn_swarm` → 写章流水线，支持并行组与移交
- **长篇防跑偏**：分层记忆、事实快照、门禁注入、文笔评分、伏笔账本、关系图谱
- **Skills 可进化、可回滚、可按评分自动升级**
- **联网搜索 / 抓取、参考书导入、热梗库、灵感抽卡**
- **双端构建**：桌面端基于 Electron + electron-vite；移动端基于 Capacitor + Android
- **书架 / 工作台 / 技能 / 梗库 / 世系图等多页面视图**

## 技术栈

- **桌面端**：Electron 35 + React 19 + TypeScript 5 + Tailwind 3
- **构建工具**：electron-vite 3 + Vite 6
- **移动端**：Capacitor 8 + Android
- **状态管理**：Zustand 5
- **LLM**：OpenAI SDK 兼容模式（`openai` 4.x）
- **数据格式**：YAML 2.7 读写设定与项目包
- **工具库**：fflate（压缩）、uuid

## 项目结构

```
src/
  main/
    index.ts                          # Electron 主进程入口
    platform/
      electron.ts                     # 平台实现（文件 IO、Shell、加密）
      context.ts                       # 主进程上下文
      types.ts                         # 平台类型
    services/
      configService.ts                # 配置读写（LLM、技能、评分、加密）
      projectService.ts               # 项目生命周期（开书、关书、删书）
      bookControl.ts                   # 写书控制（运行、暂停、评分）
      novelImport.ts                   # 小说导入 / 拆章 / 拆节
      seedDeck.ts                      # 灵感抽卡（种子牌堆）
      projectPackage.ts                # 项目打包 / 导出
      reference/
        index.ts                       # 参考书管理
      llm/
        client.ts                      # LLM 调用封装（超时、重试、流式）
        usage.ts                        # 用量统计
      agent/
        runtime.ts                     # Agent 运行时（多智能体、消息循环）
        session.ts                      # 会话管理
        skills.ts                       # 技能系统
        prompts.ts                      # 提示词模板
        tools/
          registry.ts                   # 工具注册（文件、搜索、评分等）
        handoff/                        # 智能体移交
        planRunner/                     # 任务规划与分发
        contextBudget/                  # 上下文预算管理
        gateInject/                     # 门禁注入
        rewriteQueue.ts                 # 重写队列
        roleAcl.ts                      # 角色权限控制
        batch.ts                        # 批次执行
      continuity/
        index.ts                        # 连贯性总控
        memory.ts                       # 分层记忆
        snapshot.ts                     # 事实快照
        relations.ts                    # 关系图谱
        gates.ts                        # 门禁策略
        policy.ts                        # 连贯性策略
        pack.ts                         # 打包
      score/
        index.ts                        # 文笔评分
      trend/                            # 热梗 / 市场趋势
      web/                              # 联网搜索 / 抓取
      market/                           # 市场榜单
      world/
        tick.ts                          # 世界时间推进
      reference/                        # 参考书
  preload/
    index.ts                            # 预加载脚本（IPC 桥接）
  renderer/
    App.tsx                             # 渲染进程根组件
    main.tsx                            # 渲染进程入口
    index.html                          # HTML 模板
    index.css                           # 全局样式
    env.d.ts                            # 环境类型声明
    components/
      ShelfPage.tsx                     # 书架页
      WorkspaceLayout.tsx               # 工作台布局（桌面并排 / 移动端底部导航）
      ProjectSide.tsx                   # 项目侧边栏
      BookControlBar.tsx                # 写书控制条
      ChatPanel.tsx                     # 聊天面板
      settings/
        SettingsPage.tsx                # 设置页（LLM、技能、评分、加密）
      skills/
        SkillsPage.tsx                  # 技能管理页
      layout/
        MobileBottomNav.tsx            # 移动端底部导航
        MobileMorePage.tsx             # 移动端更多面板
      project/
        ProjectSide.tsx                # 项目文件树
      meme/
        MemeBankPage.tsx               # 梗库页
      genealogy/
        GenealogyPage.tsx              # 世系图页
    stores/
      appStore.ts                       # Zustand 全局状态
    mobile/
      api.ts                            # 移动端 API 适配
      pickFile.ts                       # 移动端文件选择
      fs.ts                             # 移动端文件系统
      mfsProjectIO.ts                   # 移动端项目 IO
      memeStore.ts                      # 移动端梗库存储
      gateLite.ts                        # 移动端轻量门禁
      novelText.ts                      # 移动端正文解析
    lib/
      mentions.ts                       # 文件提及解析
    hooks/
      useIsMobile.ts                    # 移动端检测
shared/
  types.ts                              # 共享类型（项目、会话、Agent 事件等）
  ipc.ts                                # 共享 IPC 通道
  electron-api.d.ts                     # 渲染进程 API 类型
  app-version.ts                        # 应用版本
  core/
    constants.ts                         # 常量
    hash.ts                              # 哈希
  agent/
    skills.ts                            # 共享技能定义
    builtinSkills.ts                    # 内置技能模板
    coreSkillTemplates.ts               # 核心技能模板
    skillsHost.ts                        # 技能宿主
    emitter.ts                           # 事件发射
    batch.ts                             # 批次
    rewriteQueue.ts                     # 重写队列
    gateInject.ts                        # 门禁注入
    chapterHistory.ts                    # 章节历史
    ohStoryPack.ts                       # 开放式故事包
    planRunner.ts                        # 任务规划
    handoff.ts                           # 移交协议
  continuity/
    index.ts                             # 连贯性模块导出
    memory.ts                            # 记忆系统
    snapshot.ts                          # 快照
    relations.ts                         # 关系
    gates.ts                             # 门禁
    policy.ts                            # 策略
    pack.ts                              # 打包
    types.ts                             # 类型
    host.ts                              # 宿主
  services/
    reference.ts                         # 参考服务
    web.ts                               # 联网搜索服务
    webFetch.ts                          # 抓取
    gacha.ts                             # 抽卡服务
    trend.ts / trendHost.ts              # 趋势服务
    configHost.ts                        # 配置宿主
    platform/
      IPlatform.ts                       # 平台接口
    projectIO.ts                          # 项目 IO
  llm/
    client.ts                             # LLM 客户端
    endpointProbe.ts                     # 端点探测
  style/
    parseStyleHints.ts                   # 风格提示解析
    netCliches.ts                        # 网络陈词库
  score/
    index.ts                              # 评分模块
  projectPackage.ts                       # 项目包
docs/
  ANDROID更新日志.md                      # Android 构建日志
scripts/
  sync-app-version.js                    # 同步应用版本
  build-android-apk.js                   # Android APK 构建
vite.mobile.config.ts                    # 移动端 Vite 配置
package.json                             # 依赖与构建脚本
tsconfig.web.json / tsconfig.node.json   # TypeScript 配置
tailwind.config.js                       # Tailwind 配置
postcss.config.js                        # PostCSS 配置
```

## 核心数据流

### 写书主链路

```mermaid
graph LR
    A[用户消息 / 文件提及] --> B[appStore.sendMessage]
    B --> C[IPC → runtime.ts]
    C --> D{运行中?}
    D -->|是| E[拒绝 / 等待]
    D -->|否| F[planRunner 拆解任务]
    F --> G[spawn_swarm 多智能体]
    G --> H[工具调用: 文件读写/搜索/评分]
    H --> I[bookRunner 写章]
    I --> J[gates 门禁检查]
    J -->|通过| K[写入项目文件]
    J -->|失败| L[重写 / 人工介入]
    K --> M[memory 记忆更新]
    M --> N[事件流回渲染进程]
```

### 连贯性闭环

```mermaid
graph LR
    O[新章节写入] --> P[gates 检查]
    P --> Q[relations 关系更新]
    Q --> R[snapshot 快照]
    R --> S[memory 分层记忆]
    S --> T[伏笔账本]
    T --> U[世系图谱]
    U --> V[文笔评分]
    V --> W[Skills 自动升级/降级]
```

### 多智能体蜂群

```mermaid
graph LR
    AA[plan_tasks] --> BB[任务拆分]
    BB --> CC[parallelGroup 并行组]
    CC --> DD[agent_spawn]
    DD --> EE[roleAcl 权限控制]
    EE --> FF[handoff 移交]
    FF --> GG[agent_done]
    GG --> HH[facts / artifacts / next_hooks]
```

## 设置与配置

### LLM 配置

应用兼容 OpenAI SDK，需在设置页配置：

- **API Base URL**：如 `https://api.openai.com/v1`
- **API Key**：存储在本地配置中
- **模型**：支持任意 OpenAI 兼容模型（需上下文窗口足够大以承载长篇记忆）
- **超时 / 重试**：内置 10s 流式超时与指数退避

### 技能（Skills）

技能系统支持：

- **内置技能**：写章、评分、搜索、拆章、抽卡等
- **自定义技能**：JSON / YAML 定义，可指定提示词、工具、移交规则
- **评分自动升级**：Skills 按用户评分自动调整优先级与使用频率
- **回滚**：支持技能版本回滚

### 连贯性策略

- **门禁（Gates）**：每章写入前强制执行，检查时间线、设定一致性、角色行为
- **分层记忆**：近期章节、中期摘要、长期设定三层结构
- **伏笔账本**：记录未闭合的伏笔，支持查询与自动回收
- **关系图谱**：角色、地点、组织的关系拓扑

### 加密与安全

- **项目加密**：支持对项目配置进行本地加密
- **密钥存储**：建议使用系统密钥链（平台依赖）
- **注意**：密钥 / Token 绝对不要提交到版本控制

## 构建与运行

### 环境要求

- Node.js 18+
- npm 9+
- Windows（桌面端构建 / 开发）
- Android SDK / NDK（移动端构建，如使用 Android Studio）

### 桌面端

```bash
# 安装依赖
npm install

# 开发模式（Electron + Vite HMR）
npm run dev

# 构建桌面 Windows 安装包（NSIS）
npm run dist

# 便携版
npm run dist:portable
```

### 移动端（Android）

```bash
# 添加 Android 平台（仅首次）
npm run mobile:add

# 同步 Web 构建到 Android
npm run mobile:sync

# 构建 Debug APK
npm run mobile:apk:debug

# 构建 Release APK
npm run mobile:apk

# 用 Android Studio 打开
npm run mobile:open
```

**注意**：移动端构建需要正确配置 `android/local.properties`（SDK 路径），该文件已被 `.gitignore` 排除。

## 重要注意事项

### 数据存储与备份

- **项目存储位置**：用户创建的小说项目存储在本地文件系统任意位置（书架管理）
- **配置存储**：应用配置存储在 Electron 用户数据目录（平台依赖）
- **参考书 / 梗库**：存储在项目目录内或用户数据目录
- **建议**：定期备份项目目录，应用本身不提供云同步

### 密钥与敏感信息

- **绝对不要**将 API Key、Token、密码提交到 Git
- `.gitignore` 已排除 `node_modules/`、`out/`、`dist/`、`android/` 构建产物、`.env`、`.idea/`、`*.log` 等
- 如发现密钥已提交，立即轮换并清理 Git 历史

### 构建产物

以下目录已被 `.gitignore` 排除，不应提交：

- `node_modules/`
- `out/`（electron-vite 构建输出）
- `dist/`、`dist_electron/`（electron-builder 输出）
- `release/`（发布包）
- `android/`（Capacitor Android 构建产物，如 `app/build/`、`capacitor-cordova-android-plugins/build/`）
- `.idea/`
- `*.log`

### 上下文窗口与成本

- 长篇创作会消耗大量上下文窗口，请选择支持长上下文的模型
- 每次写章、评分、搜索均为独立 LLM 调用，会产生 Token 消耗
- 建议在设置页监控用量

### 并发与锁

- 同一项目同一会话内，运行中任务不可中断（除取消外）
- 切换会话、切换项目、关闭项目均会先取消当前运行任务
- 文件预览脏修改未保存时切换文件会触发确认对话框

### 双端差异

- **桌面端**：聊天、文件树、预览三栏并排显示
- **移动端**：底部标签页切换 Chat / Files / Preview，自动适配触摸
- 部分功能（如本地文件系统深度操作）在移动端受限

### 故障排查

- **开发模式 HMR 不生效**：检查 `electron-vite` 版本，确认 `preload` 未缓存
- **移动端构建失败**：检查 `android/local.properties`、Gradle 版本、NDK 配置
- **Agent 无响应**：检查 LLM Base URL / Key、网络连接、上下文是否超限
- **项目打不开**：确认项目目录未损坏、YAML 解析正常、权限足够

## 开发指南

### 状态管理

- 全局状态使用 Zustand（`src/renderer/stores/appStore.ts`）
- 关键状态包括：书架、工作台、会话、预览、配置、运行状态
- 竞态守卫：文件读取、项目切换均有序列号 / 路径校验

### IPC 通信

- 主进程 ↔ 渲染进程通过 `electron-api.d.ts` 定义的 `window.api` 通信
- 预加载脚本在 `src/preload/index.ts` 暴露受控 API
- 共享类型在 `shared/types.ts` 定义

### Agent 扩展

- **新增工具**：在 `src/main/services/agent/tools/registry.ts` 注册
- **新增技能**：在 `src/main/services/agent/skills.ts` 或 `shared/agent/builtinSkills.ts` 定义
- **新增连贯性策略**：在 `src/main/services/continuity/` 下扩展

## 贡献

欢迎提交 Issue 与 Pull Request。

## 许可证

MIT
