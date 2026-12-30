import fs from "node:fs";
import path from "node:path";
import React, { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  AiChat,
  AiChatRoot,
  AiChatShell,
  AiChatWorkspaceProvider,
  AgentProgress,
  createLocalStorageSessionAdapter,
  createMemoryQuickNotesAdapter,
  createMemorySessionAdapter,
  createMockAiChatTransport,
  createSessionStorageQuickNotesAdapter,
  getBetaChatStorageKey,
  getLegacyBetaChatStorageKey,
  getQuickNotesStorageKey,
  loadBetaSessions,
  normalizeUserScopeKey,
  saveBetaSessions,
  type AiChatTransport,
} from "../src";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function createViewportController(initialDesktop: boolean) {
  let matchesDesktop = initialDesktop;
  const listeners = new Set<(event: MediaQueryListEvent) => void>();

  window.matchMedia = jest.fn().mockImplementation((query: string) => {
    const isDesktopQuery =
      query.includes("min-width:1200px") || query.includes("min-width: 1200px");
    return {
      get matches() {
        return isDesktopQuery ? matchesDesktop : false;
      },
      media: query,
      onchange: null,
      addListener: jest.fn((cb: (event: MediaQueryListEvent) => void) => {
        if (isDesktopQuery) listeners.add(cb);
      }),
      removeListener: jest.fn((cb: (event: MediaQueryListEvent) => void) => {
        listeners.delete(cb);
      }),
      addEventListener: jest.fn((_: string, cb: (event: MediaQueryListEvent) => void) => {
        if (isDesktopQuery) listeners.add(cb);
      }),
      removeEventListener: jest.fn((_: string, cb: (event: MediaQueryListEvent) => void) => {
        listeners.delete(cb);
      }),
      dispatchEvent: jest.fn(),
    };
  });

  return {
    setDesktop(next: boolean) {
      matchesDesktop = next;
      const evt = {
        matches: next,
        media: "(min-width: 1200px)",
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

describe("AiChatShell, Sidebar & AiChat public API integration", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    document.body.className = "";
    document.body.removeAttribute("style");
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    createViewportController(true);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it("renders a single unified logo/expand button when collapsed on desktop with accurate ARIA wiring", async () => {
    const onBrandClick = jest.fn();

    await act(async () => {
      root.render(
        <AiChatShell
          defaultSidebarOpen={false}
          brandMark="A"
          brandName="Demo AI"
          onBrandClick={onBrandClick}
        />
      );
    });

    const aside = container.querySelector("aside.affect-left-sidebar.is-desktop.is-collapsed");
    expect(aside).not.toBeNull();
    expect(aside?.id).toBeTruthy();

    const rail = container.querySelector(".affect-icon-rail");
    expect(rail).not.toBeNull();
    expect(rail!.querySelector(".affect-brand-btn")).toBeNull();
    const expandButtons = rail!.querySelectorAll('button[aria-label="사이드바 펼치기"]');
    expect(expandButtons).toHaveLength(1);

    const logoToggle = expandButtons[0] as HTMLButtonElement;
    expect(logoToggle.classList.contains("affect-rail-logo-toggle")).toBe(true);
    expect(logoToggle.getAttribute("aria-expanded")).toBe("false");
    expect(logoToggle.getAttribute("aria-controls")).toBe(aside!.id);
    expect(logoToggle.getAttribute("title")).toBeNull();

    const logoLayer = logoToggle.querySelector(".affect-rail-logo-mark");
    const iconLayer = logoToggle.querySelector(".affect-rail-expand-icon");
    expect(logoLayer?.getAttribute("aria-hidden")).toBe("true");
    expect(iconLayer?.getAttribute("aria-hidden")).toBe("true");
    expect(logoLayer?.textContent).toBe("A");
    expect(iconLayer?.querySelector("svg")).not.toBeNull();

    // Clicking the unified button expands without firing onBrandClick
    await act(async () => {
      logoToggle.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 })
      );
    });
    expect(onBrandClick).not.toHaveBeenCalled();
    expect(container.querySelector("aside.affect-left-sidebar.is-desktop.is-open")).not.toBeNull();
    expect(container.querySelector(".affect-icon-rail")).toBeNull();
  });

  it("renders default quick-action rail when collapsedRail is omitted and avoids duplication when custom collapsedRail is provided", async () => {
    await act(async () => {
      root.render(<AiChatShell defaultSidebarOpen={false} />);
    });
    const defaultRail = container.querySelector(".affect-icon-rail");
    expect(defaultRail?.querySelectorAll('button[aria-label="새 채팅"]')).toHaveLength(1);

    await act(async () => {
      root.render(
        <AiChatShell
          defaultSidebarOpen={false}
          collapsedRail={
            <div className="affect-rail-group" role="navigation" aria-label="빠른 메뉴">
              <button type="button" className="affect-rail-btn" aria-label="커스텀 액션" data-custom="true">
                C
              </button>
            </div>
          }
        />
      );
    });
    const customRail = container.querySelector(".affect-icon-rail");
    expect(customRail?.querySelectorAll('button[data-custom="true"]')).toHaveLength(1);
    expect(customRail?.querySelectorAll('button[aria-label="새 채팅"]')).toHaveLength(0);
  });

  it("preserves expanded brand click and collapse/re-expand cycle with keyboard focus continuity", async () => {
    const onBrandClick = jest.fn();

    await act(async () => {
      root.render(
        <AiChatShell
          defaultSidebarOpen
          brandMark="A"
          brandName="Workspace"
          onBrandClick={onBrandClick}
        />
      );
    });

    const brandBtn = container.querySelector(
      '.affect-left-header button[aria-label="Workspace 홈으로"]'
    ) as HTMLButtonElement;
    expect(brandBtn).not.toBeNull();
    await act(async () => {
      brandBtn.click();
    });
    expect(onBrandClick).toHaveBeenCalledTimes(1);

    // Mouse collapse (detail: 1) -> does NOT force focus onto collapsed toggle
    const collapseBtn = container.querySelector(
      'button[aria-label="사이드바 접기"]'
    ) as HTMLButtonElement;
    await act(async () => {
      collapseBtn.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 })
      );
    });
    const collapsedToggle = container.querySelector(
      "button.affect-rail-logo-toggle"
    ) as HTMLButtonElement;
    expect(collapsedToggle).not.toBeNull();
    expect(document.activeElement).not.toBe(collapsedToggle);

    // Keyboard Enter expand -> moves focus cleanly to collapse button
    await act(async () => {
      collapsedToggle.focus();
      collapsedToggle.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })
      );
      collapsedToggle.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true, detail: 0 })
      );
    });
    const expandedCollapse = container.querySelector(
      'button[aria-label="사이드바 접기"]'
    ) as HTMLButtonElement;
    expect(document.activeElement).toBe(expandedCollapse);

    // Keyboard Space collapse -> moves focus cleanly back to collapsed logo toggle
    await act(async () => {
      expandedCollapse.dispatchEvent(
        new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true })
      );
      expandedCollapse.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true, detail: 0 })
      );
    });
    expect(document.activeElement).toBe(
      container.querySelector("button.affect-rail-logo-toggle")
    );
  });

  it("does not steal focus on a later external sidebarOpen change after a rejected toggle or synthetic click", async () => {
    let setExternalOpen!: React.Dispatch<React.SetStateAction<boolean>>;

    function RejectingHarness() {
      const [open, setOpen] = useState(true);
      setExternalOpen = setOpen;
      return (
        <AiChatShell sidebarOpen={open} onSidebarOpenChange={() => {}}>
          <button type="button" data-testid="main-focus-target">
            본문 버튼
          </button>
        </AiChatShell>
      );
    }

    await act(async () => {
      root.render(<RejectingHarness />);
    });

    const collapseBtn = container.querySelector(
      'button[aria-label="사이드바 접기"]'
    ) as HTMLButtonElement;
    await act(async () => {
      collapseBtn.focus();
      collapseBtn.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })
      );
      collapseBtn.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true, detail: 0 })
      );
    });
    expect(container.querySelector("aside.affect-left-sidebar.is-desktop.is-open")).not.toBeNull();

    const mainBtn = container.querySelector('[data-testid="main-focus-target"]') as HTMLButtonElement;
    await act(async () => {
      mainBtn.focus();
    });
    expect(document.activeElement).toBe(mainBtn);

    await act(async () => {
      setExternalOpen(false);
    });
    expect(container.querySelector("aside.affect-left-sidebar.is-desktop.is-collapsed")).not.toBeNull();
    expect(document.activeElement).toBe(mainBtn);

    // Programmatic synthetic click without keydown must not arm keyboard focus stealing
    const collapsedToggle = container.querySelector(
      "button.affect-rail-logo-toggle"
    ) as HTMLButtonElement;
    await act(async () => {
      collapsedToggle.click();
    });
    await act(async () => {
      mainBtn.focus();
      setExternalOpen(true);
    });
    expect(document.activeElement).toBe(mainBtn);
  });

  it("auto-closes mobile drawer when resizing from desktop to mobile viewport and supports mobile open/close focus return", async () => {
    const vp = createViewportController(true);

    await act(async () => {
      root.render(<AiChatShell defaultSidebarOpen storage={createMemorySessionAdapter()} />);
    });

    // Desktop starts expanded
    expect(container.querySelector("aside.affect-left-sidebar.is-desktop.is-open")).not.toBeNull();

    // Resize desktop -> mobile: drawer auto-closes so it never obscures host toolbar/content
    await act(async () => {
      vp.setDesktop(false);
    });
    expect(container.querySelector("aside.affect-left-sidebar.is-mobile.is-collapsed")).not.toBeNull();
    expect(container.querySelector("aside.affect-left-sidebar.is-mobile.is-open")).toBeNull();
    expect(container.querySelector(".affect-icon-rail")).toBeNull();

    // Mobile open button opens drawer; close button closes drawer and returns focus to open button
    const mobileOpenBtn = container.querySelector(
      'button.affect-mobile-open-btn[aria-label="사이드바 펼치기"]'
    ) as HTMLButtonElement;
    expect(mobileOpenBtn).not.toBeNull();

    await act(async () => {
      mobileOpenBtn.click();
    });
    expect(container.querySelector("aside.affect-left-sidebar.is-mobile.is-open")).not.toBeNull();

    const mobileCloseBtn = container.querySelector(
      'button[aria-label="사이드바 접기"]'
    ) as HTMLButtonElement;
    await act(async () => {
      mobileCloseBtn.click();
    });
    expect(container.querySelector("aside.affect-left-sidebar.is-mobile.is-collapsed")).not.toBeNull();
    expect(document.activeElement).toBe(container.querySelector("button.affect-mobile-open-btn"));
  });

  it("defines fixed rail width, hover, focus-visible, any-hover:none, and prefers-reduced-motion rules in shell.css", () => {
    const cssPath = path.resolve(__dirname, "../src/styles/shell.css");
    const css = fs.readFileSync(cssPath, "utf8");
    expect(css).toMatch(/\.affect-icon-rail\s*\{[^}]*width:\s*56px;[^}]*flex-shrink:\s*0;/s);
    expect(css).toContain(".affect-rail-logo-toggle:hover .affect-rail-logo-mark");
    expect(css).toContain(".affect-rail-logo-toggle:focus-visible .affect-rail-logo-mark");
    expect(css).toContain(".affect-rail-logo-toggle:hover .affect-rail-expand-icon");
    expect(css).toContain(".affect-rail-logo-toggle:focus-visible .affect-rail-expand-icon");
    expect(css).toContain("@media (any-hover: none)");
    expect(css).not.toMatch(/@media\s*\(\s*hover:\s*none\s*\)\s*\{\s*\.affect-rail-logo-toggle/);
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
    expect(css).not.toMatch(/\.Mui[A-Z]/);
  });

  it("does not mutate document.body and honors self-contained light/dark theme + custom storage adapter + account isolation", async () => {
    const memoryStorage = createMemorySessionAdapter();
    const fastTransport = createMockAiChatTransport({
      stepDelayMs: 0,
      tokenDelayMs: 0,
      chunkSize: 500,
    });
    const onViewportMetrics = jest.fn();

    function SwitchableHost() {
      const [userId, setUserId] = useState<string>("alice");
      const [theme, setTheme] = useState<"light" | "dark">("dark");
      return (
        <div>
          <button type="button" data-testid="switch-bob" onClick={() => setUserId("bob")}>
            Switch Bob
          </button>
          <button type="button" data-testid="theme-light" onClick={() => setTheme("light")}>
            Light
          </button>
          <AiChat
            userId={userId}
            transport={fastTransport}
            storage={memoryStorage}
            theme={theme}
            welcomeTitle="커스텀 환영 제목"
            onViewportMetricsChange={onViewportMetrics}
          />
        </div>
      );
    }

    await act(async () => {
      root.render(<SwitchableHost />);
    });

    expect(document.body.className).toBe("");
    expect(document.body.getAttribute("style")).toBeNull();

    const hostRoot = container.querySelector(".ai-chat-root.beta-chat-host") as HTMLElement;
    expect(hostRoot.getAttribute("data-theme")).toBe("dark");
    expect(container.textContent).toContain("커스텀 환영 제목");

    const textarea = container.querySelector("textarea") as HTMLTextAreaElement;
    await act(async () => {
      setTextareaValue(textarea, "hi");
    });
    await act(async () => {
      (container.querySelector('button[aria-label="메시지 전송"]') as HTMLButtonElement).click();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 25));
    });

    expect(memoryStorage.load("alice")).toHaveLength(1);
    expect(memoryStorage.load("bob")).toHaveLength(0);
    expect(localStorage.length).toBe(0);
    expect(document.body.className).toBe("");
    expect(onViewportMetrics).toHaveBeenCalledWith(
      expect.objectContaining({ hasConversation: true })
    );

    await act(async () => {
      (container.querySelector('[data-testid="switch-bob"]') as HTMLButtonElement).click();
    });
    expect(container.textContent).toContain("커스텀 환영 제목");

    await act(async () => {
      (container.querySelector('[data-testid="theme-light"]') as HTMLButtonElement).click();
    });
    expect(
      container.querySelector(".ai-chat-root.beta-chat-host")?.getAttribute("data-theme")
    ).toBe("light");
  });

  it("parameterizes storagePrefix cleanly, uses v3 sessions / v2 quickNotes keys, and blocks legacy key auto-restore (B1)", () => {
    // Distinct collision-free normalized keys
    expect(normalizeUserScopeKey(null)).toBe("anon");
    expect(normalizeUserScopeKey(undefined)).toBe("anon");
    expect(normalizeUserScopeKey("")).toBe("anon");
    expect(normalizeUserScopeKey("   ")).toBe("anon");
    expect(normalizeUserScopeKey("guest")).toBe("user:guest");
    expect(normalizeUserScopeKey("__anonymous__")).toBe("user:__anonymous__");
    expect(normalizeUserScopeKey("anon")).toBe("user:anon");
    expect(normalizeUserScopeKey("user-a")).toBe("user:user-a");

    const adapter = createLocalStorageSessionAdapter("acme-chat");
    expect(getBetaChatStorageKey("u1", "acme-chat")).toBe("acme-chat.sessions.v3:user:u1");
    expect(getBetaChatStorageKey(null, "acme-chat")).toBe("acme-chat.sessions.v3:anon");
    expect(getBetaChatStorageKey("guest", "acme-chat")).toBe("acme-chat.sessions.v3:user:guest");
    expect(getBetaChatStorageKey("anon", "acme-chat")).toBe("acme-chat.sessions.v3:user:anon");
    expect(getQuickNotesStorageKey("u1", "acme-chat")).toBe("acme-chat.notes.v2:user:u1");
    expect(getQuickNotesStorageKey("alice", "acme-chat")).toBe("acme-chat.notes.v2:user:alice");
    expect(getQuickNotesStorageKey(null, "acme-chat")).toBeNull();
    expect(getQuickNotesStorageKey("   ", "acme-chat")).toBeNull();
    expect(getLegacyBetaChatStorageKey(null, "acme-chat")).toBeNull();
    expect(getLegacyBetaChatStorageKey("   ", "acme-chat")).toBeNull();

    // Legacy v1 / v2 session keys and legacy quickNotes keys MUST NEVER auto-restore
    const leakedPayload = JSON.stringify([
      {
        id: "leaked",
        title: "Leaked",
        model: "balanced",
        messages: [],
        createdAt: "2026-01-01T00:00:00Z",
        updatedAt: "2026-01-01T00:00:00Z",
      },
    ]);
    localStorage.setItem("acme-chat.sessions.v2:anon", leakedPayload);
    localStorage.setItem("acme-chat.sessions.v2:user:alice", leakedPayload);
    localStorage.setItem("acme-chat.sessions.v1:guest", leakedPayload);
    localStorage.setItem("acme-chat.sessions.v1:user:alice", leakedPayload);
    expect(loadBetaSessions(null, "acme-chat")).toEqual([]);
    expect(loadBetaSessions("", "acme-chat")).toEqual([]);
    expect(loadBetaSessions("guest", "acme-chat")).toEqual([]);
    expect(loadBetaSessions("alice", "acme-chat")).toEqual([]);

    sessionStorage.setItem("acme-chat.quickNotes.anon", "old-anon-note");
    sessionStorage.setItem("acme-chat.quickNotes.user:alice", "old-alice-note");
    sessionStorage.setItem("acme-chat.quickNotes.v2:user:alice", "old-quickNotes-v2-alice");
    sessionStorage.setItem("acme-chat.workArea.quickNotes.user:alice", "old-wa-alice-note");
    const notesAdapter = createSessionStorageQuickNotesAdapter("acme-chat");
    expect(notesAdapter.load(null)).toBe("");
    expect(notesAdapter.load("alice")).toBe("");
    notesAdapter.save("alice", "new-v2-alice-note");
    expect(sessionStorage.getItem("acme-chat.notes.v2:user:alice")).toBe("new-v2-alice-note");
    expect(notesAdapter.load("alice")).toBe("new-v2-alice-note");

    // Memory adapters also isolate null vs "guest" vs "__anonymous__" vs "anon"
    const mem = createMemorySessionAdapter();
    const now = new Date().toISOString();
    const makeSess = (id: string) => [
      { id, title: id, model: "balanced" as const, messages: [], createdAt: now, updatedAt: now },
    ];
    mem.save(null, makeSess("s-anon"));
    mem.save("guest", makeSess("s-guest"));
    mem.save("__anonymous__", makeSess("s-dbl"));
    mem.save("anon", makeSess("s-lit-anon"));
    expect(mem.load(null)[0].id).toBe("s-anon");
    expect(mem.load("   ")[0].id).toBe("s-anon");
    expect(mem.load("guest")[0].id).toBe("s-guest");
    expect(mem.load("__anonymous__")[0].id).toBe("s-dbl");
    expect(mem.load("anon")[0].id).toBe("s-lit-anon");

    const memNotes = createMemoryQuickNotesAdapter();
    memNotes.save(null, "anon-mem");
    memNotes.save("guest", "guest-mem");
    memNotes.save("anon", "lit-anon-mem");
    expect(memNotes.load(null)).toBe("anon-mem");
    expect(memNotes.load("guest")).toBe("guest-mem");
    expect(memNotes.load("anon")).toBe("lit-anon-mem");

    saveBetaSessions("u1", makeSess("s1"), "acme-chat");
    expect(localStorage.getItem("acme-chat.sessions.v3:user:u1")).not.toBeNull();
    expect(adapter.load("u1")).toHaveLength(1);
  });

  it("isolates Work Area Quick Notes strictly in memory with zero sessionStorage/localStorage writes when notesStorage is memory adapter (B2)", async () => {
    const memorySessions = createMemorySessionAdapter();
    const memoryNotes = createMemoryQuickNotesAdapter();

    await act(async () => {
      root.render(
        <AiChatShell
          userId="embed-user"
          storage={memorySessions}
          notesStorage={memoryNotes}
          defaultWorkAreaOpen
        />
      );
    });

    const notesBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("노트")
    ) as HTMLButtonElement;
    expect(notesBtn).not.toBeUndefined();
    await act(async () => {
      notesBtn.click();
    });

    expect(container.textContent).toContain("임시 메모리 보관");
    const textarea = container.querySelector(".affect-workarea textarea") as HTMLTextAreaElement;
    await act(async () => {
      setTextareaValue(textarea, "임베드 메모리 전용 노트");
    });

    expect(memoryNotes.load("embed-user")).toBe("임베드 메모리 전용 노트");
    expect(sessionStorage.length).toBe(0);
    expect(localStorage.length).toBe(0);
  });

  it("keeps saving sessions and quick notes after equivalent-scope userId notation changes (' alice ' -> 'alice', null -> '   ') and restores after remount (B1)", async () => {
    const fastTransport = createMockAiChatTransport({
      stepDelayMs: 0,
      tokenDelayMs: 0,
      chunkSize: 500,
    });

    // Part 1: AiChatShell (" alice " -> "alice") saves both session & quick notes to v3 / notes.v2
    let setShellUserId!: React.Dispatch<React.SetStateAction<string | null>>;
    function ShellScopeHarness() {
      const [uid, setUid] = useState<string | null>(" alice ");
      setShellUserId = setUid;
      return (
        <AiChatShell
          userId={uid}
          storagePrefix="b1-scope"
          transport={fastTransport}
          defaultWorkAreaOpen
        />
      );
    }

    await act(async () => {
      root.render(<ShellScopeHarness />);
    });

    await act(async () => {
      setShellUserId("alice");
    });

    const shellTa = container.querySelector(".beta-composer-textarea") as HTMLTextAreaElement;
    await act(async () => {
      setTextareaValue(shellTa, "동일 스코프 저장 확인");
    });
    await act(async () => {
      (container.querySelector('button[aria-label="메시지 전송"]') as HTMLButtonElement).click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });

    const notesBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("노트")
    ) as HTMLButtonElement;
    await act(async () => {
      notesBtn.click();
    });
    const notesArea = container.querySelector(".affect-workarea textarea") as HTMLTextAreaElement;
    await act(async () => {
      setTextareaValue(notesArea, "공백 정규화 후 저장된 노트");
    });

    expect(localStorage.getItem("b1-scope.sessions.v3:user:alice")).toContain("동일 스코프 저장 확인");
    expect(sessionStorage.getItem("b1-scope.notes.v2:user:alice")).toBe("공백 정규화 후 저장된 노트");

    // Unmount and remount with "alice" -> both session and quick note restore cleanly
    await act(async () => {
      root.render(null);
    });
    await act(async () => {
      root.render(
        <AiChatShell
          userId="alice"
          storagePrefix="b1-scope"
          transport={fastTransport}
          defaultWorkAreaOpen
        />
      );
    });
    expect(container.textContent).toContain("동일 스코프 저장 확인");
    const notesBtn2 = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("노트")
    ) as HTMLButtonElement;
    await act(async () => {
      notesBtn2.click();
    });
    expect(
      (container.querySelector(".affect-workarea textarea") as HTMLTextAreaElement).value
    ).toBe("공백 정규화 후 저장된 노트");

    // Part 2: Standalone AiChat (null -> "   ") saves anonymous session & restores after remount
    let setAnonUserId!: React.Dispatch<React.SetStateAction<string | null>>;
    function AnonScopeHarness() {
      const [uid, setUid] = useState<string | null>(null);
      setAnonUserId = setUid;
      return <AiChat userId={uid} storagePrefix="b1-anon" transport={fastTransport} />;
    }

    await act(async () => {
      root.render(<AnonScopeHarness />);
    });
    await act(async () => {
      setAnonUserId("   ");
    });

    const anonTa = container.querySelector(".beta-composer-textarea") as HTMLTextAreaElement;
    await act(async () => {
      setTextareaValue(anonTa, "익명 표기 변경 저장");
    });
    await act(async () => {
      (container.querySelector('button[aria-label="메시지 전송"]') as HTMLButtonElement).click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });

    expect(localStorage.getItem("b1-anon.sessions.v3:anon")).toContain("익명 표기 변경 저장");
    await act(async () => {
      root.render(null);
    });
    await act(async () => {
      root.render(<AiChat userId={null} storagePrefix="b1-anon" transport={fastTransport} />);
    });
    expect(loadBetaSessions(null, "b1-anon")).toHaveLength(1);
    expect(loadBetaSessions(null, "b1-anon")[0].messages[0].content).toBe("익명 표기 변경 저장");
  });

  it("preserves explicit theme='light' under .dark ancestor, supports standalone AiChatRoot, avoids N2 inline callback loops, and hides Work Area buttons when showWorkArea=false (B6/N2/N3)", async () => {
    const css = fs.readFileSync(path.resolve(__dirname, "../src/styles/aiChat.css"), "utf8");
    expect(css).toContain('.dark .ai-chat-root:not([data-theme="light"])');
    expect(css).toContain('html[data-theme="dark"] .ai-chat-root:not([data-theme="light"])');
    expect(css).toContain(".ai-chat-root :where(button)");
    expect(css).toContain(".ai-chat-root :where(button:focus-visible, a:focus-visible, input:focus-visible)");

    let renderCount = 0;
    const metricsCalls: Array<{ hasConversation: boolean; popoverOpen: boolean }> = [];
    const richTransport = createMockAiChatTransport({
      stepDelayMs: 0,
      tokenDelayMs: 0,
      chunkSize: 500,
    });

    function HostWithInlineCallback() {
      const [, setTick] = useState(0);
      renderCount += 1;
      return (
        <div className="dark" data-theme="dark">
          <AiChatRoot theme="light" data-testid="standalone-root">
            <AgentProgress label="독립 진행" running={false} elapsedSeconds={1.1} />
          </AiChatRoot>
          <AiChatShell
            userId="n2-user"
            theme="light"
            showWorkArea={false}
            transport={richTransport}
            storage={createMemorySessionAdapter()}
            onViewportMetricsChange={(m) => {
              metricsCalls.push(m);
              setTick((t) => t + 1);
            }}
          />
        </div>
      );
    }

    await act(async () => {
      root.render(<HostWithInlineCallback />);
    });

    // Explicit data-theme="light" inside .dark ancestor + standalone AiChatRoot
    expect(container.querySelector('[data-testid="standalone-root"]')?.getAttribute("data-theme")).toBe("light");
    expect(container.querySelector(".affect-app-shell")?.getAttribute("data-theme")).toBe("light");
    expect(container.querySelector(".beta-chat-host")?.getAttribute("data-theme")).toBe("light");
    // N2: inline callback only fired once for initial mount (no infinite loop)
    expect(metricsCalls).toHaveLength(1);
    expect(renderCount).toBeLessThan(5);

    // N3: showWorkArea={false} hides Work Area open button AND card-level "Work Area에서 열기" actions
    expect(container.querySelector('button[aria-label="워크 에어리어 열기"]')).toBeNull();
    const ta = container.querySelector("textarea") as HTMLTextAreaElement;
    await act(async () => {
      setTextareaValue(ta, "신규 서비스 런칭 전 체크리스트와 단계별 실행 계획을 세워 주세요.");
    });
    await act(async () => {
      (container.querySelector('button[aria-label="메시지 전송"]') as HTMLButtonElement).click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 35));
    });
    expect(container.querySelector(".beta-open-wa-inline-btn")).toBeNull();
    expect(container.querySelector('button[aria-label*="워크 에어리어"]')).toBeNull();
  });

  it("supports custom streaming transport and invokes onError cleanly on stream failure", async () => {
    const onError = jest.fn();
    const failingTransport: AiChatTransport = {
      id: "failing-test",
      isMock: false,
      async streamReply({ onEvent }) {
        onEvent({ type: "status", status: "연결 시도 중" });
        onEvent({ type: "error", message: "백엔드 일시 오류", code: "http_503" });
      },
    };

    await act(async () => {
      root.render(
        <AiChatWorkspaceProvider userId="err-user" storage={createMemorySessionAdapter()}>
          <AiChat transport={failingTransport} onError={onError} />
        </AiChatWorkspaceProvider>
      );
    });

    const textarea = container.querySelector("textarea") as HTMLTextAreaElement;
    await act(async () => {
      setTextareaValue(textarea, "오류 테스트");
    });
    await act(async () => {
      (container.querySelector('button[aria-label="메시지 전송"]') as HTMLButtonElement).click();
    });

    expect(onError).toHaveBeenCalledWith("백엔드 일시 오류");
    expect(container.textContent).toContain("백엔드 일시 오류");
  });

  it("sanitizes raw Error messages thrown by custom transports so sensitive details never leak to UI, onError, or storage (NB2)", async () => {
    const onError = jest.fn();
    const memoryStorage = createMemorySessionAdapter();
    const throwingTransport: AiChatTransport = {
      id: "throwing-test",
      isMock: false,
      async streamReply() {
        throw new Error("SENSITIVE_API_SECRET_9988");
      },
    };

    await act(async () => {
      root.render(
        <AiChat
          userId="nb2-user"
          transport={throwingTransport}
          storage={memoryStorage}
          onError={onError}
        />
      );
    });

    const textarea = container.querySelector("textarea") as HTMLTextAreaElement;
    await act(async () => {
      setTextareaValue(textarea, "throw 테스트");
    });
    await act(async () => {
      (container.querySelector('button[aria-label="메시지 전송"]') as HTMLButtonElement).click();
    });

    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0][0]).not.toContain("SENSITIVE_API_SECRET_9988");
    expect(container.textContent).not.toContain("SENSITIVE_API_SECRET_9988");
    const saved = memoryStorage.load("nb2-user");
    expect(JSON.stringify(saved)).not.toContain("SENSITIVE_API_SECRET_9988");
  });
});
