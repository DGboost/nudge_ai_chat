import type {
  ActivityStepStatus,
  AgentActivityStep,
  AgentCitation,
  AgentCodeBlockData,
  AgentCodeBlockStatus,
  AgentCodeLanguage,
  AgentTaskPlan,
  AgentTodoItem,
  AgentTodoStatus,
  AgentToolKind,
  AgentToolResultData,
  AgentToolStatus,
  AiChatStreamEvent,
  AiChatStreamRequest,
  AiChatTransport,
} from "./types";

export interface HttpSseUnauthorizedContext {
  previousToken: string | null;
  attempt: number;
}

export interface HttpSseTransportOptions {
  /** Base URL for the chat API (e.g. "https://api.example.com" or "/api/ai-chat"). */
  baseUrl?: string;
  /** Streaming endpoint path appended to `baseUrl` (default: "/chat/stream"). */
  endpointPath?: string;
  /** Custom transport identifier (default: "http-sse"). */
  id?: string;
  /** Static or async headers merged into every streaming request. */
  getHeaders?: () =>
    | Record<string, string>
    | HeadersInit
    | Promise<Record<string, string> | HeadersInit>;
  /** Optional bearer token provider. */
  getAuthToken?: () => string | null | undefined | Promise<string | null | undefined>;
  /**
   * Called at most once when the streaming endpoint returns HTTP 401.
   * Return a refreshed bearer token to retry the request once; returning null/undefined
   * or throwing aborts the retry and emits an auth error event.
   */
  onUnauthorized?: (
    context: HttpSseUnauthorizedContext
  ) => string | null | undefined | Promise<string | null | undefined>;
  /** Fetch credentials mode (e.g. "include" for cookie-based auth). */
  credentials?: RequestCredentials;
  /** Custom request body mapper. */
  mapRequest?: (request: AiChatStreamRequest) => unknown;
  /** Custom SSE payload mapper. Return `null` to skip an event, or `undefined` to fall back to default mapping. */
  mapEvent?: (
    parsed: unknown,
    eventName: string | undefined,
    request: AiChatStreamRequest
  ) => AiChatStreamEvent | AiChatStreamEvent[] | null | undefined;
  /** Injectable fetch implementation (defaults to globalThis.fetch). */
  fetchImpl?: typeof fetch;
}

const VALID_STEP_STATUSES = new Set<ActivityStepStatus>([
  "pending",
  "active",
  "complete",
  "interrupted",
  "error",
]);
const VALID_TODO_STATUSES = new Set<AgentTodoStatus>([
  "pending",
  "in-progress",
  "completed",
  "cancelled",
]);
const VALID_TOOL_KINDS = new Set<AgentToolKind>(["terminal", "request", "search", "custom"]);
const VALID_TOOL_STATUSES = new Set<AgentToolStatus>(["running", "success", "error", "cancelled"]);
const VALID_CODE_LANGUAGES = new Set<AgentCodeLanguage>([
  "typescript",
  "tsx",
  "javascript",
  "bash",
  "json",
  "css",
  "diff",
  "text",
]);
const VALID_CODE_STATUSES = new Set<AgentCodeBlockStatus>([
  "streaming",
  "complete",
  "interrupted",
  "error",
]);

function buildStreamUrl(baseUrl: string, endpointPath: string): string {
  const trimmedBase = baseUrl.replace(/\/+$/, "");
  const normalizedPath = endpointPath.startsWith("/") ? endpointPath : `/${endpointPath}`;
  if (!trimmedBase) return normalizedPath;
  return `${trimmedBase}${normalizedPath}`;
}

function defaultRequestMapper(request: AiChatStreamRequest): Record<string, unknown> {
  return {
    session_id: request.sessionId,
    content: request.prompt,
    model: request.model,
    history: request.history,
    ...(request.compactedSummary ? { compacted_summary: request.compactedSummary } : {}),
    ...(request.options ? { options: request.options } : {}),
  };
}

