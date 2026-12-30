import fs from "node:fs";
import path from "node:path";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";

// Simulate browser bundle where motion/react has no Node process.env.NODE_ENV check
jest.mock("motion/react", () => {
  const ReactActual = require("react");
  const passthrough = (tag: string) =>
    ReactActual.forwardRef(function MockMotion(
      props: Record<string, unknown>,
      ref: React.Ref<HTMLElement>
    ) {
      const cleaned: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(props)) {
        if (
          ![
            "initial",
            "animate",
            "exit",
            "transition",
            "whileTap",
            "whileHover",
            "layout",
            "layoutId",
            "onAnimationComplete",
            "onAnimationStart",
          ].includes(k)
        ) {
          cleaned[k] = v;
        }
      }
      return ReactActual.createElement(tag, { ...cleaned, ref });
    });

  return {
    __esModule: true,
    AnimatePresence: ({ children }: { children: React.ReactNode }) => children,
    useReducedMotion: () => false,
    motion: new Proxy(
      {},
      {
        get(_target, prop: string) {
          return passthrough(prop);
        },
      }
    ),
  };
});

import { Citations, MessageRow, StreamingMarkdown, sanitizeAgentUrl, type AgentChatMessage } from "../src";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("Browser environment without globalThis.process (B4)", () => {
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

  it("renders Citations and MessageRow with sources cleanly when globalThis.process is undefined", async () => {
    const srcCode = fs.readFileSync(
      path.resolve(__dirname, "../src/components/BetaCitations.tsx"),
      "utf8"
    );
    expect(srcCode).not.toContain("process.env");

    const savedProcess = globalThis.process;
    Object.defineProperty(globalThis, "process", {
      configurable: true,
      writable: true,
      value: undefined,
    });

    try {
      const now = new Date().toISOString();
      const assistantWithSources: AgentChatMessage = {
        id: "a-src",
        role: "assistant",
        content: "출처가 포함된 답변입니다.",
        model: "balanced",
        status: "complete",
        createdAt: now,
        sources: [
          {
            id: "s1",
            title: "External Reference",
            domain: "example.com",
            href: "https://example.com/doc",
            snippet: "Verified external link",
          },
          {
            id: "s2",
            title: "Root-relative Doc",
            domain: "docs",
            href: "/docs/guide",
            snippet: "Verified relative link",
          },
          {
            id: "s3",
            title: "Blocked Unsafe Link",
            domain: "evil",
            href: "javascript:alert(1)",
            snippet: "Must be stripped",
          },
        ],
      };

      await act(async () => {
        root.render(
          <div>
            <Citations defaultOpen sources={assistantWithSources.sources!} basePath="/app" />
            <MessageRow
              message={assistantWithSources}
              isLatestAssistant
              canRegenerate={false}
            />
          </div>
        );
      });

      expect(container.querySelector('a[href="https://example.com/doc"]')).not.toBeNull();
      expect(container.querySelector('a[href="/app/docs/guide"]')).not.toBeNull();
      expect(container.querySelector('a[href="/docs/guide"]')).not.toBeNull();
      expect(container.querySelector('a[href^="javascript:"]')).toBeNull();
    } finally {
      Object.defineProperty(globalThis, "process", {
        configurable: true,
        writable: true,
        value: savedProcess,
      });
    }
  });

  it("blocks unsafe basePath values, /\\ protocol-relative bypasses, backslashes, and control chars in BetaCitations & StreamingMarkdown (B4)", async () => {
    expect(sanitizeAgentUrl("/\\evil.com")).toBe("");
    expect(sanitizeAgentUrl("/%5Cevil.com")).toBe("");
    expect(sanitizeAgentUrl("/%5cevil.com")).toBe("");
    expect(sanitizeAgentUrl("\\evil.com")).toBe("");
    expect(sanitizeAgentUrl("//evil.com")).toBe("");
    expect(sanitizeAgentUrl("/ok\\bad")).toBe("");
    expect(sanitizeAgentUrl("/ok\u0000bad")).toBe("");
    expect(sanitizeAgentUrl("/ok%00bad")).toBe("");
    expect(sanitizeAgentUrl("https://example.com/safe")).toBe("https://example.com/safe");
    expect(sanitizeAgentUrl("/docs/safe")).toBe("/docs/safe");

    const unsafeBasePaths = [
      "javascript:void(0)//x",
      "//evil.com",
      "/app\\x",
      "/app?foo=1",
      "/app#hash",
      "/app\u0007x",
      "relative/no-leading-slash",
    ];

    const sources = [
      { id: "rel", title: "Relative Doc", domain: "docs", href: "/docs/guide" },
      { id: "backslash", title: "Backslash Bypass", domain: "evil", href: "/\\evil.com" },
      { id: "ext", title: "Safe External", domain: "example.com", href: "https://example.com/ok" },
    ];

    for (const badBase of unsafeBasePaths) {
      await act(async () => {
        root.render(<Citations defaultOpen sources={sources} basePath={badBase} />);
      });
      // Root-relative and /\ links must be rendered as static non-links; safe https link remains intact.
      expect(container.querySelectorAll('a[href="https://example.com/ok"]').length).toBeGreaterThan(0);
      expect(container.querySelector('a[href*="docs/guide"]')).toBeNull();
      expect(container.querySelector('a[href*="evil.com"]')).toBeNull();
      expect(container.querySelector('a[href^="javascript:"]')).toBeNull();
    }

    // StreamingMarkdown must also strip [bad](/\evil.com)
    await act(async () => {
      root.render(
        <StreamingMarkdown content={"[bad](/\\evil.com) and [good](https://example.com/ok)"} />
      );
    });
    expect(container.querySelector('a[href*="evil.com"]')).toBeNull();
    expect(container.querySelector('a[href="https://example.com/ok"]')).not.toBeNull();
  });
});
