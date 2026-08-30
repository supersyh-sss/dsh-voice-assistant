# dsh-voice-assistant

dsh web 的免手语音助手插件。在输入框右侧提供麦克风按钮与状态条，支持**关键词唤醒 + 常开监听**、**按住说话听写**、**口述编辑命令**、**多轮免手连续输入**与**中文 TTS 朗读**。

语音识别默认使用 **sherpa-onnx WASM 本地识别**（`asrEngine: auto`）：模型在浏览器端本地运行，**离线可用、不依赖 Google 服务**，国内网络无需代理。仅在本地识别资源加载失败时自动回退到浏览器 Web Speech API。

## 功能特性

### 免手核心（F2/F3/F4）
- **关键词唤醒**：常开监听状态下，说出以「小鲸」开头的句子即可唤醒（含同音容错，如「小金」「小静」）。唤醒后播报按时段问候语（如「下午好，我在，请讲」）。
- **多轮免手输入**：唤醒后保持监听，后续语音逐句填入输入框（追加式写入，不覆盖手工内容）；30 秒无语音自动回到待命状态。
- **自动续听**：识别中断/超时自动重启，无需手动干预。

### 手动听写（F6/F7）
- **按住说话**：状态条上的「按住说话」按钮，按住开始识别、松开自动填入输入框；朗读中按住可打断朗读（barge-in）。
- **追加式草稿**：识别文本追加到输入框已有内容之后，保留手工输入。

### 口述编辑命令（F24）
唤醒后说出以下命令即可执行，命令本身不会进入输入框：

| 命令 | 别名 |
| --- | --- |
| 删除上一句 | 删除上一句 / 删掉上一句 / 删除最后一句 / 删掉 |
| 清空草稿 | 清空 / 清空草稿 |
| 换行 | 换行 / 另起一行 |
| 发送 | 发送 / 发送消息 |
| 停止朗读 | 停止朗读 / 别读了 |
| 朗读回复 | 朗读 / 读一下 / 念一遍 |
| 停止监听 | 停止监听 / 关闭监听 |

### 语音反馈（F19 初版）
- 模型回复结束后自动以中文女声朗读第一条文本回复（可点「停止朗读」或口述「停止朗读」打断）。
- 朗读期间暂停识别，避免 TTS 声被误识别进草稿；播完自动恢复监听。

### 设置页（M6）
在「设置 → 语音助手」可调整（即时生效，无需重启）：
- **唤醒词**：逗号分隔多个，热切换；
- **前置 skill**：作为系统提示注入模型上下文，唤醒后模型自带，**不显示在输入框、不随语音内容发出**（可开关）；
- **唤醒问候 / 问候语模板**：支持 `{时段}` 占位符；
- **自动朗读回复**开关；
- **空闲超时**：唤醒后无语音自动回待命；
- **识别引擎**：`auto`（本地 wasm 优先，失败回退 Web Speech）/ `web-speech` / `sherpa`（只用本地，不加载成功则报错）；
- **资源服务器地址**：本地识别 wasm/模型下载源，留空自动探测。

### 其他
- **状态条**：输入区下方的科幻风状态指示（未启动 / 待命 / 已唤醒 / 朗读中 / 出错），霓虹能量核心 + 扫描线 + 均衡器波形动效。
- **快捷键**：`Ctrl+Shift+Space` 快速开关常开监听。
- **权限处理**：麦克风被拒/无设备时给出明确提示，点击按钮可重试。
- **会话隔离**：切换会话或卸载时自动停止识别与朗读，避免状态污染。

## 本地识别（sherpa-onnx WASM）

资源默认从 **jsDelivr CDN** 加载（国内可达、无需代理）：

- wasm 运行时（12.5 MB）与 C API 封装脚本
- 流式中英 zipformer 模型（int8）：encoder 以 gzip 形式分发（17.9 MB，客户端用浏览器原生 `DecompressionStream` 解压），decoder / joiner / tokens 直接分发
- 完整资源托管在 GitHub 仓库 `supersyh-sss/dsh-voice-assitant` 的 `assets/` 目录

**多源自动探测**：插件启动时按顺序 HEAD 探测以下源（用最大的 encoder 作探针，避免误命中 jsDelivr 20 MB 限制之外的源），命中即缓存到 `localStorage`：

