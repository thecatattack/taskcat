import type { ComputedTask, Profile, Task, TaskChatMessage } from '../types/taskcat';

export interface MentionCandidate {
  id: string;
  displayName: string;
  handle: string;
  avatarUrl?: string | null;
  email?: string | null;
  isManual?: boolean;
  isEveryone?: boolean;
}

export interface ChatReadState {
  allReadBefore?: string;
  tasks: Record<string, string>;
}

export function toMentionHandle(name: string): string {
  const cleaned = name
    .trim()
    .replace(/\s+/g, '_')
    .replace(/[^A-Za-z0-9_.-]/g, '')
    .replace(/^_+|_+$/g, '');
  return cleaned || 'member';
}

export function buildMentionCandidates(
  profiles: Profile[],
  tasks: Array<ComputedTask | Task> = [],
): MentionCandidate[] {
  const candidates: MentionCandidate[] = [];
  const seenIds = new Set<string>();
  const usedHandles = new Set<string>(['everyone', 'all']);

  const activeProfiles = [...profiles]
    .filter((p) => !p.is_banned)
    .sort((a, b) => a.display_name.localeCompare(b.display_name));

  for (const p of activeProfiles) {
    seenIds.add(p.id);
    let handle = toMentionHandle(p.display_name);
    if (usedHandles.has(handle.toLowerCase()) && p.email) {
      const emailPrefix = toMentionHandle(p.email.split('@')[0] || '');
      if (emailPrefix && !usedHandles.has(emailPrefix.toLowerCase())) {
        handle = emailPrefix;
      }
    }
    usedHandles.add(handle.toLowerCase());
    candidates.push({
      id: p.id,
      displayName: p.display_name,
      handle,
      avatarUrl: p.avatar_url,
      email: p.email,
      isManual: false,
    });
  }

  // Include manually typed teammates from tasks so anyone on a task can be @tagged
  for (const t of tasks) {
    for (const part of [...(t.managers || []), ...(t.assignees || [])]) {
      if (!part.is_manual || seenIds.has(part.id)) continue;
      seenIds.add(part.id);
      const handle = toMentionHandle(part.name);
      if (usedHandles.has(handle.toLowerCase())) continue;
      usedHandles.add(handle.toLowerCase());
      candidates.push({
        id: part.id,
        displayName: part.name,
        handle,
        avatarUrl: part.avatar_url,
        isManual: true,
      });
    }
  }

  candidates.push({
    id: 'everyone',
    displayName: 'Everyone on team',
    handle: 'everyone',
    isEveryone: true,
  });

  return candidates;
}

export interface ActiveMentionQuery {
  query: string;
  startIndex: number;
  endIndex: number;
}

export function findMentionQuery(text: string, cursorPos: number): ActiveMentionQuery | null {
  const safePos = Math.max(0, Math.min(cursorPos, text.length));
  const beforeCursor = text.slice(0, safePos);
  const match = beforeCursor.match(/(?:^|\s)@([A-Za-z0-9_.-]*)$/);
  if (!match) return null;
  const query = match[1];
  const atIndex = safePos - query.length - 1;
  return {
    query,
    startIndex: atIndex,
    endIndex: safePos,
  };
}

export function filterMentionCandidates(
  candidates: MentionCandidate[],
  query: string,
): MentionCandidate[] {
  const q = query.trim().toLowerCase();
  if (!q) return candidates.slice(0, 8);

  const scored: { item: MentionCandidate; score: number }[] = [];
  for (const item of candidates) {
    const handleLower = item.handle.toLowerCase();
    const nameLower = item.displayName.toLowerCase();
    const compactName = nameLower.replace(/\s+/g, '');
    const emailPrefix = (item.email || '').split('@')[0].toLowerCase();

    if (handleLower.startsWith(q) || nameLower.startsWith(q) || compactName.startsWith(q)) {
      scored.push({ item, score: 0 });
    } else if (
      handleLower.includes(q) ||
      nameLower.includes(q) ||
      compactName.includes(q) ||
      (emailPrefix && emailPrefix.includes(q))
    ) {
      scored.push({ item, score: 1 });
    }
  }

  scored.sort((a, b) => a.score - b.score || a.item.displayName.localeCompare(b.item.displayName));
  return scored.slice(0, 8).map((s) => s.item);
}

export function extractMentionTokens(message: string): string[] {
  const tokens: string[] = [];
  const regex = /(?:^|[\s(])@([A-Za-z0-9_.-]+)/g;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(message)) !== null) {
    const clean = m[1].replace(/[.,!?;:)]+$/, '');
    if (clean) tokens.push(clean);
  }
  return tokens;
}

