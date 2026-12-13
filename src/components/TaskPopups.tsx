import React, { useEffect, useRef, useState } from 'react';
import { History, MessageSquare, Send, StickyNote, X } from 'lucide-react';
import { getSupabaseClient } from '../lib/supabase';
import { formatShortDate, formatTimestamp } from '../lib/wbs';
import type {
  ActivityLog,
  ComputedTask,
  ParticipantRef,
  Profile,
  TaskChatMessage,
} from '../types/taskcat';
import { AvatarCircle } from './AvatarChip';

/* 1. Task Notes Popup */
export const TaskNotesPopup: React.FC<{
  task: ComputedTask;
  onSaveNotes: (notes: string) => Promise<void>;
  onClose: () => void;
}> = ({ task, onSaveNotes, onClose }) => {
  const [notes, setNotes] = useState(task.notes || '');
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSaveNotes(notes);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md surface-card rounded-2xl p-6 animate-modal-pop"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between pb-3 border-b border-[var(--border-hairline)]">
          <div className="flex items-center gap-2">
            <StickyNote className="w-4 h-4 text-red-500" />
            <h3 className="text-sm font-bold truncate">
              Notes · {task.computed_wbs} {task.name}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="btn-alive p-1 rounded-lg hover:bg-[var(--bg-elevated)] text-[var(--text-muted)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <textarea
          rows={6}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Write build notes, part links, or inspection checklists..."
          className="w-full mt-4 px-3.5 py-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-sm focus:outline-none focus:border-red-500 resize-none"
        />

        <div className="flex justify-end gap-2 mt-4">
          <button
            type="button"
            onClick={onClose}
            className="btn-alive px-3.5 py-1.5 rounded-xl border border-[var(--border-hairline)] text-xs font-semibold"
          >
            Close
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className="btn-alive px-4 py-1.5 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold"
          >
            {saving ? 'Saving...' : 'Save Notes'}
          </button>
        </div>
      </div>
    </div>
  );
};

