import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  AtSign,
  CheckCheck,
  ExternalLink,
  Inbox,
  Layers,
  MessageSquare,
  Search,
  Users,
} from 'lucide-react';
import {
  CHAT_READ_EVENT,
  doesMessageMentionUser,
  getChatReadState,
  getTaskReadCutoff,
  isMessageAfterCutoff,
  markAllChatsRead,
  markTaskChatRead,
  type ChatReadState,
} from '../lib/mentions';
import {
  getMatchingTaskSubteams,
  getTaskSubteams,
  isTaskAssignedToFullTeam,
} from '../lib/subteams';
import { getSupabaseClient } from '../lib/supabase';
import { formatTimestamp } from '../lib/wbs';
import type {
  ComputedTask,
  ParticipantRef,
  Profile,
  Season,
  Task,
  TaskChatMessage,
} from '../types/taskcat';
import { AvatarCircle } from './AvatarChip';
import { TaskChatThread } from './TaskChatThread';
import { MemberProfilePopup } from './TaskPopups';

type InboxFilter = 'all' | 'mentions' | 'subteams' | 'my_tasks' | 'unread';

interface ThreadSummary {
  taskId: string;
  task: Task;
  seasonName: string;
  messages: TaskChatMessage[];
  latestMessage: TaskChatMessage;
  latestMentionMessage: TaskChatMessage | null;
  unreadCount: number;
  unreadMentionCount: number;
  isMyTask: boolean;
  hasMentionForMe: boolean;
  isFullTeam: boolean;
  matchingSubteams: string[];
  allSubteams: string[];
}

interface InboxViewProps {
  currentUser: Profile;
  userSubteams?: string[];
  profiles: Profile[];
  seasons: Season[];
  initialTaskId?: string | null;
  onOpenSeasonTasks: (seasonId: string) => void;
  onBackSeasons: () => void;
}

