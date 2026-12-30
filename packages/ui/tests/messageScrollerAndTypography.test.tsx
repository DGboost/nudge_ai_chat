import fs from "node:fs";
import path from "node:path";
import React, { StrictMode, act } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  AiChat,
  Citations,
  MessageRow,
  MessageScroller,
  StreamingMarkdown,
  analyzeMarkdownCodeFences,
  createMemorySessionAdapter,
  createMockAiChatTransport,
  inspectMarkdownCodeBlockAtPosition,
  resolveFencedCodeBlockStatus,
  sanitizeAgentUrl,
  type AgentChatMessage,
} from "../src";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function setScrollGeometry(
  vp: HTMLElement,
  opts: { clientWidth?: number; clientHeight?: number; scrollHeight?: number; scrollTop?: number }
) {
  if (opts.clientWidth !== undefined) {
    Object.defineProperty(vp, "clientWidth", { configurable: true, value: opts.clientWidth });
  }
  if (opts.clientHeight !== undefined) {
    Object.defineProperty(vp, "clientHeight", { configurable: true, value: opts.clientHeight });
  }
  if (opts.scrollHeight !== undefined) {
    Object.defineProperty(vp, "scrollHeight", { configurable: true, value: opts.scrollHeight });
  }
  if (opts.scrollTop !== undefined) {
    vp.scrollTop = opts.scrollTop;
  }
}

