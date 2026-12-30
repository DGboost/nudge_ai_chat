# 호스트 서비스 연동 가이드 (`@nudge-ai/chat-ui`)

이 문서는 기존 React 서비스 또는 비-React 웹 서비스에 `@nudge-ai/chat-ui`를 안전하고 깔끔하게 붙이는 방법을 안내합니다.

---

## 1. 설치 및 스타일 불러오기

```bash
npm install @nudge-ai/chat-ui react react-dom
```

애플리케이션 진입점(또는 AI 채팅 라우트)에서 스코프 격리된 스타일시트를 1회 불러옵니다.

```ts
import "@nudge-ai/chat-ui/styles.css";
```

- 모든 CSS 규칙은 `.ai-chat-root` 하위에 엄격히 스코프되어 호스트 앱 스타일을 오염시키지 않습니다.
- 컴포넌트는 `document.body` 클래스나 인라인 스타일을 변경하지 않습니다.

---

## 2. 연동 패턴 A — 호스트 페이지 내 단독 컴포넌트 (`<AiChat />`)

기존 서비스의 헤더·사이드바·레이아웃을 그대로 유지하면서 특정 패널/탭/드로어 안에 채팅 UI만 삽입할 때 사용합니다.

```tsx
import { useMemo } from "react";
import {
  AiChat,
  createHttpSseTransport,
  createMemorySessionAdapter,
} from "@nudge-ai/chat-ui";
import "@nudge-ai/chat-ui/styles.css";

// 예시: 호스트 앱에서 이미 관리하는 인증 클라이언트 (호스트 측 구현체)
declare const hostAuthClient: {
  getAccessToken(): string | null;
  refreshAccessToken(): Promise<string | null>;
};

const transport = createHttpSseTransport({
  baseUrl: "https://api.example.com",
  endpointPath: "/v1/ai-chat/stream",
  getAuthToken: () => hostAuthClient.getAccessToken(),
  onUnauthorized: async () => hostAuthClient.refreshAccessToken(),
});

// 메모리 어댑터는 모듈 스코프 또는 useMemo로 인스턴스를 고정해야
// userId A -> B -> A 전환 시에도 계정 A의 세션이 보존됩니다.
const memoryStorage = createMemorySessionAdapter();

export function EmbeddedChatCard({ currentUserId }: { currentUserId: string }) {
  const stableStorage = useMemo(() => memoryStorage, []);

  return (
    <section style={{ height: "100%", minHeight: 560, display: "flex" }}>
      <AiChat
        userId={currentUserId}
        transport={transport}
        storage={stableStorage}
        theme="light"
        welcomeTitle="무엇을 도와드릴까요?"
        labels={{ working: "분석 중", completed: "완료", interrupted: "중단됨", error: "오류" }}
        onError={(message) => console.warn("AI Chat error:", message)}
      />
    </section>
  );
}
```

> **원격 세션 저장소 연동 시 참고**: `SessionStorageAdapter.load(userId)`는 초기 마운트 시 동기(synchronous) 호출됩니다. 서버 DB 세션을 복원하려면 마운트 전에 호스트가 세션을 사전 조회해 캐시(`createMemorySessionAdapter({ [userId]: fetchedSessions })`)로 주입하고, `save()` 구현에서 비동기 디바운스 동기화를 수행하세요.

### 스토리지 키 네임스페이스 및 계정 격리 규칙
- 세션 저장소 기본 키: `${storagePrefix}.sessions.v3:${scopeKey}`
- Work Area 빠른 노트 기본 키: `${storagePrefix}.notes.v2:${scopeKey}` (익명 `null`/`""`은 브라우저 스토리지에 저장하지 않음)
- `scopeKey`: 익명(`null`/`undefined`/공백) → `"anon"`, 실제 `userId` → `` `user:${encodeURIComponent(trimmed)}` `` (리터럴 `"guest"`, `"anon"`, `"__anonymous__"`와 익명 계정 충돌 원천 차단; `" alice "` → `"alice"` 같은 동일 스코프 표기 변화도 저장 가드와 일치)
- 보안상 소유자를 검증할 수 없는 이전 버전(`v1`/`v2` 세션 키, 구 `.quickNotes.` / `.workArea.quickNotes.` 키)은 자동 복원하지 않습니다.

