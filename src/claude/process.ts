import { spawn, type ChildProcess } from 'child_process';
import { config } from '../config.js';
import { logger } from '../utils/logger.js';
import { parseStreamLine, type StreamEvent } from './stream.js';

export interface ClaudeProcessCallbacks {
  onEvent: (event: StreamEvent) => void;
  onComplete: (fullText: string, claudeSessionId?: string) => void;
  onError: (error: string) => void;
}

// 启动 Claude Code CLI 处理消息
export function queryClaude(
  message: string,
  sessionId: string | undefined,
  callbacks: ClaudeProcessCallbacks,
  filePaths: string[] = []
): ChildProcess {
  const args = ['-p', message, '--output-format', 'stream-json', '--verbose'];

  if (sessionId) {
    args.push('--resume', sessionId);
  }

  if (config.claude.skipPermissions) {
    args.push('--dangerously-skip-permissions');
  }

  // 图片/文件路径直接作为参数传给 claude
  for (const fp of filePaths) {
    args.push(fp);
  }

  logger.info(`启动 Claude CLI: claude ${args.join(' ')}`);

  const proc = spawn(config.claude.cliPath, args, {
    env: { ...process.env, FORCE_COLOR: '0' },
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  let buffer = '';
  let fullText = '';
  let stderrText = '';
  let claudeSessionId: string | undefined;

  proc.stdout.on('data', (chunk: Buffer) => {
    buffer += chunk.toString();
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';

    for (const line of lines) {
      const event = parseStreamLine(line);
      if (!event) continue;

      if (event.sessionId) {
        claudeSessionId = event.sessionId;
      }

      if (event.type === 'assistant' && event.text) {
        fullText += event.text;
      }

      callbacks.onEvent(event);
    }
  });

  proc.stderr.on('data', (chunk: Buffer) => {
    stderrText += chunk.toString();
  });

  proc.on('close', (code) => {
    if (buffer.trim()) {
      const event = parseStreamLine(buffer);
      if (event) {
        if (event.sessionId) claudeSessionId = event.sessionId;
        if (event.type === 'assistant' && event.text) fullText += event.text;
        callbacks.onEvent(event);
      }
    }

    if (code === 0) {
      callbacks.onComplete(fullText || '', claudeSessionId);
    } else {
      const stderr = stderrText.trim();
      logger.error(`Claude CLI stderr: ${stderr}`);
      callbacks.onError(`Claude CLI 退出码: ${code}\n${stderr}`);
    }
  });

  proc.on('error', (err) => {
    callbacks.onError(`启动 Claude CLI 失败: ${err.message}`);
  });

  return proc;
}
