export interface StreamEvent {
  type: 'text_delta' | 'tool_start' | 'tool_stop' | 'result' | 'system' | 'thinking';
  text?: string;
  toolName?: string;
  toolInput?: Record<string, unknown>;
  result?: string;
  sessionId?: string;
  isPartial?: boolean;
}

const IGNORED_SYSTEM_SUBTYPES = new Set(['hook_started', 'hook_response', 'init']);

export function parseStreamLine(line: string): StreamEvent | null {
  if (!line.trim()) return null;
  try {
    return mapEvent(JSON.parse(line));
  } catch {
    return null;
  }
}

function mapEvent(obj: Record<string, unknown>): StreamEvent | null {
  const type = obj.type as string;

  // stream_event（来自 --include-partial-messages，更细粒度）
  if (type === 'stream_event') {
    return mapStreamEvent(obj.event as Record<string, unknown>);
  }

  // result
  if (type === 'result') {
    return {
      type: 'result',
      result: extractResultText(obj.result),
      sessionId: obj.session_id as string | undefined,
    };
  }

  // system
  if (type === 'system') {
    const subtype = obj.subtype as string | undefined;
    if (subtype && IGNORED_SYSTEM_SUBTYPES.has(subtype)) return null;
    return { type: 'system', sessionId: obj.session_id as string | undefined };
  }

  return null;
}

function mapStreamEvent(evt: Record<string, unknown> | undefined): StreamEvent | null {
  if (!evt) return null;
  const et = evt.type as string;

  if (et === 'content_block_delta') {
    const delta = evt.delta as Record<string, unknown> | undefined;
    if (!delta) return null;
    const dt = delta.type as string;

    if (dt === 'text_delta') {
      const text = (delta.text as string) || '';
      return text ? { type: 'text_delta', text } : null;
    }
    // input_json_delta 是工具参数的增量，暂不处理
    return null;
  }

  if (et === 'content_block_start') {
    const block = evt.content_block as Record<string, unknown> | undefined;
    if (!block) return null;

    if (block.type === 'tool_use') {
      return {
        type: 'tool_start',
        toolName: block.name as string,
      };
    }
    if (block.type === 'thinking') {
      return { type: 'thinking' };
    }
    return null;
  }

  return null;
}

function extractResultText(result: unknown): string {
  if (typeof result === 'string') return result;
  if (Array.isArray(result)) {
    return result
      .filter((c): c is Record<string, unknown> => typeof c === 'object' && c !== null && c.type === 'text')
      .map((c) => String(c.text ?? ''))
      .join('');
  }
  return String(result || '');
}

// 格式化工具调用进度文字
export function formatToolStatus(name: string, input?: Record<string, unknown>): string {
  const brief = toolBrief(name, input);
  return brief ? `🔧 ${name}(${brief})` : `🔧 ${name}`;
}

function toolBrief(name: string, input?: Record<string, unknown>): string {
  if (!input) return '';
  if (['Read', 'Edit', 'Write'].includes(name)) {
    const p = (input.file_path as string) || '';
    return p.split('/').pop() || '';
  }
  if (name === 'Bash') return ((input.command as string) || '').slice(0, 60);
  if (name === 'Grep') return ((input.pattern as string) || '').slice(0, 40);
  if (name === 'Glob') return ((input.pattern as string) || '').slice(0, 40);
  if (name === 'WebSearch') return ((input.query as string) || '').slice(0, 40);
  for (const v of Object.values(input)) {
    if (typeof v === 'string' && v) return v.slice(0, 40);
  }
  return '';
}
