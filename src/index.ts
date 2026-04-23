import { config } from './config.js';
import { setLogLevel, logger } from './utils/logger.js';
import { createWSClient } from './feishu/auth.js';
import { parseMessage, extractText, downloadImage, sendText, sendCard, patchCard } from './feishu/message.js';
import { getSessionId, setSession, resetSession, listSessions, initSessions } from './claude/session.js';
import { queryClaude } from './claude/process.js';
import { parseCommand, listAgents } from './agent/router.js';
import { type StreamEvent } from './claude/stream.js';
import { createCronJob, deleteCronJob, listCronJobs } from './scheduler/cron.js';
import * as lark from '@larksuiteoapi/node-sdk';

setLogLevel(config.logLevel as 'debug' | 'info' | 'warn' | 'error');

const processingChats = new Set<string>();
let botUserId: string | undefined;

async function handleMessage(data: Record<string, unknown>) {
  const msg = parseMessage(data);
  if (!msg) return;

  logger.info(`收到消息 [${msg.chatType}] ${msg.chatId}: ${msg.text.slice(0, 100)}`);

  const text = extractText(msg, botUserId);

  if (text.startsWith('/')) {
    await handleCommand(msg, text);
    return;
  }

  // 没有文本也没有图片，跳过
  if (!text && (!msg.imagePaths || msg.imagePaths.length === 0)) return;

  if (processingChats.has(msg.chatId)) {
    await sendText(msg.chatId, '正在处理中，请稍等...');
    return;
  }

  processingChats.add(msg.chatId);
  try {
    // 下载图片
    const localImagePaths: string[] = [];
    if (msg.imagePaths) {
      for (const key of msg.imagePaths) {
        const path = await downloadImage(msg.messageId, key);
        if (path) localImagePaths.push(path);
      }
    }

    // 直接传话给 Claude Code
    const sessionId = getSessionId(msg.chatId);
    let prompt = text || '用户发送了一张图片';
    if (localImagePaths.length > 0) {
      prompt += '\n\n请先用 Read 工具查看以下图片：\n'
        + localImagePaths.map((p) => p).join('\n');
    }
    await handleClaudeQuery(msg.chatId, prompt, sessionId);
  } finally {
    processingChats.delete(msg.chatId);
  }
}

async function handleCommand(msg: { chatId: string; chatType: string }, text: string) {
  const parts = text.split(/\s+/);
  const cmd = parts[0];

  switch (cmd) {
    case '/help':
      await sendText(msg.chatId, [
        '可用命令：',
        '/help - 显示帮助',
        '/reset - 重置当前会话',
        '/sessions - 查看活跃会话',
        '/agents - 查看可用 Agent',
        '/code <消息> - 编程助手',
        '/review <消息> - 代码审查',
        '/architect <消息> - 架构设计',
        '/cron "<表达式>" <消息> - 创建定时任务',
        '/cron list - 查看定时任务',
        '/cron delete <id> - 删除定时任务',
      ].join('\n'));
      break;

    case '/reset':
      await resetSession(msg.chatId);
      await sendText(msg.chatId, '会话已重置');
      break;

    case '/sessions': {
      const list = listSessions();
      await sendText(msg.chatId, list.length ? list.join('\n') : '没有活跃会话');
      break;
    }

    case '/agents':
      await sendText(msg.chatId, '可用 Agent：\n' + listAgents());
      break;

    case '/cron': {
      const cronParts = text.match(/^\/cron\s+"([^"]+)"\s+(.+)$/s);
      if (cronParts) {
        try {
          const id = createCronJob(msg.chatId, cronParts[1], cronParts[2]);
          await sendText(msg.chatId, `定时任务已创建: ${id}\n${cronParts[1]} | ${cronParts[2]}`);
        } catch (e) {
          await sendText(msg.chatId, `创建失败: ${(e as Error).message}`);
        }
      } else if (parts[1] === 'list') {
        const jobs = listCronJobs(msg.chatId);
        await sendText(msg.chatId, jobs.length ? jobs.join('\n') : '没有定时任务');
      } else if (parts[1] === 'delete' && parts[2]) {
        const ok = deleteCronJob(parts[2]);
        await sendText(msg.chatId, ok ? `已删除: ${parts[2]}` : `未找到: ${parts[2]}`);
      } else {
        await sendText(msg.chatId, '用法: /cron "0 9 * * 1-5" 每日站会总结');
      }
      break;
    }

    default: {
      const { agent, content } = parseCommand(text);
      if (content && agent.name !== '默认助手') {
        const sessionId = getSessionId(msg.chatId);
        await handleClaudeQuery(msg.chatId, content, sessionId);
      } else {
        await sendText(msg.chatId, `未知命令: ${cmd}，输入 /help 查看帮助`);
      }
      break;
    }
  }
}

async function handleClaudeQuery(
  chatId: string,
  text: string,
  sessionId: string | undefined,
  filePaths: string[] = []
) {
  const cardMsgId = await sendCard(chatId, 'Claude 正在思考...', '⏳');

  let currentText = '';
  let lastPatchTime = 0;

  queryClaude(text, sessionId, {
    onEvent: async (event: StreamEvent) => {
      if (event.type === 'assistant' && event.text) {
        currentText += event.text;
        const now = Date.now();
        if (cardMsgId && now - lastPatchTime > 1000) {
          lastPatchTime = now;
          await patchCard(cardMsgId, 'Claude 回复中...', currentText);
        }
      }
    },
    onComplete: async (fullText, claudeSessionId) => {
      if (cardMsgId) {
        await patchCard(cardMsgId, 'Claude 回复', fullText || '(空回复)');
      }
      if (claudeSessionId) {
        await setSession(chatId, claudeSessionId);
      }
      logger.info(`回复完成 [${chatId}] session=${claudeSessionId}`);
    },
    onError: async (error) => {
      logger.error(`Claude 处理失败 [${chatId}]:`, error);
      if (cardMsgId) {
        await patchCard(cardMsgId, '错误', error);
      } else {
        await sendText(chatId, `处理失败: ${error}`);
      }
    },
  }, filePaths);
}

async function main() {
  logger.info('启动 Feishu Claude Code Channel...');
  logger.info(`App ID: ${config.feishu.appId.slice(0, 8)}...`);

  await initSessions();

  const wsClient = createWSClient();
  wsClient.start({
    eventDispatcher: new lark.EventDispatcher({}).register({
      'im.message.receive_v1': async (data: Record<string, unknown>) => {
        try {
          await handleMessage(data);
        } catch (e) {
          logger.error('处理消息异常:', e);
        }
      },
    }),
  });

  logger.info('Bot 已启动，等待飞书消息...');
}

main().catch((e) => {
  logger.error('启动失败:', e);
  process.exit(1);
});
