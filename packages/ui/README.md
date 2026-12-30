# `@nudge-ai/chat-ui`

Embeddable React AI agent chat component library with strict `.ai-chat-root` CSS scoping, 3-column workspace shell, and standard `fetch` + `ReadableStream` SSE transport.

## Install

```bash
npm install @nudge-ai/chat-ui react react-dom
```

## Minimal Usage

```tsx
import { AiChat, createHttpSseTransport } from "@nudge-ai/chat-ui";
import "@nudge-ai/chat-ui/styles.css";

const transport = createHttpSseTransport({
  baseUrl: "/api/ai-chat",
  endpointPath: "/chat/stream",
});

export function ChatPanel({ userId }: { userId: string }) {
  return (
    <div style={{ height: 640 }}>
      <AiChat userId={userId} transport={transport} theme="light" />
    </div>
  );
}
```

For standalone subcomponents (`AgentProgress`, `MessageScroller`, `PromptComposer`, `SidebarRecentChats`, `WorkAreaPanel`), wrap them in `<AiChatRoot theme="light">...</AiChatRoot>`.

## Exports

- Components: `AiChat`, `AiChatRoot`, `AiChatShell`, `AiChatWorkspaceProvider`, `SidebarRecentChats`, `WorkAreaPanel`, `AgentProgress`, `AgentActivityPanel`, `MessageScroller`, `PromptComposer`, `MessageRow`, `StreamingMarkdown`, `Citations`, `HistoryPopover`, `WelcomeHero`, `WelcomeSuggestions`
- Transports: `createHttpSseTransport`, `validateStreamEvent`, `createMockAiChatTransport`, `mockAiChatTransport`
- Storage: `createLocalStorageSessionAdapter`, `createMemorySessionAdapter`, `createSessionStorageQuickNotesAdapter`, `createMemoryQuickNotesAdapter`, `normalizeUserScopeKey`
- Stylesheet: `@nudge-ai/chat-ui/styles.css` (ESM + CJS dual package; CommonJS build bundles ESM-only markdown dependencies automatically)

## License & Third-Party Notices

MIT License. Includes code adapted from `@beui/agent-progress` (MIT License, Copyright (c) 2026 Saurabh Chauhan) and bundled third-party dependencies in the CJS build (MIT, ISC, and related permissive licenses). See `THIRD_PARTY_LICENSES.txt` included in this package for all notices and verbatim license texts.
