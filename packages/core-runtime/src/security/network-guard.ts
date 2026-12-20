import dns from 'node:dns';
import ipaddr from 'ipaddr.js';
import { Agent, fetch as undiciFetch, type Dispatcher } from 'undici';

export type IpClassification = 'public' | 'private_requires_approval' | 'hard_blocked';

const HARD_BLOCKED_HOSTNAMES = new Set([
  'metadata.google.internal',
  'metadata.goog',
  'instance-data',
]);

const HARD_BLOCKED_IPV4_CIDRS: Array<[ipaddr.IPv4, number]> = [
  [ipaddr.IPv4.parse('169.254.169.254'), 32], // AWS/GCP/Azure metadata
  [ipaddr.IPv4.parse('100.100.100.200'), 32], // Alibaba metadata
  [ipaddr.IPv4.parse('0.0.0.0'), 8],
];

const HARD_BLOCKED_IPV6_CIDRS: Array<[ipaddr.IPv6, number]> = [
  [ipaddr.IPv6.parse('fd00:ec2::254'), 128], // AWS IPv6 metadata
  [ipaddr.IPv6.parse('::'), 128],
];

const PRIVATE_IPV4_CIDRS: Array<[ipaddr.IPv4, number]> = [
  [ipaddr.IPv4.parse('127.0.0.0'), 8],
  [ipaddr.IPv4.parse('10.0.0.0'), 8],
  [ipaddr.IPv4.parse('172.16.0.0'), 12],
  [ipaddr.IPv4.parse('192.168.0.0'), 16],
  [ipaddr.IPv4.parse('100.64.0.0'), 10], // CGNAT
];

const PRIVATE_IPV6_CIDRS: Array<[ipaddr.IPv6, number]> = [
  [ipaddr.IPv6.parse('::1'), 128],
  [ipaddr.IPv6.parse('fc00::'), 7],
  [ipaddr.IPv6.parse('fe80::'), 10],
];

/**
 * IP 주소를 public / private_requires_approval / hard_blocked 로 분류한다.
 * IPv4-mapped IPv6(::ffff:127.0.0.1 등)는 IPv4로 언래핑하여 동일하게 검증한다.
 */
export function classifyIpAddress(rawIp: string): IpClassification {
  let parsed: ipaddr.IPv4 | ipaddr.IPv6;
  try {
    parsed = ipaddr.parse(rawIp);
  } catch {
    return 'hard_blocked';
  }

  // IPv4-mapped IPv6 언래핑
  const target: ipaddr.IPv4 | ipaddr.IPv6 =
    parsed.kind() === 'ipv6' && (parsed as ipaddr.IPv6).isIPv4MappedAddress()
      ? (parsed as ipaddr.IPv6).toIPv4Address()
      : parsed;

  if (target.kind() === 'ipv4') {
    const v4 = target as ipaddr.IPv4;
    const range = v4.range();
    if (range === 'linkLocal' || range === 'multicast' || range === 'reserved' || range === 'unspecified' || range === 'broadcast') {
      return 'hard_blocked';
    }
    for (const [net, prefix] of HARD_BLOCKED_IPV4_CIDRS) {
      if (v4.match(net, prefix)) return 'hard_blocked';
    }
    for (const [net, prefix] of PRIVATE_IPV4_CIDRS) {
      if (v4.match(net, prefix)) return 'private_requires_approval';
    }
    if (range === 'loopback' || range === 'private' || range === 'carrierGradeNat') {
      return 'private_requires_approval';
    }
    return 'public';
  }

  const v6 = target as ipaddr.IPv6;
  const range = v6.range();
  if (range === 'linkLocal' || range === 'multicast' || range === 'reserved' || range === 'unspecified') {
    return 'hard_blocked';
  }
  for (const [net, prefix] of HARD_BLOCKED_IPV6_CIDRS) {
    if (v6.match(net, prefix)) return 'hard_blocked';
  }
  for (const [net, prefix] of PRIVATE_IPV6_CIDRS) {
    if (v6.match(net, prefix)) return 'private_requires_approval';
  }
  if (range === 'loopback' || range === 'uniqueLocal') {
    return 'private_requires_approval';
  }
  return 'public';
}

export function validateUrlProtocol(rawUrl: string): URL {
  const url = new URL(rawUrl);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`허용되지 않는 프로토콜입니다: ${url.protocol} (http/https만 허용)`);
  }
  return url;
}

export interface HostInspection {
  hostname: string;
  classification: IpClassification;
  resolvedIps: string[];
}

/**
 * prepare 단계에서 사전 위험도 판별용으로 호스트명 및 DNS 해석 결과를 검사한다.
 * 실제 연결 시점의 DNS Rebinding 방어는 createGuardedAgent 의 connect.lookup 이 담당한다.
 */