### 주요 Props 요약

| Prop | 타입 | 설명 |
|---|---|---|
| `userId` | `string \| null` | 계정별 세션/노트/React 키 격리 식별자. |
| `transport` | `AiChatTransport` | 스트리밍 어댑터 (`createHttpSseTransport`, `mockAiChatTransport`, 또는 커스텀 구현체). |
| `storage` | `SessionStorageAdapter` | 세션 로드/저장 어댑터 (기본: `localStorage`). |
| `notesStorage` | `QuickNotesStorageAdapter` | (`AiChatShell` / `AiChatWorkspaceProvider`) Work Area 빠른 노트 어댑터 (기본: `sessionStorage`, 메모리 전용: `createMemoryQuickNotesAdapter()`). |
| `storagePrefix` | `string` | 기본 브라우저 스토리지 키 접두사 (기본값: `"ai-chat"`). |
| `theme` | `"light" \| "dark" \| "system"` | 컴포넌트 단위 테마. 명시적 `theme="light"`는 호스트 조상의 `.dark` / `data-theme="dark"`보다 항상 우선합니다. |
| `labels` / `locale` | `Partial<AgentProgressLabels>` / `string` | 진행 중(`working`/`thinking`), 완료(`completed`), 중단(`interrupted`), 오류(`error`) 문구 및 타이머 로케일 커스터마이징. |
| `suggestions` | `readonly SuggestionItem[]` | 시작 화면 추천 프롬프트 목록 교체. |
| `showWorkArea` | `boolean` | `false` 설정 시 코드/계획/도구 카드의 "Work Area에서 열기" 버튼도 함께 숨깁니다. |
| `onSessionChange` | `(session \| null) => void` | 활성 대화 변경 알림. |
| `onViewportMetricsChange` | `({ hasConversation, popoverOpen }) => void` | 측정값이 바뀔 때만 호출되어 인라인 콜백으로도 안전합니다. |

---

## 3. 연동 패턴 B — 3단 워크스페이스 셸 (`<AiChatShell />`) 및 독립 서브컴포넌트 (`<AiChatRoot />`)

### 3단 워크스페이스 셸

```tsx
import {
  AiChatShell,
  createHttpSseTransport,
  createMemoryQuickNotesAdapter,
  createMemorySessionAdapter,
} from "@nudge-ai/chat-ui";
import "@nudge-ai/chat-ui/styles.css";

const transport = createHttpSseTransport({ baseUrl: "/api/ai-chat" });
const memorySessions = createMemorySessionAdapter();
const memoryNotes = createMemoryQuickNotesAdapter();

export function FullAiWorkspace({ userId }: { userId: string }) {
  return (
    <div style={{ width: "100%", height: "100vh" }}>
      <AiChatShell
        userId={userId}
        transport={transport}
        storage={memorySessions}
        notesStorage={memoryNotes}
        brandMark="A"
        brandName="Assistant"
        defaultSidebarOpen
        defaultWorkAreaOpen={false}
        theme="system"
      />
    </div>
  );
}
```

### 독립 서브컴포넌트 단독 마운트 (`<AiChatRoot />`)

`AgentProgress`, `MessageScroller`, `PromptComposer`, `SidebarRecentChats`, `WorkAreaPanel` 같은 공개 서브컴포넌트를 `<AiChat />` 없이 단독으로 사용할 때는 `<AiChatRoot>`로 감싸면 디자인 토큰, 버튼 리셋, `:focus-visible` 포커스 링, Light/Dark 테마가 즉시 적용됩니다.

```tsx
import { AiChatRoot, AgentProgress } from "@nudge-ai/chat-ui";
import "@nudge-ai/chat-ui/styles.css";

export function StandaloneProgressBadge() {
  return (
    <AiChatRoot theme="light">
      <AgentProgress label="문서 분석 중" running />
    </AiChatRoot>
  );
}
```

