import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ComponentDefinition } from '@agent-ui/core-runtime';
import {
  executeCurlAction,
  prepareCurlAction,
  redactCurlOutput,
} from './executor.js';
import { formatCurlTextSummary } from './formatter.js';
import {
  curlInputSchema,
  type CurlInput,
  type CurlSummary,
  type CurlUiPayload,
  type NormalizedCurlRequest,
} from './schema.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const curlViewerComponent: ComponentDefinition<
  CurlInput,
  NormalizedCurlRequest,
  CurlSummary,
  CurlUiPayload
> = {
  id: 'curl-viewer',
  title: 'cURL Viewer',
  description:
    'cURL 명령 또는 구조화 HTTP 요청을 안전하게 파싱·시각화·실행합니다. 상태 변경 요청(POST/PUT/PATCH/DELETE)과 사설망/로컬호스트 접근은 실행 전 승인 카드로 보류됩니다.',
  inputSchema: curlInputSchema,
  uiEntryPath: path.join(__dirname, '..', 'dist', 'index.html'),
  entrypoints: [
    { type: 'aux_pane', title: 'cURL Viewer' },
    { type: 'global', title: 'cURL Viewer' },
  ],
  emptyLaunchHint: 'cURL Viewer가 열렸습니다. 요청을 입력하고 Send를 누르거나 에이전트에 curl 명령 분석을 요청하세요.',
  isEmptyInput: (input) => !input.rawCommand && !input.structuredRequest,
  csp: {
    connectDomains: [],
    resourceDomains: [],
  },
  redactOutput: redactCurlOutput,
  prepare: prepareCurlAction,
  execute: executeCurlAction,
  formatTextSummary: formatCurlTextSummary,
};

export default curlViewerComponent;
