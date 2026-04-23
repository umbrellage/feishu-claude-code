import * as lark from '@larksuiteoapi/node-sdk';
import { mkdir } from 'fs/promises';
import { join, resolve } from 'path';
import { feishuClient } from './auth.js';
import { logger } from '../utils/logger.js';

export interface ImageData {
  base64: string;
  mediaType: string;
}

export interface FeishuMessage {
  messageId: string;
  chatId: string;
  userId: string;
  chatType: 'p2p' | 'group';
  text: string;
  imagePaths?: string[];
  raw: unknown;
}

const TMP_DIR = resolve('data/tmp');

// 解析飞书消息事件
export function parseMessage(data: Record<string, unknown>): FeishuMessage | null {
  try {
    const sender = data.sender as { sender_id: { user_id: string }; sender_type: string };
    const message = data.message as {
      message_id: string;
      chat_id: string;
      chat_type: string;
      message_type: string;
      content: string;
    };

    const content = JSON.parse(message.content);
    let text = '';
    const imagePaths: string[] = [];

    switch (message.message_type) {
      case 'text':
        text = (content.text || '').trim();
        break;

      case 'image': {
        // 图片消息：下载图片，构建描述性文本
        const imageKey = content.image_key as string;
        if (imageKey) {
          text = '[用户发送了一张图片]';
          // 异步下载图片，先返回消息，图片路径后续填充
          imagePaths.push(imageKey);
        }
        break;
      }

      case 'post':
        // 富文本消息：提取纯文本和图片
        text = extractPostContent(content, imagePaths);
        break;

      default:
        logger.debug('不支持的消息类型:', message.message_type);
        return null;
    }

    if (!text && imagePaths.length === 0) return null;

    return {
      messageId: message.message_id,
      chatId: message.chat_id,
      userId: sender.sender_id.user_id,
      chatType: message.chat_type as 'p2p' | 'group',
      text: text || '(图片消息)',
      imagePaths,
      raw: data,
    };
  } catch (e) {
    logger.error('解析飞书消息失败:', e);
    return null;
  }
}

// 提取富文本内容
function extractPostContent(content: Record<string, unknown>, imageKeys: string[]): string {
  const parts: string[] = [];
  const contentArr = content.content as Array<Array<Record<string, unknown>>>;

  if (!Array.isArray(contentArr)) return '';

  for (const line of contentArr) {
    for (const element of line) {
      const tag = element.tag as string;
      if (tag === 'text') {
        parts.push(element.text as string);
      } else if (tag === 'a') {
        parts.push(`[${element.text as string}](${element.href as string})`);
      } else if (tag === 'at') {
        // @某人，跳过
      } else if (tag === 'image') {
        const imageKey = element.image_key as string;
        if (imageKey) {
          imageKeys.push(imageKey);
          parts.push('[图片]');
        }
      }
    }
    parts.push('\n');
  }

  return parts.join('').trim();
}

// 下载飞书图片并转 base64
export async function downloadImageAsBase64(messageId: string, imageKey: string): Promise<ImageData | null> {
  try {
    await mkdir(TMP_DIR, { recursive: true });
    const tmpPath = join(TMP_DIR, `${imageKey}.png`);

    const resp = await feishuClient.im.messageResource.get({
      path: { message_id: messageId, file_key: imageKey },
      params: { type: 'image' },
    });

    await resp.writeFile(tmpPath);

    const { readFile } = await import('fs/promises');
    const buf = await readFile(tmpPath);
    const base64 = buf.toString('base64');

    logger.info(`图片已下载转 base64: ${tmpPath} (${buf.length} bytes)`);
    return { base64, mediaType: 'image/png' };
  } catch (e) {
    logger.error('下载图片失败:', e);
    return null;
  }
}

// 群聊中去掉 @
export function extractText(message: FeishuMessage, botUserId?: string): string {
  let text = message.text;
  if (message.chatType === 'group' && botUserId) {
    text = text.replace(new RegExp(`@_user_\\d+`, 'g'), '').trim();
  }
  return text;
}

// 发送文本消息
export async function sendText(chatId: string, text: string) {
  try {
    const resp = await feishuClient.im.message.create({
      params: { receive_id_type: 'chat_id' },
      data: {
        receive_id: chatId,
        msg_type: 'text',
        content: JSON.stringify({ text }),
      },
    });
    return resp.data?.message_id;
  } catch (e) {
    logger.error('发送文本消息失败:', e);
    return undefined;
  }
}

// 发送卡片消息
export async function sendCard(chatId: string, title: string, content: string) {
  try {
    const card = buildStreamCard(title, content);
    const resp = await feishuClient.im.message.create({
      params: { receive_id_type: 'chat_id' },
      data: {
        receive_id: chatId,
        msg_type: 'interactive',
        content: JSON.stringify(card),
      },
    });
    return resp.data?.message_id;
  } catch (e) {
    logger.error('发送卡片消息失败:', e);
    return undefined;
  }
}

// 更新卡片内容
export async function patchCard(messageId: string, title: string, content: string) {
  try {
    const card = buildStreamCard(title, content);
    await feishuClient.im.message.patch({
      path: { message_id: messageId },
      data: {
        content: JSON.stringify(card),
      },
    });
  } catch (e) {
    logger.error('更新卡片失败:', e);
  }
}

function buildStreamCard(title: string, content: string) {
  const maxLen = 4000;
  const truncated = content.length > maxLen
    ? content.slice(0, maxLen) + '\n\n... (内容过长已截断)'
    : content;

  return {
    config: { wide_screen_mode: true },
    header: {
      title: { tag: 'plain_text', content: title },
      template: 'blue',
    },
    elements: [
      { tag: 'markdown', content: truncated },
    ],
  };
}
