import cron from 'node-cron';
import { logger } from '../utils/logger.js';
import { queryClaude } from '../claude/process.js';
import { sendText } from '../feishu/message.js';

interface CronJob {
  id: string;
  chatId: string;
  expression: string;
  message: string;
  task: cron.ScheduledTask;
  createdAt: Date;
}

const jobs = new Map<string, CronJob>();
let jobCounter = 0;

// 创建定时任务
export function createCronJob(chatId: string, expression: string, message: string): string {
  // 验证 cron 表达式
  if (!cron.validate(expression)) {
    throw new Error(`无效的 cron 表达式: ${expression}`);
  }

  const id = `cron_${++jobCounter}`;

  const task = cron.schedule(expression, async () => {
    logger.info(`定时任务 [${id}] 触发: ${message}`);

    try {
      await new Promise<void>((resolve, reject) => {
        queryClaude(message, undefined, {
          onEvent: () => {},
          onComplete: async (result) => {
            await sendText(chatId, `[定时任务 ${id}]\n\n${result}`);
            resolve();
          },
          onError: async (error) => {
            await sendText(chatId, `[定时任务 ${id}] 执行失败: ${error}`);
            reject(new Error(error));
          },
        });
      });
    } catch (e) {
      logger.error(`定时任务 [${id}] 执行失败:`, e);
    }
  });

  const job: CronJob = { id, chatId, expression, message, task, createdAt: new Date() };
  jobs.set(id, job);

  logger.info(`定时任务已创建: ${id} - "${expression}" - "${message}"`);
  return id;
}

// 删除定时任务
export function deleteCronJob(id: string): boolean {
  const job = jobs.get(id);
  if (!job) return false;

  job.task.stop();
  jobs.delete(id);
  logger.info(`定时任务已删除: ${id}`);
  return true;
}

// 列出所有定时任务
export function listCronJobs(chatId?: string): string[] {
  const filtered = chatId
    ? Array.from(jobs.values()).filter((j) => j.chatId === chatId)
    : Array.from(jobs.values());

  return filtered.map(
    (j) => `${j.id} | ${j.expression} | "${j.message}" | 创建于 ${j.createdAt.toISOString()}`
  );
}
