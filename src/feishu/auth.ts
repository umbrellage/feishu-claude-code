import * as lark from '@larksuiteoapi/node-sdk';
import { config } from '../config.js';
import { logger } from '../utils/logger.js';

// 飞书 API 客户端（用于发消息、更新卡片等）
export const feishuClient = new lark.Client({
  appId: config.feishu.appId,
  appSecret: config.feishu.appSecret,
});

// 飞书 WebSocket 客户端（用于接收消息）
export function createWSClient() {
  const wsClient = new lark.WSClient({
    appId: config.feishu.appId,
    appSecret: config.feishu.appSecret,
    loggerLevel: lark.LoggerLevel.info,
  });

  logger.info('飞书 WebSocket 客户端已创建');
  return wsClient;
}
