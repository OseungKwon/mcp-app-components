import type { NormalizedCurlRequest } from './schema.js';

const BLOCKED_FILE_FLAGS = new Set([
  '-o',
  '--output',
  '-O',
  '--remote-name',
  '-K',
  '--config',
  '-F',
  '--form',
  '--form-string',
  '-c',
  '--cookie-jar',
  '-n',
  '--netrc',
  '--netrc-file',
  '--netrc-optional',
  '-E',
  '--cert',
  '--key',
  '--cacert',
  '--capath',
  '-T',
  '--upload-file',
  '-D',
  '--dump-header',
]);

const PROTECTED_HEADERS = new Set([
  'host',
  'content-length',
  'transfer-encoding',
  'connection',
]);

const HARMLESS_IGNORED_FLAGS = new Set([
  '-s',
  '--silent',
  '-S',
  '--show-error',
  '-v',
  '--verbose',
  '-i',
  '--include',
  '--compressed',
  '--globoff',
  '-g',
]);

/**
 * 환경변수($VAR) · 명령 치환($(..), `..`) 확장이 완전히 비활성화된 셸 토크나이저.
 */
export function tokenizeCurlCommand(input: string): string[] {
  const tokens: string[] = [];
  let current = '';
  let quote: "'" | '"' | null = null;
  let hasToken = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!;

    // 백슬래시 라인 계속 (개행 제거)
    if (ch === '\\' && quote !== "'") {
      const next = input[i + 1];
      if (next === '\n') {
        i++;
        continue;
      }
      if (next === '\r' && input[i + 2] === '\n') {
        i += 2;
        continue;
      }
      if (next !== undefined) {
        current += next;
        hasToken = true;
        i++;
        continue;
      }
    }

    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      hasToken = true;
      continue;
    }

    if (ch === "'" || ch === '"') {
      quote = ch;
      hasToken = true;
      continue;
    }

    if (/\s/.test(ch)) {
      if (hasToken) {
        tokens.push(current);
        current = '';
        hasToken = false;
      }
      continue;
    }

    current += ch;
    hasToken = true;
  }

  if (quote) {
    throw new Error('닫히지 않은 따옴표가 있습니다.');
  }
  if (hasToken) tokens.push(current);
  return tokens;
}

function rejectFileRef(flag: string, value: string): void {
  if (value.startsWith('@') || value.includes('=@') || value.includes('=<')) {
    throw new Error(`보안 차단: ${flag} 옵션의 로컬 파일 참조(@file / <file)는 허용되지 않습니다.`);
  }
  if (flag === '--data-urlencode' && /@/.test(value) && !/^[^=]+=$/.test(value)) {
    const atIdx = value.indexOf('@');
    if (atIdx === 0 || (atIdx > 0 && value[atIdx - 1] !== '=' && !value.includes('='))) {
      throw new Error(`보안 차단: ${flag} 옵션의 로컬 파일 참조(@file)는 허용되지 않습니다.`);
    }
    if (value.startsWith('@')) {
      throw new Error(`보안 차단: ${flag} 옵션의 로컬 파일 참조(@file)는 허용되지 않습니다.`);
    }
  }
}

/**
 * Allowlist 기반 cURL 파서 (설계서 v2.2 §4.1)
 */