export const InboxView: React.FC<InboxViewProps> = ({
  currentUser,
  userSubteams = [],
  profiles,
  seasons,
  initialTaskId = null,
  onOpenSeasonTasks,
  onBackSeasons,
}) => {
  const [messages, setMessages] = useState<TaskChatMessage[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [freshSeasons, setFreshSeasons] = useState<Season[]>(seasons);
  const [loading, setLoading] = useState(true);

  const [filter, setFilter] = useState<InboxFilter>('all');
  const [seasonFilter, setSeasonFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(initialTaskId);
  const [readState, setReadState] = useState<ChatReadState>(() =>
    getChatReadState(currentUser.id),
  );
  const [selectedParticipant, setSelectedParticipant] = useState<ParticipantRef | null>(null);

  const loadInboxData = useCallback(async () => {
    const supabase = getSupabaseClient();
    if (!supabase) return;

    const [msgRes, taskRes, seasonRes] = await Promise.all([
      supabase
        .from('task_chat_messages')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(600),
      supabase.from('tasks').select('*'),
      supabase.from('seasons').select('*').order('created_at', { ascending: false }),
    ]);

    if (msgRes.data) setMessages(msgRes.data as TaskChatMessage[]);
    if (taskRes.data) setTasks(taskRes.data as Task[]);
    if (seasonRes.data) setFreshSeasons(seasonRes.data as Season[]);
    setLoading(false);
  }, []);

  useEffect(() => {
    loadInboxData();

    const supabase = getSupabaseClient();
    if (!supabase) return;

    const channel = supabase
      .channel('inbox-chat-stream')
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'task_chat_messages' },
        (payload) => {
          const incoming = payload.new as TaskChatMessage;
          setMessages((prev) =>
            prev.some((m) => m.id === incoming.id) ? prev : [incoming, ...prev],
          );
        },
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [loadInboxData]);

  useEffect(() => {
    const syncRead = () => setReadState(getChatReadState(currentUser.id));
    syncRead();
    window.addEventListener(CHAT_READ_EVENT, syncRead);
    return () => window.removeEventListener(CHAT_READ_EVENT, syncRead);
  }, [currentUser.id]);

  const seasonNameMap = useMemo(() => {
    const map = new Map<string, string>();
    freshSeasons.forEach((s) => map.set(s.id, s.name));
    return map;
  }, [freshSeasons]);

  const profileMap = useMemo(() => new Map(profiles.map((p) => [p.id, p])), [profiles]);

  const taskMap = useMemo(() => {
    const map = new Map<string, Task>();
    tasks.forEach((t) => map.set(t.id, t));
    return map;
  }, [tasks]);

  const threads: ThreadSummary[] = useMemo(() => {
    const grouped = new Map<string, TaskChatMessage[]>();
    for (const m of messages) {
      const arr = grouped.get(m.task_id) || [];
      arr.push(m);
      grouped.set(m.task_id, arr);
    }

    const list: ThreadSummary[] = [];
    for (const [taskId, msgs] of grouped.entries()) {
      const task = taskMap.get(taskId);
      if (!task) continue;

      const sortedDesc = [...msgs].sort((a, b) => b.created_at.localeCompare(a.created_at));
      const latestMessage = sortedDesc[0];
      const cutoff = getTaskReadCutoff(readState, taskId);

      const isAssignedOrMgr =
        (task.managers || []).some((m) => m.id === currentUser.id) ||
        (task.assignees || []).some((a) => a.id === currentUser.id);
      const isFullTeam = isTaskAssignedToFullTeam(task);
      const matchingSubteams = getMatchingTaskSubteams(task, userSubteams);
      const allSubteams = getTaskSubteams(task);
      const hasParticipated = sortedDesc.some((m) => m.user_id === currentUser.id);
      const isMyTask =
        isAssignedOrMgr || hasParticipated || isFullTeam || matchingSubteams.length > 0;

      let latestMentionMessage: TaskChatMessage | null = null;
      let unreadCount = 0;
      let unreadMentionCount = 0;
      let hasMentionForMe = false;

      for (const m of sortedDesc) {
        const isMine = m.user_id === currentUser.id;
        const mentionsMe = !isMine && doesMessageMentionUser(m.message, currentUser);
        if (mentionsMe) {
          hasMentionForMe = true;
          if (!latestMentionMessage) latestMentionMessage = m;
        }

        if (!isMine && isMessageAfterCutoff(m, cutoff)) {
          if (mentionsMe) {
            unreadMentionCount += 1;
            unreadCount += 1;
          } else if (isMyTask) {
            unreadCount += 1;
          }
        }
      }

      list.push({
        taskId,
        task,
        seasonName: seasonNameMap.get(task.season_id) || 'Season',
        messages: sortedDesc,
        latestMessage,
        latestMentionMessage,
        unreadCount,
        unreadMentionCount,
        isMyTask,
        hasMentionForMe,
        isFullTeam,
        matchingSubteams,
        allSubteams,
      });
    }

    list.sort((a, b) => b.latestMessage.created_at.localeCompare(a.latestMessage.created_at));
    return list;
  }, [messages, taskMap, seasonNameMap, readState, currentUser, userSubteams]);

  const filteredThreads = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return threads.filter((th) => {
      if (seasonFilter !== 'all' && th.task.season_id !== seasonFilter) return false;
      if (filter === 'mentions' && !th.hasMentionForMe) return false;
      if (filter === 'subteams' && th.matchingSubteams.length === 0) return false;
      if (filter === 'my_tasks' && !th.isMyTask) return false;
      if (filter === 'unread' && th.unreadCount === 0) return false;
      if (q) {
        const taskMatch =
          th.task.name.toLowerCase().includes(q) ||
          th.seasonName.toLowerCase().includes(q) ||
          (th.isFullTeam && 'full team'.includes(q)) ||
          th.allSubteams.some((s) => s.toLowerCase().includes(q));
        const msgMatch = th.messages.some(
          (m) =>
            m.message.toLowerCase().includes(q) ||
            m.sender_name.toLowerCase().includes(q),
        );
        if (!taskMatch && !msgMatch) return false;
      }
      return true;
    });
  }, [threads, seasonFilter, filter, searchQuery]);

  // Auto-select first thread on desktop when available
  useEffect(() => {
    if (selectedTaskId && threads.some((t) => t.taskId === selectedTaskId)) return;
    if (!selectedTaskId && filteredThreads.length > 0 && window.innerWidth >= 1024) {
      setSelectedTaskId(filteredThreads[0].taskId);
    }
  }, [filteredThreads, threads, selectedTaskId]);

  const activeThread = useMemo(
    () => threads.find((t) => t.taskId === selectedTaskId) || null,
    [threads, selectedTaskId],
  );

  const totalUnread = useMemo(
    () => threads.reduce((sum, t) => sum + t.unreadCount, 0),
    [threads],
  );
  const totalUnreadMentions = useMemo(
    () => threads.reduce((sum, t) => sum + t.unreadMentionCount, 0),
    [threads],
  );

  const handleSelectThread = (thread: ThreadSummary) => {
    setSelectedTaskId(thread.taskId);
    markTaskChatRead(currentUser.id, thread.taskId, thread.latestMessage.created_at);
  };

  const handleMarkAllRead = () => {
    const newest = messages[0]?.created_at || new Date().toISOString();
    markAllChatsRead(currentUser.id, newest);
  };

  const activeSeasonTasks = useMemo(() => {
    if (!activeThread) return [];
    return tasks.filter((t) => t.season_id === activeThread.task.season_id);
  }, [tasks, activeThread]);

  const computedTasksForPopup: ComputedTask[] = useMemo(
    () =>
      activeSeasonTasks.map((t) => ({
        ...t,
        computed_wbs: '',
        depth: 0,
        has_children: false,
      })),
    [activeSeasonTasks],
  );

  return (
    <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-6 space-y-5">
      {/* Header Bar */}
      <div className="surface-card rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-3.5">
          <div className="w-10 h-10 rounded-xl bg-red-600/15 border border-red-600/30 text-red-500 flex items-center justify-center shrink-0">
            <Inbox className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight">Task Chat Inbox</h1>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5 font-mono-tabular">
              {threads.length} active {threads.length === 1 ? 'thread' : 'threads'} ·{' '}
              {totalUnread} unread · {totalUnreadMentions} @mentions
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search chats, @tags, tasks..."
              className="pl-8 pr-3 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-xs focus:outline-none focus:border-red-500 w-52 sm:w-60"
            />
          </div>

          <select
            value={seasonFilter}
            onChange={(e) => setSeasonFilter(e.target.value)}
            className="px-3 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-xs font-medium focus:outline-none focus:border-red-500"
          >
            <option value="all">All Seasons</option>
            {freshSeasons.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={handleMarkAllRead}
            disabled={totalUnread === 0}
            className="btn-alive px-3.5 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] hover:border-red-500 text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-45 whitespace-nowrap"
          >
            <CheckCheck className="w-3.5 h-3.5 text-red-500" />
            Mark all read
          </button>
        </div>
      </div>

      {/* Segmented Filter Tabs */}
      <div className="flex flex-wrap items-center gap-1.5 p-1.5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] w-fit">
        {(
          [
            { id: 'all', label: 'All Chats', count: threads.length },
            { id: 'mentions', label: 'Mentions (@You)', count: totalUnreadMentions },
            {
              id: 'subteams',
              label: 'My Sub-Teams',
              count: threads.filter((t) => t.matchingSubteams.length > 0).length,
            },
            { id: 'my_tasks', label: 'My Tasks', count: threads.filter((t) => t.isMyTask).length },
            { id: 'unread', label: 'Unread', count: threads.filter((t) => t.unreadCount > 0).length },
          ] as { id: InboxFilter; label: string; count: number }[]
        ).map((tab) => {
          const active = filter === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`btn-alive px-3.5 py-1.5 rounded-xl text-xs font-semibold inline-flex items-center gap-2 whitespace-nowrap ${
                active
                  ? 'bg-red-600 text-white shadow-sm'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'
              }`}
            >
              <span>{tab.label}</span>
              <span
                className={`font-mono-tabular text-[11px] ${
                  active ? 'text-white/90' : 'text-[var(--text-muted)]'
                }`}
              >
                {tab.count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Two-Pane Inbox Workspace */}
      {loading ? (
        <div className="surface-card rounded-2xl h-[540px] animate-pulse" />
      ) : threads.length === 0 ? (
        <div className="surface-card rounded-2xl p-12 text-center space-y-3">
          <MessageSquare className="w-8 h-8 text-[var(--text-muted)] mx-auto" />
          <h2 className="text-base font-bold">No task chat messages yet</h2>
          <p className="text-xs text-[var(--text-secondary)] max-w-md mx-auto">
            Open any task in a season’s Task Chart and start a discussion or tag a teammate with{' '}
            <span className="font-semibold text-red-500">@username</span>. Everything will appear here.
          </p>
          <button
            type="button"
            onClick={onBackSeasons}
            className="btn-alive px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold"
          >
            Go to Seasons
          </button>
        </div>
      ) : (
        <div className="surface-card rounded-2xl overflow-hidden grid grid-cols-1 lg:grid-cols-12 h-[calc(100vh-300px)] min-h-[500px] max-h-[760px]">
          {/* Left Pane: Thread List */}
          <div
            className={`lg:col-span-5 xl:col-span-4 border-b lg:border-b-0 lg:border-r border-[var(--border-hairline)] flex flex-col min-h-0 ${
              activeThread ? 'hidden lg:flex' : 'flex'
            }`}
          >
            <div className="px-4 py-3 border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)]/60 flex items-center justify-between text-xs font-semibold text-[var(--text-secondary)]">
              <span>Conversations</span>
              <span className="font-mono-tabular text-[11px] text-[var(--text-muted)]">
                {filteredThreads.length} shown
              </span>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-[var(--border-hairline)]">
              {filteredThreads.length === 0 ? (
                <div className="p-8 text-center text-xs text-[var(--text-muted)]">
                  No chat threads match the current filter.
                </div>
              ) : (
                filteredThreads.map((th) => {
                  const isSelected = th.taskId === selectedTaskId;
                  const previewMsg =
                    filter === 'mentions' && th.latestMentionMessage
                      ? th.latestMentionMessage
                      : th.latestMessage;

                  return (
                    <button
                      key={th.taskId}
                      type="button"
                      onClick={() => handleSelectThread(th)}
                      className={`w-full text-left px-4 py-3.5 transition-colors flex items-start gap-3 ${
                        isSelected
                          ? 'bg-red-600/10'
                          : 'hover:bg-[var(--bg-elevated)]/55'
                      }`}
                    >
                      <AvatarCircle
                        participant={{
                          id: previewMsg.user_id || previewMsg.sender_name,
                          name: previewMsg.sender_name,
                          avatar_url: previewMsg.sender_avatar,
                          is_manual: !previewMsg.user_id,
                        }}
                        size="sm"
                      />

                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`text-xs truncate ${
                              th.unreadCount > 0 ? 'font-bold text-[var(--text-primary)]' : 'font-semibold'
                            }`}
                          >
                            {th.task.name}
                          </span>
                          <span className="text-[10px] font-mono-tabular text-[var(--text-muted)] shrink-0">
                            {formatTimestamp(previewMsg.created_at)}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--text-muted)] mt-0.5">
                          <span className="truncate">{th.seasonName}</span>
                          {th.isFullTeam && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-[var(--text-primary)] font-semibold inline-flex items-center gap-0.5 shrink-0">
                                <Users className="w-3 h-3 text-red-500" />
                                Full Team
                              </span>
                            </>
                          )}
                          {th.matchingSubteams.length > 0 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-red-500 font-semibold inline-flex items-center gap-0.5 shrink-0">
                                <Layers className="w-3 h-3" />
                                {th.matchingSubteams.join(', ')}
                              </span>
                            </>
                          )}
                          {th.hasMentionForMe && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-red-500 font-semibold inline-flex items-center gap-0.5 shrink-0">
                                <AtSign className="w-3 h-3" />
                                Tagged you
                              </span>
                            </>
                          )}
                        </div>

                        <div className="flex items-center justify-between gap-2 mt-1">
                          <p
                            className={`text-xs truncate ${
                              th.unreadCount > 0
                                ? 'text-[var(--text-primary)] font-medium'
                                : 'text-[var(--text-secondary)]'
                            }`}
                          >
                            <span className="font-semibold">{previewMsg.sender_name}:</span>{' '}
                            {previewMsg.message}
                          </p>
                          {th.unreadCount > 0 && (
                            <span className="shrink-0 px-1.5 py-0.5 rounded-md bg-red-600 text-white text-[10px] font-mono-tabular font-bold leading-none">
                              {th.unreadCount}
                            </span>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Right Pane: Active Chat Thread */}
          <div
            className={`lg:col-span-7 xl:col-span-8 flex flex-col min-h-0 ${
              activeThread ? 'flex' : 'hidden lg:flex'
            }`}
          >
            {activeThread ? (
              <>
                <div className="px-5 py-3.5 border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)]/60 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <button
                      type="button"
                      onClick={() => setSelectedTaskId(null)}
                      className="lg:hidden btn-alive p-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-[var(--text-secondary)]"
                      aria-label="Back to conversations"
                    >
                      <ArrowLeft className="w-4 h-4" />
                    </button>
                    <div className="min-w-0">
                      <h2 className="text-sm font-bold truncate">{activeThread.task.name}</h2>
                      <div className="text-[11px] text-[var(--text-muted)] flex flex-wrap items-center gap-1.5">
                        <span className="truncate">{activeThread.seasonName}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono-tabular">
                          {activeThread.task.status === 'done'
                            ? 'Done'
                            : activeThread.task.status === 'in_progress'
                            ? `In Progress (${activeThread.task.progress_percent}%)`
                            : 'Not Started'}
                        </span>
                        {activeThread.isFullTeam && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="inline-flex items-center gap-1 text-[var(--text-primary)] font-semibold">
                              <Users className="w-3 h-3 text-red-500" />
                              Full Team
                            </span>
                          </>
                        )}
                        {activeThread.allSubteams.length > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="inline-flex items-center gap-1 text-[var(--text-secondary)] font-medium">
                              <Layers className="w-3 h-3 text-red-500" />
                              {activeThread.allSubteams.join(', ')}
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => onOpenSeasonTasks(activeThread.task.season_id)}
                    className="btn-alive px-3 py-1.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] hover:border-red-500 text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap"
                  >
                    <span>Open Season</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </button>
                </div>

                <TaskChatThread
                  key={activeThread.taskId}
                  task={activeThread.task}
                  currentUser={currentUser}
                  profiles={profiles}
                  allSeasonTasks={activeSeasonTasks}
                  onSelectCandidateProfile={(cand) =>
                    setSelectedParticipant({
                      id: cand.id,
                      name: cand.displayName,
                      avatar_url: cand.avatarUrl,
                      is_manual: Boolean(cand.isManual),
                    })
                  }
                  onMessageSent={(created) => {
                    setMessages((prev) =>
                      prev.some((m) => m.id === created.id) ? prev : [created, ...prev],
                    );
                  }}
                />
              </>
            ) : (
              <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-xs text-[var(--text-muted)]">
                <MessageSquare className="w-8 h-8 mb-2 opacity-50" />
                <p>Select a task conversation on the left to read messages and reply.</p>
              </div>
            )}
          </div>
        </div>
      )}

      {selectedParticipant && (
        <MemberProfilePopup
          participant={selectedParticipant}
          profileMap={profileMap}
          seasonTasks={computedTasksForPopup}
          onClose={() => setSelectedParticipant(null)}
        />
      )}
    </div>
  );
};
