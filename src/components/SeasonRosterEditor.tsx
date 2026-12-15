import React, { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  Crown,
  Download,
  FileUp,
  Plus,
  Search,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  TEAM_LEAD_ROLES,
  buildExportRosterPayload,
  formatFirstLastInitial,
  isLeadsSubteamName,
  isTeamLeadershipRole,
  makeRosterMemberId,
  mergeSeasonMembers,
  normalizeSeasonMembers,
  parseImportedRoster,
  parseSeasonRoster,
} from '../lib/roster';
import { normalizeSubteamList } from '../lib/subteams';
import type { Season, SeasonMember } from '../types/taskcat';
import { AvatarCircle } from './AvatarChip';
import { CustomSelect } from './CustomSelect';

interface SeasonRosterEditorProps {
  members: SeasonMember[];
  onChange: (next: SeasonMember[]) => void;
  subteamOptions: string[];
  existingSeasons?: Season[];
  seasonNameForExport?: string;
  readOnly?: boolean;
}

export const SeasonRosterEditor: React.FC<SeasonRosterEditorProps> = ({
  members,
  onChange,
  subteamOptions,
  existingSeasons = [],
  seasonNameForExport = 'Season',
  readOnly = false,
}) => {
  const [newFirstName, setNewFirstName] = useState('');
  const [newLastInitial, setNewLastInitial] = useState('');
  const [newSubteams, setNewSubteams] = useState<string[]>([]);
  const [editingNames, setEditingNames] = useState<Record<string, string>>({});
  const [search, setSearch] = useState('');
  const [subteamFilter, setSubteamFilter] = useState<string>('__all__');
  const [roleFilter, setRoleFilter] = useState<string>('__all__');
  const [showImportPanel, setShowImportPanel] = useState(false);
  const [importText, setImportText] = useState('');
  const [importMode, setImportMode] = useState<'merge' | 'replace'>('merge');
  const [selectedSourceSeasonId, setSelectedSourceSeasonId] = useState('');
  const [statusMessage, setStatusMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [copiedExport, setCopiedExport] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const allSubteamChoices = useMemo(() => {
    const memberSubteams = members.flatMap((m) => [
      ...(m.subteams || []),
      ...(m.lead_for || []).filter((lf) => !isTeamLeadershipRole(lf)),
    ]);
    return normalizeSubteamList([...subteamOptions, ...memberSubteams]).filter(
      (st) => !isTeamLeadershipRole(st),
    );
  }, [subteamOptions, members]);

  const leadAssignableSubteams = useMemo(
    () =>
      allSubteamChoices.filter(
        (st) => !isLeadsSubteamName(st) && !isTeamLeadershipRole(st),
      ),
    [allSubteamChoices],
  );

  const allLeadSlots = useMemo(
    () => [...TEAM_LEAD_ROLES, ...leadAssignableSubteams],
    [leadAssignableSubteams],
  );

  const leadMemberIdBySubteam = useMemo(() => {
    const map = new Map<string, string>();
    for (const m of members) {
      for (const st of m.lead_for || []) {
        map.set(st.toLowerCase(), m.id);
      }
    }
    return map;
  }, [members]);

  const missingLeadSubteams = useMemo(
    () =>
      allLeadSlots.filter(
        (st) => !leadMemberIdBySubteam.has(st.toLowerCase()),
      ),
    [allLeadSlots, leadMemberIdBySubteam],
  );

  const seasonsWithRosters = useMemo(() => {
    return existingSeasons
      .map((s) => ({ season: s, roster: parseSeasonRoster(s) }))
      .filter((item) => item.roster.length > 0);
  }, [existingSeasons]);

  const filteredMembers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return members.filter((m) => {
      const matchesName =
        !q ||
        m.name.toLowerCase().includes(q) ||
        m.subteams.some((st) => st.toLowerCase().includes(q)) ||
        (m.lead_for || []).some((lf) => lf.toLowerCase().includes(q));
      const matchesSubteam =
        subteamFilter === '__all__'
          ? true
          : subteamFilter === '__none__'
          ? m.subteams.length === 0
          : m.subteams.some((st) => st.toLowerCase() === subteamFilter.toLowerCase());
      const leadRoles = m.lead_for || [];
      const matchesRole =
        roleFilter === '__all__'
          ? true
          : roleFilter === '__any_lead__'
          ? leadRoles.length > 0
          : roleFilter === '__non_lead__'
          ? leadRoles.length === 0
          : leadRoles.some((lf) => lf.toLowerCase() === roleFilter.toLowerCase());
      return matchesName && matchesSubteam && matchesRole;
    });
  }, [members, search, subteamFilter, roleFilter]);

  const hasActiveFilters =
    search.trim().length > 0 || subteamFilter !== '__all__' || roleFilter !== '__all__';

  const addMember = () => {
    setErrorMessage('');
    setStatusMessage('');

    const rawFirst = newFirstName.trim();
    const rawInitial = newLastInitial.trim().replace(/\.$/, '');
    const candidate = rawInitial
      ? `${rawFirst} ${rawInitial}.`
      : rawFirst;

    const formatted = formatFirstLastInitial(candidate, {
      allowFullLastNameConversion: false,
    });

    if (!formatted) {
      setErrorMessage(
        'Enter both a first name and a single last initial so the name is formatted as "First L." (e.g. Evan M.).',
      );
      return;
    }

    if (members.some((m) => m.name.toLowerCase() === formatted.toLowerCase())) {
      setErrorMessage(`"${formatted}" is already on this season's team list.`);
      return;
    }

    const idSet = new Set(members.map((m) => m.id));
    const nextMember: SeasonMember = {
      id: makeRosterMemberId(formatted, idSet),
      name: formatted,
      subteams: normalizeSubteamList(newSubteams),
      lead_for: [],
      avatar_url: null,
      profile_id: null,
    };

    onChange(normalizeSeasonMembers([...members, nextMember]));
    setNewFirstName('');
    setNewLastInitial('');
    setNewSubteams([]);
  };

  const toggleNewMemberSubteam = (st: string) => {
    setNewSubteams((prev) =>
      prev.includes(st) ? prev.filter((item) => item !== st) : [...prev, st],
    );
  };

  const toggleMemberSubteam = (memberId: string, st: string) => {
    setErrorMessage('');
    onChange(
      normalizeSeasonMembers(
        members.map((m) => {
          if (m.id !== memberId) return m;
          const hasLeadsLock =
            isLeadsSubteamName(st) && (m.lead_for?.length || 0) > 0;
          if (hasLeadsLock) return m;

          const exists = m.subteams.some(
            (s) => s.toLowerCase() === st.toLowerCase(),
          );
          if (exists) {
            const isLeadOfThis = (m.lead_for || []).some(
              (lf) => lf.toLowerCase() === st.toLowerCase(),
            );
            if (isLeadOfThis) {
              setErrorMessage(
                `${m.name} is currently the ${st} lead. Reassign the ${st} lead before removing them from ${st}.`,
              );
              return m;
            }
          }

          const nextSubteams = exists
            ? m.subteams.filter((s) => s.toLowerCase() !== st.toLowerCase())
            : normalizeSubteamList([...m.subteams, st]);
          return { ...m, subteams: nextSubteams };
        }),
      ),
    );
  };

  const assignSubteamLead = (subteam: string, nextMemberId: string) => {
    setErrorMessage('');
    setStatusMessage('');

    const subKey = subteam.toLowerCase();
    const isLeadershipRole = isTeamLeadershipRole(subteam);
    const updated = members.map((m) => {
      const prevLeadFor = m.lead_for || [];
      const hadThisLead = prevLeadFor.some((lf) => lf.toLowerCase() === subKey);
      let nextLeadFor = prevLeadFor.filter((lf) => lf.toLowerCase() !== subKey);
      let nextSubteams = [...(m.subteams || [])];

      if (m.id === nextMemberId) {
        nextLeadFor = normalizeSubteamList([...nextLeadFor, subteam]);
        nextSubteams = normalizeSubteamList([
          ...nextSubteams,
          ...(isLeadershipRole ? [] : [subteam]),
          'Leads',
        ]);
      } else if (hadThisLead && nextLeadFor.length === 0) {
        // Removed their only lead role -> remove auto-assigned "Leads"
        nextSubteams = nextSubteams.filter((st) => !isLeadsSubteamName(st));
      }

      return {
        ...m,
        lead_for: nextLeadFor,
        subteams: nextSubteams,
      };
    });

    onChange(normalizeSeasonMembers(updated));
  };

  const commitMemberRename = (member: SeasonMember) => {
    const draft = editingNames[member.id];
    if (draft === undefined) return;

    const clearDraft = () => {
      setEditingNames((prev) => {
        const copy = { ...prev };
        delete copy[member.id];
        return copy;
      });
    };

    const formatted = formatFirstLastInitial(draft, {
      allowFullLastNameConversion: false,
    });

    if (!formatted) {
      setErrorMessage(
        `Name must follow "First L." format exactly (e.g. "Evan M."). Reverted "${draft.trim() || member.name}".`,
      );
      clearDraft();
      return;
    }

    if (
      members.some(
        (m) => m.id !== member.id && m.name.toLowerCase() === formatted.toLowerCase(),
      )
    ) {
      setErrorMessage(`"${formatted}" is already on this season's team list.`);
      clearDraft();
      return;
    }

    setErrorMessage('');
    clearDraft();
    if (formatted !== member.name) {
      onChange(
        normalizeSeasonMembers(
          members.map((m) =>
            m.id === member.id ? { ...m, name: formatted } : m,
          ),
        ),
      );
    }
  };

  const removeMember = (memberId: string) => {
    setErrorMessage('');
    setEditingNames((prev) => {
      const copy = { ...prev };
      delete copy[memberId];
      return copy;
    });
    onChange(members.filter((m) => m.id !== memberId));
  };

  const handleCopyFromSeason = () => {
    setErrorMessage('');
    const chosen = seasonsWithRosters.find(
      (item) => item.season.id === selectedSourceSeasonId,
    );
    if (!chosen) return;
    const next =
      importMode === 'replace'
        ? chosen.roster
        : mergeSeasonMembers(members, chosen.roster);
    onChange(next);
    setStatusMessage(
      `Imported ${chosen.roster.length} team ${
        chosen.roster.length === 1 ? 'member' : 'members'
      } from "${chosen.season.name}".`,
    );
    setShowImportPanel(false);
  };

  const handleApplyImportText = () => {
    setErrorMessage('');
    const { members: parsed, skippedCount } = parseImportedRoster(importText);
    if (parsed.length === 0) {
      setErrorMessage(
        'No valid "First L." names found. Make sure each entry includes a first name and last initial (e.g. "Evan M.").',
      );
      return;
    }
    const next =
      importMode === 'replace' ? parsed : mergeSeasonMembers(members, parsed);
    onChange(next);
    setImportText('');
    setShowImportPanel(false);
    setStatusMessage(
      `Imported ${parsed.length} team ${parsed.length === 1 ? 'member' : 'members'}.${
        skippedCount > 0
          ? ` Skipped ${skippedCount} ${
              skippedCount === 1 ? 'entry' : 'entries'
            } missing a last initial.`
          : ''
      }`,
    );
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMessage('');
    const reader = new FileReader();
    reader.onload = () => {
      const content = typeof reader.result === 'string' ? reader.result : '';
      const { members: parsed, skippedCount } = parseImportedRoster(content);
      if (parsed.length === 0) {
        setErrorMessage(
          'Could not find any valid "First L." team member names in that file.',
        );
        return;
      }
      const next =
        importMode === 'replace' ? parsed : mergeSeasonMembers(members, parsed);
      onChange(next);
      setShowImportPanel(false);
      setStatusMessage(
        `Imported ${parsed.length} team ${parsed.length === 1 ? 'member' : 'members'} from ${file.name}.${
          skippedCount > 0 ? ` Skipped ${skippedCount} invalid entries.` : ''
        }`,
      );
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleCopyExport = async () => {
    setErrorMessage('');
    const payload = buildExportRosterPayload(seasonNameForExport, members);
    try {
      await navigator.clipboard.writeText(payload);
      setCopiedExport(true);
      setStatusMessage(
        'Team member list copied to clipboard — paste it into any new or existing season.',
      );
      window.setTimeout(() => setCopiedExport(false), 2000);
    } catch {
      setImportText(payload);
      setShowImportPanel(true);
      setStatusMessage('Clipboard blocked — export payload is shown below to copy.');
    }
  };

  const handleDownloadExport = () => {
    setErrorMessage('');
    const payload = buildExportRosterPayload(seasonNameForExport, members);
    const blob = new Blob([payload], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const slug =
      seasonNameForExport
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'season';
    const link = document.createElement('a');
    link.href = url;
    link.download = `taskcat-team-${slug}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    setStatusMessage('Downloaded team member list file.');
  };

  const previewFormattedName = useMemo(() => {
    const f = newFirstName.trim();
    const l = newLastInitial.trim().replace(/\.$/, '');
    if (!f || !l) return null;
    return formatFirstLastInitial(`${f} ${l}.`, {
      allowFullLastNameConversion: false,
    });
  }, [newFirstName, newLastInitial]);

  return (
    <div className="space-y-3.5">
      {/* Toolbar Actions */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Users className="w-4 h-4 text-red-500 shrink-0" />
          <span className="text-xs font-bold text-[var(--text-primary)]">
            Season Team Roster
          </span>
          <span className="text-[11px] font-mono-tabular text-[var(--text-muted)]">
            ({members.length})
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {!readOnly && (
            <button
              type="button"
              onClick={() => setShowImportPanel((v) => !v)}
              className={`btn-alive px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1 ${
                showImportPanel
                  ? 'bg-red-600/15 border-red-500 text-red-500'
                  : 'bg-[var(--bg-elevated)] border-[var(--border-hairline)] hover:border-red-500'
              }`}
            >
              <FileUp className="w-3.5 h-3.5" />
              Import
            </button>
          )}

          {members.length > 0 && (
            <>
              <button
                type="button"
                onClick={handleCopyExport}
                className="btn-alive px-2.5 py-1.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-hairline)] hover:border-red-500 text-[11px] font-semibold inline-flex items-center gap-1"
                title="Copy portable team list JSON to clipboard"
              >
                {copiedExport ? (
                  <Check className="w-3.5 h-3.5 text-emerald-500" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                {copiedExport ? 'Copied' : 'Copy Export'}
              </button>

              <button
                type="button"
                onClick={handleDownloadExport}
                className="btn-alive px-2.5 py-1.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-hairline)] hover:border-red-500 text-[11px] font-semibold inline-flex items-center gap-1"
                title="Download season team list as a .json file"
              >
                <Download className="w-3.5 h-3.5" />
                Export File
              </button>
            </>
          )}
        </div>
      </div>

      {/* Import Panel (from another season, file, or pasted export/names) */}
      {!readOnly && showImportPanel && (
        <div className="p-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold">Import Team Member List</span>
            <div className="flex items-center gap-1.5 text-[11px]">
              <button
                type="button"
                onClick={() => setImportMode('merge')}
                className={`px-2 py-0.5 rounded-md border font-semibold ${
                  importMode === 'merge'
                    ? 'bg-red-600 text-white border-red-600'
                    : 'bg-[var(--bg-surface)] border-[var(--border-hairline)] text-[var(--text-secondary)]'
                }`}
              >
                Merge
              </button>
              <button
                type="button"
                onClick={() => setImportMode('replace')}
                className={`px-2 py-0.5 rounded-md border font-semibold ${
                  importMode === 'replace'
                    ? 'bg-red-600 text-white border-red-600'
                    : 'bg-[var(--bg-surface)] border-[var(--border-hairline)] text-[var(--text-secondary)]'
                }`}
              >
                Replace
              </button>
              <button
                type="button"
                onClick={() => setShowImportPanel(false)}
                className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {seasonsWithRosters.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <CustomSelect
                value={selectedSourceSeasonId}
                onChange={setSelectedSourceSeasonId}
                ariaLabel="Copy roster from an existing season"
                tone="surface"
                className="flex-1 min-w-[180px]"
                options={[
                  { value: '', label: 'Copy from an existing season...' },
                  ...seasonsWithRosters.map(({ season, roster }) => ({
                    value: season.id,
                    label: season.name,
                    description: `${roster.length} ${roster.length === 1 ? 'member' : 'members'}`,
                  })),
                ]}
              />
              <button
                type="button"
                disabled={!selectedSourceSeasonId}
                onClick={handleCopyFromSeason}
                className="btn-alive px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold disabled:opacity-45"
              >
                Copy Roster
              </button>
            </div>
          )}

          <div className="space-y-2">
            <textarea
              rows={3}
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
              placeholder={'Paste exported JSON or one "First L." member per line (e.g. "Evan M., CAD, Wiring")...'}
              className="w-full px-3 py-2 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-xs font-mono-tabular focus:outline-none focus:border-red-500 resize-none"
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".json,.csv,.txt"
                  onChange={handleFileUpload}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="btn-alive px-3 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] hover:border-red-500 text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <FileUp className="w-3.5 h-3.5" />
                  Upload .json / .csv / .txt
                </button>
              </div>
              <button
                type="button"
                disabled={!importText.trim()}
                onClick={handleApplyImportText}
                className="btn-alive px-3.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold disabled:opacity-45"
              >
                Import Text
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add Individual Member (strict "First L." entry) */}
      {!readOnly && (
        <div className="p-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-[var(--text-muted)]">
          <span>
            Enter student name strictly as <strong className="text-[var(--text-primary)]">First L.</strong>
          </span>
          {previewFormattedName && (
            <span className="font-mono-tabular text-[var(--text-secondary)]">
              Saved as: <strong className="text-[var(--text-primary)]">{previewFormattedName}</strong>
            </span>
          )}
        </div>

        <div className="flex flex-wrap sm:flex-nowrap gap-2">
          <input
            type="text"
            value={newFirstName}
            onChange={(e) => {
              // Keep single first-name token without spaces
              const cleaned = e.target.value.replace(/\s+/g, '');
              setNewFirstName(cleaned);
              if (errorMessage) setErrorMessage('');
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                addMember();
              }
            }}
            placeholder="First name (e.g. Evan)"
            className="flex-1 min-w-[140px] px-3 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-xs focus:outline-none focus:border-red-500"
          />

          <div className="flex items-center rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] focus-within:border-red-500 overflow-hidden w-24 shrink-0">
            <input
              type="text"
              maxLength={1}
              value={newLastInitial}
              onChange={(e) => {
                const letter = e.target.value.replace(/[^a-zA-Z]/g, '').slice(0, 1).toUpperCase();
                setNewLastInitial(letter);
                if (errorMessage) setErrorMessage('');
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  addMember();
                }
              }}
              placeholder="L"
              aria-label="Last initial"
              className="w-full px-2.5 py-1.5 bg-transparent text-xs font-semibold uppercase text-center focus:outline-none"
            />
            <span className="pr-2.5 text-xs font-bold text-[var(--text-muted)] select-none">.</span>
          </div>

          <button
            type="button"
            onClick={addMember}
            disabled={!newFirstName.trim() || !newLastInitial.trim()}
            className="btn-alive px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold inline-flex items-center gap-1 disabled:opacity-45 shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            Add
          </button>
        </div>

        {leadAssignableSubteams.length > 0 && (
          <div className="flex flex-wrap items-center gap-1">
            <span className="text-[10px] text-[var(--text-muted)] mr-1">Sub-teams:</span>
            {leadAssignableSubteams.map((st) => {
              const active = newSubteams.includes(st);
              return (
                <button
                  key={st}
                  type="button"
                  onClick={() => toggleNewMemberSubteam(st)}
                  className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold transition-colors ${
                    active
                      ? 'bg-red-600 text-white border-red-600'
                      : 'bg-[var(--bg-surface)] border-[var(--border-hairline)] text-[var(--text-secondary)] hover:border-red-500'
                  }`}
                >
                  {st}
                </button>
              );
            })}
          </div>
        )}
        </div>
      )}

      {/* Sub-Team Leads Assignment */}
      {allLeadSlots.length > 0 && (
        <div className="p-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <Crown className="w-3.5 h-3.5 text-amber-500 shrink-0" />
              <span className="text-xs font-bold text-[var(--text-primary)]">
                Sub-Team Leads
              </span>
              <span className="text-[10px] text-[var(--text-muted)]">
                · Leads are automatically added to the <strong>Leads</strong> subgroup
              </span>
            </div>
            {members.length > 0 && missingLeadSubteams.length > 0 && (
              <span className="text-[10px] font-semibold text-amber-500 font-mono-tabular">
                {missingLeadSubteams.length} without lead
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {allLeadSlots.map((st) => {
              const currentLeadId = leadMemberIdBySubteam.get(st.toLowerCase()) || '';
              const currentLead = members.find((m) => m.id === currentLeadId) || null;
              const isTeamRole = isTeamLeadershipRole(st);
              return (
                <div
                  key={st}
                  className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[var(--bg-surface)] border ${
                    isTeamRole ? 'border-red-500/35' : 'border-[var(--border-hairline)]'
                  }`}
                >
                  <span className="text-[11px] font-semibold text-[var(--text-primary)] dark:text-white truncate">
                    {st}
                  </span>
                  {readOnly ? (
                    <span className="text-[11px] font-semibold text-[var(--text-secondary)] truncate">
                      {currentLead ? currentLead.name : 'Unassigned'}
                    </span>
                  ) : (
                    <CustomSelect
                      value={currentLeadId}
                      disabled={members.length === 0}
                      onChange={(val) => assignSubteamLead(st, val)}
                      ariaLabel={`${st} Lead`}
                      tone="elevated"
                      warnIfEmpty={members.length > 0 && !currentLeadId}
                      className="w-[148px] shrink-0"
                      options={[
                        {
                          value: '',
                          label: members.length === 0 ? 'Add members first' : 'Select lead...',
                        },
                        ...members.map((m) => ({
                          value: m.id,
                          label: m.name,
                          description:
                            m.subteams.length > 0 ? m.subteams.join(' · ') : undefined,
                        })),
                      ]}
                    />
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {errorMessage && (
        <div className="flex items-start gap-2 text-[11px] text-red-500 bg-red-500/10 border border-red-500/25 rounded-lg px-3 py-2">
          <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span>{errorMessage}</span>
        </div>
      )}

      {statusMessage && (
        <div className="text-[11px] text-[var(--text-secondary)] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] rounded-lg px-3 py-1.5">
          {statusMessage}
        </div>
      )}

      {/* Search & Filter Roster */}
      {members.length > 0 && (
        <div className="space-y-1.5">
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search team members..."
                className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-xs focus:outline-none focus:border-red-500"
              />
            </div>
            <CustomSelect
              value={subteamFilter}
              onChange={setSubteamFilter}
              ariaLabel="Filter team members by subgroup"
              tone="elevated"
              className="sm:w-[155px] shrink-0"
              options={[
                { value: '__all__', label: 'All Subgroups' },
                { value: '__none__', label: 'No Subgroup' },
                ...allSubteamChoices.map((st) => ({ value: st, label: st })),
              ]}
            />
            <CustomSelect
              value={roleFilter}
              onChange={setRoleFilter}
              ariaLabel="Filter team members by lead role"
              tone="elevated"
              className="sm:w-[150px] shrink-0"
              options={[
                { value: '__all__', label: 'All Lead Roles' },
                { value: '__any_lead__', label: 'Any Lead' },
                { value: '__non_lead__', label: 'Non-Leads' },
                ...allLeadSlots.map((slot) => ({
                  value: slot,
                  label: isTeamLeadershipRole(slot) ? slot : `${slot} Lead`,
                })),
              ]}
            />
          </div>
          {hasActiveFilters && (
            <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)] px-0.5">
              <span className="font-mono-tabular">
                Showing {filteredMembers.length} of {members.length} members
              </span>
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setSubteamFilter('__all__');
                  setRoleFilter('__all__');
                }}
                className="text-red-500 hover:underline font-semibold"
              >
                Reset filters
              </button>
            </div>
          )}
        </div>
      )}

      {/* Roster Rows */}
      <div className="max-h-72 overflow-y-auto space-y-2 pr-1">
        {members.length === 0 ? (
          <div className="py-6 px-4 rounded-xl bg-[var(--bg-elevated)]/60 border border-dashed border-[var(--border-hairline)] text-center text-xs text-[var(--text-muted)]">
            No team members added yet. Type each student’s First Name & Last Initial above, or import a list from another season.
          </div>
        ) : filteredMembers.length === 0 ? (
          <div className="py-5 text-center text-xs text-[var(--text-muted)] space-y-2">
            <div>No team members match your filter.</div>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setSubteamFilter('__all__');
                  setRoleFilter('__all__');
                }}
                className="text-red-500 hover:underline font-semibold"
              >
                Clear filters
              </button>
            )}
          </div>
        ) : (
          filteredMembers.map((member) => {
            const leadFor = member.lead_for || [];
            const isAnyLead = leadFor.length > 0;
            const inputValue =
              editingNames[member.id] !== undefined
                ? editingNames[member.id]
                : member.name;

            return (
              <div
                key={member.id}
                className="p-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0 flex-1">
                    <AvatarCircle
                      participant={{
                        id: member.id,
                        name: member.name || '?',
                        avatar_url: null,
                        is_manual: true,
                      }}
                      size="xs"
                    />
                    {readOnly ? (
                      <span className="flex-1 min-w-0 px-1 py-0.5 text-xs font-semibold text-[var(--text-primary)] truncate">
                        {member.name}
                      </span>
                    ) : (
                      <input
                        type="text"
                        value={inputValue}
                        onChange={(e) =>
                          setEditingNames((prev) => ({
                            ...prev,
                            [member.id]: e.target.value,
                          }))
                        }
                        onBlur={() => commitMemberRename(member)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            (e.target as HTMLInputElement).blur();
                          }
                        }}
                        aria-label={`Name for ${member.name}`}
                        title='Format strictly as "First L." (e.g. Evan M.)'
                        className="flex-1 min-w-0 px-2 py-1 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-xs font-semibold focus:outline-none focus:border-red-500"
                      />
                    )}
                    {isAnyLead && (
                      <span
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/35 text-amber-500 text-[10px] font-semibold shrink-0"
                        title={`Sub-team lead for ${leadFor.join(', ')}`}
                      >
                        <Crown className="w-3 h-3" />
                        Lead: {leadFor.join(', ')}
                      </span>
                    )}
                  </div>
                  {!readOnly && (
                    <button
                      type="button"
                      onClick={() => removeMember(member.id)}
                      className="btn-alive p-1.5 rounded-lg hover:bg-red-600/15 text-[var(--text-muted)] hover:text-red-500 shrink-0"
                      title={`Remove ${member.name}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1 pl-8">
                  {readOnly ? (
                    member.subteams.length === 0 ? (
                      <span className="text-[10px] text-[var(--text-muted)]">No subgroups</span>
                    ) : (
                      member.subteams.map((st) => (
                        <span
                          key={st}
                          className="px-2 py-0.5 rounded-md border text-[10px] font-semibold bg-[var(--bg-surface)] border-[var(--border-hairline)] text-[var(--text-secondary)]"
                        >
                          {st}
                        </span>
                      ))
                    )
                  ) : (
                    leadAssignableSubteams.map((st) => {
                      const active = member.subteams.some(
                        (s) => s.toLowerCase() === st.toLowerCase(),
                      );
                      return (
                        <button
                          key={st}
                          type="button"
                          onClick={() => toggleMemberSubteam(member.id, st)}
                          className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold transition-colors ${
                            active
                              ? 'bg-red-600 text-white border-red-600'
                              : 'bg-[var(--bg-surface)] border-[var(--border-hairline)] text-[var(--text-secondary)] hover:border-red-500'
                          }`}
                        >
                          {st}
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
