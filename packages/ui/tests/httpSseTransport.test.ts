import { createHttpSseTransport } from "../src/transport/httpSseTransport";
import type { AiChatStreamEvent, AiChatStreamRequest } from "../src/transport/types";

function makeStreamResponse(
  chunks: Array<string | Uint8Array>,
  init: { status?: number; contentType?: string } = {}
): {
  response: Response;
  cancelledRef: { value: boolean };
  releasedRef: { value: boolean };
} {
  const encoder = new TextEncoder();
  const cancelledRef = { value: false };
  const releasedRef = { value: false };
  let index = 0;

  const reader: ReadableStreamDefaultReader<Uint8Array> = {
    async read() {
      if (index >= chunks.length) {
        return { done: true, value: undefined };
      }
      const next = chunks[index++];
      const bytes = typeof next === "string" ? encoder.encode(next) : next;
      return { done: false, value: bytes };
    },
    async cancel() {
      cancelledRef.value = true;
    },
    releaseLock() {
      releasedRef.value = true;
    },
    closed: Promise.resolve(undefined),
  };

  const headers = new Headers();
  if (init.contentType !== undefined) {
    if (init.contentType) headers.set("content-type", init.contentType);
  } else {
    headers.set("content-type", "text/event-stream; charset=utf-8");
  }

  const response = {
    ok: (init.status ?? 200) >= 200 && (init.status ?? 200) < 300,
    status: init.status ?? 200,
    headers,
    body: {
      getReader: () => reader,
      cancel: async () => {
        cancelledRef.value = true;
      },
    },
  } as unknown as Response;

  return { response, cancelledRef, releasedRef };
}

function baseRequest(
  events: AiChatStreamEvent[],
  signal = new AbortController().signal
): AiChatStreamRequest {
  return {
    sessionId: "sess_1",
    model: "balanced",
    prompt: "안녕하세요",
    history: [{ role: "user", content: "이전 질문" }],
    signal,
    onEvent: (event) => events.push(event),
  };
}

