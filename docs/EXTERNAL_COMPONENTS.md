# 내 컴포넌트 만들기

이 저장소를 fork하지 않고도 내 승인 카드 · 뷰어를 만들어 쓸 수 있습니다. 컴포넌트는 `manifest.ts` 한 파일이면 되고, 빌드도 `node_modules`도 필요 없습니다.

## 대화로 만들기 (기본)

사용자는 에이전트 앱이나 터미널을 벗어나지 않습니다. 에이전트에게 말로 요청하면 됩니다.

1. "배포 전에 확인할 체크리스트를 표로 보여 주는 카드 만들어 줘"
2. 에이전트가 `save_component` 도구로 `id`와 `manifest.ts` 소스를 넘깁니다.
3. 서버가 코드를 **실행하지 않고** 검사합니다. 문법(esbuild), id 일치, import 금지, 내장 도구 이름 충돌, 보이지 않는 방향 제어 문자를 확인하고, 셸 실행 · 네트워크 · 환경 변수 · 파일 접근을 쓰는지 표시합니다. 걸리면 오류를 에이전트에 돌려주고 에이전트가 고쳐서 다시 보냅니다.
4. 승인 화면이 뜹니다. 전체 소스, 수정이면 바뀐 부분, 위험 요소가 함께 보입니다.
5. 승인하면 저장 → 실제로 불러와 검증 → 켜기 → 도구 목록 갱신(`tools/list_changed`)까지 끝납니다. 불러오기에 실패하면 되돌리고 오류를 에이전트에 돌려줍니다.

끄기 · 켜기 · 지우기도 대화로 합니다. "todo-board 카드 지워 줘"라고 하면 에이전트가 `change_component`(`id`, `action`: `enable` · `disable` · `delete`)를 부르고, 같은 승인 화면을 거칩니다. 지우기 전에 폴더째 `~/.mcp-app-components/.backups/<id>/<시각>/`에 복사하고, "다시 살려 줘"라고 하면 에이전트가 백업의 `manifest.ts`를 `save_component`로 다시 저장합니다. 내장 컴포넌트와 공유 폴더 컴포넌트는 끄기만 됩니다.

고칠 때도 같습니다. "버튼 하나 더 넣어 줘"라고 하면 에이전트가 같은 id로 전체 소스를 다시 보내고, 승인 화면에 바뀐 부분이 표시됩니다. 이전 버전은 `~/.mcp-app-components/.backups/<id>/`에 남습니다.

### 호스트별 승인 방법

| 호스트 | 승인 화면 | 새 도구 반영 |
|---|---|---|
| Claude Desktop · Antigravity App · VS Code (MCP Apps) | 카드 안의 승인 바 | `tools/list_changed` |
| Claude Code (대화형 터미널) | Elicitation 승인 프롬프트 | `tools/list_changed` (재연결 불필요) |
| `agent-ui-overlay`로 감싼 터미널 (카드를 처음 쓸 때 서버가 켤지 묻거나 `terminal_overlay`로 켬) | TUI 오버레이 | 호스트에 따름 |
| 위 화면이 모두 없는 호스트 (`claude -p` 등) | 없음 → 설치하지 않음 | — |