1. Gitee 镜像：`https://gitee.com/supersyh-sss/dsh-voice-assitant/raw/master/assets/`
2. jsDelivr：`https://cdn.jsdelivr.net/gh/supersyh-sss/dsh-voice-assitant@main/assets/`
3. ghproxy 代理（GitHub raw 加速）
4. GitHub raw（国内常超时，兜底）

### 手动指定资源地址

任一方式即可，优先级：**设置页「资源服务器地址」> 控制台 `window.DSH_VOICE_BASE` > 自动探测**。

```js
// 浏览器控制台执行后刷新页面
window.DSH_VOICE_BASE = "https://gitee.com/<你的用户名>/dsh-voice-assitant/raw/master/assets/";
```

> 提示：jsDelivr 对 GitHub 单文件限制 20 MB。若替换更大的模型，请保持 encoder 走 `.gz` 分发（或改用 Gitee / ModelScope 等无大小限制的托管，并在设置页指定）。

### 可选：镜像到 Gitee 加速

在 [gitee.com](https://gitee.com) 登录后：新建仓库 → 选择「导入 GitHub 仓库」→ 填 `https://github.com/supersyh-sss/dsh-voice-assitant.git`。导入后即被自动探测命中，且下载速度通常更快。

## 兼容性

- 本地识别：需要支持 `WebAssembly` 与 `DecompressionStream` 的 Chromium 内核浏览器（Chrome 80+ / Edge 80+，推荐 Edge / 新版 Chrome）。
- Web Speech 兜底：需要 `SpeechRecognition` 支持；国内 Chrome 常因 Google 服务不可达而失败，建议 `asrEngine` 保持 `auto` 优先本地识别。
- TTS：依赖浏览器 `speechSynthesis` 中文音色（Windows 上通常为「Microsoft Huihui」/「Microsoft Yaoyao」等）。
- 针对 `@deepseek-ai/cordis` ^4.0.1，使用 `conversation.input.right` 与 `conversation.composer.dock` 两个官方插槽。
- 接口可能有破坏性变更。

## 安装

```bash
# 从 GitHub 安装（推荐）
dsh plugin --profile web add github:supersyh-sss/dsh-voice-assitant

# 或本地路径安装
dsh plugin --profile web add <absolute-path-to-this-dir>
```

然后重启：

```bash
dsh web
```

### 开发热更新

修改源码后运行 `sync-plugin.cmd`（把本目录同步到 `%USERPROFILE%\.dsh\profiles\web\node_modules\dsh-voice-assistant`），然后**重启 dsh web** 使改动生效。

## 使用

1. 打开 dsh web（默认 http://127.0.0.1:3080）。插件加载后**自动进入待命监听**（首次会请求麦克风权限，请允许）。
2. 状态条显示「待命，说「小鲸」唤醒」即就绪；若未就绪，点击输入框右侧麦克风按钮（或按 `Ctrl+Shift+Space`）手动启动。
3. 用普通话说「小鲸，帮我写一段 Python 快速排序」：唤醒、问候，指令自动填入输入框；检查后回车发送。
4. 唤醒后可连续口述多句，逐句入框；也可说「发送」直接提交。
5. 模型回复后自动中文朗读；不想听可以说「停止朗读」或点状态条上的「停止朗读」。
6. 状态条上按住「按住说话」可随时手动听写；再次点击麦克风按钮或说「停止监听」可退出。
7. 若识别器被浏览器异常中断，插件会**静默自动重启续听**，无需人工干预。

## 已知限制

- 本地识别首次启动需下载约 38 MB 资源（wasm + 模型），之后走浏览器缓存；弱网环境首启较慢。
- 常开监听模式下的识别器可能被浏览器周期性回收，插件会自动静默重启。
- 音色受系统/浏览器 `speechSynthesis` 音色库限制。
- 暂无音量条（路线图中）。

## 路线图

- [x] M1：手动听写（按住说话 + 追加式草稿）
- [x] M2：常开监听 + 关键词唤醒 + 状态机
- [x] M3：前端问候 + 口述编辑命令 + 多轮免手输入
- [x] M4：sherpa-onnx WASM 本地识别（离线、国内可用）+ 多源资源自动探测
- [ ] M5：多轮免手对话（自动分段提交 + 对话衔接）
- [x] M6：设置页聚合（唤醒词 / 前置 skill / 问候 / 自动朗读 / 空闲超时 / 识别引擎 / 资源地址）
- [ ] M7：AI 润色与提示词优化
- [ ] M8：Edge TTS 服务端合成 + barge-in 精细化

## License

MIT