describe("createHttpSseTransport", () => {
  it("streams standard status, reasoning (step & text delta), token, and done events", async () => {
    const events: AiChatStreamEvent[] = [];
    const { response } = makeStreamResponse([
      ": keepalive comment\n\n",
      'data: {"type":"status","status":"연결 중"}\n\n',
      'data: {"type":"reasoning","content":"첫 번째 생각 "}\n\n',
      'data: {"type":"reasoning","content":"이어지는 생각"}\n\n',
      'data: {"type":"reasoning","step":{"id":"search","label":"자료 탐색","status":"active"}}\n\n',
      'data: {"type":"token","content":"안녕"}\n\n',
      'data: {"type":"token","content":"하세요!"}\n\n',
      'data: {"type":"done","durationMs":420}\n\n',
    ]);

    const fetchMock = jest.fn().mockResolvedValue(response);
    const transport = createHttpSseTransport({
      baseUrl: "https://chat.example.com/",
      endpointPath: "chat/stream",
      getAuthToken: () => "tok-123",
      getHeaders: () => ({ "X-Custom": "1" }),
      fetchImpl: fetchMock,
    });

    expect(transport.isMock).toBe(false);
    await transport.streamReply(baseRequest(events));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [calledUrl, calledInit] = fetchMock.mock.calls[0];
    expect(calledUrl).toBe("https://chat.example.com/chat/stream");
    expect(calledInit.method).toBe("POST");
    expect((calledInit.headers as Headers).get("Authorization")).toBe("Bearer tok-123");
    expect((calledInit.headers as Headers).get("X-Custom")).toBe("1");
    expect((calledInit.headers as Headers).get("Accept")).toBe("text/event-stream");

    expect(events).toEqual([
      { type: "status", status: "연결 중" },
      {
        type: "reasoning",
        step: { id: "reasoning", label: "추론 중", detail: "첫 번째 생각 ", status: "active" },
      },
      {
        type: "reasoning",
        step: {
          id: "reasoning",
          label: "추론 중",
          detail: "첫 번째 생각 이어지는 생각",
          status: "active",
        },
      },
      {
        type: "reasoning",
        step: { id: "search", label: "자료 탐색", status: "active" },
      },
      { type: "token", content: "안녕" },
      { type: "token", content: "하세요!" },
      { type: "done", durationMs: 420 },
    ]);
  });

  it("decodes multibyte UTF-8 split across arbitrary chunk boundaries, handles CRLF, multiline data:, comments, and trailing buffer flush", async () => {
    const encoder = new TextEncoder();
    // Multiline JSON split inside a 3-byte Korean UTF-8 sequence ("한글 테스트")
    const fullPayload = [
      ": heartbeat\r\n",
      "event: token\r\n",
      "data: {\r\n",
      'data: "content": "한글 테스트 🚀"\r\n',
      "data: }\r\n\r\n",
      // Terminal record WITHOUT trailing blank line -> flushed on EOF
      'data: {"type":"done","durationMs":150}',
    ].join("");
    const rawBytes = encoder.encode(fullPayload);

    // Slice into tiny 5-byte chunks so UTF-8 codepoints and CRLF delimiters split across chunks
    const chunks: Uint8Array[] = [];
    for (let i = 0; i < rawBytes.length; i += 5) {
      chunks.push(rawBytes.slice(i, i + 5));
    }

    const events: AiChatStreamEvent[] = [];
    const { response, releasedRef } = makeStreamResponse(chunks);
    const transport = createHttpSseTransport({
      baseUrl: "http://127.0.0.1:4174",
      fetchImpl: jest.fn().mockResolvedValue(response),
    });

    await transport.streamReply(baseRequest(events));
    expect(events).toEqual([
      { type: "token", content: "한글 테스트 🚀" },
      { type: "done", durationMs: 150 },
    ]);
    expect(releasedRef.value).toBe(true);
  });

  it("retries exactly once on HTTP 401 via onUnauthorized and never infinite-loops", async () => {
    // Case 1: 401 -> refresh succeeds -> 200 stream completes
    const events1: AiChatStreamEvent[] = [];
    const first401 = makeStreamResponse([], { status: 401 });
    const retry200 = makeStreamResponse([
      'data: {"type":"token","content":"갱신 성공"}\n\n',
      "data: [DONE]\n\n",
    ]);
    const fetch1 = jest
      .fn()
      .mockResolvedValueOnce(first401.response)
      .mockResolvedValueOnce(retry200.response);
    const onUnauthorized1 = jest.fn().mockResolvedValue("fresh-token");

    const transport1 = createHttpSseTransport({
      baseUrl: "https://api.example.com",
      getAuthToken: () => "expired-token",
      onUnauthorized: onUnauthorized1,
      fetchImpl: fetch1,
    });

    await transport1.streamReply(baseRequest(events1));
    expect(onUnauthorized1).toHaveBeenCalledTimes(1);
    expect(onUnauthorized1).toHaveBeenCalledWith({
      previousToken: "expired-token",
      attempt: 1,
    });
    expect(fetch1).toHaveBeenCalledTimes(2);
    expect((fetch1.mock.calls[1][1].headers as Headers).get("Authorization")).toBe(
      "Bearer fresh-token"
    );
    expect(events1[0]).toEqual({ type: "token", content: "갱신 성공" });
    expect(events1[1].type).toBe("done");

    // Case 2: 401 -> refresh returns token -> second response is ALSO 401 -> NO second refresh
    const events2: AiChatStreamEvent[] = [];
    const second401a = makeStreamResponse([], { status: 401 });
    const second401b = makeStreamResponse([], { status: 401 });
    const fetch2 = jest
      .fn()
      .mockResolvedValueOnce(second401a.response)
      .mockResolvedValueOnce(second401b.response);
    const onUnauthorized2 = jest.fn().mockResolvedValue("still-bad-token");

    const transport2 = createHttpSseTransport({
      baseUrl: "https://api.example.com",
      getAuthToken: () => "expired",
      onUnauthorized: onUnauthorized2,
      fetchImpl: fetch2,
    });

    await transport2.streamReply(baseRequest(events2));
    expect(onUnauthorized2).toHaveBeenCalledTimes(1);
    expect(fetch2).toHaveBeenCalledTimes(2);
    expect(events2).toHaveLength(1);
    expect(events2[0]).toMatchObject({ type: "error", code: "auth_required" });
  });

  it("handles HTTP errors, invalid content-type, malformed JSON, and network rejections safely", async () => {
    // HTTP 503
    const err503: AiChatStreamEvent[] = [];
    const t503 = createHttpSseTransport({
      fetchImpl: jest.fn().mockResolvedValue(makeStreamResponse([], { status: 503 }).response),
    });
    await t503.streamReply(baseRequest(err503));
    expect(err503).toHaveLength(1);
    expect(err503[0]).toMatchObject({ type: "error", code: "http_503" });

    // Non-SSE content-type
    const errCt: AiChatStreamEvent[] = [];
    const tCt = createHttpSseTransport({
      fetchImpl: jest
        .fn()
        .mockResolvedValue(
          makeStreamResponse(['{"ok":true}'], { contentType: "application/json" }).response
        ),
    });
    await tCt.streamReply(baseRequest(errCt));
    expect(errCt[0]).toMatchObject({ type: "error", code: "invalid_content_type" });

    // Malformed JSON event
    const errJson: AiChatStreamEvent[] = [];
    const tJson = createHttpSseTransport({
      fetchImpl: jest
        .fn()
        .mockResolvedValue(makeStreamResponse(["data: {not-valid-json\n\n"]).response),
    });
    await tJson.streamReply(baseRequest(errJson));
    expect(errJson[0]).toMatchObject({ type: "error", code: "invalid_event" });

    // Network rejection
    const errNet: AiChatStreamEvent[] = [];
    const tNet = createHttpSseTransport({
      fetchImpl: jest.fn().mockRejectedValue(new Error("ECONNREFUSED")),
    });
    await tNet.streamReply(baseRequest(errNet));
    expect(errNet[0]).toMatchObject({ type: "error", code: "network_error" });
  });

  it("cancels and releases reader cleanly on AbortSignal without emitting spurious errors", async () => {
    const controller = new AbortController();
    const events: AiChatStreamEvent[] = [];
    let cancelled = false;
    let released = false;
    let readCount = 0;
    const encoder = new TextEncoder();

    const reader: ReadableStreamDefaultReader<Uint8Array> = {
      async read() {
        readCount += 1;
        if (readCount === 1) {
          return {
            done: false,
            value: encoder.encode('data: {"type":"token","content":"부분 응답"}\n\n'),
          };
        }
        // Abort mid-stream
        controller.abort();
        return { done: true, value: undefined };
      },
      async cancel() {
        cancelled = true;
      },
      releaseLock() {
        released = true;
      },
      closed: Promise.resolve(undefined),
    };

    const response = {
      ok: true,
      status: 200,
      headers: new Headers({ "content-type": "text/event-stream" }),
      body: { getReader: () => reader, cancel: async () => {} },
    } as unknown as Response;

    const transport = createHttpSseTransport({
      fetchImpl: jest.fn().mockResolvedValue(response),
    });

    await transport.streamReply(baseRequest(events, controller.signal));
    expect(events).toEqual([{ type: "token", content: "부분 응답" }]);
    expect(cancelled).toBe(true);
    expect(released).toBe(true);
  });

  it("supports custom mapRequest and mapEvent hooks", async () => {
    const events: AiChatStreamEvent[] = [];
    const { response } = makeStreamResponse([
      'data: {"delta":"A"}\n\n',
      'data: {"ignore":true}\n\n',
      'data: {"finished":true}\n\n',
    ]);
    const fetchMock = jest.fn().mockResolvedValue(response);

    const transport = createHttpSseTransport({
      baseUrl: "https://custom.example.com",
      endpointPath: "/v2/stream",
      credentials: "include",
      mapRequest: (req) => ({ q: req.prompt, sid: req.sessionId }),
      mapEvent: (parsed) => {
        const rec = parsed as Record<string, unknown>;
        if (rec.ignore) return null;
        if (typeof rec.delta === "string") return { type: "token", content: rec.delta };
        if (rec.finished) return { type: "done", durationMs: 99 };
        return undefined;
      },
      fetchImpl: fetchMock,
    });

    await transport.streamReply(baseRequest(events));
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      q: "안녕하세요",
      sid: "sess_1",
    });
    expect(fetchMock.mock.calls[0][1].credentials).toBe("include");
    expect(events).toEqual([
      { type: "token", content: "A" },
      { type: "done", durationMs: 99 },
    ]);
  });

  it("validates malformed SSE payloads (plan, tool, step, code, sources, mapEvent) as single invalid_event and blocks trailing events", async () => {
    const malformedPayloads = [
      'data: {"type":"plan","plan":{"title":"P","items":[{"id":123}]}}\n\n',
      'data: {"type":"tool","tool":{"id":"t1","tool":"sh","title":"T","kind":"bad","status":"running","output":"x"}}\n\n',
      'data: {"type":"reasoning","step":{"id":"","label":"L","status":"active"}}\n\n',
      'data: {"type":"code","block":{"id":"c1","language":"python","code":"x","status":"complete"}}\n\n',
      'data: {"type":"sources","sources":[{"id":"s1"}]}\n\n',
      'data: {"type":"unknown_kind","foo":"bar"}\n\n',
    ];

    for (const badChunk of malformedPayloads) {
      const events: AiChatStreamEvent[] = [];
      const { response, cancelledRef, releasedRef } = makeStreamResponse([
        badChunk,
        'data: {"type":"token","content":"must-not-emit"}\n\n',
        'data: {"type":"done","durationMs":10}\n\n',
      ]);
      const transport = createHttpSseTransport({
        fetchImpl: jest.fn().mockResolvedValue(response),
      });
      await transport.streamReply(baseRequest(events));
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({ type: "error", code: "invalid_event" });
      expect(cancelledRef.value).toBe(true);
      expect(releasedRef.value).toBe(true);
    }

    // Custom mapEvent returning malformed object also fails safely with invalid_event
    const mappedEvents: AiChatStreamEvent[] = [];
    const { response: mappedRes } = makeStreamResponse([
      'data: {"raw":1}\n\n',
      'data: {"type":"done","durationMs":5}\n\n',
    ]);
    const mappedTransport = createHttpSseTransport({
      mapEvent: () => ({ type: "plan", plan: { title: "broken" } } as unknown as AiChatStreamEvent),
      fetchImpl: jest.fn().mockResolvedValue(mappedRes),
    });
    await mappedTransport.streamReply(baseRequest(mappedEvents));
    expect(mappedEvents).toHaveLength(1);
    expect(mappedEvents[0]).toMatchObject({ type: "error", code: "invalid_event" });
  });

  it("enforces unified validateStreamEvent on default mapper and mapEvent (B5: primary-first alias, non-blank status/error, non-empty token/reasoning preserving whitespace)", async () => {
    const strictInvalidPayloads = [
      // Numeric error.message (even with string content alias)
      'data: {"type":"error","message":42,"content":"fallback"}\n\n',
      // Blank error.message
      'data: {"type":"error","message":"   "}\n\n',
      // Wrong-type primary status with valid string content alias -> must NOT fall back
      'data: {"type":"status","status":123,"content":"valid-alias"}\n\n',
      // Blank status
      'data: {"type":"status","status":"   "}\n\n',
      // Empty token ""
      'data: {"type":"token","content":""}\n\n',
      // Wrong-type primary token content with valid delta alias -> must NOT fall back
      'data: {"type":"token","content":123,"delta":"ok"}\n\n',
      // Empty reasoning ""
      'data: {"type":"reasoning","content":""}\n\n',
    ];

    for (const badChunk of strictInvalidPayloads) {
      const events: AiChatStreamEvent[] = [];
      const { response, cancelledRef, releasedRef } = makeStreamResponse([
        badChunk,
        'data: {"type":"done","durationMs":25}\n\n',
      ]);
      const transport = createHttpSseTransport({
        fetchImpl: jest.fn().mockResolvedValue(response),
      });
      await transport.streamReply(baseRequest(events));
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({ type: "error", code: "invalid_event" });
      expect(cancelledRef.value).toBe(true);
      expect(releasedRef.value).toBe(true);
    }

    // mapEvent returning empty error.message -> invalid_event
    const badMappedErr: AiChatStreamEvent[] = [];
    const { response: badMapRes } = makeStreamResponse([
      'data: {"err":true}\n\n',
      'data: {"type":"done","durationMs":10}\n\n',
    ]);
    const tBadMapErr = createHttpSseTransport({
      mapEvent: () => ({ type: "error", message: "   " }),
      fetchImpl: jest.fn().mockResolvedValue(badMapRes),
    });
    await tBadMapErr.streamReply(baseRequest(badMappedErr));
    expect(badMappedErr).toHaveLength(1);
    expect(badMappedErr[0]).toMatchObject({ type: "error", code: "invalid_event" });

    // Meaningful whitespace tokens (" ", "\n") and whitespace reasoning chunks are preserved
    const wsEvents: AiChatStreamEvent[] = [];
    const { response: wsRes } = makeStreamResponse([
      'data: {"type":"token","content":"Hello"}\n\n',
      'data: {"type":"token","content":" "}\n\n',
      'data: {"type":"token","content":"world"}\n\n',
      'data: {"type":"token","content":"\\n"}\n\n',
      'data: {"type":"reasoning","content":" "}\n\n',
      'data: {"type":"done","durationMs":40}\n\n',
    ]);
    const tWs = createHttpSseTransport({
      fetchImpl: jest.fn().mockResolvedValue(wsRes),
    });
    await tWs.streamReply(baseRequest(wsEvents));
    expect(wsEvents).toEqual([
      { type: "token", content: "Hello" },
      { type: "token", content: " " },
      { type: "token", content: "world" },
      { type: "token", content: "\n" },
      {
        type: "reasoning",
        step: { id: "reasoning", label: "추론 중", detail: " ", status: "active" },
      },
      { type: "done", durationMs: 40 },
    ]);
  });

  it("uses SSE event: name ONLY when data.type is undefined, and rejects explicit invalid data.type without falling back (B5)", async () => {
    // 1. event: done + data: {} (type omitted) -> valid done event
    const okEvents: AiChatStreamEvent[] = [];
    const { response: okRes } = makeStreamResponse(["event: done\ndata: {}\n\n"]);
    const tOk = createHttpSseTransport({
      fetchImpl: jest.fn().mockResolvedValue(okRes),
    });
    await tOk.streamReply(baseRequest(okEvents));
    expect(okEvents).toHaveLength(1);
    expect(okEvents[0].type).toBe("done");

    // 2. event: done + explicit invalid data.type (42, null, true, "") -> single invalid_event, NEVER falls back to done
    const invalidExplicitTypes = [
      'event: done\ndata: {"type":42}\n\n',
      'event: done\ndata: {"type":null}\n\n',
      'event: done\ndata: {"type":true}\n\n',
      'event: done\ndata: {"type":""}\n\n',
    ];
    for (const chunk of invalidExplicitTypes) {
      const events: AiChatStreamEvent[] = [];
      const { response, cancelledRef, releasedRef } = makeStreamResponse([
        chunk,
        'event: done\ndata: {}\n\n',
      ]);
      const t = createHttpSseTransport({
        fetchImpl: jest.fn().mockResolvedValue(response),
      });
      await t.streamReply(baseRequest(events));
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({ type: "error", code: "invalid_event" });
      expect(cancelledRef.value).toBe(true);
      expect(releasedRef.value).toBe(true);
    }
  });

  it("sanitizes host hook exceptions and invalid Headers.set values (newline token) without leaking secrets and respects AbortSignal (NB2)", async () => {
    const fetchNeverCalled = jest.fn();

    // 0. Token containing CR/LF causes Headers.set TypeError -> sanitized auth_error, secret never leaked
    const crlfEvents: AiChatStreamEvent[] = [];
    const tCrlf = createHttpSseTransport({
      getAuthToken: () => "SECRET_TOK_ABC\r\nX-Injected: 1",
      fetchImpl: fetchNeverCalled,
    });
    await tCrlf.streamReply(baseRequest(crlfEvents));
    expect(fetchNeverCalled).not.toHaveBeenCalled();
    expect(crlfEvents).toHaveLength(1);
    expect(crlfEvents[0]).toMatchObject({ type: "error", code: "auth_error" });
    if (crlfEvents[0].type === "error") {
      expect(crlfEvents[0].message).not.toContain("SECRET_TOK_ABC");
    }

    // 1. getAuthToken throws sensitive secret -> sanitized auth_error, secret never exposed
    const authErrEvents: AiChatStreamEvent[] = [];
    const tAuth = createHttpSseTransport({
      getAuthToken: async () => {
        throw new Error("SECRET_TOKEN_XYZ_999 failed");
      },
      fetchImpl: fetchNeverCalled,
    });
    await tAuth.streamReply(baseRequest(authErrEvents));
    expect(fetchNeverCalled).not.toHaveBeenCalled();
    expect(authErrEvents).toHaveLength(1);
    expect(authErrEvents[0]).toMatchObject({ type: "error", code: "auth_error" });
    if (authErrEvents[0].type === "error") {
      expect(authErrEvents[0].message).not.toContain("SECRET_TOKEN_XYZ_999");
    }

    // 2. mapRequest throws sensitive detail -> sanitized request_error
    const reqErrEvents: AiChatStreamEvent[] = [];
    const tReq = createHttpSseTransport({
      mapRequest: () => {
        throw new Error("INTERNAL_DB_PASS_123");
      },
      fetchImpl: fetchNeverCalled,
    });
    await tReq.streamReply(baseRequest(reqErrEvents));
    expect(reqErrEvents).toHaveLength(1);
    expect(reqErrEvents[0]).toMatchObject({ type: "error", code: "request_error" });
    if (reqErrEvents[0].type === "error") {
      expect(reqErrEvents[0].message).not.toContain("INTERNAL_DB_PASS_123");
    }

    // 3. Abort during async getAuthToken -> skips fetch entirely and emits 0 errors
    const abortCtrl = new AbortController();
    const abortEvents: AiChatStreamEvent[] = [];
    const tAbort = createHttpSseTransport({
      getAuthToken: async () => {
        abortCtrl.abort();
        return "tok";
      },
      fetchImpl: fetchNeverCalled,
    });
    await tAbort.streamReply(baseRequest(abortEvents, abortCtrl.signal));
    expect(fetchNeverCalled).not.toHaveBeenCalled();
    expect(abortEvents).toHaveLength(0);

    // 4. Abort during onUnauthorized -> skips retry fetch
    const abortCtrl2 = new AbortController();
    const abortEvents2: AiChatStreamEvent[] = [];
    const fetchOnce = jest.fn().mockResolvedValueOnce(makeStreamResponse([], { status: 401 }).response);
    const tAbortRetry = createHttpSseTransport({
      onUnauthorized: async () => {
        abortCtrl2.abort();
        return "new-tok";
      },
      fetchImpl: fetchOnce,
    });
    await tAbortRetry.streamReply(baseRequest(abortEvents2, abortCtrl2.signal));
    expect(fetchOnce).toHaveBeenCalledTimes(1);
    expect(abortEvents2).toHaveLength(0);
  });
});
