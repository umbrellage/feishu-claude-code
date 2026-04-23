import { config } from './config.js';
import { setLogLevel, logger } from './utils/logger.js';
import { createWSClient } from './feishu/auth.js';
import { parseMessage, extractText, downloadImageAsBase64, sendText, sendCard, patchCard, type ImageData } from './feishu/message.js';
import { getState, setSessionId, setModel, setCwd, resetSession, initSessions, listClaudeSessions } from './claude/session.js';
import { queryClaude, killRunning } from './claude/process.js';
import * as lark from '@larksuiteoapi/node-sdk';

setLogLevel(config.logLevel as 'debug' | 'info' | 'warn' | 'error');

const processingChats = new Set<string>();

async function handleMessage(data: Record<string, unknown>) {
  const msg = parseMessage(data);
  if (!msg) return;

  logger.info(`收到消息 [${msg.chatType}] ${msg.chatId}: ${msg.text.slice(0, 100)}`);

  const text = extractText(msg);

  // 命令处理
  if (text.startsWith('/')) {
    await handleCommand(msg.chatId, text);
    return;
  }

  if (!text && (!msg.imagePaths || msg.imagePaths.length === 0)) return;

  // 新消息中断旧任务
  const killed = killRunning(msg.chatId);
  if (killed) {
    logger.info(`中断旧任务 [${msg.chatId}]`);
  }

  if (processingChats.has(msg.chatId)) {
    await sendText(msg.chatId, '正在处理中，请稍等...');
    return;
  }

  processingChats.add(msg.chatId);
  try {
    const state = getState(msg.chatId);
    let prompt = text || '请描述这张图片';

    // 下载图片转 base64
    let imageData: ImageData | undefined;
    if (msg.imagePaths && msg.imagePaths.length > 0) {
      const img = await downloadImageAsBase64(msg.messageId, msg.imagePaths[0]);
      if (img) imageData = img;
    }

    await handleClaudeQuery(msg.chatId, prompt, {
      sessionId: state.sessionId,
      model: state.model,
      cwd: state.cwd,
      image: imageData,
    });
  } catch (e) {
    logger.error('处理异常:', e);
  } finally {
    processingChats.delete(msg.chatId);
  }
}

async function handleCommand(chatId: string, text: string) {
  const parts = text.trim().split(/\s+/);
  const cmd = parts[0];
  const arg = parts.slice(1).join(' ');

  switch (cmd) {
    case '/help':
      await sendText(chatId, [
        '会话管理：',
        '/new - 开始新会话',
        '/resume - 列出历史会话',
        '/resume <编号> - 恢复指定会话',
        '/stop - 停止当前任务',
        '/status - 查看当前状态',
        '',
        '模型与模式：',
        '/model opus|sonnet|haiku - 切换模型',
        '',
        '工作目录：',
        '/cd <路径> - 切换工作目录',
      ].join('\n'));
      break;

    case '/new':
      await resetSession(chatId);
      await sendText(chatId, '已开始新会话');
      break;

    case '/stop': {
      const killed = killRunning(chatId);
      await sendText(chatId, killed ? '已停止当前任务' : '没有运行中的任务');
      break;
    }

    case '/status': {
      const s = getState(chatId);
      const lines = [
        `Session: ${s.sessionId || '新会话'}`,
        `Model: ${s.model || '默认'}`,
        `CWD: ${s.cwd || config.defaultCwd}`,
      ];
      await sendText(chatId, lines.join('\n'));
      break;
    }

    case '/resume': {
      if (arg && /^\d+$/.test(arg)) {
        // 按编号恢复
        const sessions = await listClaudeSessions(10);
        const idx = parseInt(arg) - 1;
        if (idx >= 0 && idx < sessions.length) {
          await setSessionId(chatId, sessions[idx].id);
          await sendText(chatId, `已恢复会话: ${sessions[idx].title}`);
        } else {
          await sendText(chatId, `无效编号，范围 1-${sessions.length}`);
        }
      } else {
        // 列出历史会话
        const sessions = await listClaudeSessions(10);
        if (sessions.length === 0) {
          await sendText(chatId, '没有历史会话');
          break;
        }
        const list = sessions.map((s, i) => `${i + 1}. ${s.title}`).join('\n');
        await sendText(chatId, `历史会话（/resume <编号> 恢复）：\n${list}`);
      }
      break;
    }

    case '/model': {
      const model = arg.trim();
      if (!model) {
        const s = getState(chatId);
        await sendText(chatId, `当前模型: ${s.model || '默认'}\n用法: /model opus|sonnet|haiku`);
        break;
      }
      await setModel(chatId, model);
      await sendText(chatId, `模型已切换: ${model}`);
      break;
    }

    case '/cd': {
      const dir = arg.trim();
      if (!dir) {
        const s = getState(chatId);
        await sendText(chatId, `当前目录: ${s.cwd || config.defaultCwd}`);
        break;
      }
      await setCwd(chatId, dir);
      await sendText(chatId, `工作目录已切换: ${dir}`);
      break;
    }

    default:
      await sendText(chatId, `未知命令: ${cmd}，输入 /help 查看帮助`);
  }
}

async function handleClaudeQuery(
  chatId: string,
  text: string,
  options: { sessionId?: string; model?: string; cwd?: string; image?: ImageData } = {}
) {
  const cardMsgId = await sendCard(chatId, '⏳ 处理中...', '');

  let currentText = '';
  let lastPatch = 0;

  await queryClaude(chatId, text, {
    onText: async (chunk) => {
      currentText += chunk;
      const now = Date.now();
      if (cardMsgId && now - lastPatch > 1000) {
        lastPatch = now;
        await patchCard(cardMsgId, 'Claude 回复中...', currentText);
      }
    },
    onToolStatus: async (status) => {
      if (cardMsgId) {
        await patchCard(cardMsgId, status, currentText || '');
      }
    },
    onComplete: async (result, sessionId) => {
      if (sessionId) await setSessionId(chatId, sessionId);
      if (cardMsgId) {
        await patchCard(cardMsgId, 'Claude 回复', result || currentText || '(空回复)');
      }
      logger.info(`回复完成 [${chatId}] session=${sessionId}`);
      processingChats.delete(chatId);
    },
    onError: async (error) => {
      logger.error(`错误 [${chatId}]:`, error);
      if (cardMsgId) {
        await patchCard(cardMsgId, '错误', error);
      }
      processingChats.delete(chatId);
    },
  }, {
    sessionId: options.sessionId,
    model: options.model,
    cwd: options.cwd,
    image: options.image ? { base64: options.image.base64, mediaType: options.image.mediaType } : undefined,
  });
}

async function main() {
  logger.info('启动 Feishu Claude Code Channel...');
  logger.info(`App ID: ${config.feishu.appId.slice(0, 8)}...`);
  logger.info(`CWD: ${config.defaultCwd}`);

  await initSessions();

  const wsClient = createWSClient();
  wsClient.start({
    eventDispatcher: new lark.EventDispatcher({}).register({
      'im.message.receive_v1': async (data: Record<string, unknown>) => {
        try { await handleMessage(data); } catch (e) { logger.error('处理消息异常:', e); }
      },
    }),
  });

  logger.info('Bot 已启动，等待飞书消息...');
}

main().catch((e) => {
  logger.error('启动失败:', e);
  process.exit(1);
});
