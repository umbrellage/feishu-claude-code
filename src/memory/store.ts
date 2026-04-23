import { readFile, writeFile, mkdir } from 'fs/promises';
import { join } from 'path';
import { logger } from '../utils/logger.js';

const DATA_DIR = 'data/memory';

interface MemoryRecord {
  key: string;
  value: string;
  updatedAt: string;
}

// 确保数据目录存在
async function ensureDir() {
  await mkdir(DATA_DIR, { recursive: true });
}

// 获取记忆文件路径
function getFilePath(scope: string): string {
  return join(DATA_DIR, `${scope.replace(/[^a-zA-Z0-9_-]/g, '_')}.json`);
}

// 读取某个 scope 下的所有记忆
async function loadMemory(scope: string): Promise<MemoryRecord[]> {
  try {
    const data = await readFile(getFilePath(scope), 'utf-8');
    return JSON.parse(data);
  } catch {
    return [];
  }
}

// 保存某个 scope 下的所有记忆
async function saveMemory(scope: string, records: MemoryRecord[]) {
  await ensureDir();
  await writeFile(getFilePath(scope), JSON.stringify(records, null, 2), 'utf-8');
}

// 存储
export async function setMemory(scope: string, key: string, value: string) {
  const records = await loadMemory(scope);
  const existing = records.find((r) => r.key === key);

  if (existing) {
    existing.value = value;
    existing.updatedAt = new Date().toISOString();
  } else {
    records.push({ key, value, updatedAt: new Date().toISOString() });
  }

  await saveMemory(scope, records);
  logger.debug(`记忆已存储: ${scope}/${key}`);
}

// 获取
export async function getMemory(scope: string, key: string): Promise<string | undefined> {
  const records = await loadMemory(scope);
  return records.find((r) => r.key === key)?.value;
}

// 获取所有
export async function getAllMemory(scope: string): Promise<MemoryRecord[]> {
  return loadMemory(scope);
}

// 删除
export async function deleteMemory(scope: string, key: string): Promise<boolean> {
  const records = await loadMemory(scope);
  const index = records.findIndex((r) => r.key === key);

  if (index === -1) return false;

  records.splice(index, 1);
  await saveMemory(scope, records);
  return true;
}
