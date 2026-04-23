import { runAgent, type Agent } from './router.js';
import { queryClaude, type ClaudeProcessCallbacks } from '../claude/process.js';
import { logger } from '../utils/logger.js';

// 串行 Pipeline：依次执行多个 Agent，前一个的输出作为后一个的输入
export function runPipeline(
  pipelineAgents: Agent[],
  message: string,
  sessionId: string | undefined,
  callbacks: ClaudeProcessCallbacks
) {
  if (pipelineAgents.length === 0) {
    callbacks.onError('Pipeline 为空');
    return;
  }

  if (pipelineAgents.length === 1) {
    runAgent(pipelineAgents[0], message, sessionId, callbacks);
    return;
  }

  let currentInput = message;
  let step = 0;

  function runNext() {
    const agent = pipelineAgents[step];
    logger.info(`Pipeline step ${step + 1}/${pipelineAgents.length}: [${agent.name}]`);

    queryClaude(
      agent.preprocess ? agent.preprocess(currentInput) : currentInput,
      sessionId,
      {
        onEvent: (event) => {
          // 中间步骤只转发结果事件
          if (step === pipelineAgents.length - 1) {
            callbacks.onEvent(event);
          }
        },
        onComplete: (result) => {
          currentInput = result;
          step++;

          if (step < pipelineAgents.length) {
            runNext();
          } else {
            callbacks.onComplete(currentInput);
          }
        },
        onError: callbacks.onError,
      }
    );
  }

  runNext();
}

// 并行执行：同时启动多个 Agent，合并结果
export async function runParallel(
  parallelAgents: Agent[],
  message: string,
  sessionId: string | undefined,
  callbacks: ClaudeProcessCallbacks
) {
  if (parallelAgents.length === 0) {
    callbacks.onError('Parallel agents 为空');
    return;
  }

  const results = await Promise.all(
    parallelAgents.map(
      (agent) =>
        new Promise<string>((resolve, reject) => {
          logger.info(`Parallel agent [${agent.name}] 启动`);
          queryClaude(
            agent.preprocess ? agent.preprocess(message) : message,
            sessionId,
            {
              onEvent: () => {}, // 并行模式不实时转发
              onComplete: resolve,
              onError: reject,
            }
          );
        })
    )
  );

  const combined = results
    .map((r, i) => `## ${parallelAgents[i].name}\n\n${r}`)
    .join('\n\n---\n\n');

  callbacks.onEvent({ type: 'result', result: combined, text: combined });
  callbacks.onComplete(combined);
}
