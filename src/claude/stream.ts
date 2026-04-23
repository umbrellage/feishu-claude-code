export interface StreamEvent {
  type: 'assistant' | 'result' | 'tool_use' | 'tool_result' | 'system';
  subtype?: string;
  text?: string;
  toolName?: string;
  toolInput?: unknown;
  result?: string;
  sessionId?: string;
}

// 不需要转发给用户的系统事件子类型
const IGNORED_SYSTEM_SUBTYPES = new Set([
  'hook_started',
  'hook_response',
  'init',
]);

export function parseStreamLine(line: string): StreamEvent | null {
  if (!line.trim()) return null;

  try {
    const obj = JSON.parse(line);
    return mapEvent(obj);
  } catch {
    return { type: 'assistant', text: line };
  }
}

function mapEvent(obj: Record<string, unknown>): StreamEvent | null {
  const type = obj.type as string;

  switch (type) {
    case 'assistant': {
      const msg = obj.message as Record<string, unknown> | undefined;
      const text = msg?.content
        ? extractTextFromContent(msg.content as unknown[])
        : (obj.text as string | undefined);
      // 跳过只有 thinking 没有 text 的事件
      if (!text) return null;
      return { type: 'assistant', text };
    }

    case 'result':
      return {
        type: 'result',
        subtype: obj.subtype as string | undefined,
        result: obj.result as string,
        text: obj.result as string,
        sessionId: obj.session_id as string | undefined,
      };

    case 'tool_use':
      return {
        type: 'tool_use',
        toolName: obj.name as string,
        toolInput: obj.input,
      };

    case 'tool_result':
      return {
        type: 'tool_result',
        text: typeof obj.content === 'string' ? obj.content : JSON.stringify(obj.content),
      };

    case 'system': {
      const subtype = obj.subtype as string | undefined;
      // 过滤掉 hook/init 等噪音事件
      if (subtype && IGNORED_SYSTEM_SUBTYPES.has(subtype)) return null;
      return {
        type: 'system',
        subtype,
        text: obj.message as string | undefined,
      };
    }

    default:
      if (obj.text) return { type: 'assistant', text: obj.text as string };
      return null;
  }
}

function extractTextFromContent(content: unknown[]): string {
  return content
    .filter((c): c is Record<string, unknown> => typeof c === 'object' && c !== null)
    .filter((c) => c.type === 'text')
    .map((c) => String(c.text ?? ''))
    .join('');
}
