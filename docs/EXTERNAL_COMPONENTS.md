# 저장소 밖에서 컴포넌트 만들기

이 저장소를 fork하지 않고도 내 승인 카드 · 뷰어를 만들어 쓸 수 있습니다. 컴포넌트는 `manifest.ts` 한 파일이면 되고, 빌드도 `node_modules`도 필요 없습니다.

## 빠르게 시작하기

```bash
# 내 개인 폴더(~/.mcp-app-components/components)에 만들기
npm run create:component -- release-check --user --mode executor

# 활성화
npm run add:component -- release-check
```

만들어진 `~/.mcp-app-components/components/release-check/manifest.ts`를 고치고 저장하면, 실행 중인 서버가 다시 불러옵니다. 사용자 폴더를 처음 만든 경우에만 MCP 서버를 한 번 다시 시작하세요.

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

`npm run list:components`와 Settings 화면에서 각 컴포넌트의 출처를 확인할 수 있습니다. Settings에서 삭제할 수 있는 건 사용자 폴더와 내장 폴더의 커스텀 컴포넌트뿐입니다. 공유 폴더(`path`)의 컴포넌트는 실수로 지우지 않도록 막아 두었습니다.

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

- 프로젝트의 `.mcp-apps/components`를 MCP roots로 자동 인식하고, 처음 한 번 신뢰를 확인하는 절차
- 코드 없이 YAML · JSON으로 쓰는 선언형 컴포넌트, `view` 화면을 그대로 컴포넌트로 저장하는 기능
- 기존 카드(command-reviewer 등)에 규칙 묶음을 끼워 확장하는 방식, git · npm 설치 명령