---

## 4. `createHttpSseTransport` 백엔드 SSE 프로토콜 및 커스텀 매핑

기본 `createHttpSseTransport`는 `POST ${baseUrl}${endpointPath}`로 JSON 요청을 보내고 `Content-Type: text/event-stream` 응답을 소비합니다.

### 기본 요청 JSON 예시

```json
{
  "session_id": "sess_1234",
  "content": "배포 전 체크리스트를 정리해 주세요.",
  "model": "balanced",
  "history": [
    { "role": "user", "content": "이전 질문" },
    { "role": "assistant", "content": "이전 답변" }
  ],
  "options": {
    "enabledTools": ["web-search", "code-runner"],
    "connectedApps": ["docs"],
    "requireApproval": false
  }
}
```

### 표준 SSE 응답 스트림 예시

```text
: keepalive

data: {"type":"status","status":"요청을 분석하는 중"}

data: {"type":"reasoning","step":{"id":"s1","label":"관련 문서 확인","status":"active"}}

data: {"type":"token","content":"핵심 항목은 다음과 같습니다.\n"}

data: {"type":"token","content":"1. 빌드 및 테스트 통과 확인"}

data: {"type":"done","durationMs":840}
```

### 커스텀 `mapRequest` / `mapEvent` 어댑터 예시

기존 사내 LLM 게이트웨이가 다른 JSON 스키마를 사용한다면 `mapRequest`와 `mapEvent`로 무중단 연동할 수 있습니다.

```ts
import { createHttpSseTransport } from "@nudge-ai/chat-ui";

export const customGatewayTransport = createHttpSseTransport({
  baseUrl: "https://gateway.example.com",
  endpointPath: "/v2/chat/completions",
  credentials: "include",
  getHeaders: () => ({ "X-Tenant-Id": "team-alpha" }),
  mapRequest: (req) => ({
    conversationId: req.sessionId,
    prompt: req.prompt,
    messages: req.history,
    tier: req.model,
  }),
  mapEvent: (parsed, eventName) => {
    const rec = parsed as Record<string, unknown>;
    if (eventName === "ping") return null; // 무시
    if (typeof rec.deltaText === "string" && rec.deltaText.length > 0) {
      return { type: "token", content: rec.deltaText };
    }
    if (rec.completed === true) {
      return { type: "done", durationMs: Number(rec.elapsedMs ?? 0) };
    }
    return undefined; // 기본 파서/검증기로 위임
  },
});
```

### 런타임 SSE 검증 및 오류 격리 정책
- 기본 매퍼와 커스텀 `mapEvent` 결과 **모두** 단일 `validateStreamEvent` 검증기를 통과해야 합니다.
- 기본 매퍼는 주 필드가 `undefined`일 때만 별칭을 해석하며(예: `status`가 숫자인데 `content`가 문자열이어도 별칭으로 대체하지 않고 즉시 거부), 아래 정책을 강제합니다.
  - `status`, `error.message`: 공백 제외 1자 이상의 문자열 필수(`trim().length > 0`)
  - `token`, `reasoning` 텍스트 청크: 길이 1 이상의 문자열 필수(`length > 0`, 의미 있는 공백 `" "`·`"\n"`은 보존, 빈 문자열 `""`은 거부)
