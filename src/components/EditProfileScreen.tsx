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

import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import {
  ArrowLeft,
  Calendar,
  Check,
  Eye,
  Globe,
  ImageIcon,
  Loader2,
  Sparkles,
  Upload,
  User,
} from 'lucide-react';
import type { ProfileActivityStatus, ProfileEditData, ProfileSocialLinks } from '../types';
import {
  checkHandleAvailability,
  cropToSquareDataUrl,
  fetchMyProfile,
  selectPresetAvatar,
  updateMyProfile,
  uploadAvatar,
} from '../utils/profileClient';

const PRESETS = [
  'preset_01',
  'preset_02',
  'preset_03',
  'preset_04',
  'preset_05',
  'preset_06',
  'preset_07',
  'preset_08',
];

const MAX_BIO = 500;
const MAX_DISPLAY_NAME = 32;
const HANDLE_RE = /^[a-z][a-z0-9_]{2,19}$/;
const MAX_AVATAR_BYTES = 2 * 1024 * 1024;

const STATUS_CONFIG: Record<ProfileActivityStatus, { label: string; color: string; ring: string }> = {
  playing: { label: 'Playing', color: 'bg-emerald-400', ring: 'shadow-[0_0_12px_rgba(52,211,153,0.8)]' },
  practicing: { label: 'Practicing', color: 'bg-cyan-400', ring: 'shadow-[0_0_12px_rgba(34,211,238,0.8)]' },
  mapping: { label: 'Mapping', color: 'bg-fuchsia-400', ring: 'shadow-[0_0_12px_rgba(232,121,249,0.8)]' },
  away: { label: 'Away', color: 'bg-amber-400', ring: 'shadow-[0_0_12px_rgba(251,191,36,0.8)]' },
  offline: { label: 'Offline', color: 'bg-slate-500', ring: '' },
  custom: { label: 'Custom', color: 'bg-pink-400', ring: 'shadow-[0_0_12px_rgba(244,114,182,0.8)]' },
};

