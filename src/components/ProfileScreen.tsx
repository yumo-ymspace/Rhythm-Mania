/*
 * RhythmMania - High-Performance Rhythm Game Platform
 * Copyright (C) 2026 Yumo (yumo-ymspace). All rights reserved.
 *
 * This source code is licensed under the PolyForm Perimeter License 1.0.1.
 * You may modify and use this file for non-competing purposes, provided 
 * that open and explicit attribution is maintained.
 *
 * For the full license terms, see the LICENSE file in the root directory
 * from: https://github.com/yumo-ymspace/RhythmMania
 */

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  ArrowLeft,
  Calendar,
  Check,
  ChevronDown,
  ExternalLink,
  Globe,
  Loader2,
  Music,
  Pencil,
  RefreshCw,
  Search,
  Share2,
  Sparkles,
  Trophy,
  UserRound,
  X,
} from 'lucide-react';
import type { ProfileActivityStatus } from '../types';
import type { AuthUser } from '../utils/authClient';
import {
  fetchPublicProfile,
  searchProfiles,
  type ProfileSearchResult,
  type ProfileTarget,
  type ProfileTargetInput,
  type PublicProfileData,
  type RecentPlayItem,
} from '../utils/profileClient';

const STATUS_CONFIG: Record<ProfileActivityStatus, { label: string; color: string; ring: string }> = {
  playing: { label: 'Playing', color: 'bg-emerald-400', ring: 'shadow-[0_0_12px_rgba(52,211,153,0.8)]' },
  practicing: { label: 'Practicing', color: 'bg-cyan-400', ring: 'shadow-[0_0_12px_rgba(34,211,238,0.8)]' },
  mapping: { label: 'Mapping', color: 'bg-fuchsia-400', ring: 'shadow-[0_0_12px_rgba(232,121,249,0.8)]' },
  away: { label: 'Away', color: 'bg-amber-400', ring: 'shadow-[0_0_12px_rgba(251,191,36,0.8)]' },
  offline: { label: 'Offline', color: 'bg-slate-500', ring: '' },
  custom: { label: 'Custom', color: 'bg-pink-400', ring: 'shadow-[0_0_12px_rgba(244,114,182,0.8)]' },
};

const SOCIAL_ICONS: Record<string, { label: string; icon: typeof Globe }> = {
  youtube: { label: 'YouTube', icon: Globe },
  twitter: { label: 'Twitter / X', icon: Globe },
  discord: { label: 'Discord', icon: Globe },
  website: { label: 'Website', icon: Globe },
};

type SortField = 'date' | 'score' | 'accuracy';
type KeyFilter = 'all' | '4k' | '5k' | '6k' | '7k' | '8k';