/* 2. Real-Time Task Chat Popup */
export const TaskChatPopup: React.FC<{
  task: ComputedTask;
  currentUser: Profile;
  onClose: () => void;
}> = ({ task, currentUser, onClose }) => {
  const [messages, setMessages] = useState<TaskChatMessage[]>([]);
  const [text, setText] = useState('');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const supabase = getSupabaseClient();
    if (!supabase) return;

    let active = true;
    const load = async () => {
      const { data } = await supabase
        .from('task_chat_messages')
        .select('*')
        .eq('task_id', task.id)
        .order('created_at', { ascending: true });
      if (active && data) {
        setMessages(data as TaskChatMessage[]);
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
        },
      )
      .subscribe();

    return () => {
      active = false;
      supabase.removeChannel(channel);
    };
  }, [task.id]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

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

      if (data) {
        setMessages((prev) =>
          prev.some((m) => m.id === (data as TaskChatMessage).id)
            ? prev
            : [...prev, data as TaskChatMessage],
        );
      }

      await supabase.from('activity_logs').insert({
        season_id: task.season_id,
        task_id: task.id,
        user_id: currentUser.id,
        actor_name: currentUser.display_name,
        action_type: 'task_chat',
        summary: `Sent chat message on ${task.computed_wbs} ${task.name}`,
        details: { preview: clean.slice(0, 80) },
      });

      setText('');
    } finally {
      setSending(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg surface-card rounded-2xl flex flex-col h-[75vh] max-h-[600px] animate-modal-pop overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-[var(--border-hairline)]">
          <div className="flex items-center gap-2 min-w-0">
            <MessageSquare className="w-4 h-4 text-red-500 shrink-0" />
            <div className="min-w-0">
              <h3 className="text-sm font-bold truncate">
                {task.computed_wbs} {task.name}
              </h3>
              <p className="text-[11px] text-[var(--text-muted)]">Live Task Discussion</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="btn-alive p-1.5 rounded-lg hover:bg-[var(--bg-elevated)] text-[var(--text-muted)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {loading ? (
            <div className="text-xs text-[var(--text-muted)] text-center py-8">Loading chat...</div>
          ) : messages.length === 0 ? (
            <div className="text-xs text-[var(--text-muted)] text-center py-10">
              No messages yet. Start discussing blockers, specs, or CAD updates here.
            </div>
          ) : (
            messages.map((msg) => {
              const isMine = msg.user_id === currentUser.id;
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
                        : 'bg-[var(--bg-elevated)] border border-[var(--border-hairline)]'
                    }`}
                  >
                    <div className="flex items-center gap-2 mb-0.5 opacity-80 text-[10px]">
                      <span className="font-semibold">{msg.sender_name}</span>
                      <span>·</span>
                      <span className="font-mono-tabular">{formatTimestamp(msg.created_at)}</span>
                    </div>
                    <p className="whitespace-pre-wrap break-words leading-relaxed">{msg.message}</p>
                  </div>
                </div>
              );
            })
          )}
          <div ref={endRef} />
        </div>

        <form
          onSubmit={handleSend}
          className="p-3 border-t border-[var(--border-hairline)] flex items-center gap-2 bg-[var(--bg-elevated)]/40"
        >
          <input
            type="text"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Write a message..."
            className="flex-1 px-3.5 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-sm focus:outline-none focus:border-red-500"
          />
          <button
            type="submit"
            disabled={sending || !text.trim()}
            className="btn-alive p-2.5 rounded-xl bg-red-600 hover:bg-red-500 text-white disabled:opacity-50"
            aria-label="Send message"
          >
            <Send className="w-4 h-4" />
          </button>
        </form>
      </div>
    </div>
  );
};

/* 3. Per-Task Activity Log Popup */
export const TaskActivityPopup: React.FC<{
  task: ComputedTask;
  logs: ActivityLog[];
  onClose: () => void;
}> = ({ task, logs, onClose }) => {
  const filtered = logs.filter((l) => l.task_id === task.id);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg surface-card rounded-2xl p-6 animate-modal-pop max-h-[80vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between pb-3 border-b border-[var(--border-hairline)]">
          <div className="flex items-center gap-2 min-w-0">
            <History className="w-4 h-4 text-red-500 shrink-0" />
            <h3 className="text-sm font-bold truncate">
              Activity · {task.computed_wbs} {task.name}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="btn-alive p-1 rounded-lg hover:bg-[var(--bg-elevated)] text-[var(--text-muted)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="mt-4 overflow-y-auto space-y-2.5 pr-1">
          {filtered.length === 0 ? (
            <p className="text-xs text-[var(--text-muted)] py-8 text-center">
              No recorded activity for this task yet.
            </p>
          ) : (
            filtered.map((item) => (
              <div
                key={item.id}
                className="p-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-xs"
              >
                <div className="flex items-center justify-between gap-2 mb-1">
                  <span className="font-semibold">{item.actor_name}</span>
                  <span className="font-mono-tabular text-[11px] text-[var(--text-muted)]">
                    {formatTimestamp(item.created_at)}
                  </span>
                </div>
                <p className="text-[var(--text-secondary)]">{item.summary}</p>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};

/* 4. Full Member Profile Popup (triggered by clicking avatar circles) */
export const MemberProfilePopup: React.FC<{
  participant: ParticipantRef;
  profileMap: Map<string, Profile>;
  seasonTasks: ComputedTask[];
  onClose: () => void;
}> = ({ participant, profileMap, seasonTasks, onClose }) => {
  const fullProfile = !participant.is_manual ? profileMap.get(participant.id) : undefined;
  const displayName = fullProfile?.display_name || participant.name;
  const managed = seasonTasks.filter((t) =>
    (t.managers || []).some((m) => m.id === participant.id),
  );
  const assigned = seasonTasks.filter((t) =>
    (t.assignees || []).some((a) => a.id === participant.id),
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md surface-card rounded-2xl p-6 animate-modal-pop"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 pb-4 border-b border-[var(--border-hairline)]">
          <div className="flex items-center gap-3.5">
            <AvatarCircle participant={participant} profileMap={profileMap} size="lg" />
            <div>
              <h3 className="text-base font-bold">{displayName}</h3>
              <p className="text-xs text-[var(--text-muted)]">
                {fullProfile?.email || (participant.is_manual ? 'Typed Teammate Name' : 'Team Member')}
              </p>
              <p className="text-[11px] text-[var(--text-secondary)] mt-1 font-mono-tabular">
                Managing {managed.length} · Assigned {assigned.length}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="btn-alive p-1 rounded-lg hover:bg-[var(--bg-elevated)] text-[var(--text-muted)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="pt-4 space-y-3 max-h-64 overflow-y-auto">
          <div>
            <h4 className="text-xs font-semibold text-[var(--text-secondary)] mb-1.5">
              Season Involvement
            </h4>
            {managed.length === 0 && assigned.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]">No tasks in this season.</p>
            ) : (
              <div className="space-y-1.5">
                {[...managed, ...assigned.filter((a) => !managed.some((m) => m.id === a.id))].map(
                  (t) => {
                    const isMgr = managed.some((m) => m.id === t.id);
                    const isAss = assigned.some((a) => a.id === t.id);
                    return (
                      <div
                        key={t.id}
                        className="px-3 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <span className="font-mono-tabular text-[var(--text-muted)] mr-2">
                            {t.computed_wbs}
                          </span>
                          <span className="font-medium truncate">{t.name}</span>
                        </div>
                        <span className="text-[11px] text-[var(--text-muted)] shrink-0 font-mono-tabular">
                          {isMgr && isAss ? 'Mgr & Assignee' : isMgr ? 'Manager' : 'Assignee'} ·{' '}
                          {formatShortDate(t.end_date)}
                        </span>
                      </div>
                    );
                  },
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