export default function EditProfileScreen({
  onDone,
  onBack,
}: {
  onDone: () => void;
  onBack: () => void;
}) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [avatarSource, setAvatarSource] = useState<ProfileEditData['avatarSource']>(null);
  const [displayName, setDisplayName] = useState('');
  const [handle, setHandle] = useState('');
  const [handleStatus, setHandleStatus] = useState<'idle' | 'checking' | 'ok' | 'taken' | 'reserved' | 'invalid'>('idle');
  const [bio, setBio] = useState('');
  const [socialLinks, setSocialLinks] = useState<ProfileSocialLinks>({});
  const [activityStatus, setActivityStatus] = useState<ProfileActivityStatus>('offline');
  const [activityMessage, setActivityMessage] = useState('');
  const [dirty, setDirty] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const handleDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [initial, setInitial] = useState<string>('');

  useEffect(() => {
    const controller = new AbortController();
    fetchMyProfile(controller.signal)
      .then(data => {
        if (controller.signal.aborted) return;
        setAvatarUrl(data.user.avatarUrl || null);
        setAvatarSource(data.profile.avatarSource);
        setDisplayName(data.profile.displayName);
        setHandle(data.profile.handle);
        setBio(data.profile.bio);
        setSocialLinks(data.profile.socialLinks || {});
        setActivityStatus(data.profile.activityStatus || 'offline');
        setActivityMessage(data.profile.activityMessage || '');
        setInitial(
          JSON.stringify({
            displayName: data.profile.displayName,
            handle: data.profile.handle,
            bio: data.profile.bio,
            socialLinks: data.profile.socialLinks || {},
            activityStatus: data.profile.activityStatus || 'offline',
            activityMessage: data.profile.activityMessage || '',
          })
        );
        setHandleStatus(data.profile.handle ? 'ok' : 'idle');
      })
      .catch(e => {
        if (e instanceof DOMException && e.name === 'AbortError') return;
        setError(e instanceof Error ? e.message : 'Failed to load profile');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, []);

  // Track unsaved changes
  useEffect(() => {
    const current = JSON.stringify({ displayName, handle, bio, socialLinks, activityStatus, activityMessage });
    setDirty(current !== initial);
  }, [displayName, handle, bio, socialLinks, activityStatus, activityMessage, initial]);

  // Debounced handle availability check
  useEffect(() => {
    if (handleDebounceRef.current) clearTimeout(handleDebounceRef.current);
    if (!handle) {
      setHandleStatus('idle');
      return;
    }
    if (!HANDLE_RE.test(handle)) {
      setHandleStatus('invalid');
      return;
    }
    setHandleStatus('checking');
    const controller = new AbortController();
    handleDebounceRef.current = setTimeout(() => {
      checkHandleAvailability(handle, controller.signal)
        .then(r => setHandleStatus(r.available ? 'ok' : r.reason === 'reserved' ? 'reserved' : 'taken'))
        .catch(error => {
          if (!(error instanceof DOMException && error.name === 'AbortError')) setHandleStatus('idle');
        });
    }, 400);
    return () => {
      if (handleDebounceRef.current) clearTimeout(handleDebounceRef.current);
      controller.abort();
    };
  }, [handle]);

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > MAX_AVATAR_BYTES) {
      setError('Image exceeds 2 MB limit');
      return;
    }
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setError('Only JPEG, PNG, or WebP allowed');
      return;
    }
    setUploadingAvatar(true);
    setError(null);
    try {
      const dataUrl = await cropToSquareDataUrl(file, 256);
      const url = await uploadAvatar(dataUrl);
      setAvatarUrl(url);
      setAvatarSource('uploaded');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Avatar upload failed');
    } finally {
      setUploadingAvatar(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handlePresetClick = async (presetId: string) => {
    setUploadingAvatar(true);
    setError(null);
    try {
      const url = await selectPresetAvatar(presetId);
      setAvatarUrl(url);
      setAvatarSource('preset');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Preset selection failed');
    } finally {
      setUploadingAvatar(false);
    }
  };

  const canSave =
    !saving &&
    displayName.trim().length > 0 &&
    displayName.length <= MAX_DISPLAY_NAME &&
    HANDLE_RE.test(handle) &&
    handleStatus === 'ok' &&
    bio.length <= MAX_BIO;

  const handleSave = async () => {
    if (!canSave) return;
    setSaving(true);
    setError(null);
    try {
      await updateMyProfile({
        displayName: displayName.trim(),
        handle,
        bio,
        socialLinks,
        activityStatus,
        activityMessage,
      });
      onDone();
    } catch (e) {
      if (e instanceof Error && e.message === 'HANDLE_TAKEN') {
        setHandleStatus('taken');
        setError('That handle is already taken');
      } else {
        setError(e instanceof Error ? e.message : 'Failed to save profile');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleBackClick = () => {
    if (dirty && !saving) {
      if (!window.confirm('Discard unsaved changes?')) return;
    }
    onBack();
  };

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center bg-[#08080f]/90 text-cyan-300">
        <Loader2 className="h-8 w-8 animate-spin" />
      </div>
    );
  }

  const previewName = displayName.trim() || 'Player';
  const statusCfg = STATUS_CONFIG[activityStatus] || STATUS_CONFIG.offline;
  const statusText = activityStatus === 'custom' && activityMessage ? activityMessage : statusCfg.label;

  return (
    <div className="h-full overflow-y-auto bg-[#08080f]/90 p-4 text-white backdrop-blur-md md:p-8 pb-[max(5rem,calc(4rem+env(safe-area-inset-bottom,0px)))]">
      <div className="mx-auto max-w-4xl space-y-8">
        {/* Top bar */}
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={handleBackClick}
            className="inline-flex min-h-11 items-center gap-2 text-xs font-black uppercase tracking-widest text-slate-400 transition hover:text-white"
          >
            <ArrowLeft className="h-4 w-4" /> Back to Profile
          </button>
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-cyan-400" />
            <span className="font-mono text-xs font-extrabold uppercase tracking-widest text-cyan-300">
              Profile Settings
            </span>
          </div>
        </div>

        {error && (
          <div className="rounded-2xl border border-rose-400/30 bg-rose-950/30 p-4 text-sm font-semibold text-rose-200">
            {error}
          </div>
        )}

        {/* Live Profile Preview Card */}
        <div className="relative overflow-hidden rounded-3xl border border-cyan-400/30 bg-[#0f0f18]/90 p-6 shadow-2xl backdrop-blur-xl">
          <div className="mb-4 flex items-center justify-between border-b border-white/10 pb-3">
            <div className="flex items-center gap-2 text-xs font-black uppercase tracking-wider text-cyan-300">
              <Eye className="h-4 w-4 text-cyan-400" />
              Live Profile Preview
            </div>
            <span className="font-mono text-[10px] uppercase text-slate-400">Updates in real time</span>
          </div>

          <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
            {/* Avatar with Status Ring */}
            <div className="relative shrink-0">
              <div className="flex h-20 w-20 items-center justify-center overflow-hidden rounded-full border-2 border-white/20 bg-gradient-to-br from-fuchsia-500/20 to-purple-600/30 font-black text-2xl text-fuchsia-200 shadow-xl sm:h-24 sm:w-24 sm:text-3xl">
                {avatarUrl ? (
                  <img src={avatarUrl} alt="" className="h-full w-full object-cover" />
                ) : (
                  <span>{previewName[0]?.toUpperCase() || '?'}</span>
                )}
              </div>
              <div
                title={statusText}
                className={`absolute -bottom-0.5 -right-0.5 flex h-5 w-5 items-center justify-center rounded-full border-2 border-[#0f0f18] ${statusCfg.color} ${statusCfg.ring}`}
              >
                <span className="h-1.5 w-1.5 rounded-full bg-white/80" />
              </div>
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-[9px] font-extrabold uppercase tracking-[0.35em] text-cyan-400">
                  RhythmMania Player
                </span>
                <span className="rounded-full border border-cyan-400/40 bg-cyan-400/10 px-2 py-0.5 text-[9px] font-black uppercase tracking-wider text-cyan-300">
                  You
                </span>
              </div>

              <h2 className="mt-1 truncate text-2xl font-black text-white sm:text-3xl">
                {previewName}
              </h2>

              <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                <span className="font-mono font-bold text-fuchsia-300">
                  @{handle || 'handle'}
                </span>
                <span className="inline-flex items-center gap-1 font-sans text-sky-200">
                  <Calendar className="h-3 w-3 text-cyan-400" />
                  Joined Recently
                </span>
                <span className="inline-flex items-center gap-1 text-slate-300">
                  <span className={`h-1.5 w-1.5 rounded-full ${statusCfg.color}`} />
                  {statusText}
                </span>
              </div>

              {bio && (
                <p className="mt-2.5 line-clamp-2 max-w-xl text-xs leading-relaxed text-slate-300">
                  {bio}
                </p>
              )}
            </div>
          </div>
        </div>

        {/* Section 1: Avatar Customization */}
        <section className="space-y-4 rounded-3xl border border-white/10 bg-[#10101c]/80 p-6 backdrop-blur-md">
          <div className="flex items-center gap-2.5">
            <ImageIcon className="h-5 w-5 text-fuchsia-400" />
            <h3 className="font-mono text-sm font-extrabold uppercase tracking-widest text-white">
              Avatar Customization
            </h3>
          </div>

          <div className="flex flex-wrap items-center gap-5 pt-2">
            <div className="flex h-20 w-20 items-center justify-center overflow-hidden rounded-full border-2 border-fuchsia-400/50 bg-fuchsia-500/10 shadow-lg">
              {avatarUrl ? (
                <img src={avatarUrl} alt="" className="h-full w-full object-cover" />
              ) : (
                <span className="font-black text-2xl text-fuchsia-300">{(displayName || '?')[0]?.toUpperCase()}</span>
              )}
            </div>

            <div className="space-y-2">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={handleFileChange}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={uploadingAvatar}
                className="inline-flex h-10 items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-4 text-xs font-black uppercase tracking-wider text-white transition hover:border-cyan-400/40 hover:bg-cyan-400/10 disabled:opacity-50"
              >
                {uploadingAvatar ? <Loader2 className="h-4 w-4 animate-spin text-cyan-400" /> : <Upload className="h-4 w-4" />}
                Upload Custom Image
              </button>
              <p className="text-[11px] text-slate-400">PNG, JPEG, or WebP (max 2 MB). Cropped to 256x256.</p>
            </div>
          </div>

          <div className="pt-3">
            <p className="mb-2 font-mono text-[10px] font-bold uppercase tracking-wider text-slate-400">
              Or Select Preset Avatar
            </p>
            <div className="grid grid-cols-4 gap-2.5 sm:grid-cols-8">
              {PRESETS.map(p => {
                const isSelected = avatarSource === 'preset' && avatarUrl?.includes(p);
                return (
                  <button
                    key={p}
                    type="button"
                    onClick={() => handlePresetClick(p)}
                    disabled={uploadingAvatar}
                    className={`group relative aspect-square overflow-hidden rounded-xl border-2 transition ${
                      isSelected
                        ? 'border-cyan-400 shadow-[0_0_15px_rgba(34,211,238,0.5)]'
                        : 'border-white/10 hover:border-white/30'
                    }`}
                  >
                    <img src={`/avatars/${p}.png`} alt={p} className="h-full w-full object-cover" />
                    {isSelected && (
                      <div className="absolute right-1 top-1 flex h-4 w-4 items-center justify-center rounded-full bg-cyan-400 text-black">
                        <Check className="h-3 w-3 stroke-[3]" />
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* Section 2: Identity & Handle */}
        <section className="space-y-5 rounded-3xl border border-white/10 bg-[#10101c]/80 p-6 backdrop-blur-md">
          <div className="flex items-center gap-2.5">
            <User className="h-5 w-5 text-cyan-400" />
            <h3 className="font-mono text-sm font-extrabold uppercase tracking-widest text-white">
              Identity & Handle
            </h3>
          </div>

          <div className="grid gap-5 sm:grid-cols-2">
            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <label className="font-mono text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                  Display Name
                </label>
                <span className="font-mono text-[10px] text-slate-500">
                  {displayName.length}/{MAX_DISPLAY_NAME}
                </span>
              </div>
              <input
                type="text"
                value={displayName}
                onChange={e => setDisplayName(e.target.value.slice(0, MAX_DISPLAY_NAME))}
                placeholder="Your public player name"
                maxLength={MAX_DISPLAY_NAME}
                className="h-11 w-full rounded-xl border border-white/10 bg-black/40 px-4 text-sm font-bold text-white outline-none transition placeholder:text-slate-600 focus:border-cyan-400/50 focus:ring-2 focus:ring-cyan-400/20"
              />
            </div>

            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <label className="font-mono text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                  Handle <span className="text-slate-500">/profile/&lt;handle&gt;</span>
                </label>
                <span className="font-mono text-[10px] text-slate-500">{handle.length}/20</span>
              </div>
              <input
                type="text"
                value={handle}
                onChange={e => setHandle(e.target.value.toLowerCase().slice(0, 20))}
                placeholder="3-20 chars, a-z0-9_"
                maxLength={20}
                className="h-11 w-full rounded-xl border border-white/10 bg-black/40 px-4 font-mono text-sm font-bold text-fuchsia-300 outline-none transition placeholder:text-slate-600 focus:border-fuchsia-400/50 focus:ring-2 focus:ring-fuchsia-400/20"
              />
              <HandleStatus status={handleStatus} />
            </div>
          </div>
        </section>

        {/* Section 3: Player Status & Bio */}
        <section className="space-y-5 rounded-3xl border border-white/10 bg-[#10101c]/80 p-6 backdrop-blur-md">
          <div className="flex items-center gap-2.5">
            <Sparkles className="h-5 w-5 text-amber-400" />
            <h3 className="font-mono text-sm font-extrabold uppercase tracking-widest text-white">
              Status & Biography
            </h3>
          </div>

          <div>
            <label className="mb-2 block font-mono text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
              Activity Status
            </label>
            <div className="grid gap-3 sm:grid-cols-[12rem_1fr]">
              <select
                value={activityStatus}
                onChange={e => setActivityStatus(e.target.value as ProfileActivityStatus)}
                className="h-11 rounded-xl border border-white/10 bg-black/40 px-4 text-xs font-bold text-white outline-none transition focus:border-cyan-400/50 focus:ring-2 focus:ring-cyan-400/20"
              >
                <option value="playing">Playing</option>
                <option value="practicing">Practicing</option>
                <option value="mapping">Mapping</option>
                <option value="away">Away</option>
                <option value="offline">Offline</option>
                <option value="custom">Custom</option>
              </select>

              <input
                type="text"
                value={activityMessage}
                onChange={e => setActivityMessage(e.target.value.slice(0, 80))}
                disabled={activityStatus !== 'custom'}
                maxLength={80}
                placeholder={activityStatus === 'custom' ? 'Custom status message (e.g. Grinding 7K)' : 'Set status to "Custom" to edit'}
                className="h-11 rounded-xl border border-white/10 bg-black/40 px-4 text-xs text-white outline-none transition placeholder:text-slate-600 focus:border-cyan-400/50 focus:ring-2 focus:ring-cyan-400/20 disabled:cursor-not-allowed disabled:opacity-40"
              />
            </div>
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label className="font-mono text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                Bio / About Me
              </label>
              <span className="font-mono text-[10px] text-slate-500">
                {bio.length}/{MAX_BIO}
              </span>
            </div>
            <textarea
              value={bio}
              onChange={e => setBio(e.target.value.slice(0, MAX_BIO))}
              rows={4}
              placeholder="Tell other rhythm players about your playstyle, key bindings, or favorite tracks..."
              maxLength={MAX_BIO}
              className="w-full resize-none rounded-xl border border-white/10 bg-black/40 p-4 text-sm leading-relaxed text-white outline-none transition placeholder:text-slate-600 focus:border-cyan-400/50 focus:ring-2 focus:ring-cyan-400/20"
            />
          </div>
        </section>

        {/* Section 4: Social Links */}
        <section className="space-y-4 rounded-3xl border border-white/10 bg-[#10101c]/80 p-6 backdrop-blur-md">
          <div className="flex items-center gap-2.5">
            <Globe className="h-5 w-5 text-emerald-400" />
            <h3 className="font-mono text-sm font-extrabold uppercase tracking-widest text-white">
              Social Links
            </h3>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            {(['youtube', 'twitter', 'discord', 'website'] as const).map(key => (
              <div key={key}>
                <label className="mb-1 block font-mono text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                  {key === 'twitter' ? 'Twitter / X' : key}
                </label>
                <input
                  type="text"
                  value={socialLinks[key] || ''}
                  onChange={e => setSocialLinks({ ...socialLinks, [key]: e.target.value.slice(0, 256) })}
                  placeholder={key === 'discord' ? 'discord_username' : 'https://...'}
                  className="h-10 w-full rounded-xl border border-white/10 bg-black/40 px-3.5 text-xs text-white outline-none transition placeholder:text-slate-600 focus:border-emerald-400/50 focus:ring-2 focus:ring-emerald-400/20"
                />
              </div>
            ))}
          </div>
        </section>

        {/* Sticky Save Bar */}
        <div className="sticky bottom-4 z-40 flex items-center justify-between rounded-2xl border border-white/10 bg-[#0c0c16]/95 p-4 shadow-2xl backdrop-blur-xl">
          <div className="flex items-center gap-2">
            <span
              className={`h-2 w-2 rounded-full ${dirty ? 'bg-amber-400 animate-pulse' : 'bg-emerald-400'}`}
            />
            <span className={`font-mono text-xs font-bold uppercase tracking-wider ${dirty ? 'text-amber-300' : 'text-slate-400'}`}>
              {dirty ? 'Unsaved Changes' : 'All Changes Saved'}
            </span>
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={handleBackClick}
              className="rounded-xl border border-white/10 bg-white/5 px-4 py-2 text-xs font-bold text-slate-300 transition hover:bg-white/10 hover:text-white"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={!canSave}
              className="inline-flex items-center gap-2 rounded-xl bg-cyan-400 px-6 py-2 text-xs font-black uppercase tracking-widest text-slate-950 shadow-[0_0_15px_rgba(34,211,238,0.4)] transition hover:bg-cyan-300 disabled:opacity-40"
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4 stroke-[3]" />}
              Save Profile
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function HandleStatus({ status }: { status: 'idle' | 'checking' | 'ok' | 'taken' | 'reserved' | 'invalid' }) {
  if (status === 'idle') return null;
  const map = {
    checking: { text: 'Checking handle availability...', color: 'text-slate-400' },
    ok: { text: 'Handle available', color: 'text-emerald-400' },
    taken: { text: 'Handle is already taken', color: 'text-rose-400' },
    reserved: { text: 'Reserved system handle', color: 'text-amber-400' },
    invalid: { text: '3-20 characters, lowercase a-z0-9_, starting with a letter', color: 'text-rose-400' },
  } as const;
  const s = map[status];
  return <p className={`mt-1 font-mono text-[11px] ${s.color}`}>{s.text}</p>;
}

