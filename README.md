# novel-swarm

OpenClaw 风格的桌面/移动端 AI 写小说工具。用户以自然语言驱动 Agent，Agent 通过工具读写本地小说项目，并可在长篇小说创作中保持较强连贯性。

## 核心能力

- 一句话开书 / 导入拆解抽卡开书
- 聊天主入口：自然语言 → Agent 自动调用工具
- 多角色编排：`plan_tasks` → `spawn_swarm` → 写章流水线
- 长篇防跑偏：分层记忆、事实快照、门禁、文笔评分、伏笔账本
- Skills 可进化、可回滚、可按评分自动升级
- 联网搜索/抓取、参考书导入、热梗库、灵感抽卡
- 桌面端基于 Electron + electron-vite；移动端基于 Capacitor + Android

## 技术栈

- Electron + React + TypeScript + Tailwind
- electron-vite、Capacitor、OpenAI SDK 兼容模式
- Zustand 状态管理、YAML 读写

## 快速开始

```bash
npm install
npm run dev
```

## 构建

```bash
# 桌面 Windows 安装包
npm run dist

# 移动端同步 + APK
npm run mobile:apk
```

## 项目结构

```
src/
  main/
    index.ts
    platform/
    services/
      configService.ts
      projectService.ts
      bookControl.ts
      llm/
      agent/
        runtime.ts
        skills.ts
        session.ts
        prompts/
        tools/
        handoff/
        planRunner/
        contextBudget/
        gateInject/
      reference/
      novelImport/
      projectPackage/
      seedDeck.ts
      trend/
  renderer/
    components/
    mobile/
    stores/
shared/
  types.ts
  ipc.ts
  llm/
  services/
  agent/
  style/
  core/
```

## 说明

本项目从代码结构看已具备桌面/移动双端能力，但 Android 打包相关文件目前位于项目内；
若你希望，我可以继续把 README 拆成“架构说明 / 写书数据流 / 设置与配置 / 贡献”几个小节。