export async function inspectHostname(hostname: string): Promise<HostInspection> {
  const lower = hostname.toLowerCase().replace(/\.$/, '');
  if (HARD_BLOCKED_HOSTNAMES.has(lower)) {
    return { hostname, classification: 'hard_blocked', resolvedIps: [] };
  }

  // 직접 IP 리터럴 입력 처리 (대괄호 IPv6 포함)
  const stripped = lower.startsWith('[') && lower.endsWith(']') ? lower.slice(1, -1) : lower;
  if (ipaddr.isValid(stripped)) {
    return {
      hostname,
      classification: classifyIpAddress(stripped),
      resolvedIps: [stripped],
    };
  }

  if (lower === 'localhost' || lower.endsWith('.localhost')) {
    return {
      hostname,
      classification: 'private_requires_approval',
      resolvedIps: ['127.0.0.1'],
    };
  }

  try {
    const records = await dns.promises.lookup(lower, { all: true, verbatim: true });
    let worst: IpClassification = 'public';
    const ips = records.map((r) => r.address);
    for (const ip of ips) {
      const cls = classifyIpAddress(ip);
      if (cls === 'hard_blocked') {
        return { hostname, classification: 'hard_blocked', resolvedIps: ips };
      }
      if (cls === 'private_requires_approval') {
        worst = 'private_requires_approval';
      }
    }
    return { hostname, classification: worst, resolvedIps: ips };
  } catch {
    // DNS 조회 실패 시 public 으로 두고 실제 연결 단계에서 오류/재검증 처리
    return { hostname, classification: 'public', resolvedIps: [] };
  }
}

/**
 * DNS Rebinding(TOCTOU) 방어용 undici Agent.
 * 소켓 연결 시점(connect.lookup)에 실제 해석된 IP를 검증한다.
 */
export function createGuardedAgent(allowPrivateApproved: boolean): Agent {
  return new Agent({
    connect: {
      lookup: (hostname, options, callback) => {
        const lower = hostname.toLowerCase().replace(/\.$/, '');
        if (HARD_BLOCKED_HOSTNAMES.has(lower)) {
          callback(new Error(`SSRF 차단: 메타데이터 호스트(${hostname}) 접근 금지`), '', 4);
          return;
        }
        dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
          if (err) {
            callback(err, '', 4);
            return;
          }
          const list = Array.isArray(addresses) ? addresses : [];
          if (list.length === 0) {
            callback(new Error(`호스트 IP를 해석할 수 없습니다: ${hostname}`), '', 4);
            return;
          }
          for (const entry of list) {
            const cls = classifyIpAddress(entry.address);
            if (cls === 'hard_blocked') {
              callback(new Error(`SSRF 차단: 금지된 IP 대역(${entry.address})`), '', 4);
              return;
            }
            if (cls === 'private_requires_approval' && !allowPrivateApproved) {
              callback(
                new Error(`승인 필요: 사설/루프백 IP(${entry.address}) 접근은 사전 승인이 필요합니다.`),
                '',
                4,
              );
              return;
            }
          }
          if (options.all) {
            (callback as (err: NodeJS.ErrnoException | null, addresses: dns.LookupAddress[]) => void)(
              null,
              list,
            );
          } else {
            const first = list[0]!;
            callback(null, first.address, first.family);
          }
        });
      },
    },
  });
}

export interface SafeFetchOptions {
  method: string;
  headers: Array<[string, string]>;
  body?: string;
  followRedirects: boolean;
  maxRedirects?: number;
  allowPrivateApproved: boolean;
  timeoutMs?: number;
  maxBodyBytes?: number;
}

export interface SafeFetchResult {
  finalUrl: string;
  status: number;
  statusText: string;
  durationMs: number;
  sizeBytes: number;
  isTruncated: boolean;
  headers: Array<[string, string]>;
  bodyText: string;
  warnings: string[];
}

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_BODY_BYTES = 5 * 1024 * 1024; // 5MB
const DEFAULT_MAX_REDIRECTS = 5;

const CROSS_ORIGIN_STRIP_HEADERS = new Set([
  'authorization',
  'proxy-authorization',
  'cookie',
]);

/**
 * 수동 리다이렉트 루프 + DNS Rebinding 가드 + 스트림 바디 상한을 강제하는 안전한 HTTP 실행기.
 * - Origin 변경 또는 https → http 다운그레이드 시 인증 헤더를 즉시 제거한다.
 */
