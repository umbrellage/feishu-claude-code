import { queryClaude, type ClaudeProcessCallbacks } from '../claude/process.js';
import { logger } from '../utils/logger.js';

export interface Agent {
  name: string;
  description: string;
  systemPrompt?: string;
  preprocess?: (message: string) => string;
  postprocess?: (result: string) => string;
}

// 预定义的 Agents
const agents: Record<string, Agent> = {
  default: {
    name: '默认助手',
    description: '通用 Claude Code 助手',
  },
  code: {
    name: '编程助手',
    description: '专注于代码实现和修改',
    preprocess: (msg) => `你是一个专业的编程助手。请直接编写代码，不要过多解释。\n\n${msg}`,
  },
  review: {
    name: '代码审查',
    description: '代码审查和质量分析',
    preprocess: (msg) => `你是一个严格的代码审查员。请从以下维度审查代码：正确性、可读性、安全性、性能。\n\n${msg}`,
  },
  architect: {
    name: '架构师',
    description: '系统架构和技术方案设计',
    preprocess: (msg) => `你是一个资深系统架构师。请提供详细的技术方案，包括架构图、技术选型、风险评估。\n\n${msg}`,
  },
};

// 从消息中提取命令和内容
export function parseCommand(text: string): { command: string; agent: Agent; content: string } {
  const cmdMatch = text.match(/^\/(\w+)\s*(.*)/s);

  if (!cmdMatch) {
    return { command: '', agent: agents.default, content: text };
  }

  const [, cmd, content] = cmdMatch;
  const agent = agents[cmd] || agents.default;

  return { command: cmd, agent, content };
}

// 列出所有可用的 Agent
export function listAgents(): string {
  return Object.entries(agents)
    .filter(([key]) => key !== 'default')
    .map(([key, a]) => `/${key} - ${a.description}`)
    .join('\n');
}

// 使用指定 Agent 处理消息
export function runAgent(
  agent: Agent,
  message: string,
  sessionId: string | undefined,
  callbacks: ClaudeProcessCallbacks
) {
  const processedMessage = agent.preprocess ? agent.preprocess(message) : message;

  logger.info(`Agent [${agent.name}] 处理消息`);

  return queryClaude(processedMessage, sessionId, {
    onEvent: callbacks.onEvent,
    onComplete: (result) => {
      const finalResult = agent.postprocess ? agent.postprocess(result) : result;
      callbacks.onComplete(finalResult);
    },
    onError: callbacks.onError,
  });
}
