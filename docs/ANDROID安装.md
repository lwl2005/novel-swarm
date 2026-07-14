# 小说台 Android 侧载安装

## 产物与版本

推荐认**带版本号**的文件（一眼知道是不是新包）：

```
release/小说台-v0.6.4-c10.apk
```

固定别名（内容与上者相同，每次打包覆盖）：

```
release/小说台-android-debug.apk
```

版本说明见 [`ANDROID更新日志.md`](./ANDROID更新日志.md) 与 `release/VERSION.txt`（当前 **0.6.4 / versionCode 10**）。  
装完后打开 App：顶栏 / 更多 / 设置里应显示 **v0.6.4 (10)**。

## 安装 / 更新（请直接覆盖，不要卸载）

1. 把新 APK 传到手机（微信 / 网盘 / 数据线）  
2. 允许「安装未知应用」  
3. **点 APK 安装 → 选更新/覆盖**  

同一 debug 签名、更高 `versionCode` 即可覆盖，**数据保留**。  

**不要卸载再装**：卸载会清空应用内书稿。

## 手机版能力

- 设置 API（公网 Base URL）+ 连通测试  
- 一句话开书、书架、聊天 Agent  
- 技能库 / 热梗库（本地 CRUD；热梗可批量删）  
- 参考书拆书开书卡（可走 LLM）  
- 族谱可读可写（`relation_graph.yaml`）  
- **从手机文件夹导入** / 选文件 / 粘贴导入  
- **导出小说** / 分卷导出（系统分享 + 文档目录 `小说台导出/`）  
- 窄屏底栏 / 单栏工作台 / 系统返回键  

与电脑差异：无完整 15 维门禁、无桌面级 BookRunner 无人值守（手机为会话内连写 N 章）。

## 自己重新打包

- **JDK 21**、Android SDK  
- 路径含中文时已设 `android.overridePathCheck=true`  
- 发版前在 `android/app/build.gradle` **递增 versionCode**，并写一笔更新日志  

```bash
npm install
npm run mobile:add    # 仅首次
npm run mobile:apk    # → release/小说台-android-debug.apk
```

## 连通 Failed to fetch

| Base URL | 手机 |
|----------|------|
| `localhost` / `127.0.0.1` | 必挂（等于手机自己） |
| 局域网 `http://192.168.x.x:端口/v1` | 同 Wi‑Fi + 防火墙放行 |
| 公网 `https://.../v1` | 手机能上网即可 |

## 文件夹与导出说明

- **导入**：系统文件/目录选择器 → 读进应用私有 `novels/`  
- **导出**：合并 `chapters/` → 分享到微信/网盘/本机下载；并尽量写入「文档/小说台导出」  
- 应用私有目录**不能**像电脑「打开文件夹」那样用系统管理器直接浏览，请用导出

## 注意

- 首次填 API  
- 数据在应用私有目录，与电脑不同步  
- **卸载清空数据**；日常更新只覆盖 APK