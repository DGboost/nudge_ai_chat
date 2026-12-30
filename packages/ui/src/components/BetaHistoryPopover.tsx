import React, { useEffect, useMemo, useRef, useState } from "react";
import { BookOpenText, MessageSquare, Pencil, Sparkles, Trash2, X } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { EASE_OUT } from "../tokens/motionTokens";
import type { BetaChatSession } from "../transport/types";

function sessionDateGroup(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "이전 대화";
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfItem = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const diffDays = Math.round((startOfToday - startOfItem) / 86_400_000);
  if (diffDays <= 0) return "오늘";
  if (diffDays === 1) return "어제";
  return "이전 대화";
}

export interface BetaHistoryPopoverProps {
  id: string;
  open: boolean;
  sessions: BetaChatSession[];
  activeSessionId: string | null;
  triggerRef: React.RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  onSelectSession: (id: string) => void;
  onRenameSession: (id: string, title: string) => void;
  onDeleteSession: (id: string) => void;
}

/**
 * Top-right dropdown popover for chat history (OpenAI Help Center ChatKit style).
 * Closes on Escape, outside click, close button, or session selection.
 */
export function BetaHistoryPopover({
  id,
  open,
  sessions,
  activeSessionId,
  triggerRef,
  onClose,
  onSelectSession,
  onRenameSession,
  onDeleteSession,
}: BetaHistoryPopoverProps) {
  const reduce = useReducedMotion() ?? false;
  const panelRef = useRef<HTMLDivElement>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState("");
  const composingRef = useRef(false);
  const skipBlurSaveRef = useRef(false);

  const grouped = useMemo(() => {
    const map = new Map<string, BetaChatSession[]>();
    for (const session of sessions) {
      const label = sessionDateGroup(session.updatedAt);
      const list = map.get(label) ?? [];
      list.push(session);
      map.set(label, list);
    }
    return Array.from(map.entries()).map(([label, items]) => ({ label, items }));
  }, [sessions]);

  // Clear inline edit state when popover closes.
  useEffect(() => {
    if (!open) {
      setEditingId(null);
      setEditingTitle("");
      composingRef.current = false;
      skipBlurSaveRef.current = false;
    }
  }, [open]);

  // Close on Escape (when not actively editing a title) or outside pointer down.
  useEffect(() => {
    if (!open) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (editingId !== null) return;
      event.preventDefault();
      onClose();
      triggerRef.current?.focus();
    };

    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (panelRef.current?.contains(target)) return;
      if (triggerRef.current?.contains(target)) return;
      onClose();
    };

    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("mousedown", handlePointerDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("mousedown", handlePointerDown);
    };
  }, [open, editingId, onClose, triggerRef]);

  const startRename = (session: BetaChatSession, event: React.MouseEvent) => {
    event.stopPropagation();
    setEditingId(session.id);
    setEditingTitle(session.title);
    composingRef.current = false;
    skipBlurSaveRef.current = false;
  };

  const commitRename = (session: BetaChatSession) => {
    const nextTitle = editingTitle.trim();
    setEditingId(null);
    setEditingTitle("");
    if (nextTitle && nextTitle !== session.title) {
      onRenameSession(session.id, nextTitle);
    }
  };

  const cancelRename = () => {
    setEditingId(null);
    setEditingTitle("");
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          ref={panelRef}
          id={id}
          role="dialog"
          aria-label="채팅 기록"
          className="beta-history-popover"
          initial={reduce ? { opacity: 0 } : { opacity: 0, y: -6, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={reduce ? { opacity: 0 } : { opacity: 0, y: -4, scale: 0.98 }}
          transition={{ duration: reduce ? 0.1 : 0.18, ease: EASE_OUT }}
          style={{ transformOrigin: "top right" }}
        >
          <div className="beta-history-popover-header">
            <div className="beta-history-popover-title-wrap">
              <h2>채팅 기록</h2>
              <span className="beta-history-popover-count">{sessions.length}</span>
            </div>
            <button
              type="button"
              className="beta-icon-btn"
              aria-label="채팅 기록 닫기"
              title="닫기"
              onClick={() => {
                onClose();
                triggerRef.current?.focus();
              }}
            >
              <X size={16} />
            </button>
          </div>

          <div className="beta-history-popover-list">
            {sessions.length === 0 ? (
              <div className="beta-history-empty">
                <MessageSquare size={20} aria-hidden="true" />
                <p>저장된 대화가 없습니다.</p>
                <span>첫 질문을 보내면 브라우저에 자동 저장됩니다.</span>
              </div>
            ) : (
              grouped.map((group) => (
                <section key={group.label} className="beta-history-group" aria-label={group.label}>
                  <h3>{group.label}</h3>
                  <ul>
                    {group.items.map((session) => {
                      const isActive = session.id === activeSessionId;
                      const isEditing = editingId === session.id;
                      const ModeIcon = session.mode === "guide" ? BookOpenText : Sparkles;

                      return (
                        <li
                          key={session.id}
                          className={`beta-history-item${isActive ? " is-active" : ""}`}
                        >
                          {isEditing ? (
                            <input
                              autoFocus
                              type="text"
                              aria-label="대화 제목 수정"
                              className="beta-history-rename-input"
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
                                if (e.key === "Enter") {
                                  if (composingRef.current || native.isComposing || native.keyCode === 229) {
                                    return;
                                  }
                                  e.preventDefault();
                                  e.currentTarget.blur();
                                } else if (e.key === "Escape") {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  skipBlurSaveRef.current = true;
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
                                className="beta-history-session-btn"
                                aria-current={isActive ? "page" : undefined}
                                title={session.title}
                                onClick={() => {
                                  onSelectSession(session.id);
                                  onClose();
                                }}
                              >
                                <span className="beta-history-mode-icon" aria-hidden="true">
                                  <ModeIcon size={14} />
                                </span>
                                <span className="beta-history-session-copy">
                                  <span className="beta-history-session-title">{session.title}</span>
                                  <span className="beta-history-session-meta">
                                    {session.model === "deep"
                                      ? "심층 분석"
                                      : session.model === "fast"
                                        ? "빠른 응답"
                                        : "AI 어시스턴트"}{" "}
                                    · 메시지 {session.messages.length}
                                  </span>
                                </span>
                              </button>

                              <div className="beta-history-row-actions">
                                <button
                                  type="button"
                                  className="beta-row-icon-btn"
                                  aria-label={`제목 수정: ${session.title}`}
                                  title="제목 수정"
                                  onClick={(e) => startRename(session, e)}
                                >
                                  <Pencil size={13} />
                                </button>
                                <button
                                  type="button"
                                  className="beta-row-icon-btn is-danger"
                                  aria-label={`대화 삭제: ${session.title}`}
                                  title="대화 삭제"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onDeleteSession(session.id);
                                  }}
                                >
                                  <Trash2 size={13} />
                                </button>
                              </div>
                            </>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ))
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
