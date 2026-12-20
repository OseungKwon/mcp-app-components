import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ComponentDefinition, UiBlock } from '@agent-ui/core-runtime';
import { z } from 'zod';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const inputSchema = z.object({
  title: z.string().optional().describe('화면 상단 제목'),
  query: z.string().optional().describe('실행한 SQL 쿼리'),
  database: z.string().optional().describe('데이터베이스 또는 연결 이름'),
  executionTimeMs: z.number().nonnegative().optional().describe('쿼리 실행 시간(ms)'),
  columns: z.array(z.string()).optional().describe('결과 컬럼명 목록 (생략 시 rows 키에서 자동 추론)'),
  rows: z.array(z.record(z.string(), z.unknown())).optional().describe('쿼리 결과 행 목록'),
  totalRows: z.number().int().nonnegative().optional().describe('전체 행 수 (LIMIT 적용 시)'),
  sessionId: z.string().optional(),
});

type Input = z.infer<typeof inputSchema>;
type UiPayload = Input;
interface Summary {
  title: string;
  mode: string;
}

function resolveColumns(payload: Input): string[] {
  if (payload.columns && payload.columns.length > 0) {
    return payload.columns;
  }
  const seen = new Set<string>();
  for (const row of payload.rows ?? []) {
    for (const key of Object.keys(row)) {
      seen.add(key);
    }
  }
  return Array.from(seen);
}

function formatCell(value: unknown): string {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'object') {
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }
  return String(value);
}

const component: ComponentDefinition<Input, Input, Summary, UiPayload> = {
  id: 'sql-result-viewer',
  title: 'SQL Result Viewer',
  description:
    'SQL 쿼리 결과 표를 표시하고 사용자가 선택한 행들을 에이전트에 전달하는 커스텀 UI 컴포넌트입니다.',
  inputSchema,
  uiEntryPath: path.join(__dirname, '..', 'dist', 'index.html'),
  entrypoints: [{ type: 'aux_pane', title: 'SQL Result Viewer' }],
  emptyLaunchHint: 'SQL Result Viewer가 열렸습니다. 에이전트가 SQL 쿼리 결과를 전달하면 여기에 표시됩니다.',
  isEmptyInput: (input) => !input.query && (!input.rows || input.rows.length === 0) && (!input.columns || input.columns.length === 0),
  toUiDocument: (ctx) => {
    const payload = ctx.uiPayload;
    if (!payload) return null;
    const rows = payload.rows ?? [];
    const columns = resolveColumns(payload);

    const kvItems = [
      ...(payload.database ? [{ key: 'DB', value: payload.database }] : []),
      {
        key: '결과 행 수',
        value:
          payload.totalRows !== undefined && payload.totalRows > rows.length
            ? `${rows.length} / ${payload.totalRows}행`
            : `${rows.length}행`,
      },
      { key: '컬럼 수', value: `${columns.length}개` },
      ...(payload.executionTimeMs !== undefined
        ? [{ key: '실행 시간', value: `${payload.executionTimeMs} ms` }]
        : []),
    ];

    const blocks: UiBlock[] = [
      {
        type: 'kv',
        title: '쿼리 요약',
        items: kvItems,
      },
    ];

    if (payload.query) {
      blocks.push({
        type: 'code',
        title: 'SQL',
        language: 'sql',
        content: payload.query,
      });
    }

    blocks.push({
      type: 'table',
      title: '쿼리 결과',
      columns: columns.length > 0 ? columns : ['(no columns)'],
      rows: rows.map((row) => columns.map((col) => formatCell(row[col]))),
    });

    return {
      title: payload.title || 'SQL Result Viewer',
      subtitle: payload.database,
      status: 'info',
      blocks,
    };
  },
};

export default component;
