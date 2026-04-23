import { spawn, type ChildProcess } from 'child_process';
import { readFile } from 'fs/promises';
import { basename } from 'path';
import { config } from '../config.js';
import { logger } from '../utils/logger.js';
import { parseStreamLine, formatToolStatus, type StreamEvent } from './stream.js';

export interface ClaudeCallbacks {
  onText: (chunk: string) => Promise<void>;
  onToolStatus: (status: string) => Promise<void>;
  onComplete: (result: string, sessionId?: string) => Promise<void>;
  onError: (error: string) => Promise<void>;
}

export interface ClaudeOptions {
  sessionId?: string;
  model?: string;
  cwd?: string;
  image?: { base64: string; mediaType: string }; // base64 图片
}

// 每个 chat 的运行中进程（用于中断）
const runningProcesses = new Map<string, ChildProcess>();

const IDLE_TIMEOUT = 300_000; // 5 分钟无输出
const CHECK_INTERVAL = 30_000; // 30 秒检查一次

// 检查进程是否有活跃子进程（编译/下载中）
function hasChildren(pid: number): boolean {
  try {
    const result = spawn('pgrep', ['-P', String(pid)], { stdio: 'pipe' });
    return new Promise<boolean>((resolve) => {
      result.on('close', (code) => resolve(code === 0));
    }) as unknown as boolean; // sync fallback
  } catch {
    return false;
  }
}

export function killRunning(chatId: string): boolean {
  const proc = runningProcesses.get(chatId);
  if (!proc || proc.exitCode !== null) return false;
  proc.kill('SIGTERM');
  setTimeout(() => {
    if (proc.exitCode === null) proc.kill('SIGKILL');
  }, 5000);
  runningProcesses.delete(chatId);
  return true;
}

export async function queryClaude(
  chatId: string,
  message: string,
  callbacks: ClaudeCallbacks,
  options: ClaudeOptions = {}
): Promise<void> {
  // 先杀掉同一个 chat 的旧任务
  killRunning(chatId);

  const { sessionId, model, cwd, image } = options;
  const isImageMode = !!image;

  // 构建命令
  const args = [
    '--print',
    '--output-format', 'stream-json',
    '--verbose',
    '--include-partial-messages',
    '--permission-mode', config.claude.permissionMode,
  ];

  if (sessionId) args.push('--resume', sessionId);
  if (model) args.push('--model', model);

  // 图片模式用 --input-format stream-json
  if (isImageMode) {
    args.push('--input-format', 'stream-json');
  }

  logger.info(`启动 Claude CLI: claude ${args.join(' ')} [${isImageMode ? 'image' : 'text'}]`);

  const proc = spawn(config.claude.cliPath, args, {
    cwd: cwd || config.defaultCwd,
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, FORCE_COLOR: '0' },
  });

  runningProcesses.set(chatId, proc);

  // 写入消息
  if (isImageMode) {
    const payload = JSON.stringify({
      type: 'user',
      message: {
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: image!.mediaType, data: image!.base64 } },
          { type: 'text', text: message },
        ],
      },
    }) + '\n';
    proc.stdin.write(payload);
  } else {
    proc.stdin.write(message + '\n');
  }
  proc.stdin.end();

  // 解析输出
  let buffer = '';
  let fullText = '';
  let stderrText = '';
  let sessionId_: string | undefined;
  let lastOutput = Date.now();

  proc.stdout.on('data', (chunk: Buffer) => {
    lastOutput = Date.now();
    buffer += chunk.toString();
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';

    for (const line of lines) {
      const event = parseStreamLine(line);
      if (!event) continue;

      if (event.sessionId) sessionId_ = event.sessionId;

      switch (event.type) {
        case 'text_delta':
          fullText += event.text;
          callbacks.onText(event.text!);
          break;
        case 'tool_start':
          callbacks.onToolStatus(formatToolStatus(event.toolName!));
          break;
        case 'thinking':
          callbacks.onToolStatus('💭 思考中...');
          break;
        case 'result':
          if (event.sessionId) sessionId_ = event.sessionId;
          if (event.result) fullText = event.result;
          break;
      }
    }
  });

  proc.stderr.on('data', (chunk: Buffer) => {
    stderrText += chunk.toString();
  });

  // 智能超时检测
  const timer = setInterval(() => {
    if (proc.exitCode !== null) { clearInterval(timer); return; }
    if (Date.now() - lastOutput > CHECK_INTERVAL) {
      // TODO: async child check - simplified for now
      if (Date.now() - lastOutput > IDLE_TIMEOUT) {
        logger.warn(`Claude 执行超时 [${chatId}]`);
        proc.kill('SIGTERM');
        clearInterval(timer);
      }
    }
  }, CHECK_INTERVAL);

  proc.on('close', async (code) => {
    clearInterval(timer);
    runningProcesses.delete(chatId);

    // 处理 buffer 中剩余数据
    if (buffer.trim()) {
      const event = parseStreamLine(buffer);
      if (event?.sessionId) sessionId_ = event.sessionId;
      if (event?.type === 'result' && event.result) fullText = event.result;
      if (event?.type === 'text_delta' && event.text) {
        fullText += event.text;
        await callbacks.onText(event.text);
      }
    }

    if (code === 0) {
      await callbacks.onComplete(fullText || '', sessionId_);
    } else {
      // resume 失败自动降级：无 stderr 且无输出时重试新会话
      if (sessionId && !stderrText.trim() && !fullText) {
        logger.info(`Resume 失败 [${chatId}]，自动降级新会话`);
        await queryClaude(chatId, message, callbacks, { ...options, sessionId: undefined });
        return;
      }
      if (fullText) {
        await callbacks.onComplete(fullText, sessionId_);
      } else {
        await callbacks.onError(`Claude CLI 退出码: ${code}\n${stderrText.trim().slice(0, 500)}`);
      }
    }
  });

  proc.on('error', async (err) => {
    clearInterval(timer);
    runningProcesses.delete(chatId);
    await callbacks.onError(`启动 Claude CLI 失败: ${err.message}`);
  });
}