export default function ProfileScreen({
  user,
  profileTarget,
  onBack,
  onEditProfile,
  onOpenProfile,
}: {
  user: AuthUser | null;
  profileTarget: ProfileTarget | null;
  onBack: () => void;
  onEditProfile?: () => void;
  onOpenProfile: (target: ProfileTargetInput) => void;
}) {
  const [data, setData] = useState<PublicProfileData | null>(null);
  const [loading, setLoading] = useState(Boolean(profileTarget));
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  // Search & Filter state for Recent Results
  const [recentSearch, setRecentSearch] = useState('');
  const [sortField, setSortField] = useState<SortField>('date');
  const [keyFilter, setKeyFilter] = useState<KeyFilter>('all');
  const [showFilterDropdown, setShowFilterDropdown] = useState(false);

  // Directory Search (when no profile target is specified)
  const [dirSearch, setDirSearch] = useState('');
  const [dirResults, setDirResults] = useState<ProfileSearchResult[]>([]);
  const [dirSearching, setDirSearching] = useState(false);
  const [dirError, setDirError] = useState<string | null>(null);

  const loadProfile = async (signal?: AbortSignal) => {
    if (!profileTarget) {
      setData(null);
      setLoading(false);
      return;
    }
    try {
      setError(null);
      const profile = await fetchPublicProfile(profileTarget, signal);
      setData(profile);
    } catch (reason) {
      if (reason instanceof DOMException && reason.name === 'AbortError') return;
      setError(reason instanceof Error ? reason.message : 'Unable to load profile');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    loadProfile(controller.signal);
    return () => controller.abort();
  }, [profileTarget]);

  useEffect(() => {
    if (profileTarget) return;
    const query = dirSearch.trim();
    if (query.length < 2) {
      setDirResults([]);
      setDirSearching(false);
      setDirError(null);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setDirSearching(true);
      setDirError(null);
      searchProfiles(query, controller.signal)
        .then(setDirResults)
        .catch(reason => {
          if (reason instanceof DOMException && reason.name === 'AbortError') return;
          setDirError(reason instanceof Error ? reason.message : 'Search failed');
        })
        .finally(() => setDirSearching(false));
    }, 260);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [profileTarget, dirSearch]);

  const handleCopyLink = () => {
    if (!data) return;
    const slug = data.user.handle || data.user.id;
    const url = `${window.location.origin}/profile/${slug}`;
    navigator.clipboard.writeText(url).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };

  const handleRefresh = () => {
    setRefreshing(true);
    loadProfile();
  };

  // Filter and sort recent plays
  const filteredRecentPlays = useMemo(() => {
    if (!data?.recent) return [];
    let list = [...data.recent];

    if (recentSearch.trim()) {
      const q = recentSearch.toLowerCase().trim();
      list = list.filter(
        play =>
          play.title.toLowerCase().includes(q) ||
          play.artist.toLowerCase().includes(q) ||
          play.difficulty.toLowerCase().includes(q)
      );
    }

    if (keyFilter !== 'all') {
      const targetKeys = parseInt(keyFilter);
      list = list.filter(play => play.keyCount === targetKeys);
    }

    list.sort((a, b) => {
      if (sortField === 'date') {
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      }
      if (sortField === 'score') {
        return b.score - a.score;
      }
      if (sortField === 'accuracy') {
        return b.accuracy - a.accuracy;
      }
      return 0;
    });

    return list;
  }, [data?.recent, recentSearch, keyFilter, sortField]);

  if (!profileTarget) {
    return (
      <ProfileSearchScreen
        search={dirSearch}
        setSearch={setDirSearch}
        results={dirResults}
        searching={dirSearching}
        error={dirError}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
      />
    );
  }

  if (loading) {
    return (
      <PageShell onBack={onBack}>
        <div className="flex min-h-[60vh] flex-col items-center justify-center gap-4 text-cyan-300">
          <Loader2 className="h-8 w-8 animate-spin" />
          <p className="font-mono text-xs font-bold uppercase tracking-widest text-slate-400">
            Loading player profile...
          </p>
        </div>
      </PageShell>
    );
  }

  if (error || !data) {
    return (
      <PageShell onBack={onBack}>
        <div className="mx-auto max-w-lg rounded-3xl border border-rose-300/20 bg-rose-950/20 p-8 text-center backdrop-blur-md shadow-2xl">
          <UserRound className="mx-auto mb-4 h-12 w-12 text-rose-400" />
          <h1 className="text-2xl font-black text-white">Profile Unavailable</h1>
          <p className="mt-2 text-sm text-rose-200/70">{error || 'This player profile could not be found.'}</p>
        </div>
      </PageShell>
    );
  }

  const displayName = data.user.displayName || data.user.username;
  const socials = data.socialLinks || {};
  const status = data.activityStatus || 'offline';
  const statusCfg = STATUS_CONFIG[status] || STATUS_CONFIG.offline;
  const statusText = status === 'custom' && data.activityMessage ? data.activityMessage : statusCfg.label;
  const isOwn = Boolean(data.isOwn || (user && user.id === data.user.id));

  // Format joined date (osu! style)
  const joinedDateFormatted = data.user.createdAt
    ? new Date(data.user.createdAt).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
    : null;

  return (
    <PageShell onBack={onBack}>
      <div className="mx-auto max-w-5xl space-y-6">
        {/* Main Profile Header Card */}
        <div className="relative overflow-hidden rounded-[2.25rem] border border-white/10 bg-[#0f0f18]/90 shadow-2xl backdrop-blur-xl">
          {/* Top cosmic glowing bar */}
          <div className="h-2.5 w-full bg-gradient-to-r from-cyan-400 via-fuchsia-500 to-amber-400 shadow-[0_0_20px_rgba(56,189,248,0.4)]" />

          <header className="relative px-6 py-8 sm:px-10 sm:py-10">
            {/* Header background ambient aura */}
            <div className="pointer-events-none absolute -right-20 -top-20 h-64 w-64 rounded-full bg-fuchsia-500/10 blur-3xl" />
            <div className="pointer-events-none absolute -left-20 top-20 h-64 w-64 rounded-full bg-cyan-500/10 blur-3xl" />

            <div className="relative flex flex-col gap-6 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-col gap-6 sm:flex-row sm:items-center">
                {/* Avatar with Status Ring */}
                <div className="relative shrink-0">
                  <ProfileAvatar url={data.user.avatarUrl} name={displayName} size="large" />
                  <div
                    title={statusText}
                    className={`absolute -bottom-1 -right-1 flex h-6 w-6 items-center justify-center rounded-full border-2 border-[#0f0f18] ${statusCfg.color} ${statusCfg.ring}`}
                  >
                    <span className="h-2 w-2 rounded-full bg-white/80" />
                  </div>
                </div>

                {/* Identity Info */}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-[10px] font-extrabold uppercase tracking-[0.35em] text-cyan-400">
                      RhythmMania Player
                    </span>
                    {isOwn && (
                      <span className="rounded-full border border-cyan-400/40 bg-cyan-400/10 px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider text-cyan-300 shadow-[0_0_10px_rgba(34,211,238,0.3)]">
                        You
                      </span>
                    )}
                  </div>

                  <h1 className="mt-1.5 truncate text-3xl font-black tracking-tight text-white sm:text-4xl md:text-5xl">
                    {displayName}
                  </h1>

                  <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
                    {data.user.handle && (
                      <span className="font-mono font-bold text-fuchsia-300 drop-shadow-[0_0_8px_rgba(240,171,252,0.4)]">
                        @{data.user.handle}
                      </span>
                    )}

                    {/* Joined Date (osu! style) */}
                    {joinedDateFormatted && (
                      <span className="inline-flex items-center gap-1.5 font-sans text-xs font-bold text-sky-200 drop-shadow-[0_0_8px_rgba(186,230,253,0.5)]">
                        <Calendar className="h-3.5 w-3.5 text-cyan-400" />
                        Joined {joinedDateFormatted}
                      </span>
                    )}

                    {/* Activity Status Text */}
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-300">
                      <span className={`h-2 w-2 rounded-full ${statusCfg.color}`} />
                      {statusText}
                    </span>
                  </div>
                </div>
              </div>

              {/* Action Buttons */}
              <div className="flex flex-wrap items-center gap-2.5 self-start sm:self-center">
                <button
                  type="button"
                  onClick={handleCopyLink}
                  title="Copy Profile Link"
                  className="inline-flex h-11 items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-4 text-xs font-bold uppercase tracking-wider text-slate-300 transition hover:border-cyan-400/40 hover:bg-cyan-400/10 hover:text-white"
                >
                  {copied ? <Check className="h-4 w-4 text-emerald-400" /> : <Share2 className="h-4 w-4" />}
                  {copied ? 'Copied' : 'Share'}
                </button>

                {isOwn && onEditProfile && (
                  <button
                    type="button"
                    onClick={onEditProfile}
                    className="inline-flex h-11 items-center gap-2 rounded-xl border border-cyan-400/40 bg-cyan-400/20 px-5 text-xs font-black uppercase tracking-widest text-cyan-200 shadow-[0_0_15px_rgba(34,211,238,0.25)] transition hover:border-cyan-300 hover:bg-cyan-400/30 hover:text-white"
                  >
                    <Pencil className="h-4 w-4" /> Edit Profile
                  </button>
                )}
              </div>
            </div>

            {/* Bio text */}
            {data.bio && (
              <div className="mt-6 rounded-2xl border border-white/5 bg-black/30 p-4.5 backdrop-blur-sm sm:p-5">
                <p className="whitespace-pre-wrap text-sm leading-relaxed text-slate-200">{data.bio}</p>
              </div>
            )}

            {/* Social Links */}
            {Object.keys(socials).length > 0 && (
              <div className="mt-5 flex flex-wrap gap-2">
                {(['youtube', 'twitter', 'discord', 'website'] as const).map(key => {
                  const val = socials[key];
                  if (!val) return null;
                  const item = SOCIAL_ICONS[key];
                  const href = key === 'discord' ? null : val.startsWith('http') ? val : `https://${val}`;

                  return href ? (
                    <a
                      key={key}
                      href={href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex h-9 items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-3.5 text-xs font-semibold text-slate-300 transition hover:border-fuchsia-400/50 hover:bg-fuchsia-500/10 hover:text-white"
                    >
                      <ExternalLink className="h-3 w-3 text-fuchsia-400" />
                      {item?.label || key}: <span className="font-mono text-white/90">{val.replace(/^https?:\/\//, '')}</span>
                    </a>
                  ) : (
                    <span
                      key={key}
                      className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3.5 text-xs font-semibold text-slate-300"
                    >
                      <span className="text-slate-400">{item?.label || key}:</span>
                      <span className="font-mono font-bold text-white">{val}</span>
                    </span>
                  );
                })}
              </div>
            )}
          </header>

          {/* Grades Showcase Section (SS, S, A counts) */}
          <div className="border-t border-white/10 bg-[#0a0a12]/80 px-6 py-6 sm:px-10">
            <div className="mb-4 flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-cyan-400" />
              <h2 className="font-mono text-xs font-extrabold uppercase tracking-[0.25em] text-slate-400">
                Grade Showcase
              </h2>
            </div>

            <div className="grid grid-cols-3 gap-3 sm:gap-6">
              {/* SS Grade Card */}
              <div className="relative overflow-hidden rounded-2xl border border-cyan-400/30 bg-gradient-to-br from-cyan-500/15 via-cyan-950/20 to-black/40 p-4 text-center shadow-[0_0_20px_rgba(34,211,238,0.15)] sm:p-6">
                <div className="absolute -right-4 -top-4 font-black text-6xl text-cyan-400/5 select-none pointer-events-none">
                  SS
                </div>
                <div className="mx-auto flex h-10 w-16 items-center justify-center rounded-lg border border-cyan-400/40 bg-cyan-400/20 font-black text-lg text-cyan-300 shadow-[0_0_15px_rgba(34,211,238,0.4)]">
                  SS
                </div>
                <p className="mt-3 font-mono text-2xl font-black text-white tabular-nums sm:text-3xl">
                  {data.stats?.grades?.SS?.toLocaleString() ?? 0}
                </p>
                <p className="mt-0.5 font-mono text-[9px] font-extrabold uppercase tracking-widest text-cyan-300/70">
                  Marvelous
                </p>
              </div>

              {/* S Grade Card */}
              <div className="relative overflow-hidden rounded-2xl border border-amber-400/30 bg-gradient-to-br from-amber-500/15 via-amber-950/20 to-black/40 p-4 text-center shadow-[0_0_20px_rgba(251,191,36,0.15)] sm:p-6">
                <div className="absolute -right-4 -top-4 font-black text-6xl text-amber-400/5 select-none pointer-events-none">
                  S
                </div>
                <div className="mx-auto flex h-10 w-16 items-center justify-center rounded-lg border border-amber-400/40 bg-amber-400/20 font-black text-lg text-amber-300 shadow-[0_0_15px_rgba(251,191,36,0.4)]">
                  S
                </div>
                <p className="mt-3 font-mono text-2xl font-black text-white tabular-nums sm:text-3xl">
                  {data.stats?.grades?.S?.toLocaleString() ?? 0}
                </p>
                <p className="mt-0.5 font-mono text-[9px] font-extrabold uppercase tracking-widest text-amber-300/70">
                  Perfect
                </p>
              </div>

              {/* A Grade Card */}
              <div className="relative overflow-hidden rounded-2xl border border-emerald-400/30 bg-gradient-to-br from-emerald-500/15 via-emerald-950/20 to-black/40 p-4 text-center shadow-[0_0_20px_rgba(52,211,153,0.15)] sm:p-6">
                <div className="absolute -right-4 -top-4 font-black text-6xl text-emerald-400/5 select-none pointer-events-none">
                  A
                </div>
                <div className="mx-auto flex h-10 w-16 items-center justify-center rounded-lg border border-emerald-400/40 bg-emerald-400/20 font-black text-lg text-emerald-300 shadow-[0_0_15px_rgba(52,211,153,0.4)]">
                  A
                </div>
                <p className="mt-3 font-mono text-2xl font-black text-white tabular-nums sm:text-3xl">
                  {data.stats?.grades?.A?.toLocaleString() ?? 0}
                </p>
                <p className="mt-0.5 font-mono text-[9px] font-extrabold uppercase tracking-widest text-emerald-300/70">
                  Great
                </p>
              </div>
            </div>
          </div>

          {/* Performance Summary Metrics */}
          {data.stats && (
            <div className="grid grid-cols-2 divide-x divide-white/10 border-t border-white/10 bg-black/40 sm:grid-cols-4">
              <StatMetric label="Total Plays" value={data.stats.totalPlays.toLocaleString()} />
              <StatMetric label="Average Accuracy" value={`${data.stats.averageAccuracy.toFixed(2)}%`} accent="cyan" />
              <StatMetric label="Total Score" value={data.stats.totalScore.toLocaleString()} />
              <StatMetric label="Best Grade" value={data.stats.bestGrade} accent="amber" />
            </div>
          )}
        </div>

        {/* Recent Results Section (Rhythm+ Style) */}
        <section className="space-y-4">
          {/* Pill Navigation & Subtext */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-3">
              <div className="inline-flex items-center gap-2 rounded-full border border-cyan-400/30 bg-cyan-400/10 px-4 py-2 text-xs font-black uppercase tracking-wider text-cyan-300 shadow-[0_0_15px_rgba(34,211,238,0.2)]">
                <Trophy className="h-4 w-4 text-cyan-400" />
                Recent Results
              </div>
              <span className="hidden text-xs text-slate-400 sm:inline">
                Publicly recorded leaderboard & chart replays
              </span>
            </div>

            {/* Toolbar: Search, Sort, Filter, Refresh */}
            <div className="flex flex-wrap items-center gap-2">
              {/* Search input */}
              <div className="relative min-w-[12rem] flex-1 sm:w-60 sm:flex-none">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                <input
                  type="text"
                  value={recentSearch}
                  onChange={e => setRecentSearch(e.target.value)}
                  placeholder="Search song or artist..."
                  className="h-9 w-full rounded-xl border border-white/10 bg-black/40 pl-9 pr-8 text-xs font-medium text-white placeholder-slate-500 outline-none transition focus:border-cyan-400/50 focus:ring-2 focus:ring-cyan-400/20"
                />
                {recentSearch && (
                  <button
                    type="button"
                    onClick={() => setRecentSearch('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              {/* Sort Selector */}
              <div className="flex rounded-xl border border-white/10 bg-black/40 p-0.5">
                {(
                  [
                    ['date', 'Date'],
                    ['score', 'Score'],
                    ['accuracy', 'Acc'],
                  ] as const
                ).map(([field, label]) => (
                  <button
                    key={field}
                    type="button"
                    onClick={() => setSortField(field)}
                    className={`rounded-lg px-2.5 py-1 text-[11px] font-bold uppercase transition ${
                      sortField === field ? 'bg-cyan-500/20 text-cyan-300 shadow-sm' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {/* Key Filter Dropdown */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setShowFilterDropdown(prev => !prev)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-white/10 bg-black/40 px-3 text-xs font-bold text-slate-300 transition hover:border-white/20 hover:text-white"
                >
                  <span>{keyFilter === 'all' ? 'All Keys' : keyFilter.toUpperCase()}</span>
                  <ChevronDown className="h-3.5 w-3.5 text-slate-500" />
                </button>

                {showFilterDropdown && (
                  <div className="absolute right-0 z-30 mt-1.5 w-32 overflow-hidden rounded-xl border border-white/15 bg-[#141420] p-1 shadow-2xl backdrop-blur-lg">
                    {(['all', '4k', '5k', '6k', '7k', '8k'] as const).map(kf => (
                      <button
                        key={kf}
                        type="button"
                        onClick={() => {
                          setKeyFilter(kf);
                          setShowFilterDropdown(false);
                        }}
                        className={`w-full rounded-lg px-3 py-1.5 text-left text-xs font-bold transition ${
                          keyFilter === kf
                            ? 'bg-cyan-400/20 text-cyan-300'
                            : 'text-slate-300 hover:bg-white/5 hover:text-white'
                        }`}
                      >
                        {kf === 'all' ? 'All Keys' : kf.toUpperCase()}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Refresh Button */}
              <button
                type="button"
                onClick={handleRefresh}
                disabled={refreshing}
                title="Refresh Results"
                className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-black/40 text-slate-300 transition hover:border-white/20 hover:text-white disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin text-cyan-400' : ''}`} />
              </button>
            </div>
          </div>

          {/* Plays Cards List */}
          {filteredRecentPlays.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-3xl border border-dashed border-white/10 bg-[#0f0f18]/60 px-6 py-14 text-center backdrop-blur-sm">
              <Music className="mb-3 h-10 w-10 text-slate-600" />
              <p className="text-sm font-bold text-slate-400">No matching plays found</p>
              <p className="mt-1 text-xs text-slate-500">
                {recentSearch ? 'Try a different search or filter option.' : 'This player has not uploaded any scores yet.'}
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {filteredRecentPlays.map(play => (
                <RecentPlayCard key={play.id} play={play} />
              ))}
            </div>
          )}
        </section>
      </div>
    </PageShell>
  );
}

function RecentPlayCard({ play }: { play: RecentPlayItem }) {
  const gradeStyles: Record<string, { bg: string; text: string; border: string }> = {
    SS: { bg: 'bg-cyan-400/20', text: 'text-cyan-300', border: 'border-cyan-400/50' },
    S: { bg: 'bg-amber-400/20', text: 'text-amber-300', border: 'border-amber-400/50' },
    A: { bg: 'bg-emerald-400/20', text: 'text-emerald-300', border: 'border-emerald-400/50' },
    B: { bg: 'bg-blue-400/20', text: 'text-blue-300', border: 'border-blue-400/50' },
    C: { bg: 'bg-purple-400/20', text: 'text-purple-300', border: 'border-purple-400/50' },
    D: { bg: 'bg-rose-400/20', text: 'text-rose-300', border: 'border-rose-400/50' },
  };
  const gStyle = gradeStyles[play.grade] || gradeStyles.D;

  return (
    <div className="group relative flex flex-col gap-4 overflow-hidden rounded-2xl border border-white/10 bg-[#12121e]/90 p-4 shadow-lg backdrop-blur-md transition hover:border-cyan-400/40 hover:bg-[#161625] sm:flex-row sm:items-center sm:justify-between sm:p-5">
      {/* Background artwork shimmer if available */}
      {play.coverUrl && (
        <div
          className="pointer-events-none absolute inset-0 bg-cover bg-center opacity-10 blur-xl transition group-hover:opacity-20"
          style={{ backgroundImage: `url(${play.coverUrl})` }}
        />
      )}

      {/* Song Metadata */}
      <div className="relative flex min-w-0 items-center gap-4">
        {/* Cover thumbnail / icon */}
        <div className="relative flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-white/10 bg-black/40 shadow-inner">
          {play.coverUrl ? (
            <img src={play.coverUrl} alt="" className="h-full w-full object-cover" />
          ) : (
            <Music className="h-6 w-6 text-slate-500" />
          )}
        </div>

        <div className="min-w-0 flex-1">
          <p className="truncate text-base font-extrabold text-white group-hover:text-cyan-200">
            {play.title}
          </p>
          <p className="truncate text-xs font-semibold text-slate-400">
            {play.artist}
          </p>

          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <span className="rounded-md border border-white/10 bg-white/5 px-2 py-0.5 text-[10px] font-bold text-slate-300">
              {play.difficulty}
            </span>

            {play.keyCount && (
              <span className="rounded-md border border-cyan-400/30 bg-cyan-400/10 px-1.5 py-0.5 font-mono text-[10px] font-black text-cyan-300">
                {play.keyCount}K
              </span>
            )}

            {play.difficultyRating != null && (
              <span className="rounded-md border border-amber-400/30 bg-amber-400/10 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-300">
                ★ {play.difficultyRating.toFixed(2)}
              </span>
            )}

            {play.mods && play.mods.length > 0 && (
              <div className="flex items-center gap-1">
                {play.mods.map(mod => (
                  <span
                    key={mod}
                    className="rounded bg-fuchsia-500/20 px-1.5 py-0.5 font-mono text-[9px] font-black text-fuchsia-300"
                  >
                    {mod}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Performance Score & Grade */}
      <div className="relative flex shrink-0 items-center justify-between gap-6 border-t border-white/5 pt-3 sm:border-0 sm:pt-0">
        <div className="text-right">
          <p className="font-mono text-base font-black text-white tabular-nums sm:text-lg">
            {play.score.toLocaleString()}
          </p>
          <div className="flex items-center justify-end gap-2 text-xs font-semibold">
            <span className="font-mono font-bold text-cyan-300">{play.accuracy.toFixed(2)}%</span>
            {play.maxCombo != null && (
              <span className="font-mono text-slate-400">{play.maxCombo}x</span>
            )}
          </div>
          <p className="mt-0.5 text-[10px] font-medium text-slate-500">
            {new Date(play.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}
          </p>
        </div>

        {/* Grade Badge */}
        <div
          className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border font-black text-xl shadow-lg ${gStyle.bg} ${gStyle.text} ${gStyle.border}`}
        >
          {play.grade}
        </div>
      </div>
    </div>
  );
}

function ProfileAvatar({ url, name, size = 'small' }: { url?: string | null; name: string; size?: 'small' | 'large' }) {
  const dimensionClasses = size === 'large' ? 'h-24 w-24 text-3xl sm:h-28 sm:w-28 sm:text-4xl' : 'h-12 w-12 text-base';

  return url ? (
    <img
      src={url}
      alt=""
      className={`${dimensionClasses} shrink-0 rounded-full border-2 border-white/20 object-cover shadow-2xl`}
    />
  ) : (
    <div
      className={`${dimensionClasses} flex shrink-0 items-center justify-center rounded-full border-2 border-fuchsia-400/40 bg-gradient-to-br from-fuchsia-500/20 to-purple-600/30 font-black text-fuchsia-200 shadow-xl`}
    >
      {name[0]?.toUpperCase() || '?'}
    </div>
  );
}

function StatMetric({ label, value, accent }: { label: string; value: string; accent?: 'cyan' | 'amber' }) {
  return (
    <div className="p-4 text-center sm:p-5">
      <p className="font-mono text-[9px] font-extrabold uppercase tracking-[0.25em] text-slate-400">{label}</p>
      <p
        className={`mt-1.5 font-mono text-lg font-black tabular-nums sm:text-xl ${
          accent === 'cyan' ? 'text-cyan-300' : accent === 'amber' ? 'text-amber-300' : 'text-white'
        }`}
      >
        {value}
      </p>
    </div>
  );
}

function ProfileSearchScreen({
  search,
  setSearch,
  results,
  searching,
  error,
  onBack,
  onOpenProfile,
}: {
  search: string;
  setSearch: (value: string) => void;
  results: ProfileSearchResult[];
  searching: boolean;
  error: string | null;
  onBack: () => void;
  onOpenProfile: (target: ProfileTargetInput) => void;
}) {
  return (
    <PageShell onBack={onBack}>
      <div className="mx-auto max-w-3xl">
        <div className="mb-8 text-center">
          <p className="font-mono text-[10px] font-extrabold uppercase tracking-[0.4em] text-cyan-400">
            Player Directory
          </p>
          <h1 className="mt-2 text-3xl font-black tracking-tight text-white sm:text-4xl">Find a Player</h1>
          <p className="mx-auto mt-2 max-w-md text-xs leading-relaxed text-slate-400 sm:text-sm">
            Search players by display name, @handle, or user ID.
          </p>
        </div>

        <div className="relative">
          <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-500" />
          <input
            autoFocus
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Type player name or handle..."
            className="h-14 w-full rounded-2xl border border-white/10 bg-[#0f0f18]/90 pl-12 pr-12 text-base font-bold text-white shadow-2xl outline-none transition placeholder:text-slate-500 focus:border-cyan-400/50 focus:ring-4 focus:ring-cyan-400/10"
          />
          {searching && (
            <Loader2 className="absolute right-4 top-1/2 h-5 w-5 -translate-y-1/2 animate-spin text-cyan-400" />
          )}
        </div>

        {error && (
          <div className="mt-4 rounded-xl border border-rose-400/30 bg-rose-950/30 p-4 text-sm text-rose-200">
            {error}
          </div>
        )}

        {search.length < 2 ? (
          <p className="mt-8 text-center font-mono text-xs uppercase tracking-widest text-slate-600">
            Type at least two characters to search
          </p>
        ) : results.length === 0 && !searching ? (
          <p className="mt-8 text-center text-sm font-medium text-slate-500">No matching players found.</p>
        ) : (
          <div className="mt-6 space-y-2.5">
            {results.map(result => (
              <button
                key={result.id}
                type="button"
                onClick={() => onOpenProfile(result.id)}
                className="flex min-h-[4.5rem] w-full items-center gap-4 rounded-2xl border border-white/10 bg-[#0f0f18]/80 px-4 py-3 text-left backdrop-blur-md transition hover:border-cyan-400/40 hover:bg-cyan-400/5 hover:shadow-lg"
              >
                <ProfileAvatar url={result.avatarUrl} name={result.displayName} />
                <div className="min-w-0 flex-1">
                  <span className="block truncate text-base font-extrabold text-white">{result.displayName}</span>
                  <span className="block truncate font-mono text-xs text-fuchsia-300">
                    {result.handle ? `@${result.handle}` : result.id}
                  </span>
                </div>
                <span className="hidden font-mono text-xs text-slate-400 sm:block">
                  {result.activityStatus === 'custom' ? result.activityMessage : STATUS_CONFIG[result.activityStatus]?.label}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </PageShell>
  );
}

function PageShell({ children, onBack }: { children: ReactNode; onBack: () => void }) {
  return (
    <div className="h-full overflow-y-auto bg-[#08080f]/90 p-4 text-white backdrop-blur-md md:p-8 pb-[max(2rem,calc(1rem+env(safe-area-inset-bottom,0px)))]">
      <div className="mx-auto mb-6 max-w-5xl">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex min-h-11 items-center gap-2 text-xs font-black uppercase tracking-widest text-slate-400 transition hover:text-white"
        >
          <ArrowLeft className="h-4 w-4" /> Back
        </button>
      </div>
      {children}
    </div>
  );
}