function formatHttpErrorMessage(status: number): string {
  if (status === 401) return "인증이 만료되었습니다. 다시 로그인해 주세요.";
  if (status === 403) return "이 AI 채팅 서비스에 접근할 권한이 없습니다.";
  if (status === 409) return "같은 대화에서 다른 응답이 이미 진행 중입니다.";
  if (status === 429) return "요청 한도에 도달했습니다. 잠시 후 다시 시도해 주세요.";
  if (status === 503) return "AI 채팅 서비스를 일시적으로 사용할 수 없습니다.";
  return `스트리밍 요청에 실패했습니다 (HTTP ${status}).`;
}

interface ParsedSseRecord {
  event?: string;
  data: string;
}

function parseSseRecord(rawBlock: string): ParsedSseRecord | null {
  const lines = rawBlock.split(/\r?\n/);
  let eventName: string | undefined;
  const dataLines: string[] = [];

  for (const rawLine of lines) {
    if (!rawLine || rawLine.startsWith(":")) {
      continue;
    }
    const colonIdx = rawLine.indexOf(":");
    const field = colonIdx === -1 ? rawLine : rawLine.slice(0, colonIdx);
    let value = colonIdx === -1 ? "" : rawLine.slice(colonIdx + 1);
    if (value.startsWith(" ")) {
      value = value.slice(1);
    }

    if (field === "event") {
      eventName = value;
    } else if (field === "data") {
      dataLines.push(value);
    }
  }

  if (dataLines.length === 0) return null;
  return {
    event: eventName,
    data: dataLines.join("\n"),
  };
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isOptionalString(value: unknown): value is string | undefined {
  return value === undefined || typeof value === "string";
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function validateActivityStep(raw: unknown): AgentActivityStep | null {
  if (!isObjectRecord(raw)) return null;
  if (!isNonEmptyString(raw.id) || !isNonEmptyString(raw.label)) return null;
  if (typeof raw.status !== "string" || !VALID_STEP_STATUSES.has(raw.status as ActivityStepStatus)) {
    return null;
  }
  if (!isOptionalString(raw.detail)) return null;
  return {
    id: raw.id,
    label: raw.label,
    status: raw.status as ActivityStepStatus,
    ...(raw.detail !== undefined ? { detail: raw.detail } : {}),
  };
}

function validateTaskPlan(raw: unknown): AgentTaskPlan | null {
  if (!isObjectRecord(raw)) return null;
  if (typeof raw.title !== "string" || !Array.isArray(raw.items)) return null;
  const items: AgentTodoItem[] = [];
  for (const item of raw.items) {
    if (!isObjectRecord(item)) return null;
    if (!isNonEmptyString(item.id) || !isNonEmptyString(item.title)) return null;
    if (typeof item.status !== "string" || !VALID_TODO_STATUSES.has(item.status as AgentTodoStatus)) {
      return null;
    }
    if (!isOptionalString(item.detail)) return null;
    items.push({
      id: item.id,
      title: item.title,
      status: item.status as AgentTodoStatus,
      ...(item.detail !== undefined ? { detail: item.detail } : {}),
    });
  }
  return { title: raw.title, items };
}

function validateToolResult(raw: unknown): AgentToolResultData | null {
  if (!isObjectRecord(raw)) return null;
  if (
    !isNonEmptyString(raw.id) ||
    !isNonEmptyString(raw.tool) ||
    !isNonEmptyString(raw.title) ||
    typeof raw.output !== "string"
  ) {
    return null;
  }
  if (typeof raw.kind !== "string" || !VALID_TOOL_KINDS.has(raw.kind as AgentToolKind)) {
    return null;
  }
  if (typeof raw.status !== "string" || !VALID_TOOL_STATUSES.has(raw.status as AgentToolStatus)) {
    return null;
  }
  if (!isOptionalString(raw.meta)) return null;
  if (
    raw.language !== undefined &&
    (typeof raw.language !== "string" || !VALID_CODE_LANGUAGES.has(raw.language as AgentCodeLanguage))
  ) {
    return null;
  }
  return {
    id: raw.id,
    tool: raw.tool,
    title: raw.title,
    kind: raw.kind as AgentToolKind,
    status: raw.status as AgentToolStatus,
    output: raw.output,
    ...(raw.meta !== undefined ? { meta: raw.meta } : {}),
    ...(raw.language !== undefined ? { language: raw.language as AgentCodeLanguage } : {}),
  };
}

function validateCodeBlock(raw: unknown): AgentCodeBlockData | null {
  if (!isObjectRecord(raw)) return null;
  if (!isNonEmptyString(raw.id) || typeof raw.code !== "string") return null;
  if (typeof raw.language !== "string" || !VALID_CODE_LANGUAGES.has(raw.language as AgentCodeLanguage)) {
    return null;
  }
  if (typeof raw.status !== "string" || !VALID_CODE_STATUSES.has(raw.status as AgentCodeBlockStatus)) {
    return null;
  }
  if (!isOptionalString(raw.filename)) return null;
  if (
    raw.highlightLines !== undefined &&
    (!Array.isArray(raw.highlightLines) ||
      !raw.highlightLines.every((n) => typeof n === "number" && Number.isFinite(n)))
  ) {
    return null;
  }
  return {
    id: raw.id,
    language: raw.language as AgentCodeLanguage,
    code: raw.code,
    status: raw.status as AgentCodeBlockStatus,
    ...(raw.filename !== undefined ? { filename: raw.filename } : {}),
    ...(raw.highlightLines !== undefined ? { highlightLines: raw.highlightLines as number[] } : {}),
  };
}

function validateSources(raw: unknown): AgentCitation[] | null {
  if (!Array.isArray(raw)) return null;
  const sources: AgentCitation[] = [];
  for (const item of raw) {
    if (!isObjectRecord(item)) return null;
    if (!isNonEmptyString(item.id) || !isNonEmptyString(item.title)) return null;
    if (
      !isOptionalString(item.section) ||
      !isOptionalString(item.domain) ||
      !isOptionalString(item.href) ||
      !isOptionalString(item.snippet)
    ) {
      return null;
    }
    sources.push({
      id: item.id,
      title: item.title,
      ...(item.section !== undefined ? { section: item.section } : {}),
      ...(item.domain !== undefined ? { domain: item.domain } : {}),
      ...(item.href !== undefined ? { href: item.href } : {}),
      ...(item.snippet !== undefined ? { snippet: item.snippet } : {}),
    });
  }
  return sources;
}

/**
 * Runtime schema validator for `AiChatStreamEvent` (enforced for both default
 * SSE payloads and custom `mapEvent` return values so malformed payloads never
 * propagate into React rendering).
 */
export function validateStreamEvent(raw: unknown): AiChatStreamEvent | null {
  if (!isObjectRecord(raw) || typeof raw.type !== "string") return null;

  switch (raw.type) {
    case "status":
      return isNonEmptyString(raw.status) ? { type: "status", status: raw.status } : null;
    case "reasoning": {
      const step = validateActivityStep(raw.step);
      return step ? { type: "reasoning", step } : null;
    }
    case "plan": {
      const plan = validateTaskPlan(raw.plan);
      return plan ? { type: "plan", plan } : null;
    }
    case "tool": {
      const tool = validateToolResult(raw.tool);
      return tool ? { type: "tool", tool } : null;
    }
    case "code": {
      const block = validateCodeBlock(raw.block);
      return block ? { type: "code", block } : null;
    }
    case "sources": {
      const sources = validateSources(raw.sources);
      return sources ? { type: "sources", sources } : null;
    }
    case "token":
      return typeof raw.content === "string" && raw.content.length > 0
        ? { type: "token", content: raw.content }
        : null;
    case "done": {
      if (typeof raw.durationMs !== "number" || !Number.isFinite(raw.durationMs) || raw.durationMs < 0) {
        return null;
      }
      if (raw.awaitingApproval !== undefined && typeof raw.awaitingApproval !== "boolean") {
        return null;
      }
      return {
        type: "done",
        durationMs: Math.round(raw.durationMs),
        ...(raw.awaitingApproval !== undefined ? { awaitingApproval: raw.awaitingApproval } : {}),
      };
    }
    case "error": {
      if (!isNonEmptyString(raw.message)) return null;
      if (!isOptionalString(raw.code)) return null;
      return {
        type: "error",
        message: raw.message,
        ...(raw.code !== undefined ? { code: raw.code } : {}),
      };
    }
    default:
      return null;
  }
}

const INVALID_EVENT_ERROR: AiChatStreamEvent = {
  type: "error",
  message: "스트림 이벤트 형식이 올바르지 않습니다.",
  code: "invalid_event",
};

/**
 * Creates a standard Web `fetch` + `ReadableStream` Server-Sent Events (SSE) transport
 * compatible with `@nudge-ai/chat-ui` (`AiChatTransport`) and zero external HTTP dependencies.
 */
export function createHttpSseTransport(options: HttpSseTransportOptions = {}): AiChatTransport {
  const {
    baseUrl = "",
    endpointPath = "/chat/stream",
    id = "http-sse",
    getHeaders,
    getAuthToken,
    onUnauthorized,
    credentials,
    mapRequest = defaultRequestMapper,
    mapEvent,
    fetchImpl,
  } = options;

  const url = buildStreamUrl(baseUrl, endpointPath);

  return {
    id,
    isMock: false,
    async streamReply(request: AiChatStreamRequest): Promise<void> {
      const { signal, onEvent } = request;
      if (signal.aborted) return;

      const resolvedFetch = fetchImpl ?? globalThis.fetch;
      if (typeof resolvedFetch !== "function") {
        onEvent({
          type: "error",
          message: "현재 환경에서 fetch API를 사용할 수 없습니다.",
          code: "fetch_unavailable",
        });
        return;
      }

      const startedAt = Date.now();
      let terminal = false;
      let reasoningBuffer = "";

      const emit = (event: AiChatStreamEvent) => {
        if (signal.aborted || terminal) return;
        if (event.type === "done" || event.type === "error") {
          terminal = true;
        }
        onEvent(event);
      };

      const buildHeaders = async (
        tokenOverride?: string | null
      ): Promise<{ ok: true; headers: Headers } | { ok: false; error: AiChatStreamEvent }> => {
        try {
          const headers = new Headers();
          if (getHeaders) {
            const custom = await getHeaders();
            if (signal.aborted) {
              return { ok: false, error: { type: "error", message: "", code: "cancelled" } };
            }
            const customHeaders = new Headers(custom);
            customHeaders.forEach((value, key) => headers.set(key, value));
          }
          if (!headers.has("Content-Type")) {
            headers.set("Content-Type", "application/json");
          }
          if (!headers.has("Accept")) {
            headers.set("Accept", "text/event-stream");
          }
          let token = tokenOverride;
          if (token === undefined && getAuthToken) {
            token = (await getAuthToken()) ?? null;
            if (signal.aborted) {
              return { ok: false, error: { type: "error", message: "", code: "cancelled" } };
            }
          }
          if (token) {
            headers.set("Authorization", `Bearer ${token}`);
          }
          return { ok: true, headers };
        } catch {
          return {
            ok: false,
            error: {
              type: "error",
              message: "요청 헤더를 준비하는 중 오류가 발생했습니다.",
              code: "auth_error",
            },
          };
        }
      };

      let payloadBody: string;
      try {
        payloadBody = JSON.stringify(mapRequest(request));
      } catch {
        emit({
          type: "error",
          message: "요청 본문을 구성하지 못했습니다.",
          code: "request_error",
        });
        return;
      }

      if (signal.aborted) return;

      let initialToken: string | null = null;
      if (getAuthToken) {
        try {
          initialToken = (await getAuthToken()) ?? null;
        } catch {
          if (!signal.aborted) {
            emit({
              type: "error",
              message: "인증 토큰을 불러오지 못했습니다.",
              code: "auth_error",
            });
          }
          return;
        }
      }
      if (signal.aborted) return;

      const initialHeadersRes = await buildHeaders(initialToken);
      if (signal.aborted) return;
      if (!initialHeadersRes.ok) {
        emit(initialHeadersRes.error);
        return;
      }

      let response: Response;
      try {
        response = await resolvedFetch(url, {
          method: "POST",
          headers: initialHeadersRes.headers,
          body: payloadBody,
          signal,
          ...(credentials ? { credentials } : {}),
        });
      } catch {
        if (signal.aborted) return;
        emit({
          type: "error",
          message: "AI 채팅 서버에 연결할 수 없습니다.",
          code: "network_error",
        });
        return;
      }

      if (signal.aborted) {
        await response.body?.cancel().catch(() => {});
        return;
      }

      // Retry exactly once on HTTP 401 when an `onUnauthorized` refresher is provided.
      if (response.status === 401 && onUnauthorized) {
        await response.body?.cancel().catch(() => {});
        if (signal.aborted) return;

        let refreshedToken: string | null | undefined;
        try {
          refreshedToken = await onUnauthorized({
            previousToken: initialToken,
            attempt: 1,
          });
        } catch {
          if (!signal.aborted) {
            emit({
              type: "error",
              message: formatHttpErrorMessage(401),
              code: "auth_required",
            });
          }
          return;
        }

        if (signal.aborted) return;
        if (!refreshedToken) {
          emit({
            type: "error",
            message: formatHttpErrorMessage(401),
            code: "auth_required",
          });
          return;
        }

        const retryHeadersRes = await buildHeaders(refreshedToken);
        if (signal.aborted) return;
        if (!retryHeadersRes.ok) {
          emit(retryHeadersRes.error);
          return;
        }

        try {
          response = await resolvedFetch(url, {
            method: "POST",
            headers: retryHeadersRes.headers,
            body: payloadBody,
            signal,
            ...(credentials ? { credentials } : {}),
          });
        } catch {
          if (signal.aborted) return;
          emit({
            type: "error",
            message: "AI 채팅 서버에 연결할 수 없습니다.",
            code: "network_error",
          });
          return;
        }
      }

      if (signal.aborted) {
        await response.body?.cancel().catch(() => {});
        return;
      }

      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        emit({
          type: "error",
          message: formatHttpErrorMessage(response.status),
          code: response.status === 401 ? "auth_required" : `http_${response.status}`,
        });
        return;
      }

      const contentType = response.headers.get("content-type") ?? "";
      if (contentType && !contentType.toLowerCase().includes("text/event-stream")) {
        await response.body?.cancel().catch(() => {});
        emit({
          type: "error",
          message: "서버가 유효한 SSE(text/event-stream) 응답을 반환하지 않았습니다.",
          code: "invalid_content_type",
        });
        return;
      }

      if (!response.body || typeof response.body.getReader !== "function") {
        emit({
          type: "error",
          message: "스트림 본문을 읽을 수 없습니다.",
          code: "missing_stream_body",
        });
        return;
      }

      const handleParsedRecord = (record: ParsedSseRecord) => {
        if (signal.aborted || terminal) return;

        const trimmedData = record.data.trim();
        if (!trimmedData) return;

        if (trimmedData === "[DONE]") {
          emit({
            type: "done",
            durationMs: Math.max(0, Math.round(Date.now() - startedAt)),
          });
          return;
        }

        let parsed: unknown;
        try {
          parsed = JSON.parse(record.data);
        } catch {
          emit(INVALID_EVENT_ERROR);
          return;
        }

        if (mapEvent) {
          let mapped: AiChatStreamEvent | AiChatStreamEvent[] | null | undefined;
          try {
            mapped = mapEvent(parsed, record.event, request);
          } catch {
            emit(INVALID_EVENT_ERROR);
            return;
          }
          if (mapped === null) return;
          if (mapped !== undefined) {
            const list = Array.isArray(mapped) ? mapped : [mapped];
            for (const item of list) {
              const valid = validateStreamEvent(item);
              if (!valid) {
                emit(INVALID_EVENT_ERROR);
                return;
              }
              emit(valid);
              if (terminal || signal.aborted) return;
            }
            return;
          }
        }

        if (!isObjectRecord(parsed)) {
          emit(INVALID_EVENT_ERROR);
          return;
        }

        let kind: string;
        if (parsed.type !== undefined) {
          if (typeof parsed.type !== "string" || parsed.type.trim().length === 0) {
            emit(INVALID_EVENT_ERROR);
            return;
          }
          kind = parsed.type;
        } else {
          kind = typeof record.event === "string" ? record.event : "";
        }

        let candidate: unknown = null;

        if (kind === "status") {
          const rawStatus = parsed.status !== undefined ? parsed.status : parsed.content;
          candidate = { type: "status", status: rawStatus };
        } else if (kind === "reasoning" || kind === "step") {
          if (parsed.step !== undefined) {
            candidate = { type: "reasoning", step: parsed.step };
          } else if (kind === "step") {
            candidate = { type: "reasoning", step: parsed };
          } else if (typeof parsed.content === "string" && parsed.content.length > 0) {
            reasoningBuffer += parsed.content;
            candidate = {
              type: "reasoning",
              step: {
                id: "reasoning",
                label: "추론 중",
                detail: reasoningBuffer,
                status: "active",
              },
            };
          } else {
            candidate = null;
          }
        } else if (kind === "plan") {
          candidate = { type: "plan", plan: parsed.plan };
        } else if (kind === "tool") {
          candidate = { type: "tool", tool: parsed.tool };
        } else if (kind === "code") {
          candidate = { type: "code", block: parsed.block };
        } else if (kind === "sources") {
          candidate = { type: "sources", sources: parsed.sources };
        } else if (kind === "token") {
          const rawChunk = parsed.content !== undefined ? parsed.content : parsed.delta;
          candidate = { type: "token", content: rawChunk };
        } else if (kind === "done") {
          const rawDuration =
            parsed.durationMs !== undefined
              ? parsed.durationMs
              : Math.max(0, Math.round(Date.now() - startedAt));
          candidate = {
            type: "done",
            durationMs: rawDuration,
            ...(parsed.awaitingApproval !== undefined
              ? { awaitingApproval: parsed.awaitingApproval }
              : {}),
          };
        } else if (kind === "error") {
          const rawMessage = parsed.message !== undefined ? parsed.message : parsed.content;
          candidate = {
            type: "error",
            message: rawMessage,
            ...(parsed.code !== undefined ? { code: parsed.code } : {}),
          };
        }

        const validated = validateStreamEvent(candidate);
        if (!validated) {
          emit(INVALID_EVENT_ERROR);
          return;
        }
        emit(validated);
      };

      const reader = response.body.getReader();
      const decoder = new TextDecoder("utf-8");
      let buffer = "";

      const handleAbort = () => {
        void reader.cancel().catch(() => {});
      };
      signal.addEventListener("abort", handleAbort, { once: true });

      const drainBuffer = () => {
        let separatorMatch: RegExpExecArray | null;
        while (!terminal && !signal.aborted && (separatorMatch = /\r?\n\r?\n/.exec(buffer))) {
          const block = buffer.slice(0, separatorMatch.index);
          buffer = buffer.slice(separatorMatch.index + separatorMatch[0].length);
          const record = parseSseRecord(block);
          if (record) handleParsedRecord(record);
        }
      };

      try {
        while (!terminal && !signal.aborted) {
          const { value, done } = await reader.read();
          if (signal.aborted || terminal) break;
          if (done) break;
          if (value) {
            buffer += decoder.decode(value, { stream: true });
            drainBuffer();
          }
        }

        if (!terminal && !signal.aborted) {
          buffer += decoder.decode();
          drainBuffer();
          if (buffer.trim()) {
            const trailing = parseSseRecord(buffer);
            if (trailing) handleParsedRecord(trailing);
          }
        }
      } catch {
        if (!signal.aborted && !terminal) {
          emit({
            type: "error",
            message: "스트림 연결이 예기치 않게 종료되었습니다.",
            code: "stream_error",
          });
        }
      } finally {
        signal.removeEventListener("abort", handleAbort);
        await reader.cancel().catch(() => {});
        try {
          reader.releaseLock();
        } catch {
          /* reader already released */
        }
      }
    },
  };
}
