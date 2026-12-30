import React, { useEffect, useState } from "react";
import type { AiChatTheme } from "./AiChat";

export interface AiChatRootProps extends React.HTMLAttributes<HTMLDivElement> {
  /** Visual theme override ("light" | "dark" | "system"). Omit to inherit host dark/light classes. */
  theme?: AiChatTheme;
  children: React.ReactNode;
}

function useResolvedRootTheme(theme?: AiChatTheme): "light" | "dark" | undefined {
  const [systemDark, setSystemDark] = useState<boolean>(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
    return Boolean(window.matchMedia("(prefers-color-scheme: dark)").matches);
  });

  useEffect(() => {
    if (theme !== "system") return undefined;
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return undefined;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    setSystemDark(Boolean(mq.matches));
    const onChange = (event: MediaQueryListEvent) => setSystemDark(Boolean(event.matches));
    if (typeof mq.addEventListener === "function") {
      mq.addEventListener("change", onChange);
      return () => mq.removeEventListener("change", onChange);
    }
    if (typeof mq.addListener === "function") {
      mq.addListener(onChange);
      return () => mq.removeListener(onChange);
    }
    return undefined;
  }, [theme]);

  if (!theme) return undefined;
  if (theme === "system") return systemDark ? "dark" : "light";
  return theme;
}

/**
 * Scoped root wrapper for mounting standalone `@nudge-ai/chat-ui` subcomponents
 * (`AgentProgress`, `MessageScroller`, `PromptComposer`, `SidebarRecentChats`, `WorkAreaPanel`)
 * with complete CSS token & Light/Dark theme isolation.
 */
export function AiChatRoot({
  theme,
  className,
  children,
  ...rest
}: AiChatRootProps) {
  const resolvedTheme = useResolvedRootTheme(theme);
  return (
    <div
      {...rest}
      className={`ai-chat-root${className ? ` ${className}` : ""}`}
      data-theme={resolvedTheme}
    >
      {children}
    </div>
  );
}

export default AiChatRoot;