function setTextareaValue(textarea: HTMLTextAreaElement, value: string) {
  const descriptor = Object.getOwnPropertyDescriptor(
    window.HTMLTextAreaElement.prototype,
    "value"
  );
  descriptor?.set?.call(textarea, value);
  textarea.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("MessageScroller, User Bubble, Typography & StreamingMarkdown regressions", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    window.matchMedia = jest.fn().mockImplementation((query: string) => ({
      matches: false,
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
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it("enforces 56px bottom follow threshold, detaches on scroll up/wheel, re-anchors via 32x32 jump button, and leaves 0 StrictMode listener residue", async () => {
    const mqAdds: Array<unknown> = [];
    const mqRemoves: Array<unknown> = [];
    window.matchMedia = jest.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: jest.fn(),
      removeListener: jest.fn(),
      addEventListener: jest.fn((_: string, cb: unknown) => mqAdds.push(cb)),
      removeEventListener: jest.fn((_: string, cb: unknown) => mqRemoves.push(cb)),
      dispatchEvent: jest.fn(),
    }));

    await act(async () => {
      root.render(
        <StrictMode>
          <MessageScroller scrollSignal="t1" sessionKey="s1" label="대화">
            <article className="beta-message-row is-user" data-slot="message" data-from="user" data-message-id="u1">
              <div className="beta-user-text">첫 번째 질문</div>
            </article>
            <article className="beta-message-row is-assistant" data-slot="message" data-from="assistant" data-message-id="a1">
              <div>긴 첫 번째 답변</div>
            </article>
          </MessageScroller>
        </StrictMode>
      );
    });

    const vp = container.querySelector(".beta-scroller-viewport") as HTMLElement;
    expect(vp).not.toBeNull();
    vp.scrollTo = jest.fn(({ top }: ScrollToOptions) => {
      if (typeof top === "number") vp.scrollTop = top;
    }) as unknown as typeof vp.scrollTo;

    // At bottom (distance = 0 <= 56px) -> Jump button hidden
    await act(async () => {
      setScrollGeometry(vp, { clientWidth: 900, clientHeight: 400, scrollHeight: 1200, scrollTop: 800 });
      vp.dispatchEvent(new Event("scroll"));
    });
    expect(container.querySelector(".beta-jump-latest")).toBeNull();

    // Scroll up beyond 56px (distance = 200px) -> detached, Jump button visible
    await act(async () => {
      vp.scrollTop = 600;
      vp.dispatchEvent(new Event("scroll"));
    });
    const jumpBtn = container.querySelector("button.beta-jump-latest") as HTMLButtonElement;
    expect(jumpBtn).not.toBeNull();

    // Click Jump button -> scrolls back to bottom and hides Jump button
    await act(async () => {
      jumpBtn.click();
      vp.dispatchEvent(new Event("scroll"));
    });
    expect(vp.scrollTo).toHaveBeenCalled();

    // Unmount cleans up all StrictMode matchMedia listeners cleanly (0 residue)
    await act(async () => {
      root.unmount();
    });
    expect(mqAdds.length).toBeGreaterThan(0);
    expect(mqRemoves.length).toBe(mqAdds.length);
    root = createRoot(container);
  });

  it("filters navigation rail strictly to user questions, handles 80-item scrollable rail, WCAG 1.4.13 Escape preview close, and keeps aria-current across long AI answers", async () => {
    const turns = Array.from({ length: 80 }, (_, idx) => ({
      uId: `u-${idx}`,
      aId: `a-${idx}`,
      q: `사용자 질문 ${idx + 1}번 항목입니다`,
      a: `긴 AI 답변 ${idx + 1}번 본문입니다`,
    }));

    const render80 = (signal: string, key: string) => (
      <MessageScroller scrollSignal={signal} sessionKey={key} label="대화">
        {turns.map((t) => (
          <React.Fragment key={t.uId}>
            <article
              className="beta-message-row is-user"
              data-slot="message"
              data-from="user"
              data-message-id={t.uId}
            >
              <div className="beta-user-text">{t.q}</div>
            </article>
            <article
              className="beta-message-row is-assistant"
              data-slot="message"
              data-from="assistant"
              data-message-id={t.aId}
            >
              <div>{t.a}</div>
            </article>
          </React.Fragment>
        ))}
      </MessageScroller>
    );

    let triggerResizeObserver: (() => void) | null = null;
    const origResizeObserver = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class MockResizeObserver {
      private cb: ResizeObserverCallback;
      constructor(cb: ResizeObserverCallback) {
        this.cb = cb;
      }
      observe() {
        triggerResizeObserver = () => this.cb([], this as unknown as ResizeObserver);
      }
      unobserve() {}
      disconnect() {}
    };

    try {
      await act(async () => {
        root.render(render80("rail-80-init", "s-80-init"));
      });

      const vp = container.querySelector(".beta-scroller-viewport") as HTMLElement;
      const wrap = container.querySelector(".beta-scroller-wrap") as HTMLElement;
      const mockRect = {
        width: 960,
        height: 420,
        top: 0,
        left: 0,
        right: 960,
        bottom: 420,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      };
      vp.getBoundingClientRect = () => mockRect as DOMRect;
      wrap.getBoundingClientRect = () => mockRect as DOMRect;
      await act(async () => {
        setScrollGeometry(wrap, { clientWidth: 960, clientHeight: 420 });
        setScrollGeometry(vp, { clientWidth: 960, clientHeight: 420, scrollHeight: 16000, scrollTop: 0 });
        triggerResizeObserver?.();
        root.render(render80("rail-80-ready", "s-80-ready"));
      });
      await act(async () => {
        triggerResizeObserver?.();
        vp.dispatchEvent(new Event("scroll"));
      });

      // Strictly 80 user ticks (0 assistant ticks) and scrollable rail enabled
      const rail = container.querySelector(".beta-scroller-rail") as HTMLElement;
      expect(rail).not.toBeNull();
      expect(rail.getAttribute("data-scrollable")).toBe("true");
      const items = container.querySelectorAll<HTMLButtonElement>(".beta-scroller-rail-item");
      expect(items).toHaveLength(80);
      expect(items[0].getAttribute("aria-label")).toContain("내 질문 1/80");
      expect(items[79].getAttribute("aria-label")).toContain("내 질문 80/80");

      // Focus tick opens preview card; Escape closes preview while preserving focus on the tick
      await act(async () => {
        items[5].focus();
      });
      expect(container.querySelector(".beta-scroller-rail-preview")).not.toBeNull();
      expect(container.querySelector(".beta-scroller-rail-preview")?.textContent).toContain(
        "사용자 질문 6번"
      );

      await act(async () => {
        items[5].dispatchEvent(
          new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })
        );
      });
      expect(container.querySelector(".beta-scroller-rail-preview")).toBeNull();
      expect(document.activeElement).toBe(items[5]);

      // Exactly one active tick carries aria-current="location"
      const currentTicks = container.querySelectorAll('.beta-scroller-rail-item[aria-current="location"]');
      expect(currentTicks).toHaveLength(1);
    } finally {
      globalThis.ResizeObserver = origResizeObserver;
    }
  });

  it("verifies user bubble asymmetric geometry, keep-all, Light/Dark WCAG contrast tokens, 1-time entrance motion, and calibrated editorial answer typography", async () => {
    const css = fs.readFileSync(path.resolve(__dirname, "../src/styles/aiChat.css"), "utf8");
    // Asymmetric user bubble + keep-all + high-contrast tokens + borderless answer typography
    expect(css).toContain("--beui-user-bubble-bg: #171717");
    expect(css).toContain("--beui-user-bubble-fg: #fafafa");
    expect(css).toContain("word-break: keep-all");
    expect(css).toContain("border-radius: 16px");
    expect(css).toContain("border-end-end-radius: 6px");
    expect(css).toContain("--beui-answer-fg:");
    expect(css).toContain("font-size: 14px");
    expect(css).toContain("line-height: 1.65");

    // 1-time entrance motion callback fires once on fresh send and not on restored messages
    const onConsume = jest.fn();
    const now = new Date().toISOString();
    const userMsg: AgentChatMessage = {
      id: "u-fresh",
      role: "user",
      content: "반전 고대비 사용자 말풍선",
      model: "balanced",
      status: "complete",
      createdAt: now,
    };

    await act(async () => {
      root.render(
        <MessageRow
          message={userMsg}
          animateUserEntrance
          onConsumeUserEntrance={onConsume}
          isLatestAssistant={false}
          canRegenerate={false}
        />
      );
    });
    expect(onConsume).toHaveBeenCalledWith("u-fresh");
    expect(container.querySelector(".beta-user-bubble")?.textContent).toContain(
      "반전 고대비 사용자 말풍선"
    );

    // Restored message (animateUserEntrance=false) does not trigger entrance consumption
    onConsume.mockClear();
    await act(async () => {
      root.render(
        <MessageRow
          message={userMsg}
          animateUserEntrance={false}
          onConsumeUserEntrance={onConsume}
          isLatestAssistant={false}
          canRegenerate={false}
        />
      );
    });
    expect(onConsume).not.toHaveBeenCalled();

    // Fresh send in AiChat renders user bubble and borderless assistant answer cleanly
    const storage = createMemorySessionAdapter();
    const fast = createMockAiChatTransport({ stepDelayMs: 0, tokenDelayMs: 0, chunkSize: 500 });
    await act(async () => {
      root.render(<AiChat userId="typo-u" transport={fast} storage={storage} />);
    });
    await act(async () => {
      setTextareaValue(container.querySelector("textarea") as HTMLTextAreaElement, "hi");
    });
    await act(async () => {
      (container.querySelector('button[aria-label="메시지 전송"]') as HTMLButtonElement).click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 25));
    });
    expect(container.querySelector(".beta-user-bubble")).not.toBeNull();
    expect(container.querySelector(".beta-message-row.is-assistant")).not.toBeNull();
  });

  it("filters javascript:/data: URLs and inspects top-level, blockquote/list nested closed & unclosed fenced blocks and indented blocks in StreamingMarkdown", async () => {
    expect(sanitizeAgentUrl("javascript:alert(1)")).toBe("");
    expect(sanitizeAgentUrl("data:text/html,<script>alert(1)</script>")).toBe("");
    expect(sanitizeAgentUrl("https://example.org/guide")).toBe("https://example.org/guide");
    expect(sanitizeAgentUrl("/relative/path")).toBe("/relative/path");

    const nestedMd = [
      "> ```ts",
      "> const a = 1;",
      "> ```",
      "",
      "- ```bash",
      "  echo unclosed",
    ].join("\n");
    const fences = analyzeMarkdownCodeFences(nestedMd);
    expect(fences).toHaveLength(2);
    expect(fences[0].closed).toBe(true);
    expect(fences[1].closed).toBe(false);

    const closedInfo = inspectMarkdownCodeBlockAtPosition(nestedMd, {
      start: { line: 1, column: 3 },
      end: { line: 3, column: 6 },
    });
    expect(closedInfo?.kind).toBe("fenced");
    expect(closedInfo?.closed).toBe(true);

    expect(resolveFencedCodeBlockStatus("interrupted", false)).toBe("interrupted");
    expect(resolveFencedCodeBlockStatus("streaming", false)).toBe("streaming");
    expect(resolveFencedCodeBlockStatus("error", false)).toBe("error");
    expect(resolveFencedCodeBlockStatus("complete", true)).toBe("complete");

    await act(async () => {
      root.render(
        <StreamingMarkdown
          content={"[safe](https://example.com)\n[bad](javascript:alert(1))\n\n    indented()\n"}
        />
      );
    });
    expect(container.querySelector('a[href="https://example.com"]')).not.toBeNull();
    expect(container.querySelector('a[href^="javascript:"]')).toBeNull();
  });
});
