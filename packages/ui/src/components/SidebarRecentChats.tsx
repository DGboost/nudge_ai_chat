import React, { useCallback, useEffect, useRef, useState } from "react";
import { MessageSquare, Pencil, Trash2 } from "lucide-react";
import type { AgentChatSession } from "../transport/types";

export interface SidebarRecentChatsProps {
  sessions: AgentChatSession[];
  activeSessionId: string | null;
  isAiChatActive: boolean;
  filterQuery?: string;
  onSelectSession: (sessionId: string) => void;
  onRenameSession: (sessionId: string, nextTitle: string) => void;
  onDeleteSession: (sessionId: string) => void;
}

export const SidebarRecentChats: React.FC<SidebarRecentChatsProps> = ({
  sessions,
  activeSessionId,
  isAiChatActive,
  filterQuery = "",
  onSelectSession,
  onRenameSession,
  onDeleteSession,
}) => {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState("");
  const renameInputRef = useRef<HTMLInputElement | null>(null);
  const composingRef = useRef(false);
  const skipBlurSaveRef = useRef(false);

  const normalizedFilter = filterQuery.trim().toLowerCase();
  const visibleSessions = normalizedFilter
    ? sessions.filter((session) => session.title.toLowerCase().includes(normalizedFilter))
    : sessions.slice(0, 10);

  const startRename = (session: AgentChatSession, event: React.MouseEvent) => {
    event.stopPropagation();
    setEditingId(session.id);
    setEditingTitle(session.title);
    composingRef.current = false;
    skipBlurSaveRef.current = false;
  };

  const commitRename = (session: AgentChatSession) => {
    const nextTitle = editingTitle.trim();
    setEditingId(null);
    setEditingTitle("");
    if (nextTitle && nextTitle !== session.title) {
      onRenameSession(session.id, nextTitle);
    }
  };

  const cancelRename = useCallback(() => {
    setEditingId(null);
    setEditingTitle("");
  }, []);

  // Native target-level keydown listener stops Escape propagation BEFORE IME checks so
  // neither AiChatShell's React bubble onKeyDown nor document native bubble listeners
  // can close the mobile left drawer or blur-save a draft title during Korean IME composition.
  useEffect(() => {
    const inputEl = renameInputRef.current;
    if (!editingId || !inputEl) return;

    const handleNativeKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();

      const keyCode = (event as KeyboardEvent & { keyCode?: number }).keyCode;
      const isIme = composingRef.current || event.isComposing || keyCode === 229;
      if (isIme) {
        // Leave default behavior intact so the browser cancels active IME composition cleanly.
        return;
      }

      event.preventDefault();
      skipBlurSaveRef.current = true;
      const itemEl = inputEl.closest("li");
      cancelRename();
      requestAnimationFrame(() => {
        const btn = itemEl?.querySelector<HTMLButtonElement>(".affect-recent-select-btn");
        if (btn && !btn.closest("[inert]")) {
          btn.focus({ preventScroll: true });
        }
      });
    };

    inputEl.addEventListener("keydown", handleNativeKeyDown);
    return () => {
      inputEl.removeEventListener("keydown", handleNativeKeyDown);
    };
  }, [editingId, cancelRename]);

  return (
    <section className="affect-recent-section" aria-label="최근 AI 대화">
      <div className="affect-recent-heading">
        <span>최근 대화</span>
        {sessions.length > 0 && <span>{sessions.length}</span>}
      </div>

      {visibleSessions.length === 0 ? (
        <p className="affect-recent-empty">
          {normalizedFilter ? "일치하는 대화가 없습니다." : "아직 저장된 대화가 없습니다."}
        </p>
      ) : (
        <ul className="affect-recent-list">
          {visibleSessions.map((session) => {
            const isActive = isAiChatActive && session.id === activeSessionId;
            const isEditing = editingId === session.id;

            return (
              <li
                key={session.id}
                className={`affect-recent-item${isActive ? " is-active" : ""}`}
              >
                {isEditing ? (
                  <input
                    ref={renameInputRef}
                    autoFocus
                    type="text"
                    data-escape-local="true"
                    aria-label="사이드바 대화 제목 수정"
                    className="affect-recent-rename-input"
                    value={editingTitle}
                    maxLength={60}
                    onChange={(e) => setEditingTitle(e.target.value)}
                    onCompositionStart={() => {
                      composingRef.current = true;
                    }}
                    onCompositionEnd={() => {
                      composingRef.current = false;
                    }}
                    onKeyDown={(e) => {
                      const native = e.nativeEvent as KeyboardEvent & { keyCode?: number };
                      const isIme =
                        composingRef.current || native.isComposing || native.keyCode === 229;
                      if (e.key === "Enter") {
                        if (isIme) return;
                        e.preventDefault();
                        e.currentTarget.blur();
                      }
                    }}
                    onBlur={() => {
                      if (skipBlurSaveRef.current) {
                        skipBlurSaveRef.current = false;
                        cancelRename();
                      } else {
                        commitRename(session);
                      }
                    }}
                  />
                ) : (
                  <>
                    <button
                      type="button"
                      className="affect-recent-select-btn"
                      aria-current={isActive ? "true" : undefined}
                      title={session.title}
                      onClick={() => onSelectSession(session.id)}
                    >
                      <MessageSquare size={13} aria-hidden="true" style={{ flexShrink: 0, opacity: 0.65 }} />
                      <span className="affect-recent-title">{session.title}</span>
                    </button>

                    <div className="affect-recent-actions">
                      <button
                        type="button"
                        className="affect-recent-action-btn"
                        aria-label={`사이드바 제목 수정: ${session.title}`}
                        title="제목 수정"
                        onClick={(e) => startRename(session, e)}
                      >
                        <Pencil size={12} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="affect-recent-action-btn is-danger"
                        aria-label={`사이드바 대화 삭제: ${session.title}`}
                        title="대화 삭제"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteSession(session.id);
                        }}
                      >
                        <Trash2 size={12} aria-hidden="true" />
                      </button>
                    </div>
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
};

export default SidebarRecentChats;
