# Feishu Claude Code Channel

通过飞书机器人连接 Claude Code CLI，在飞书中直接与 Claude Code 对话。

## 功能

- 私聊 / 群聊与 Claude Code 实时对话
- 流式回复（卡片实时更新）
- 多轮对话（基于 Claude Code session 持久化）
- 图片识别（下载飞书图片后传给 Claude Code 分析）
- 多 Agent 路由（`/code`、`/review`、`/architect`）
- Agent 串行 / 并行编排
- 定时任务（node-cron）
- 会话持久化（重启不丢失上下文）
- 本地文件记忆系统

## 架构

```
飞书用户 ◄──WebSocket长连接──► 飞书开放平台 ◄──WebSocket──► Bot Server
                                                            │
                                                            ├── 消息路由 & 会话管理
                                                            ├── Claude Code CLI (spawn)
                                                            ├── 多 Agent 编排
                                                            └── 定时任务调度
```

**核心原理：** Bot 通过飞书 WebSocket 长连接接收消息，用 `child_process.spawn` 调用本地 Claude Code CLI 处理，解析流式输出后通过飞书卡片 API 实时推送回复。

## 前置条件

- Node.js 18+
- Claude Code CLI 已安装并可用（`claude --version`）
- 飞书开放平台应用（已有 App ID 和 App Secret）

## 飞书开放平台配置

1. 创建应用 → 添加**机器人能力**
2. 权限管理 → 开启：
   - `im:message` — 获取与发送消息
   - `im:message:send_as_bot` — 以机器人身份发消息
   - `im:resource` — 获取消息中的资源文件（图片）
3. 事件订阅 → 选择**长连接模式** → 添加 `im.message.receive_v1`
4. 发布应用

## 快速开始

```bash
# 克隆项目
git clone https://github.com/<your-username>/feishu-claude-code.git
cd feishu-claude-code

# 安装依赖
npm install

# 配置环境变量
cp .env.example .env
# 编辑 .env 填入飞书 App ID 和 App Secret

# 启动
npm run dev
```

## 配置

编辑 `.env` 文件：

```env
FEISHU_APP_ID=cli_xxx          # 飞书应用 App ID
FEISHU_APP_SECRET=xxx          # 飞书应用 App Secret
CLAUDE_CLI_PATH=claude         # Claude CLI 路径（默认使用 PATH 中的 claude）
LOG_LEVEL=info                 # 日志级别：debug | info | warn | error
CLAUDE_SKIP_PERMISSIONS=true   # 是否跳过 Claude Code 权限确认
```

## 命令

| 命令 | 说明 |
|------|------|
| `/help` | 显示帮助 |
| `/reset` | 重置当前会话（清除上下文） |
| `/sessions` | 查看活跃会话 |
| `/agents` | 查看可用 Agent |
| `/code <消息>` | 编程助手 |
| `/review <消息>` | 代码审查 |
| `/architect <消息>` | 架构设计 |
| `/cron "表达式" <消息>` | 创建定时任务 |
| `/cron list` | 查看定时任务 |
| `/cron delete <id>` | 删除定时任务 |

## 项目结构

```
src/
├── index.ts              # 入口：WebSocket 连接 + 消息路由
├── config.ts             # 环境变量配置
├── feishu/
│   ├── auth.ts           # 飞书客户端初始化
│   └── message.ts        # 消息收发 + 图片下载 + 卡片更新
├── claude/
│   ├── process.ts        # Claude CLI 进程管理
│   ├── stream.ts         # stream-json 输出解析
│   └── session.ts        # 会话持久化（JSON 文件）
├── agent/
│   ├── router.ts         # Agent 路由
│   └── pipeline.ts       # 串行 / 并行编排
├── scheduler/
│   └── cron.ts           # 定时任务
├── memory/
│   └── store.ts          # 本地文件记忆
└── utils/
    └── logger.ts         # 日志
```

## 注意事项

- **不需要公网 IP**，使用飞书 WebSocket 长连接
- 会话数据保存在 `data/sessions.json`，重启不丢失
- 图片临时保存在 `data/tmp/`
- Claude Code CLI 每条消息启动一个进程，处理完自动退出
- `--dangerously-skip-permissions` 会跳过 Claude Code 的权限确认，注意安全风险

## License

MIT