export async function safeFetch(
  initialUrl: string,
  options: SafeFetchOptions,
): Promise<SafeFetchResult> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBodyBytes = options.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;
  const maxRedirects = options.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
  const warnings: string[] = [];

  let currentUrl = validateUrlProtocol(initialUrl);
  let currentMethod = options.method.toUpperCase();
  let currentHeaders = options.headers.slice();
  let currentBody = options.body;
  const initialOrigin = currentUrl.origin;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`요청 시간 초과 (${timeoutMs}ms)`)), timeoutMs);
  const agent = createGuardedAgent(options.allowPrivateApproved);
  const startedAt = Date.now();

  try {
    for (let hop = 0; hop <= maxRedirects; hop++) {
      const inspection = await inspectHostname(currentUrl.hostname);
      if (inspection.classification === 'hard_blocked') {
        throw new Error(`SSRF 차단: 금지된 대상(${currentUrl.hostname})`);
      }
      if (inspection.classification === 'private_requires_approval' && !options.allowPrivateApproved) {
        throw new Error(`승인 필요: 사설/루프백 주소(${currentUrl.hostname})는 사전 승인이 필요합니다.`);
      }

      const canHaveBody = currentMethod !== 'GET' && currentMethod !== 'HEAD';
      const response = await undiciFetch(currentUrl.toString(), {
        method: currentMethod,
        headers: currentHeaders,
        body: canHaveBody ? currentBody : undefined,
        redirect: 'manual',
        dispatcher: agent as Dispatcher,
        signal: controller.signal,
      });

      const isRedirect = response.status >= 300 && response.status < 400;
      if (isRedirect && options.followRedirects) {
        const location = response.headers.get('location');
        if (!location) {
          return await readResponseBounded(response, currentUrl.toString(), startedAt, maxBodyBytes, warnings);
        }
        if (hop === maxRedirects) {
          warnings.push(`최대 리다이렉트 횟수(${maxRedirects})에 도달해 중단했습니다.`);
          return await readResponseBounded(response, currentUrl.toString(), startedAt, maxBodyBytes, warnings);
        }
        const nextUrl = validateUrlProtocol(new URL(location, currentUrl).toString());
        const isCrossOrigin = nextUrl.origin !== initialOrigin || nextUrl.origin !== currentUrl.origin;
        const isDowngrade = currentUrl.protocol === 'https:' && nextUrl.protocol === 'http:';

        if (isCrossOrigin || isDowngrade) {
          const stripped: string[] = [];
          currentHeaders = currentHeaders.filter(([k]) => {
            if (CROSS_ORIGIN_STRIP_HEADERS.has(k.toLowerCase())) {
              stripped.push(k);
              return false;
            }
            return true;
          });
          if (stripped.length > 0) {
            warnings.push(
              `리다이렉트(${currentUrl.origin} → ${nextUrl.origin}) 시 보안을 위해 민감 헤더(${stripped.join(', ')})를 제거했습니다.`,
            );
          }
        }

        if (response.status === 303 || ((response.status === 301 || response.status === 302) && currentMethod === 'POST')) {
          currentMethod = 'GET';
          currentBody = undefined;
        }
        await response.body?.cancel();
        currentUrl = nextUrl;
        continue;
      }

      return await readResponseBounded(response, currentUrl.toString(), startedAt, maxBodyBytes, warnings);
    }

    throw new Error('리다이렉트 한도를 초과했습니다.');
  } finally {
    clearTimeout(timer);
    await agent.close();
  }
}

async function readResponseBounded(
  response: Awaited<ReturnType<typeof undiciFetch>>,
  finalUrl: string,
  startedAt: number,
  maxBodyBytes: number,
  warnings: string[],
): Promise<SafeFetchResult> {
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  let isTruncated = false;

  if (response.body) {
    const reader = response.body.getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          totalBytes += value.byteLength;
          if (totalBytes > maxBodyBytes) {
            const allowed = value.byteLength - (totalBytes - maxBodyBytes);
            if (allowed > 0) {
              chunks.push(value.subarray(0, allowed));
            }
            isTruncated = true;
            warnings.push(`응답 본문이 상한(${(maxBodyBytes / 1024 / 1024).toFixed(1)}MB)을 초과하여 절삭되었습니다.`);
            await reader.cancel();
            break;
          }
          chunks.push(value);
        }
      }
    } finally {
      reader.releaseLock();
    }
  }

  const merged = Buffer.concat(chunks);
  const respHeaders: Array<[string, string]> = [];
  response.headers.forEach((value, key) => {
    respHeaders.push([key, value]);
  });

  return {
    finalUrl,
    status: response.status,
    statusText: response.statusText,
    durationMs: Date.now() - startedAt,
    sizeBytes: Math.min(totalBytes, maxBodyBytes),
    isTruncated,
    headers: respHeaders,
    bodyText: merged.toString('utf-8'),
    warnings,
  };
}