export function parseCurlCommand(rawCommand: string): NormalizedCurlRequest {
  const tokens = tokenizeCurlCommand(rawCommand.trim());
  if (tokens.length === 0) {
    throw new Error('빈 cURL 명령입니다.');
  }

  let startIdx = 0;
  if (tokens[0] === 'curl') {
    startIdx = 1;
  } else {
    throw new Error('명령은 curl로 시작해야 합니다.');
  }

  let method: string | null = null;
  let rawUrl: string | null = null;
  const headers: Array<{ key: string; value: string; enabled: boolean }> = [];
  const bodyParts: string[] = [];
  const warnings: string[] = [];
  let followRedirects = false;

  const takeValue = (i: number, flag: string): [string, number] => {
    const next = tokens[i + 1];
    if (next === undefined) {
      throw new Error(`${flag} 옵션의 값이 누락되었습니다.`);
    }
    return [next, i + 1];
  };

  for (let i = startIdx; i < tokens.length; i++) {
    const token = tokens[i]!;

    // --flag=value 형태 분해
    const eqIdx = token.startsWith('--') ? token.indexOf('=') : -1;
    const flag = eqIdx > 0 ? token.slice(0, eqIdx) : token;
    const inlineValue = eqIdx > 0 ? token.slice(eqIdx + 1) : undefined;

    if (BLOCKED_FILE_FLAGS.has(flag)) {
      throw new Error(`보안 차단: 로컬 파일/설정 접근 플래그(${flag})는 허용되지 않습니다.`);
    }

    if (HARMLESS_IGNORED_FLAGS.has(flag)) {
      warnings.push(`지원되지 않거나 불필요한 플래그(${flag})가 무시되었습니다.`);
      continue;
    }

    if (flag === '-X' || flag === '--request') {
      const [val, nextI] = inlineValue !== undefined ? [inlineValue, i] : takeValue(i, flag);
      method = val.toUpperCase();
      i = nextI;
      continue;
    }

    if (flag === '-H' || flag === '--header') {
      const [val, nextI] = inlineValue !== undefined ? [inlineValue, i] : takeValue(i, flag);
      rejectFileRef(flag, val);
      const colonIdx = val.indexOf(':');
      if (colonIdx === -1) {
        warnings.push(`잘못된 헤더 형식이 무시되었습니다: ${val}`);
      } else {
        const key = val.slice(0, colonIdx).trim();
        const value = val.slice(colonIdx + 1).trim();
        if (PROTECTED_HEADERS.has(key.toLowerCase())) {
          warnings.push(`보호/충돌 헤더(${key})가 자동 제거되었습니다.`);
        } else {
          headers.push({ key, value, enabled: true });
        }
      }
      i = nextI;
      continue;
    }

    if (
      flag === '-d' ||
      flag === '--data' ||
      flag === '--data-raw' ||
      flag === '--data-binary' ||
      flag === '--data-urlencode'
    ) {
      const [val, nextI] = inlineValue !== undefined ? [inlineValue, i] : takeValue(i, flag);
      if (flag !== '--data-raw') {
        rejectFileRef(flag, val);
      }
      bodyParts.push(val);
      i = nextI;
      continue;
    }

    if (flag === '--json') {
      const [val, nextI] = inlineValue !== undefined ? [inlineValue, i] : takeValue(i, flag);
      rejectFileRef(flag, val);
      bodyParts.push(val);
      if (!headers.some((h) => h.key.toLowerCase() === 'content-type')) {
        headers.push({ key: 'Content-Type', value: 'application/json', enabled: true });
      }
      if (!headers.some((h) => h.key.toLowerCase() === 'accept')) {
        headers.push({ key: 'Accept', value: 'application/json', enabled: true });
      }
      i = nextI;
      continue;
    }

    if (flag === '-u' || flag === '--user') {
      const [val, nextI] = inlineValue !== undefined ? [inlineValue, i] : takeValue(i, flag);
      const encoded = Buffer.from(val, 'utf-8').toString('base64');
      headers.push({ key: 'Authorization', value: `Basic ${encoded}`, enabled: true });
      i = nextI;
      continue;
    }

    if (flag === '-A' || flag === '--user-agent') {
      const [val, nextI] = inlineValue !== undefined ? [inlineValue, i] : takeValue(i, flag);
      headers.push({ key: 'User-Agent', value: val, enabled: true });
      i = nextI;
      continue;
    }

    if (flag === '-e' || flag === '--referer') {
      const [val, nextI] = inlineValue !== undefined ? [inlineValue, i] : takeValue(i, flag);
      headers.push({ key: 'Referer', value: val, enabled: true });
      i = nextI;
      continue;
    }

    if (flag === '-b' || flag === '--cookie') {
      const [val, nextI] = inlineValue !== undefined ? [inlineValue, i] : takeValue(i, flag);
      // 파일 경로로 보이는 값 차단 (key=value 리터럴만 허용)
      if (!val.includes('=')) {
        throw new Error(`보안 차단: ${flag} 옵션은 쿠키 파일 경로가 아닌 key=value 형식만 허용합니다.`);
      }
      headers.push({ key: 'Cookie', value: val, enabled: true });
      i = nextI;
      continue;
    }

    if (flag === '-L' || flag === '--location') {
      followRedirects = true;
      continue;
    }

    if (flag === '--url') {
      const [val, nextI] = inlineValue !== undefined ? [inlineValue, i] : takeValue(i, flag);
      rawUrl = val;
      i = nextI;
      continue;
    }

    if (flag.startsWith('-')) {
      warnings.push(`Allowlist에 없는 플래그(${flag})가 무시되었습니다.`);
      continue;
    }

    if (!rawUrl) {
      rawUrl = token;
    } else {
      warnings.push(`추가 위치 인자(${token})가 무시되었습니다.`);
    }
  }

  if (!rawUrl) {
    throw new Error('요청 URL을 찾을 수 없습니다.');
  }

  const parsedUrl = new URL(rawUrl);
  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    throw new Error(`허용되지 않는 프로토콜입니다: ${parsedUrl.protocol}`);
  }

  // 동일 키 다중 query param 보존
  const queryParams: Array<{ key: string; value: string; enabled: boolean }> = [];
  parsedUrl.searchParams.forEach((value, key) => {
    queryParams.push({ key, value, enabled: true });
  });
  const baseUrl = `${parsedUrl.origin}${parsedUrl.pathname}`;

  const body = bodyParts.length > 0 ? bodyParts.join('&') : undefined;
  // -d/--data/--json 이 있으면 암시적 POST
  const resolvedMethod = method ?? (body !== undefined ? 'POST' : 'GET');

  return {
    method: resolvedMethod,
    baseUrl,
    origin: parsedUrl.origin,
    queryParams,
    headers,
    body,
    followRedirects,
    warnings,
    rawCurl: buildCurlSnippet(resolvedMethod, baseUrl, queryParams, headers, body, followRedirects),
  };
}

export function buildCurlSnippet(
  method: string,
  baseUrl: string,
  queryParams: Array<{ key: string; value: string; enabled: boolean }>,
  headers: Array<{ key: string; value: string; enabled: boolean }>,
  body?: string,
  followRedirects = false,
): string {
  const url = new URL(baseUrl);
  for (const qp of queryParams) {
    if (qp.enabled && qp.key) {
      url.searchParams.append(qp.key, qp.value);
    }
  }

  const lines: string[] = [`curl -X ${method} '${url.toString().replace(/'/g, "'\\''")}'`];
  if (followRedirects) lines.push('  -L');
  for (const h of headers) {
    if (h.enabled && h.key) {
      const pair = `${h.key}: ${h.value}`.replace(/'/g, "'\\''");
      lines.push(`  -H '${pair}'`);
    }
  }
  if (body !== undefined && body.length > 0) {
    lines.push(`  -d '${body.replace(/'/g, "'\\''")}'`);
  }
  return lines.join(' \\\n');
}
