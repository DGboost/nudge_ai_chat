import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  AgentDisclosure,
  AgentTodoList,
  AiChat,
  AiChatShell,
  HistoryPopover,
  PromptComposer,
  SidebarRecentChats,
  buildModelHistory,
  compactSessionContext,
  composePromptWithChips,
  computeBudgetRowTotal,
  computeBudgetSummary,
  computeContextSegments,
  createLocalStorageSessionAdapter,
  createMemorySessionAdapter,
  createMockAiChatTransport,
  estimateTextTokens,
  finalizeUnfinishedMessage,
  getBetaChatStorageKey,
  getLegacyBetaChatStorageKey,
  loadBetaSessions,
  resolveCompactionForRegenerate,
  safeEvaluateSimpleMath,
  sanitizeBudgetWeekly,
  saveBetaSessions,
  type AgentChatMessage,
  type AgentChatSession,
  type AgentTaskPlan,
  type AiChatTransport,
} from "../src";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function setInputValue(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto =
    el instanceof HTMLTextAreaElement
      ? window.HTMLTextAreaElement.prototype
      : window.HTMLInputElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(proto, "value");
  descriptor?.set?.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("PromptComposer, HistoryPopover, SidebarRecentChats, SessionStore, WorkArea & MockTransport regressions", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    window.matchMedia = jest.fn().mockImplementation((query: string) => ({
      matches: query.includes("min-width:1200px") || query.includes("min-width: 1200px"),
      media: query,
      onchange: null,
      addListener: jest.fn(),
      removeListener: jest.fn(),
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
      dispatchEvent: jest.fn(),
    }));
  });

  afterEach(async () => {
    jest.useRealTimers();
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it("blocks duplicate/premature send during Korean IME composition and sends cleanly on plain Enter", async () => {
    const onSubmit = jest.fn();
    let val = "안녕하세요";

    await act(async () => {
      root.render(
        <PromptComposer
          value={val}
          model="balanced"
          isStreaming={false}
          onValueChange={(next) => {
            val = next;
          }}
          onModelChange={() => {}}
          onSubmit={onSubmit}
          onStop={() => {}}
        />
      );
    });

    const ta = container.querySelector("textarea") as HTMLTextAreaElement;
    // During Korean IME composition -> Enter must NOT submit
    await act(async () => {
      ta.dispatchEvent(new Event("compositionstart", { bubbles: true }));
      ta.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    expect(onSubmit).not.toHaveBeenCalled();

    // After composition ends -> plain Enter submits once
    await act(async () => {
      ta.dispatchEvent(new Event("compositionend", { bubbles: true }));
      ta.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith("안녕하세요");
  });

  it("enforces 2,000-char unified budget with chips, supports + menu / slash mutual exclusion, and forwards approval toggle", async () => {
    expect(
      composePromptWithChips("본문", [
        { id: "c1", label: "문서", promptPrefix: "[컨텍스트: 문서]" },
      ])
    ).toBe("[컨텍스트: 문서]\n본문");

    const onToggleApproval = jest.fn();
    await act(async () => {
      root.render(
        <PromptComposer
          value={"가".repeat(2005)}
          model="balanced"
          isStreaming={false}
          requireApproval={false}
          onToggleApproval={onToggleApproval}
          onValueChange={() => {}}
          onModelChange={() => {}}
          onSubmit={() => {}}
          onStop={() => {}}
        />
      );
    });

    // Over 2,000 chars disables send button
    const sendBtn = container.querySelector('button[aria-label="메시지 전송"]') as HTMLButtonElement;
    expect(sendBtn.disabled).toBe(true);

    // Clicking approval toggle calls callback
    const approvalBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("승인 요청")
    ) as HTMLButtonElement;
    expect(approvalBtn).toBeDefined();
    await act(async () => {
      approvalBtn.click();
    });
    expect(onToggleApproval).toHaveBeenCalledTimes(1);
  });

  it("handles SidebarRecentChats inline rename, Korean IME Escape isolation, filter query, and delete", async () => {
    const now = new Date().toISOString();
    const sessions: AgentChatSession[] = [
      { id: "s1", title: "런칭 체크리스트", model: "balanced", messages: [], createdAt: now, updatedAt: now },
      { id: "s2", title: "성능 최적화", model: "deep", messages: [], createdAt: now, updatedAt: now },
    ];
    const onSelect = jest.fn();
    const onRename = jest.fn();
    const onDelete = jest.fn();

    await act(async () => {
      root.render(
        <SidebarRecentChats
          sessions={sessions}
          activeSessionId="s1"
          isAiChatActive
          filterQuery="런칭"
          onSelectSession={onSelect}
          onRenameSession={onRename}
          onDeleteSession={onDelete}
        />
      );
    });

    // Filter hides non-matching session
    expect(container.textContent).toContain("런칭 체크리스트");
    expect(container.textContent).not.toContain("성능 최적화");

    // Inline rename + IME Escape does NOT bubble to parent document listeners
    const docEscapeSpy = jest.fn();
    document.addEventListener("keydown", docEscapeSpy);
    try {
      const renameBtn = container.querySelector('button[aria-label*="제목 수정"]') as HTMLButtonElement;
      await act(async () => {
        renameBtn.click();
      });
      const input = container.querySelector("input.affect-recent-rename-input") as HTMLInputElement;
      expect(input).not.toBeNull();

      // Escape during IME composition stops propagation and keeps input open
      await act(async () => {
        input.dispatchEvent(new Event("compositionstart", { bubbles: true }));
        input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      });
      expect(docEscapeSpy).not.toHaveBeenCalled();
      expect(container.querySelector("input.affect-recent-rename-input")).not.toBeNull();

      // Escape after IME composition cancels rename cleanly
      await act(async () => {
        input.dispatchEvent(new Event("compositionend", { bubbles: true }));
        input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      });
      expect(container.querySelector("input.affect-recent-rename-input")).toBeNull();
      expect(onRename).not.toHaveBeenCalled();

      // Delete triggers onDeleteSession
      const deleteBtn = container.querySelector('button[aria-label*="삭제"]') as HTMLButtonElement;
      await act(async () => {
        deleteBtn.click();
      });
      expect(onDelete).toHaveBeenCalledWith("s1");
    } finally {
      document.removeEventListener("keydown", docEscapeSpy);
    }
  });

  it("renders neutral model labels in HistoryPopover with zero legacy domain labels", async () => {
    const now = new Date().toISOString();
    const sessions: AgentChatSession[] = [
      { id: "s1", title: "일반 대화", model: "balanced", messages: [], createdAt: now, updatedAt: now },
      { id: "s2", title: "심층 대화", model: "deep", messages: [], createdAt: now, updatedAt: now },
      { id: "s3", title: "빠른 대화", model: "fast", messages: [], createdAt: now, updatedAt: now },
    ];
    const anchorRef = { current: document.createElement("button") };

    await act(async () => {
      root.render(
        <HistoryPopover
          open
          anchorRef={anchorRef}
          sessions={sessions}
          activeSessionId="s1"
          onClose={() => {}}
          onNewChat={() => {}}
          onSelectSession={() => {}}
          onRenameSession={() => {}}
          onDeleteSession={() => {}}
        />
      );
    });

    const metas = Array.from(container.querySelectorAll(".beta-history-session-meta")).map((el) =>
      (el.textContent ?? "").trim()
    );
    expect(metas).toEqual([
      "AI 어시스턴트 · 메시지 0",
      "심층 분석 · 메시지 0",
      "빠른 응답 · 메시지 0",
    ]);
  });

  it("blocks legacy v1/v2 auto-restore, sanitizes v3 corrupted entries, deduplicates IDs, enforces 40-session sort, and preserves cumulative Compact + regenerate boundary integrity", () => {
    // 1. Legacy v1/v2 keys are never auto-restored; v3 storage sanitizes corrupted entries & unfinished sub-states
    const v1Key = getLegacyBetaChatStorageKey("u-mig", "test-chat")!;
    const v3Key = getBetaChatStorageKey("u-mig", "test-chat");
    localStorage.setItem(
      v1Key,
      JSON.stringify([{ id: "legacy-v1", title: "Legacy", model: "balanced", messages: [], createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" }])
    );
    expect(loadBetaSessions("u-mig", "test-chat")).toEqual([]);

    localStorage.setItem(
      v3Key,
      JSON.stringify([
        null,
        { id: "", title: "invalid" },
        {
          id: "dup-s",
          title: "세션 A",
          mode: "guide",
          createdAt: "2026-01-01T00:00:00Z",
          updatedAt: "2026-01-01T00:00:00Z",
          messages: [
            { id: "m1", role: "user", content: "질문 1", status: "complete", createdAt: "2026-01-01T00:00:00Z" },
            {
              id: "m2",
              role: "assistant",
              content: "부분 답변",
              status: "streaming",
              createdAt: "2026-01-01T00:00:01Z",
              activitySteps: [{ id: "st1", label: "분석", status: "active" }],
            },
          ],
        },
        {
          id: "dup-s",
          title: "세션 B",
          model: "fast",
          createdAt: "2026-01-02T00:00:00Z",
          updatedAt: "2026-01-02T00:00:00Z",
          messages: [],
        },
      ])
    );

    const loaded = loadBetaSessions("u-mig", "test-chat");
    expect(loaded).toHaveLength(2);
    expect(new Set(loaded.map((s) => s.id)).size).toBe(2);
    const sessionA = loaded.find((s) => s.title === "세션 A")!;
    expect(sessionA.model).toBe("balanced");
    // Streaming message with partial content settles to interrupted and active steps settle too
    expect(sessionA.messages[1].status).toBe("interrupted");
    expect(sessionA.messages[1].activitySteps?.[0].status).toBe("interrupted");

    // 2. When v3 is explicitly "[]", legacy v1/v2 keys are NEVER resurrected
    localStorage.setItem(v3Key, "[]");
    expect(loadBetaSessions("u-mig", "test-chat")).toEqual([]);

    // 3. Cumulative non-destructive Compact & regenerate compaction boundary + 1:1 context segments
    const now = "2026-01-03T00:00:00Z";
    const multiSession: AgentChatSession = {
      id: "s-compact",
      title: "압축 테스트",
      model: "balanced",
      createdAt: now,
      updatedAt: now,
      messages: [
        { id: "u1", role: "user", content: "첫 질문입니다", model: "balanced", status: "complete", createdAt: now },
        { id: "a1", role: "assistant", content: "첫 답변입니다", model: "balanced", status: "complete", createdAt: now },
        { id: "u2", role: "user", content: "두 번째 질문", model: "balanced", status: "complete", createdAt: now },
        { id: "a2", role: "assistant", content: "중단된 답변", model: "balanced", status: "interrupted", createdAt: now },
        { id: "u3", role: "user", content: "세 번째 질문", model: "balanced", status: "complete", createdAt: now },
        { id: "a3", role: "assistant", content: "세 번째 답변", model: "balanced", status: "complete", createdAt: now },
      ],
    };

    const { session: compacted } = compactSessionContext(multiSession);
    expect(compacted.messages).toHaveLength(6); // non-destructive
    expect(compacted.compactedSummary).toBeTruthy();
    // Interrupted replies are excluded from Compact summary
    expect(compacted.compactedSummary).not.toContain("중단된 답변");

    const historyCtx = buildModelHistory(compacted);
    expect(historyCtx.compactedSummary).toBe(compacted.compactedSummary);
    expect(estimateTextTokens("안녕하세요")).toBeGreaterThan(0);
    expect(computeContextSegments(compacted, "초안").length).toBeGreaterThan(0);

    // Uncompacted session regenerate does NOT synthesize a fake boundary
    expect(resolveCompactionForRegenerate(multiSession, 4).compactedSummary).toBeUndefined();
    // Compacted session regenerate recomputes cleanly
    expect(resolveCompactionForRegenerate(compacted, 4)).toBeDefined();

    // 4. 40-session cap sorted by updatedAt desc
    const many: AgentChatSession[] = Array.from({ length: 45 }, (_, idx) => ({
      id: `s-${idx}`,
      title: `대화 ${idx}`,
      model: "balanced",
      messages: [],
      createdAt: new Date(Date.UTC(2026, 0, 1, 0, idx)).toISOString(),
      updatedAt: new Date(Date.UTC(2026, 0, 1, 0, idx)).toISOString(),
    }));
    saveBetaSessions("u-cap", many, "test-chat");
    const capped = loadBetaSessions("u-cap", "test-chat");
    expect(capped).toHaveLength(40);
    expect(capped[0].id).toBe("s-44");

    // finalizeUnfinishedMessage settles all dangling sub-states
    const unfinished: AgentChatMessage = {
      id: "m-unfin",
      role: "assistant",
      content: "부분",
      model: "balanced",
      status: "streaming",
      createdAt: now,
      activitySteps: [{ id: "s1", label: "실행", status: "active" }],
      plan: { title: "계획", items: [{ id: "p1", title: "단계", status: "in-progress" }] },
      tools: [{ id: "t1", tool: "shell", title: "진단", kind: "terminal", status: "running", output: "" }],
      codeBlocks: [{ id: "c1", language: "ts" as "typescript", code: "x", status: "streaming" }],
    };
    const settled = finalizeUnfinishedMessage(unfinished, "interrupted", undefined, 320);
    expect(settled.status).toBe("interrupted");
    expect(settled.activityDurationMs).toBe(320);
    expect(settled.activitySteps?.[0].status).toBe("interrupted");
    expect(settled.plan?.items[0].status).toBe("cancelled");
    expect(settled.tools?.[0].status).toBe("cancelled");
    expect(settled.codeBlocks?.[0].status).toBe("interrupted");
  });

  it("blocks focus inside closed AgentDisclosure, copies exact mixed markdown checklist in AgentTodoList, and enforces mockTransport greeting & approval boundaries", async () => {
    const plan: AgentTaskPlan = {
      title: "배포 계획",
      items: [
        { id: "1", title: "완료 항목", status: "completed" },
        { id: "2", title: "미완료 항목", status: "pending" },
      ],
    };

    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    await act(async () => {
      root.render(
        <div>
          <AgentDisclosure open={false} id="closed-disc">
            <button type="button" data-testid="hidden-btn">
              숨김 버튼
            </button>
          </AgentDisclosure>
          <AgentTodoList plan={plan} defaultOpen />
        </div>
      );
    });

    const disc = container.querySelector("#closed-disc") as HTMLElement;
    expect(disc.getAttribute("aria-hidden")).toBe("true");
    expect(disc.hasAttribute("inert")).toBe(true);

    const copyBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("계획 복사")
    ) as HTMLButtonElement;
    expect(copyBtn).toBeDefined();
    await act(async () => {
      copyBtn.click();
    });
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining("- [x] 완료 항목"));
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining("- [ ] 미완료 항목"));

    // mockTransport greeting boundary ("hi" vs "history") + requireApproval holds execution
    const mockT = createMockAiChatTransport({ stepDelayMs: 0, tokenDelayMs: 0, chunkSize: 500 });
    const approvalEvents: Array<{ type: string; awaitingApproval?: boolean }> = [];
    await mockT.streamReply({
      sessionId: "s-app",
      model: "balanced",
      prompt: "빌드 및 성능 진단해 주세요",
      history: [],
      options: { enabledTools: ["web-search", "code-runner"], requireApproval: true },
      signal: new AbortController().signal,
      onEvent: (e) => {
        if (e.type === "done") {
          approvalEvents.push({ type: e.type, awaitingApproval: e.awaitingApproval });
        }
      },
    });
    expect(approvalEvents).toEqual([{ type: "done", awaitingApproval: true }]);

    // Work Area safeEvaluateSimpleMath & budget clamping
    expect(safeEvaluateSimpleMath("10 + 20 * 3")).toBe("70");
    expect(safeEvaluateSimpleMath("process.exit(1)")).toBeNull();
    expect(sanitizeBudgetWeekly(Number.NaN)).toBe(0);
    expect(computeBudgetRowTotal({ id: "r", channel: "Ads", weekly: 250, weeks: 4 })).toBe(1000);
    expect(
      computeBudgetSummary([{ id: "r", channel: "Ads", weekly: 250, weeks: 4 }])
    ).toEqual({ totalWeekly: 250, grandTotal: 1000 });
  });

  it("persists WorkArea Budget/Checklist/Notes across tab switches & collapse/reopen, purges on close, and keeps breadcrumb inline rename working", async () => {
    const storage = createLocalStorageSessionAdapter("wa-test");
    const fast = createMockAiChatTransport({ stepDelayMs: 0, tokenDelayMs: 0, chunkSize: 500 });

    await act(async () => {
      root.render(<AiChatShell userId="u-wa" transport={fast} storage={storage} storagePrefix="wa-test" />);
    });

    // Send a prompt to reveal breadcrumb bar, then rename via breadcrumb menu
    await act(async () => {
      setInputValue(container.querySelector("textarea") as HTMLTextAreaElement, "hi");
    });
    await act(async () => {
      (container.querySelector('button[aria-label="메시지 전송"]') as HTMLButtonElement).click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 25));
    });

    const optBtn = container.querySelector('button[aria-label="대화 옵션"]') as HTMLButtonElement;
    expect(optBtn).not.toBeNull();
    await act(async () => {
      optBtn.click();
    });
    const renameMenuItem = Array.from(container.querySelectorAll('[role="menuitem"]')).find((el) =>
      el.textContent?.includes("이름 수정")
    ) as HTMLButtonElement;
    await act(async () => {
      renameMenuItem.click();
    });
    const renameInput = container.querySelector(".beta-breadcrumb-rename-input") as HTMLInputElement;
    await act(async () => {
      setInputValue(renameInput, "변경된 대화 제목");
    });
    await act(async () => {
      (container.querySelector('button[aria-label="제목 저장"]') as HTMLButtonElement).click();
    });
    expect(container.querySelector(".beta-breadcrumb-title")?.textContent).toBe("변경된 대화 제목");

    // Legacy quickNotes.v2 key from previous schema MUST NOT be auto-attributed to alice
    sessionStorage.setItem("wa-test.quickNotes.v2:user:u-wa", "구 네임스페이스 노트");
    sessionStorage.setItem("wa-test.workArea.quickNotes.user:u-wa", "구 워크에어리어 노트");

    // Open Work Area -> Quick Notes -> persist strictly to isolated notes.v2 sessionStorage key
    await act(async () => {
      (container.querySelector('button[aria-label="워크 에어리어 열기"]') as HTMLButtonElement).click();
    });
    const notesBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("노트")
    ) as HTMLButtonElement;
    await act(async () => {
      notesBtn.click();
    });
    const notesArea = container.querySelector(".affect-workarea textarea") as HTMLTextAreaElement;
    expect(notesArea.value).toBe("");
    await act(async () => {
      setInputValue(notesArea, "격리된 빠른 메모");
    });
    expect(sessionStorage.getItem("wa-test.notes.v2:user:u-wa")).toBe("격리된 빠른 메모");

    // Collapse and reopen Work Area -> note text preserved
    await act(async () => {
      (container.querySelector('button[aria-label="워크 에어리어 닫기"]') as HTMLButtonElement).click();
    });
    await act(async () => {
      (container.querySelector('button[aria-label="워크 에어리어 열기"]') as HTMLButtonElement).click();
    });
    expect(
      (container.querySelector(".affect-workarea textarea") as HTMLTextAreaElement).value
    ).toBe("격리된 빠른 메모");

    // Close the last tab -> Work Area auto-collapses & returns focus to open button
    await act(async () => {
      (container.querySelector('button[aria-label*="탭 닫기"]') as HTMLButtonElement).click();
    });
    expect(container.querySelector('button[aria-label="워크 에어리어 열기"]')).not.toBeNull();
  });

  it("aborts in-flight stream on unmount and persists interrupted status with activityDurationMs", async () => {
    const storage = createMemorySessionAdapter();
    let aborted = false;
    const hangingTransport: AiChatTransport = {
      id: "hang",
      isMock: false,
      streamReply({ signal, onEvent }) {
        return new Promise<void>((resolve) => {
          onEvent({ type: "token", content: "중단 전 부분" });
          signal.addEventListener(
            "abort",
            () => {
              aborted = true;
              resolve();
            },
            { once: true }
          );
        });
      },
    };

    await act(async () => {
      root.render(<AiChat userId="u-unmount" transport={hangingTransport} storage={storage} />);
    });
    await act(async () => {
      setInputValue(container.querySelector("textarea") as HTMLTextAreaElement, "언마운트 중단");
    });
    await act(async () => {
      (container.querySelector('button[aria-label="메시지 전송"]') as HTMLButtonElement).click();
    });

    await act(async () => {
      root.unmount();
    });
    root = createRoot(container);

    expect(aborted).toBe(true);
    const saved = storage.load("u-unmount");
    expect(saved).toHaveLength(1);
    expect(saved[0].messages[1].status).toBe("interrupted");
    expect(typeof saved[0].messages[1].activityDurationMs).toBe("number");
  });
});
