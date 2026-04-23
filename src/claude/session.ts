import { readFile, writeFile, mkdir } from 'fs/promises';
import { join } from 'path';
import { logger } from '../utils/logger.js';

const SESSION_FILE = 'data/sessions.json';

interface SessionMap {
  [chatId: string]: string; // chat_id → session_id
}

let sessions: SessionMap = {};

// 从磁盘加载
async function load() {
  try {
    const data = await readFile(SESSION_FILE, 'utf-8');
    sessions = JSON.parse(data);
    logger.info(`已加载 ${Object.keys(sessions).length} 个会话`);
  } catch {
    sessions = {};
  }
}

// 保存到磁盘
async function save() {
  await mkdir('data', { recursive: true });
  await writeFile(SESSION_FILE, JSON.stringify(sessions, null, 2), 'utf-8');
}

export async function initSessions() {
  await load();
}

export function getSessionId(chatId: string): string | undefined {
  return sessions[chatId];
}

export async function setSession(chatId: string, sessionId: string) {
  sessions[chatId] = sessionId;
  await save();
  logger.info(`会话更新: ${chatId} → ${sessionId}`);
}

export async function resetSession(chatId: string) {
  delete sessions[chatId];
  await save();
  logger.info(`会话重置: ${chatId}`);
}

export function listSessions(): string[] {
  return Object.entries(sessions).map(([k, v]) => `${k} → ${v}`);
}
