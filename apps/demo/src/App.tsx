import React, { useEffect, useMemo, useState } from "react";
import {
  AiChat,
  AiChatShell,
  createHttpSseTransport,
  createMemoryQuickNotesAdapter,
  createMemorySessionAdapter,
  mockAiChatTransport,
  type AiChatTheme,
} from "@nudge-ai/chat-ui";

type LayoutMode = "shell" | "embedded";
type TransportMode = "mock" | "sse";

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
const DEFAULT_USERS = ["demo-user", "demo-user-b"] as const;

type SseUrlValidation =
  | { ok: true; baseUrl: string; storageScope: string }
  | { ok: false; reason: string };

function getConfiguredAllowedOrigins(): Set<string> {
  const raw =
    typeof import.meta !== "undefined" &&
    import.meta.env &&
    typeof import.meta.env.VITE_ALLOWED_SSE_ORIGINS === "string"
      ? import.meta.env.VITE_ALLOWED_SSE_ORIGINS
      : "";
  const set = new Set<string>();
  for (const entry of raw.split(",")) {
    const trimmed = entry.trim();
    if (!trimmed) continue;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        set.add(parsed.origin);
      }
    } catch {
      /* ignore malformed build allowlist entry */
    }
  }
  return set;
}

function validateTrustedSseUrl(rawUrl: string): SseUrlValidation {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { ok: false, reason: "SSE 서버 URL이 비어 있습니다." };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed, typeof window !== "undefined" ? window.location.origin : undefined);
  } catch {
    return { ok: false, reason: "올바른 HTTP(S) URL 형식이 아닙니다." };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, reason: "http: 또는 https: 프로토콜만 허용됩니다." };
  }

  const sameOrigin = typeof window !== "undefined" && parsed.origin === window.location.origin;
  const isLoopback = LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase());
  const allowlisted = getConfiguredAllowedOrigins().has(parsed.origin);

  if (!sameOrigin && !isLoopback && !allowlisted) {
    return {
      ok: false,
      reason: `신뢰되지 않은 외부 SSE 출처(${parsed.origin})는 차단되었습니다. 동일 출처, 로컬 loopback, 또는 VITE_ALLOWED_SSE_ORIGINS에 등록된 출처만 허용됩니다.`,
    };
  }

  const cleanBase = `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, "");
  return { ok: true, baseUrl: cleanBase, storageScope: cleanBase };
}

function readQueryParams(): {
  embed: boolean;
  layout: LayoutMode;
  transport: TransportMode;
  sseUrl: string;
  trustedSseScope: string | null;
  securityWarning: string | null;
  theme: Exclude<AiChatTheme, "system">;
  userId: string;
} {
  if (typeof window === "undefined") {
    return {
      embed: false,
      layout: "shell",
      transport: "mock",
      sseUrl: "http://127.0.0.1:4174",
      trustedSseScope: null,
      securityWarning: null,
      theme: "light",
      userId: "demo-user",
    };
  }
  const params = new URLSearchParams(window.location.search);
  const sseUrlParam = params.get("sseUrl")?.trim() ?? "";
  const layoutParam = params.get("mode") === "embedded" ? "embedded" : "shell";
  const themeParam = params.get("theme") === "dark" ? "dark" : "light";
  const userIdParam = params.get("userId")?.trim() || "demo-user";
  const requestedSse = params.get("transport") === "sse" || Boolean(sseUrlParam);

  let transport: TransportMode = "mock";
  let sseUrl = "http://127.0.0.1:4174";
  let trustedSseScope: string | null = null;
  let securityWarning: string | null = null;

  if (requestedSse) {
    const candidate = sseUrlParam || sseUrl;
    const checked = validateTrustedSseUrl(candidate);
    if (checked.ok) {
      transport = "sse";
      sseUrl = checked.baseUrl;
      trustedSseScope = checked.storageScope;
    } else {
      transport = "mock";
      securityWarning = `${checked.reason} Mock 모드로 안전하게 전환했습니다.`;
    }
  }

  return {
    embed: params.get("embed") === "1",
    layout: layoutParam,
    transport,
    sseUrl,
    trustedSseScope,
    securityWarning,
    theme: themeParam,
    userId: userIdParam,
  };
}

export function App() {
  const initial = useMemo(() => readQueryParams(), []);
  const [layout, setLayout] = useState<LayoutMode>(initial.layout);
  const [transportMode, setTransportMode] = useState<TransportMode>(initial.transport);
  const [sseInputUrl, setSseInputUrl] = useState<string>(initial.sseUrl);
  const [activeSseUrl, setActiveSseUrl] = useState<string>(initial.sseUrl);
  const [activeSseScope, setActiveSseScope] = useState<string | null>(initial.trustedSseScope);
  const [securityWarning, setSecurityWarning] = useState<string | null>(initial.securityWarning);
  const [theme, setTheme] = useState<Exclude<AiChatTheme, "system">>(initial.theme);
  const [userId, setUserId] = useState<string>(initial.userId);
  const [lastError, setLastError] = useState<string | null>(null);

  // In ?embed=1 mode, strictly isolate both sessions AND Work Area quick notes in memory
  // so embedded origins never share localStorage or sessionStorage.
  const embedMemoryStorage = useMemo(
    () => (initial.embed ? createMemorySessionAdapter() : undefined),
    [initial.embed]
  );
  const embedMemoryNotesStorage = useMemo(
    () => (initial.embed ? createMemoryQuickNotesAdapter() : undefined),
    [initial.embed]
  );

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
  }, [theme]);

  const handleSelectSseMode = (candidateUrl: string) => {
    const checked = validateTrustedSseUrl(candidateUrl);
    if (checked.ok) {
      setSecurityWarning(null);
      setLastError(null);
      setSseInputUrl(checked.baseUrl);
      setActiveSseUrl(checked.baseUrl);
      setActiveSseScope(checked.storageScope);
      setTransportMode("sse");
      return;
    }
    // Recover safely to the last trusted SSE URL so the input stays editable and HTTP SSE remains re-selectable.
    const fallback = validateTrustedSseUrl(activeSseUrl);
    if (fallback.ok) {
      setSecurityWarning(`${checked.reason} 마지막 신뢰 URL(${fallback.baseUrl})로 복원했습니다.`);
      setSseInputUrl(fallback.baseUrl);
      setActiveSseUrl(fallback.baseUrl);
      setActiveSseScope(fallback.storageScope);
      setTransportMode("sse");
      return;
    }
    setSecurityWarning(`${checked.reason} Mock 모드로 유지합니다.`);
    setTransportMode("mock");
    setActiveSseScope(null);
  };

  const transport = useMemo(() => {
    if (transportMode === "mock") return mockAiChatTransport;
    const checked = validateTrustedSseUrl(activeSseUrl);
    if (!checked.ok) return mockAiChatTransport;
    return createHttpSseTransport({
      baseUrl: checked.baseUrl,
      endpointPath: "/chat/stream",
    });
  }, [transportMode, activeSseUrl]);

  // Isolate storage prefix by normalized SSE endpoint (origin + pathname) so Mock and
  // different SSE endpoints (including same origin /a vs /b) never mix histories.
  const storagePrefix = useMemo(() => {
    if (transportMode === "mock" || !activeSseScope) {
      return "ai-chat-demo-mock";
    }
    return `ai-chat-demo-sse-${encodeURIComponent(activeSseScope)}`;
  }, [transportMode, activeSseScope]);

  const userOptions = useMemo(() => {
    const list: Array<{ value: string; label: string }> = [
      { value: DEFAULT_USERS[0], label: "User A" },
      { value: DEFAULT_USERS[1], label: "User B" },
    ];
    if (!DEFAULT_USERS.includes(userId as (typeof DEFAULT_USERS)[number])) {
      list.push({ value: userId, label: userId });
    }
    return list;
  }, [userId]);

  return (
    <div className={`demo-app${theme === "dark" ? " is-dark" : ""}`}>
      {!initial.embed && (
        <header className="demo-toolbar" aria-label="데모 컨트롤 바">
          <div className="demo-toolbar-group">
            <span className="demo-toolbar-brand">@nudge-ai/chat-ui</span>

            <div className="demo-segmented" role="group" aria-label="레이아웃 모드">
              <button
                type="button"
                className={layout === "shell" ? "is-active" : ""}
                aria-pressed={layout === "shell"}
                onClick={() => setLayout("shell")}
              >
                3단 셸 (AiChatShell)
              </button>
              <button
                type="button"
                className={layout === "embedded" ? "is-active" : ""}
                aria-pressed={layout === "embedded"}
                onClick={() => setLayout("embedded")}
              >
                호스트 임베드 (AiChat)
              </button>
            </div>
          </div>

          <div className="demo-toolbar-group">
            <div className="demo-segmented" role="group" aria-label="Transport 모드">
              <button
                type="button"
                className={transportMode === "mock" ? "is-active" : ""}
                aria-pressed={transportMode === "mock"}
                onClick={() => {
                  setLastError(null);
                  setSecurityWarning(null);
                  setTransportMode("mock");
                  setActiveSseScope(null);
                }}
              >
                Mock
              </button>
              <button
                type="button"
                className={transportMode === "sse" ? "is-active" : ""}
                aria-pressed={transportMode === "sse"}
                onClick={() => handleSelectSseMode(sseInputUrl)}
              >
                HTTP SSE
              </button>
            </div>

            {transportMode === "sse" && (
              <label className="demo-sse-input-wrap">
                <span className="demo-sse-label">SSE URL</span>
                <input
                  type="url"
                  className="demo-sse-input"
                  aria-label="HTTP SSE Base URL"
                  value={sseInputUrl}
                  onChange={(event) => {
                    // Only update draft input text while typing; commit transport/storagePrefix strictly on blur or Enter.
                    setSseInputUrl(event.target.value);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                      event.preventDefault();
                      handleSelectSseMode(sseInputUrl);
                    }
                  }}
                  onBlur={() => handleSelectSseMode(sseInputUrl)}
                  placeholder="http://127.0.0.1:4174"
                />
              </label>
            )}

            <div className="demo-segmented" role="group" aria-label="테마">
              <button
                type="button"
                className={theme === "light" ? "is-active" : ""}
                aria-pressed={theme === "light"}
                onClick={() => setTheme("light")}
              >
                Light
              </button>
              <button
                type="button"
                className={theme === "dark" ? "is-active" : ""}
                aria-pressed={theme === "dark"}
                onClick={() => setTheme("dark")}
              >
                Dark
              </button>
            </div>

            <select
              className="demo-user-select"
              aria-label="데모 사용자 전환"
              value={userId}
              onChange={(event) => setUserId(event.target.value)}
            >
              {userOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </header>
      )}

      {securityWarning && (
        <div className="demo-warning-strip" role="alert">
          <span>{securityWarning}</span>
          <button type="button" onClick={() => setSecurityWarning(null)}>
            닫기
          </button>
        </div>
      )}

      {lastError && !initial.embed && (
        <div className="demo-error-strip" role="status">
          <span>최근 Transport 알림: {lastError}</span>
          <button type="button" onClick={() => setLastError(null)}>
            닫기
          </button>
        </div>
      )}

      <main className="demo-stage">
        {layout === "shell" ? (
          <div className="demo-shell-frame">
            <AiChatShell
              userId={userId}
              transport={transport}
              storage={embedMemoryStorage}
              notesStorage={embedMemoryNotesStorage}
              storagePrefix={storagePrefix}
              theme={theme}
              brandMark="A"
              brandName="AI Chat"
              onError={(msg) => setLastError(msg)}
            />
          </div>
        ) : (
          <div className="demo-host-page">
            <aside className="demo-host-sidebar" aria-label="호스트 앱 내비게이션">
              <div className="demo-host-badge">Host Service</div>
              <h2 className="demo-host-title">외부 호스트 서비스 대시보드</h2>
              <p className="demo-host-desc">
                호스트 자체 타이포그래피·카드·색상 시스템이 적용된 페이지 안에{" "}
                <code>&lt;AiChat /&gt;</code> 컴포넌트를 직접 임베드한 예시입니다.
              </p>
              <ul className="demo-host-nav">
                <li className="is-current">AI 어시스턴트</li>
                <li>프로젝트 개요</li>
                <li>문서 라이브러리</li>
                <li>팀 설정</li>
              </ul>
              <div className="demo-host-kpi">
                <span>CSS 격리 스코프</span>
                <strong>.ai-chat-root</strong>
              </div>
            </aside>

            <section className="demo-host-embed-card" aria-label="임베드된 AI 채팅 패널">
              <AiChat
                userId={userId}
                transport={transport}
                storage={embedMemoryStorage}
                storagePrefix={storagePrefix}
                theme={theme}
                onError={(msg) => setLastError(msg)}
              />
            </section>
          </div>
        )}
      </main>
    </div>
  );
}

export default App;