도구 목록을 바로 갱신하지 않는 호스트에서는 `run_component` 도구(`componentId`, `input`)로 새 컴포넌트를 바로 실행할 수 있습니다. 각 호스트의 지원 현황과 근거는 [HOST_VERIFICATION.md](./HOST_VERIFICATION.md#4-호스트-기능-지원-현황-2026-12-21-조사)에 있습니다.

### 왜 승인 전에 코드를 실행하지 않나

미리보기를 위해 승인 전에 manifest를 불러오면, 모듈 최상위 코드와 factory가 서버 권한으로 먼저 실행됩니다. 셸 도구가 없는 호스트(예: Claude Desktop)에서는 이것이 승인 게이트를 건너뛰는 통로가 되므로, 승인 전에는 정적 검사만 하고 미리보기는 승인 뒤 `sampleInput`으로 보여 줍니다.

### 저장 위치와 유지

- 컴포넌트: `~/.mcp-app-components/components/<id>/manifest.ts`
- 켜 둔 목록: `~/.mcp-app-components/config.json` (예전 저장소 루트의 `mcp-app-components.json`은 처음 시작할 때 한 번 옮겨 옵니다)
- 서버 코드 폴더와 분리돼 있어서 재부팅 · 저장소 재설치 · 업데이트 뒤에도 그대로 남습니다. 이 폴더를 git · dotfiles로 동기화하면 다른 컴퓨터에서도 같은 카드를 씁니다.
- 승인 대기 중인 작업은 메모리에만 있어서 서버가 다시 시작되면 사라집니다. 오래된 승인으로 실행되지 않게 하려는 의도된 동작입니다.
- 끄고 싶으면 MCP 서버 env에 `MCP_APP_COMPONENTS_DISABLE_STUDIO=1`을 넣습니다.

## 파일로 직접 만들기 (보조)

```bash
# 내 개인 폴더(~/.mcp-app-components/components)에 만들기
npm run create:component -- release-check --user --mode executor

# 활성화
npm run add:component -- release-check
```

만들어진 `~/.mcp-app-components/components/release-check/manifest.ts`를 고치고 저장하면, 실행 중인 서버가 다시 불러옵니다. 사용자 폴더는 서버가 시작할 때 만들어 두므로 재시작할 필요가 없습니다.

## 컴포넌트를 찾는 위치

서버는 아래 순서로 컴포넌트를 찾습니다. 같은 id가 여러 곳에 있으면 **앞쪽이 이깁니다**. 그래서 내장 프리셋을 고치지 않고도 같은 id로 덮어쓸 수 있습니다.

| 순서 | 위치 | 출처(`source`) | 쓰임 |
|---|---|---|---|
| 1 | `MCP_APP_COMPONENTS_PATH`에 적은 폴더들 (`:`로 여러 개, Windows는 `;`) | `path` | 프로젝트 · 팀이 함께 쓰는 카드 |
| 2 | `~/.mcp-app-components/components` (`MCP_APP_COMPONENTS_HOME`으로 바꿀 수 있음) | `user` | 내 개인 카드 |
| 3 | 이 저장소의 `packages/components` | `builtin` | 내장 프리셋 |

MCP 서버 설정에서 env로 지정합니다.

```json
{
  "mcpServers": {
    "mcp-app-components": {
      "command": "node",
      "args": ["/path/to/mcp-app-components/packages/core-runtime/dist/index.js"],
      "env": { "MCP_APP_COMPONENTS_PATH": "/path/to/team-cards" }
    }
  }
}
```

`npm run list:components`와 Settings 화면에서 각 컴포넌트의 출처를 확인할 수 있습니다. Settings · `change_component`로 지울 수 있는 건 사용자 폴더와 내장 폴더의 커스텀 컴포넌트뿐입니다. 공유 폴더(`path`)의 컴포넌트는 실수로 지우지 않도록 막아 두었습니다.

## manifest 쓰는 법

저장소 밖 폴더에서는 `manifest.ts` · `manifest.mjs` · `manifest.js` 중 하나를 둡니다. `.ts`는 서버가 tsx로 바로 불러옵니다.

default export를 **함수**로 쓰면 런타임이 도구 모음(`kit`)을 넘겨줍니다.

```ts
export default ({ z, defineComponent, runCommand }: any) =>
  defineComponent({
    id: 'release-check',          // 폴더 이름과 같아야 합니다
    title: 'Release Check',
    description: '배포 전에 확인할 항목을 승인 카드로 보여 줍니다.',
    inputSchema: z.object({ version: z.string() }),
    prepare: async (input) => ({ /* 승인 카드 */ }),
    execute: async (normalized) => ({ /* 실행 */ }),
    toUiDocument: (ctx) => ({ /* 화면 블록 */ }),
  });
```

| kit 항목 | 설명 |
|---|---|
| `z` | 런타임과 같은 zod 인스턴스. 따로 설치한 zod를 쓰면 스키마 판별이 어긋날 수 있으니 이것을 쓰세요 |
| `defineComponent` | 타입 추론용 항등 함수 |
| `runCommand` | 셸 실행 헬퍼. 시간 제한 시 하위 프로세스까지 종료하고, 출력이 많으면 잘라 냅니다 |
| `renderUiDocumentCard` · `formatApprovalTerminalCard` | 터미널 출력을 직접 꾸밀 때 쓰는 렌더러 |

## 화면: 전용 UI 없이도 모든 호스트에서 같게

`uiEntryPath`를 생략하면 GUI 호스트에서도 공용 universal-view가 `toUiDocument` 블록을 그립니다. 같은 블록을 TUI 오버레이와 터미널 카드도 그리므로, 컴포넌트를 하나만 써도 모든 호스트에서 같은 화면이 나옵니다.

- 승인이 필요한 executor는 universal-view의 공통 승인 바로 승인합니다. 승인 카드의 `details` 블록도 함께 표시됩니다.
- 차트를 직접 조작하는 화면처럼 블록으로 표현하기 어려운 UI가 필요할 때만, 저장소 안에서 `npm run create:component -- <id>`로 React 컴포넌트를 만드세요.

## 안전 규칙

- 저장소 밖 컴포넌트 하나가 로드에 실패해도 서버와 다른 컴포넌트는 계속 동작합니다. 실패 이유는 서버 stderr에 남습니다.
- id가 폴더 이름과 다르면 로드하지 않습니다.
- 셸 명령에 입력값을 넣을 때는 작은따옴표로 감싸세요. `create:component`의 executor 템플릿에 `shellQuote` 예시가 있습니다.
- `MCP_APP_COMPONENTS_PATH`에 적은 폴더의 코드는 서버 권한으로 실행됩니다. 믿을 수 있는 폴더만 적으세요.

## 앞으로 할 일

- 승인 전에도 안전하게 미리보기: 권한을 막은 별도 프로세스(Node permission model, 빈 env)에서 불러와 화면을 그려 보기
- 프로젝트의 `.mcp-apps/components`를 MCP roots로 자동 인식하고, 처음 한 번 신뢰를 확인하는 절차
- 코드 없이 YAML · JSON으로 쓰는 선언형 컴포넌트, `view` 화면을 그대로 컴포넌트로 저장하는 기능
- 기존 카드(command-reviewer 등)에 규칙 묶음을 끼워 확장하는 방식, git · npm 설치 명령