export function doesMessageMentionUser(message: string, user: Profile): boolean {
  const tokens = extractMentionTokens(message).map((t) => t.toLowerCase());
  const handle = toMentionHandle(user.display_name).toLowerCase();
  const compactName = user.display_name.replace(/\s+/g, '').toLowerCase();
  const emailPrefix = user.email ? user.email.split('@')[0].toLowerCase() : '';
  const firstWord = user.display_name.trim().split(/\s+/)[0]?.toLowerCase() || '';

  for (const tok of tokens) {
    if (tok === 'everyone' || tok === 'all') return true;
    if (tok === handle || (compactName && tok === compactName)) return true;
    if (emailPrefix && tok === emailPrefix) return true;
    if (firstWord.length >= 2 && tok === firstWord) return true;
  }

  // Also support manually typed "@First Last" with spaces
  const fullNameLower = user.display_name.trim().toLowerCase();
  if (fullNameLower.includes(' ')) {
    const escaped = fullNameLower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const spacedRegex = new RegExp(`(?:^|[\\s(])@${escaped}(?=$|[\\s.,!?;:)])`, 'i');
    if (spacedRegex.test(message)) return true;
  }

  return false;
}

export interface MessageSegment {
  type: 'text' | 'mention';
  value: string;
  token?: string;
  candidate?: MentionCandidate;
}

export function parseMessageSegments(
  message: string,
  candidates: MentionCandidate[],
): MessageSegment[] {
  const segments: MessageSegment[] = [];
  const regex = /(^|[\s(])(@[A-Za-z0-9_.-]+)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  const findCandidate = (token: string): MentionCandidate | undefined => {
    const lower = token.toLowerCase();
    return candidates.find((c) => {
      if (c.handle.toLowerCase() === lower) return true;
      const compact = c.displayName.replace(/\s+/g, '').toLowerCase();
      if (compact === lower) return true;
      if (c.email && c.email.split('@')[0].toLowerCase() === lower) return true;
      const firstWord = c.displayName.trim().split(/\s+/)[0]?.toLowerCase();
      return Boolean(firstWord && firstWord.length >= 2 && firstWord === lower);
    });
  };

  while ((match = regex.exec(message)) !== null) {
    const prefix = match[1];
    const fullAt = match[2];
    const tokenStart = match.index + prefix.length;

    // Trim trailing punctuation like "." or "," or "!" from @token
    const rawBody = fullAt.slice(1);
    const cleanBody = rawBody.replace(/[.,!?;:)]+$/, '');
    const trailingPunct = rawBody.slice(cleanBody.length);

    if (!cleanBody) continue;

    if (tokenStart > lastIndex) {
      segments.push({ type: 'text', value: message.slice(lastIndex, tokenStart) });
    }

    const candidate = findCandidate(cleanBody);
    segments.push({
      type: 'mention',
      value: `@${cleanBody}`,
      token: cleanBody,
      candidate,
    });

    if (trailingPunct) {
      segments.push({ type: 'text', value: trailingPunct });
    }

    lastIndex = match.index + prefix.length + fullAt.length;
  }

  if (lastIndex < message.length) {
    segments.push({ type: 'text', value: message.slice(lastIndex) });
  }

  return segments.length > 0 ? segments : [{ type: 'text', value: message }];
}

/* Per-user Inbox Read State (localStorage + live event sync) */
export const CHAT_READ_EVENT = 'taskcat:chat-read-updated';

function readStorageKey(userId: string): string {
  return `taskcat_chat_reads_${userId}`;
}

export function getChatReadState(userId: string): ChatReadState {
  try {
    const raw = localStorage.getItem(readStorageKey(userId));
    if (!raw) return { tasks: {} };
    const parsed = JSON.parse(raw) as ChatReadState;
    return {
      allReadBefore: parsed.allReadBefore,
      tasks: parsed.tasks && typeof parsed.tasks === 'object' ? parsed.tasks : {},
    };
  } catch {
    return { tasks: {} };
  }
}

export function markTaskChatRead(userId: string, taskId: string, timestampIso?: string) {
  const iso = timestampIso || new Date().toISOString();
  const state = getChatReadState(userId);
  const existing = state.tasks[taskId];
  if (!existing || iso > existing) {
    state.tasks[taskId] = iso;
    localStorage.setItem(readStorageKey(userId), JSON.stringify(state));
    window.dispatchEvent(new CustomEvent(CHAT_READ_EVENT));
  }
}

export function markAllChatsRead(userId: string, timestampIso?: string) {
  const iso = timestampIso || new Date().toISOString();
  const state = getChatReadState(userId);
  if (!state.allReadBefore || iso > state.allReadBefore) {
    state.allReadBefore = iso;
    localStorage.setItem(readStorageKey(userId), JSON.stringify(state));
    window.dispatchEvent(new CustomEvent(CHAT_READ_EVENT));
  }
}

export function getTaskReadCutoff(readState: ChatReadState, taskId: string): string {
  const a = readState.allReadBefore || '';
  const b = readState.tasks[taskId] || '';
  return a > b ? a : b;
}

export function isMessageAfterCutoff(msg: TaskChatMessage, cutoff: string): boolean {
  if (!cutoff) return true;
  return msg.created_at > cutoff;
}
