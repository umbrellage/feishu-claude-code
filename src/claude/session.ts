import { readFile, writeFile, mkdir, readdir, stat } from 'fs/promises';
import { join, resolve } from 'path';
import { homedir } from 'os';
import { logger } from '../utils/logger.js';

const SESSION_FILE = 'data/sessions.json';
const CLAUDE_DIR = join(homedir(), '.claude');
const HISTORY_FILE = join(CLAUDE_DIR, 'history.jsonl');

// chat_id → { sessionId, model, cwd }
interface ChatState {
  sessionId?: string;
  model?: string;
  cwd?: string;
}

let states: Record<string, ChatState> = {};

export async function initSessions() {
  try {
    states = JSON.parse(await readFile(SESSION_FILE, 'utf-8'));
  } catch { states = {}; }
  logger.info(`会话管理器初始化，${Object.keys(states).length} 个聊天`);
}

async function save() {
  await mkdir('data', { recursive: true });
  await writeFile(SESSION_FILE, JSON.stringify(states, null, 2), 'utf-8');
}

export function getState(chatId: string): ChatState {
  if (!states[chatId]) states[chatId] = {};
  return states[chatId];
}

export async function setSessionId(chatId: string, sessionId: string) {
  if (!states[chatId]) states[chatId] = {};
  states[chatId].sessionId = sessionId;
  await save();
  logger.info(`会话更新: ${chatId} → ${sessionId}`);
}

export async function setModel(chatId: string, model: string) {
  if (!states[chatId]) states[chatId] = {};
  states[chatId].model = model;
  await save();
}

export async function setCwd(chatId: string, cwd: string) {
  if (!states[chatId]) states[chatId] = {};
  states[chatId].cwd = cwd;
  await save();
}

export async function resetSession(chatId: string) {
  if (states[chatId]) {
    delete states[chatId].sessionId;
    await save();
  }
  logger.info(`会话重置: ${chatId}`);
}

// 从 ~/.claude/history.jsonl 读取会话列表
export async function listClaudeSessions(limit = 10): Promise<Array<{ id: string; title: string; ts: number }>> {
  const sessions: Map<string, { id: string; title: string; ts: number }> = new Map();

  try {
    const data = await readFile(HISTORY_FILE, 'utf-8');
    for (const line of data.split('\n')) {
      if (!line.trim()) continue;
      try {
        const entry = JSON.parse(line);
        const sid = entry.sessionId as string;
        if (!sid) continue;
        sessions.set(sid, {
          id: sid,
          title: (entry.display as string || sid).slice(0, 60),
          ts: entry.timestamp as number || 0,
        });
      } catch {}
    }
  } catch {
    logger.warn('无法读取 ~/.claude/history.jsonl');
  }

  return Array.from(sessions.values())
    .sort((a, b) => b.ts - a.ts)
    .slice(0, limit);
}
