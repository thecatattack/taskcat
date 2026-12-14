import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AtSign, Send, Users } from 'lucide-react';
import {
  buildMentionCandidates,
  doesMessageMentionUser,
  extractMentionTokens,
  filterMentionCandidates,
  findMentionQuery,
  markTaskChatRead,
  parseMessageSegments,
  type MentionCandidate,
} from '../lib/mentions';
import { getSupabaseClient } from '../lib/supabase';
import { formatTimestamp } from '../lib/wbs';
import type { ComputedTask, Profile, Task, TaskChatMessage } from '../types/taskcat';
import { AvatarCircle } from './AvatarChip';

export interface TaskChatThreadProps {
  task: Pick<Task, 'id' | 'season_id' | 'name' | 'managers' | 'assignees'> & {
    computed_wbs?: string;
  };
  currentUser: Profile;
  profiles?: Profile[];
  allSeasonTasks?: Array<ComputedTask | Task>;
  onSelectCandidateProfile?: (candidate: MentionCandidate) => void;
  onMessageSent?: (message: TaskChatMessage) => void;
}

export const TaskChatThread: React.FC<TaskChatThreadProps> = ({
  task,
  currentUser,
  profiles = [],
  allSeasonTasks = [],
  onSelectCandidateProfile,
  onMessageSent,
}) => {
  const [messages, setMessages] = useState<TaskChatMessage[]>([]);
  const [text, setText] = useState('');
  const [cursorPos, setCursorPos] = useState(0);
  const [mentionIndex, setMentionIndex] = useState(0);
  const [dismissedAtStart, setDismissedAtStart] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);

  const endRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const candidates = useMemo(
    () => buildMentionCandidates(profiles, allSeasonTasks.length > 0 ? allSeasonTasks : [task as Task]),
    [profiles, allSeasonTasks, task],
  );

  const activeQuery = useMemo(() => findMentionQuery(text, cursorPos), [text, cursorPos]);

  const showMentionMenu =
    activeQuery !== null && dismissedAtStart !== activeQuery.startIndex;

  const filteredCandidates = useMemo(() => {
    if (!activeQuery || !showMentionMenu) return [];
    return filterMentionCandidates(candidates, activeQuery.query);
  }, [candidates, activeQuery, showMentionMenu]);

  useEffect(() => {
    setMentionIndex(0);
  }, [activeQuery?.query, activeQuery?.startIndex]);

  useEffect(() => {
    const supabase = getSupabaseClient();
    if (!supabase) return;

    let active = true;
    setLoading(true);
    const load = async () => {
      const { data } = await supabase
        .from('task_chat_messages')
        .select('*')
        .eq('task_id', task.id)
        .order('created_at', { ascending: true });
      if (active && data) {
        const list = data as TaskChatMessage[];
        setMessages(list);
        const latest = list[list.length - 1];
        markTaskChatRead(currentUser.id, task.id, latest?.created_at || new Date().toISOString());
      }
      if (active) setLoading(false);
    };
    load();

    const channel = supabase
      .channel(`task-chat-${task.id}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'task_chat_messages',
          filter: `task_id=eq.${task.id}`,
        },
        (payload) => {
          const incoming = payload.new as TaskChatMessage;
          setMessages((prev) =>
            prev.some((m) => m.id === incoming.id) ? prev : [...prev, incoming],
          );
          markTaskChatRead(currentUser.id, task.id, incoming.created_at);
        },
      )
      .subscribe();

    return () => {
      active = false;
      supabase.removeChannel(channel);
    };
  }, [task.id, currentUser.id]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  const insertMention = (candidate: MentionCandidate) => {
    if (!activeQuery) return;
    const prefix = text.slice(0, activeQuery.startIndex);
    const suffix = text.slice(activeQuery.endIndex);
    const inserted = `@${candidate.handle} `;
    const nextText = `${prefix}${inserted}${suffix.startsWith(' ') ? suffix.slice(1) : suffix}`;
    const nextCursor = prefix.length + inserted.length;

    setText(nextText);
    setCursorPos(nextCursor);
    setDismissedAtStart(null);

    requestAnimationFrame(() => {
      if (inputRef.current) {
        inputRef.current.focus();
        inputRef.current.setSelectionRange(nextCursor, nextCursor);
      }
    });
  };

  const triggerAtSymbol = () => {
    const pos = inputRef.current?.selectionStart ?? text.length;
    const before = text.slice(0, pos);
    const after = text.slice(pos);
    const needsSpace = before.length > 0 && !/\s$/.test(before);
    const inserted = needsSpace ? ' @' : '@';
    const nextText = `${before}${inserted}${after}`;
    const nextCursor = before.length + inserted.length;

    setText(nextText);
    setCursorPos(nextCursor);
    setDismissedAtStart(null);

    requestAnimationFrame(() => {
      if (inputRef.current) {
        inputRef.current.focus();
        inputRef.current.setSelectionRange(nextCursor, nextCursor);
      }
    });
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (showMentionMenu && filteredCandidates.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setMentionIndex((i) => (i + 1) % filteredCandidates.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setMentionIndex((i) => (i - 1 + filteredCandidates.length) % filteredCandidates.length);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        insertMention(filteredCandidates[mentionIndex] || filteredCandidates[0]);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        if (activeQuery) setDismissedAtStart(activeQuery.startIndex);
        return;
      }
    }
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = text.trim();
    if (!clean) return;
    const supabase = getSupabaseClient();
    if (!supabase) return;

    setSending(true);
    try {
      const { data } = await supabase
        .from('task_chat_messages')
        .insert({
          season_id: task.season_id,
          task_id: task.id,
          user_id: currentUser.id,
          sender_name: currentUser.display_name,
          sender_avatar: currentUser.avatar_url,
          message: clean,
        })
        .select('*')
        .single();

      const created = data as TaskChatMessage | null;
      if (created) {
        setMessages((prev) =>
          prev.some((m) => m.id === created.id) ? prev : [...prev, created],
        );
        markTaskChatRead(currentUser.id, task.id, created.created_at);
        onMessageSent?.(created);
      }

      const mentionedTokens = extractMentionTokens(clean);
      const taskLabel = task.computed_wbs ? `${task.computed_wbs} ${task.name}` : task.name;
      await supabase.from('activity_logs').insert({
        season_id: task.season_id,
        task_id: task.id,
        user_id: currentUser.id,
        actor_name: currentUser.display_name,
        action_type: 'task_chat',
        summary: `Sent chat message on ${taskLabel}`,
        details: {
          preview: clean.slice(0, 80),
          mentions: mentionedTokens,
        },
      });

      setText('');
      setCursorPos(0);
      setDismissedAtStart(null);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="flex flex-col flex-1 min-h-0">
      {/* Messages Scroll Region */}
      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        {loading ? (
          <div className="text-xs text-[var(--text-muted)] text-center py-8">Loading chat...</div>
        ) : messages.length === 0 ? (
          <div className="text-xs text-[var(--text-muted)] text-center py-10">
            No messages yet. Discuss blockers, specs, or type <span className="font-semibold text-red-500">@username</span> to tag a teammate.
          </div>
        ) : (
          messages.map((msg) => {
            const isMine = msg.user_id === currentUser.id;
            const mentionsCurrentUser =
              !isMine && doesMessageMentionUser(msg.message, currentUser);
            const segments = parseMessageSegments(msg.message, candidates);

            return (
              <div
                key={msg.id}
                className={`flex items-start gap-2.5 ${isMine ? 'flex-row-reverse' : ''}`}
              >
                <AvatarCircle
                  participant={{
                    id: msg.user_id || msg.sender_name,
                    name: msg.sender_name,
                    avatar_url: msg.sender_avatar,
                    is_manual: !msg.user_id,
                  }}
                  size="sm"
                />
                <div
                  className={`max-w-[78%] rounded-2xl px-3.5 py-2 text-xs ${
                    isMine
                      ? 'bg-red-600 text-white'
                      : mentionsCurrentUser
                      ? 'bg-[var(--bg-elevated)] border border-red-500/60 shadow-[0_0_0_1px_rgba(239,68,68,0.18)]'
                      : 'bg-[var(--bg-elevated)] border border-[var(--border-hairline)]'
                  }`}
                >
                  <div className="flex items-center gap-2 mb-0.5 opacity-80 text-[10px]">
                    <span className="font-semibold">{msg.sender_name}</span>
                    <span>·</span>
                    <span className="font-mono-tabular">{formatTimestamp(msg.created_at)}</span>
                    {mentionsCurrentUser && (
                      <>
                        <span>·</span>
                        <span className="text-red-500 font-semibold">Tagged you</span>
                      </>
                    )}
                  </div>
                  <p className="whitespace-pre-wrap break-words leading-relaxed">
                    {segments.map((seg, i) => {
                      if (seg.type !== 'mention') {
                        return <React.Fragment key={i}>{seg.value}</React.Fragment>;
                      }
                      const isSelfTag =
                        seg.candidate?.id === currentUser.id ||
                        seg.candidate?.isEveryone ||
                        (seg.token
                          ? doesMessageMentionUser(`@${seg.token}`, currentUser)
                          : false);
                      const mentionClass = isMine
                        ? 'bg-white/20 text-white font-semibold px-1 py-0.5 rounded'
                        : isSelfTag
                        ? 'bg-red-600/20 text-red-500 font-bold px-1 py-0.5 rounded'
                        : 'bg-red-500/10 text-red-500 font-semibold px-1 py-0.5 rounded';

                      if (seg.candidate && !seg.candidate.isEveryone && onSelectCandidateProfile) {
                        return (
                          <button
                            key={i}
                            type="button"
                            onClick={() => onSelectCandidateProfile(seg.candidate!)}
                            className={`${mentionClass} hover:underline inline`}
                            title={`View ${seg.candidate.displayName}`}
                          >
                            {seg.value}
                          </button>
                        );
                      }

                      return (
                        <span key={i} className={mentionClass}>
                          {seg.value}
                        </span>
                      );
                    })}
                  </p>
                </div>
              </div>
            );
          })
        )}
        <div ref={endRef} />
      </div>

      {/* Composer with @username Autocomplete */}
      <div className="relative border-t border-[var(--border-hairline)] bg-[var(--bg-elevated)]/40">
        {showMentionMenu && filteredCandidates.length > 0 && (
          <div className="absolute bottom-full left-3 right-3 mb-2 surface-card rounded-xl shadow-xl overflow-hidden z-30 animate-modal-pop">
            <div className="px-3 py-1.5 border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[11px] font-semibold text-[var(--text-muted)] flex items-center justify-between">
              <span>Tag teammate</span>
              <span className="font-mono-tabular text-[10px]">↑↓ · Enter</span>
            </div>
            <div className="max-h-52 overflow-y-auto py-1">
              {filteredCandidates.map((cand, idx) => {
                const active = idx === mentionIndex;
                return (
                  <button
                    key={cand.id}
                    type="button"
                    onMouseDown={(e) => {
                      // Prevent input blur before selection completes
                      e.preventDefault();
                      insertMention(cand);
                    }}
                    onMouseEnter={() => setMentionIndex(idx)}
                    className={`w-full px-3 py-2 flex items-center justify-between gap-2.5 text-left text-xs transition-colors ${
                      active
                        ? 'bg-red-600/15 text-[var(--text-primary)]'
                        : 'hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      {cand.isEveryone ? (
                        <span className="w-6 h-6 rounded-full bg-red-600/20 text-red-500 flex items-center justify-center shrink-0">
                          <Users className="w-3.5 h-3.5" />
                        </span>
                      ) : (
                        <AvatarCircle
                          participant={{
                            id: cand.id,
                            name: cand.displayName,
                            avatar_url: cand.avatarUrl,
                            is_manual: Boolean(cand.isManual),
                          }}
                          size="xs"
                        />
                      )}
                      <span className="font-semibold truncate">{cand.displayName}</span>
                    </div>
                    <span className="font-mono-tabular text-[11px] text-red-500 shrink-0">
                      @{cand.handle}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <form onSubmit={handleSend} className="p-3 flex items-center gap-2">
          <button
            type="button"
            onClick={triggerAtSymbol}
            title="Tag someone (@username)"
            aria-label="Tag someone"
            className="btn-alive p-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] hover:border-red-500 text-[var(--text-secondary)] hover:text-red-500 shrink-0"
          >
            <AtSign className="w-4 h-4" />
          </button>
          <input
            ref={inputRef}
            type="text"
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setCursorPos(e.target.selectionStart ?? e.target.value.length);
              setDismissedAtStart(null);
            }}
            onClick={(e) => setCursorPos((e.target as HTMLInputElement).selectionStart ?? text.length)}
            onKeyUp={(e) => setCursorPos((e.target as HTMLInputElement).selectionStart ?? text.length)}
            onKeyDown={handleInputKeyDown}
            placeholder="Message... type @username to tag anyone"
            className="flex-1 min-w-0 px-3.5 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-sm focus:outline-none focus:border-red-500"
          />
          <button
            type="submit"
            disabled={sending || !text.trim()}
            className="btn-alive p-2.5 rounded-xl bg-red-600 hover:bg-red-500 text-white disabled:opacity-50 shrink-0"
            aria-label="Send message"
          >
            <Send className="w-4 h-4" />
          </button>
        </form>
      </div>
    </div>
  );
};