- 기본 매퍼는 `data` JSON에 `type` 필드가 `undefined`일 때만 SSE `event:` 이름을 대체 타입으로 사용합니다. `type`이 명시되었는데 문자열이 아니거나(`42`, `null`, `true`, `""`) 미지원 값이면 `event:`로 폴백하지 않고 즉시 `invalid_event`로 종료합니다.
- 스키마 부적합 또는 JSON 파싱 실패 시 즉시 `{ type: "error", code: "invalid_event" }` 정확히 1건을 방출하고 reader를 즉시 종료해 후속 이벤트(`done` 포함)를 차단합니다.
- **`createHttpSseTransport` 오류 코드 정책**: `getHeaders`, `getAuthToken`(개행 포함 토큰 등 헤더 생성 실패 포함), `mapRequest`, `mapEvent`, `onUnauthorized` 훅에서 발생한 예외는 원문 메시지를 노출하지 않고 정제된 오류 코드(`auth_error`, `request_error`, `invalid_event`, `auth_required`, `network_error`, `http_*`)의 `error` 이벤트로 변환됩니다.
- **커스텀 `AiChatTransport` 직접 throw 정제**: 호스트가 직접 구현한 `transport.streamReply()`가 `error` 이벤트 대신 예외를 그대로 `throw`한 경우에도 `<AiChat />`가 이를 잡아 원문 예외 텍스트를 버리고 안전한 고정 안내 문구(`"응답을 생성하는 중 오류가 발생했습니다."`)로 정제해 화면·`onError`·스토리지에 전달합니다.
- HTTP `401` 응답 시 `onUnauthorized`가 제공되면 **정확히 1회** 토큰을 갱신해 재시도하며, 모든 비동기 단계 및 `reader.read()` 직후 `AbortSignal`을 확인해 취소 시 불필요한 네트워크·디코딩 작업을 차단합니다.

---

## 5. CSS 디자인 토큰 오버라이드

호스트 앱은 `.ai-chat-root`에 인라인 `style` 또는 커스텀 클래스를 전달해 브랜드 색상·타이포그래피를 안전하게 덮어쓸 수 있습니다.

```tsx
import type { CSSProperties } from "react";
import { AiChat } from "@nudge-ai/chat-ui";

const brandStyle = {
  "--beui-primary": "#1d4ed8",
  "--beui-bg": "#ffffff",
  "--beui-card": "#f8fafc",
  "--beui-surface-subtle": "#f1f5f9",
  "--beui-border": "rgba(15, 23, 42, 0.12)",
} as CSSProperties;

export function BrandedChat() {
  return <AiChat theme="light" style={brandStyle} />;
}
```

---

## 6. 연동 패턴 C — 비-React 호스트용 단독 앱 / `<iframe>` 임베드 보안 규칙

`apps/demo`를 독립 정적 사이트로 배포한 뒤 `?embed=1` 쿼리를 사용하면 상단 컨트롤 바 없이 순수 AI 채팅 UI만 렌더링됩니다.

```html
<iframe
  src="https://chat.example.com/?embed=1&mode=shell&theme=light&sseUrl=https://chat.example.com/api"
  style="width: 100%; height: 720px; border: 0; border-radius: 12px;"
  title="AI Assistant"
></iframe>
```

### 임베드 보안 정책 (기본 적용)
1. **`?sseUrl=` 신뢰 출처 제한**: `http:`/`https:` 프로토콜이면서 **동일 출처(`window.location.origin`)**, **로컬 개발 loopback(`localhost`/`127.0.0.1`/`::1`)**, 또는 빌드 시 명시적으로 설정한 **`VITE_ALLOWED_SSE_ORIGINS`**(쉼표 구분 origin 목록)에 포함된 출처만 허용합니다. 비신뢰 외부 출처는 즉시 차단되고 경고 배너와 함께 Mock 모드로 안전 폴백됩니다.
2. **`?embed=1` 대화 + 빠른 노트 완전 메모리 격리**: 임베드 모드에서는 `storage={createMemorySessionAdapter()}`와 `notesStorage={createMemoryQuickNotesAdapter()}`를 함께 주입하여 브라우저 `localStorage`와 `sessionStorage`를 절대 읽거나 쓰지 않습니다.
3. **전송처 경로 포함 저장소 분리**: 일반 데모 모드에서도 Mock과 각 신뢰 SSE 엔드포인트의 정규화된 **`origin + pathname`**(끝 슬래시 정규화)마다 별도의 `storagePrefix`를 사용해 동일 origin의 `/a`와 `/b` 엔드포인트 간에도 대화·노트가 섞이지 않습니다.
