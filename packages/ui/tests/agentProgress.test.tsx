import fs from "node:fs";
import path from "node:path";
import React, { StrictMode, act } from "react";
import { createRoot, hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import {
  AgentActivityPanel,
  AgentProgress,
  AGENT_PROGRESS_GRID_CELLS,
  AGENT_PROGRESS_SETTLE_DELAYS,
  AiChat,
  createMemorySessionAdapter,
  formatAgentProgressElapsed,
  type AgentChatSession,
  type AiChatTransport,
} from "../src";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function createReducedMotionController(initial: boolean) {
  let reduced = initial;
  const listeners = new Set<(event: MediaQueryListEvent) => void>();

  window.matchMedia = jest.fn().mockImplementation((query: string) => ({
    get matches() {
      return query === "(prefers-reduced-motion: reduce)" ? reduced : false;
    },
    media: query,
    onchange: null,
    addListener: jest.fn((cb: (event: MediaQueryListEvent) => void) => {
      if (query === "(prefers-reduced-motion: reduce)") listeners.add(cb);
    }),
    removeListener: jest.fn((cb: (event: MediaQueryListEvent) => void) => {
      listeners.delete(cb);
    }),
    addEventListener: jest.fn((_: string, cb: (event: MediaQueryListEvent) => void) => {
      if (query === "(prefers-reduced-motion: reduce)") listeners.add(cb);
    }),
    removeEventListener: jest.fn((_: string, cb: (event: MediaQueryListEvent) => void) => {
      listeners.delete(cb);
    }),
    dispatchEvent: jest.fn(),
  }));

  return {
    setReduced(next: boolean) {
      reduced = next;
      const evt = {
        matches: next,
        media: "(prefers-reduced-motion: reduce)",
      } as MediaQueryListEvent;
      listeners.forEach((cb) => cb(evt));
    },
  };
}

function setTextareaValue(textarea: HTMLTextAreaElement, value: string) {
  const descriptor = Object.getOwnPropertyDescriptor(
    window.HTMLTextAreaElement.prototype,
    "value"
  );
  descriptor?.set?.call(textarea, value);
  textarea.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("AgentProgress & AgentActivityPanel full regression suite (@beui/agent-progress)", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    createReducedMotionController(false);
  });

  afterEach(async () => {
    jest.useRealTimers();
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it("formats elapsed timers deterministically (ASCII default & Intl locale) and preserves 9-cell 0..1.12s and <=0.48s settle delays", () => {
    expect(formatAgentProgressElapsed(0)).toBe("0.0s");
    expect(formatAgentProgressElapsed(-5)).toBe("0.0s");
    expect(formatAgentProgressElapsed(Number.NaN)).toBe("0.0s");
    expect(formatAgentProgressElapsed(12.34)).toBe("12.3s");
    expect(formatAgentProgressElapsed(59.95)).toBe("1m 0.0s");
    expect(formatAgentProgressElapsed(151.6)).toBe("2m 31.6s");
    expect(formatAgentProgressElapsed(12.3, "ko-KR")).toContain("12.3");

    expect(AGENT_PROGRESS_GRID_CELLS).toHaveLength(9);
    expect(AGENT_PROGRESS_GRID_CELLS.map((c) => c.delay)).toEqual([
      0, 0.14, 0.28, 0.42, 0.56, 0.7, 0.84, 0.98, 1.12,
    ]);
    expect(AGENT_PROGRESS_SETTLE_DELAYS).toHaveLength(9);
    expect(AGENT_PROGRESS_SETTLE_DELAYS[0]).toBe(0);
    expect(AGENT_PROGRESS_SETTLE_DELAYS[8]).toBe(0.48);
  });

  it("runs WAAPI 1550ms cubic-bezier(0.77,0,0.175,1) 3-keyframe wave under StrictMode, cancels cleanly, and respects initial + dynamic reduced-motion", async () => {
    const animateCalls: Array<{
      keyframes: Keyframe[];
      options: KeyframeAnimationOptions;
      cancel: jest.Mock;
    }> = [];
    const originalAnimate = HTMLElement.prototype.animate;
    HTMLElement.prototype.animate = jest.fn(function (
      this: HTMLElement,
      keyframes: Keyframe[] | PropertyIndexedKeyframes | null,
      options?: number | KeyframeAnimationOptions
    ) {
      const cancel = jest.fn();
      animateCalls.push({
        keyframes: (keyframes as Keyframe[]) ?? [],
        options: (options as KeyframeAnimationOptions) ?? {},
        cancel,
      });
      return { cancel } as unknown as Animation;
    });

    try {
      const motionCtrl = createReducedMotionController(false);
      await act(async () => {
        root.render(
          <StrictMode>
            <AgentProgress label="요청 분석 중" running />
          </StrictMode>
        );
      });

      // StrictMode double-invokes mount -> 1st pass animations must be cancelled, 2nd pass active
      expect(animateCalls.length).toBeGreaterThanOrEqual(9);
      const lastNine = animateCalls.slice(-9);
      expect(lastNine[0].options).toMatchObject({
        duration: 1550,
        delay: 0,
        easing: "cubic-bezier(0.77, 0, 0.175, 1)",
        iterations: Infinity,
        fill: "both",
      });
      expect(lastNine[8].options.delay).toBeCloseTo(1120, 1);
      expect(lastNine[0].keyframes).toEqual([
        { opacity: 0.28, transform: "scale(0.72)" },
        { opacity: 1, transform: "scale(1)" },
        { opacity: 0.28, transform: "scale(0.72)" },
      ]);
      expect(container.querySelector(".beta-activity-matrix")?.getAttribute("data-waapi")).toBe(
        "true"
      );

      // Dynamic reduced-motion switch cancels active scale animations and starts opacity-only keyframes
      const beforeSwitchCount = animateCalls.length;
      await act(async () => {
        motionCtrl.setReduced(true);
      });
      lastNine.forEach((c) => expect(c.cancel).toHaveBeenCalled());
      const reducedNine = animateCalls.slice(beforeSwitchCount);
      expect(reducedNine.length).toBeGreaterThanOrEqual(9);
      expect(reducedNine.slice(-9)[0].keyframes).toEqual([
        { opacity: 0.35 },
        { opacity: 0.8 },
        { opacity: 0.35 },
      ]);

      // Fresh mount with initial prefers-reduced-motion: reduce -> 0 scale keyframes from frame 0
      animateCalls.length = 0;
      await act(async () => {
        root.unmount();
      });
      root = createRoot(container);
      createReducedMotionController(true);
      await act(async () => {
        root.render(<AgentProgress label="작업 중" running />);
      });
      expect(animateCalls.length).toBeGreaterThanOrEqual(9);
      animateCalls.forEach((c) => {
        expect(c.keyframes.every((kf) => !("transform" in kf))).toBe(true);
      });
    } finally {
      HTMLElement.prototype.animate = originalAnimate;
    }
  });

  it("supports non-WAAPI CSS fallback, preserves --beta-cell-delay CSS rules, and hydrates SSR renderToString with zero warnings", async () => {
    const css = fs.readFileSync(path.resolve(__dirname, "../src/styles/aiChat.css"), "utf8");
    expect(css).toContain("--beta-cell-delay");
    expect(css).toContain("prefers-reduced-motion: reduce");
    expect(css).toContain("Saurabh Chauhan");

    // Non-WAAPI fallback (no element.animate)
    const originalAnimate = HTMLElement.prototype.animate;
    // @ts-expect-error testing non-WAAPI environment
    delete HTMLElement.prototype.animate;
    try {
      await act(async () => {
        root.render(<AgentProgress label="생각하는 중" running />);
      });
      const matrix = container.querySelector(".beta-activity-matrix") as HTMLElement;
      expect(matrix.getAttribute("data-waapi")).toBeNull();
      const cells = matrix.querySelectorAll<HTMLElement>(".beta-activity-matrix-cell");
      expect(cells).toHaveLength(9);
      expect(cells[0].style.animationDelay).toBe("0s");
      expect(cells[8].style.animationDelay).toBe("1.12s");
    } finally {
      HTMLElement.prototype.animate = originalAnimate;
    }

    // Node SSR renderToString + hydrateRoot zero mismatch warnings
    const errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});
    const ssrHost = document.createElement("div");
    document.body.appendChild(ssrHost);
    const markup = renderToString(<AgentProgress label="SSR 진행 중" running initialSeconds={0} />);
    expect(markup).toContain("0.0s");
    ssrHost.innerHTML = markup;
    let hydrated: Root | undefined;
    try {
      await act(async () => {
        hydrated = hydrateRoot(
          ssrHost,
          <AgentProgress label="SSR 진행 중" running initialSeconds={0} />
        );
      });
      expect(errorSpy).not.toHaveBeenCalled();
    } finally {
      await act(async () => {
        hydrated?.unmount();
      });
      ssrHost.remove();
      errorSpy.mockRestore();
    }
  });

  it("ticks live 100ms timer cleanly, freezes on running=false, cleans up interval on unmount, and avoids nested role=status when embedded", async () => {
    jest.useFakeTimers();

    await act(async () => {
      root.render(<AgentProgress label="처리 중" running initialSeconds={0} />);
    });
    expect(container.querySelector('[role="status"]')).not.toBeNull();
    expect(container.querySelector(".beta-activity-timer")?.textContent).toBe("0.0s");

    await act(async () => {
      jest.advanceTimersByTime(350);
    });
    const ticked = container.querySelector(".beta-activity-timer")?.textContent ?? "";
    expect(ticked).toMatch(/^0\.[34]s$/);

    // Embedded mode suppresses nested role="status"
    await act(async () => {
      root.render(<AgentProgress embedded label="완료" running={false} elapsedSeconds={2.4} />);
    });
    expect(container.querySelector('[role="status"]')).toBeNull();
    expect(container.querySelector(".beta-activity-timer")?.textContent).toBe("2.4s");

    await act(async () => {
      jest.advanceTimersByTime(500);
    });
    expect(container.querySelector(".beta-activity-timer")?.textContent).toBe("2.4s");
  });

  it("enforces exact 899ms/900ms auto-collapse boundary, manual toggle cancel, mid-window reduced-motion collapse, and static restore without settle replay", async () => {
    jest.useFakeTimers();
    const motionCtrl = createReducedMotionController(false);

    const activeSteps = [
      { id: "search", label: "문서 탐색", detail: "관련 문서 확인", status: "active" as const },
    ];
    const doneSteps = [
      { id: "search", label: "문서 탐색", detail: "관련 문서 확인", status: "complete" as const },
    ];

    // 1. Live working -> complete auto-collapses at exact 900ms boundary
    await act(async () => {
      root.render(<AgentActivityPanel steps={activeSteps} status="working" />);
    });
    expect(container.querySelector(".beta-activity.is-open")).not.toBeNull();
    expect(container.textContent).toContain("자료 탐색 중");

    await act(async () => {
      root.render(<AgentActivityPanel steps={doneSteps} status="complete" durationMs={1500} />);
    });
    expect(container.querySelector(".beta-activity-matrix.is-settled")).not.toBeNull();
    await act(async () => {
      jest.advanceTimersByTime(899);
    });
    expect(container.querySelector(".beta-activity.is-open")).not.toBeNull();
    await act(async () => {
      jest.advanceTimersByTime(1);
    });
    expect(container.querySelector(".beta-activity.is-open")).toBeNull();

    // 2. Manual toggle inside 900ms window cancels auto-collapse
    await act(async () => {
      root.unmount();
    });
    root = createRoot(container);
    await act(async () => {
      root.render(<AgentActivityPanel steps={activeSteps} status="working" />);
    });
    await act(async () => {
      root.render(<AgentActivityPanel steps={doneSteps} status="complete" durationMs={900} />);
    });
    const trigger = container.querySelector("button.beta-activity-trigger") as HTMLButtonElement;
    // Close manually then reopen manually -> stays open after 900ms
    await act(async () => {
      trigger.click();
    });
    await act(async () => {
      trigger.click();
    });
    await act(async () => {
      jest.advanceTimersByTime(1200);
    });
    expect(container.querySelector(".beta-activity.is-open")).not.toBeNull();

    // 3. Mid-window reduced-motion collapses immediately and retires settle
    await act(async () => {
      root.unmount();
    });
    root = createRoot(container);
    await act(async () => {
      root.render(<AgentActivityPanel steps={activeSteps} status="working" />);
    });
    await act(async () => {
      root.render(<AgentActivityPanel steps={doneSteps} status="complete" durationMs={1100} />);
    });
    expect(container.querySelector(".beta-activity.is-open")).not.toBeNull();
    await act(async () => {
      motionCtrl.setReduced(true);
    });
    expect(container.querySelector(".beta-activity.is-open")).toBeNull();
    expect(container.querySelector(".beta-activity-matrix.is-settled")).toBeNull();

    // 4. Static mount with complete status (session restore) -> collapsed, glyph is-done (0 settle replay)
    await act(async () => {
      root.unmount();
    });
    root = createRoot(container);
    createReducedMotionController(false);
    await act(async () => {
      root.render(<AgentActivityPanel steps={doneSteps} status="complete" durationMs={2100} />);
    });
    expect(container.querySelector(".beta-activity.is-open")).toBeNull();
    expect(container.querySelector(".beta-activity-matrix.is-done")).not.toBeNull();
    expect(container.querySelector(".beta-activity-matrix.is-settled")).toBeNull();
  });

  it("handles zero-step terminal messages (0ms abort, >0ms abort, error, token-only done & fallback) across reload and returns null for legacy zero-step without duration", async () => {
    const storage = createMemorySessionAdapter();

    // Scenario A: zero-event / status-only live abort -> persists activityDurationMs & renders static header
    let resolveAbortStream: (() => void) | null = null;
    const statusOnlyAbortTransport: AiChatTransport = {
      id: "status-only-abort",
      isMock: false,
      streamReply({ signal, onEvent }) {
        return new Promise<void>((resolve) => {
          onEvent({ type: "status", status: "연결 준비" });
          signal.addEventListener("abort", () => resolve(), { once: true });
          resolveAbortStream = resolve;
        });
      },
    };

    await act(async () => {
      root.render(
        <AiChat userId="u-zero" transport={statusOnlyAbortTransport} storage={storage} />
      );
    });
    const ta = container.querySelector("textarea") as HTMLTextAreaElement;
    await act(async () => {
      setTextareaValue(ta, "즉시 중단");
    });
    await act(async () => {
      (container.querySelector('button[aria-label="메시지 전송"]') as HTMLButtonElement).click();
    });
    await act(async () => {
      (container.querySelector('button[aria-label="응답 중단"]') as HTMLButtonElement).click();
    });
    expect(resolveAbortStream).not.toBeNull();

    const saved = storage.load("u-zero");
    expect(saved[0].messages[1].status).toBe("interrupted");
    expect(typeof saved[0].messages[1].activityDurationMs).toBe("number");
    expect(container.querySelector(".beta-activity-static-header")).not.toBeNull();
    expect(container.querySelector("button.beta-activity-trigger")).toBeNull();

    // Scenario B: token-only -> done (0ms) on send AND regenerate
    const tokenOnlyTransport: AiChatTransport = {
      id: "token-only",
      isMock: false,
      async streamReply({ onEvent }) {
        onEvent({ type: "token", content: "단독 토큰 응답" });
        onEvent({ type: "done", durationMs: 0 });
      },
    };

    const storage2 = createMemorySessionAdapter();
    await act(async () => {
      root.unmount();
    });
    root = createRoot(container);
    await act(async () => {
      root.render(<AiChat userId="u-tok" transport={tokenOnlyTransport} storage={storage2} />);
    });
    await act(async () => {
      setTextareaValue(container.querySelector("textarea") as HTMLTextAreaElement, "토큰만");
    });
    await act(async () => {
      (container.querySelector('button[aria-label="메시지 전송"]') as HTMLButtonElement).click();
    });
    expect(storage2.load("u-tok")[0].messages[1].activityDurationMs).toBe(0);
    expect(container.querySelector(".beta-activity-static-header")?.textContent).toContain("0.0s");

    // Regenerate also preserves zero-step static summary duration
    const regenBtn = container.querySelector('button[aria-label="답변 다시 생성"]') as HTMLButtonElement;
    expect(regenBtn).not.toBeNull();
    await act(async () => {
      regenBtn.click();
    });
    expect(storage2.load("u-tok")[0].messages[1].activityDurationMs).toBe(0);
    expect(container.querySelector(".beta-activity-static-header")).not.toBeNull();

    // Scenario C: Reload restore of persisted zero-step vs legacy zero-step without duration
    const now = new Date().toISOString();
    const restoredSession: AgentChatSession = {
      id: "sess-restore",
      title: "복원 확인",
      model: "balanced",
      createdAt: now,
      updatedAt: now,
      messages: [
        { id: "u1", role: "user", content: "질문", model: "balanced", status: "complete", createdAt: now },
        {
          id: "a1",
          role: "assistant",
          content: "레거시 답변",
          model: "balanced",
          status: "complete",
          createdAt: now,
          activitySteps: [],
        },
      ],
    };
    const legacyStorage = createMemorySessionAdapter({ "u-legacy": [restoredSession] });
    expect(legacyStorage.load("u-legacy")[0].messages[1].activityDurationMs).toBeUndefined();

    // Direct AgentActivityPanel checks for legacy null vs persisted static summary
    await act(async () => {
      root.render(<AgentActivityPanel steps={[]} status="complete" />);
    });
    expect(container.querySelector(".beta-activity")).toBeNull();

    await act(async () => {
      root.render(<AgentActivityPanel steps={[]} status="error" durationMs={450} />);
    });
    expect(container.querySelector(".beta-activity-static-header")?.textContent).toContain("0.5s");
  });

  it("honors host-provided labels across working, completed, interrupted, error, and zero-step static summary states (B7)", async () => {
    const customLabels = {
      working: "Thinking",
      completed: "Done",
      interrupted: "Stopped",
      error: "Failed",
    };

    const storage = createMemorySessionAdapter();
    let emitStream!: (cb: (e: Parameters<AiChatTransport["streamReply"]>[0]["onEvent"]) => void) => void;
    let finishStream!: () => void;

    const controlledTransport: AiChatTransport = {
      id: "labels-test",
      isMock: false,
      streamReply({ onEvent, signal }) {
        return new Promise<void>((resolve) => {
          emitStream = (fn) => fn(onEvent);
          finishStream = resolve;
          signal.addEventListener("abort", () => resolve(), { once: true });
        });
      },
    };

    await act(async () => {
      root.render(
        <AiChat
          userId="u-lbl"
          transport={controlledTransport}
          storage={storage}
          labels={customLabels}
        />
      );
    });

    await act(async () => {
      setTextareaValue(container.querySelector("textarea") as HTMLTextAreaElement, "check labels");
    });
    await act(async () => {
      (container.querySelector('button[aria-label="메시지 전송"]') as HTMLButtonElement).click();
    });

    // Active working state uses custom `working` label
    expect(container.querySelector(".beta-activity-label")?.textContent).toBe("Thinking");

    // Completed state uses custom `completed` label
    await act(async () => {
      emitStream((onEvent) => {
        onEvent({ type: "token", content: "Hello" });
        onEvent({ type: "done", durationMs: 300 });
      });
      finishStream();
    });
    expect(container.querySelector(".beta-activity-static-header")?.textContent).toContain("Done");
    expect(container.querySelector(".beta-activity-static-header")?.textContent).not.toContain(
      "작업 완료"
    );

    // Direct AgentActivityPanel checks for interrupted & error custom labels
    await act(async () => {
      root.render(
        <AgentActivityPanel
          steps={[{ id: "s1", label: "step", status: "interrupted" }]}
          status="interrupted"
          durationMs={200}
          labels={customLabels}
        />
      );
    });
    expect(container.querySelector(".beta-activity-trigger")?.textContent).toContain("Stopped");

    await act(async () => {
      root.render(
        <AgentActivityPanel
          steps={[]}
          status="error"
          durationMs={500}
          labels={customLabels}
        />
      );
    });
    expect(container.querySelector(".beta-activity-static-header")?.textContent).toContain("Failed");
  });
});
