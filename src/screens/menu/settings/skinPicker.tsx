/*
 * Rhythm Mania - High Performance Rhythm Game Platform
 * Copyright (C) 2026-2027 Yumo (yumo-ymspace). All rights reserved.
 *
 * This source code is licensed under the PolyForm Perimeter License 1.0.1.
 * You may modify and use this file for non-competing purposes, provided 
 * that open and explicit attribution is maintained.
 *
 * For the full license terms, see the LICENSE file in the root directory
 * from: https://github.com/yumo-ymspace/Rhythm-Mania
 */

import { useEffect, useRef, useState } from 'react';
import { Check, Download, Trash2 } from 'lucide-react';
import { importOskSkin, isOskSkinId, oskSkinStorageId } from '../../../utils/beatmaps/skinImport';
import { storageManager } from '../../../utils/storage/storageManager';
import { evictResolvedOskSkin } from '../../../gameplay/mania/playfield/skins/oskSkin';
import type { GameSettings } from '../../../types';
import {
  ARGON_COLOR_ORANGE,
  ARGON_COLOR_PINK,
  ARGON_COLOR_PURPLE,
  ARGON_COLOR_YELLOW,
} from '../../../gameplay/mania/playfield/skins/argonSkin';
import {
  ALL_SKINS,
  getSelectedStyle,
  styleSettings,
  type SkinStyle,
  type SkinStyleId,
} from './skinStyles';

function SkinThumb({ skin }: { skin: SkinStyle }) {
  if (skin.previewImage) {
    return (
      <img
        src={skin.previewImage}
        alt=""
        aria-hidden="true"
        draggable={false}
        className="h-11 w-16 shrink-0 rounded-xs border border-white/10 bg-black/40 object-cover"
      />
    );
  }
  if (skin.id === 'triangles') {
    const cols = ['#2b0a1e', '#0a1f0a', '#0a1f0a', '#2b0a1e'];
    return (
      <span aria-hidden="true" className="flex h-11 w-16 shrink-0 items-stretch gap-0 overflow-hidden rounded-xs border border-white/10 bg-black p-0">
        {cols.map((c, i) => (
          <span key={i} className="relative min-w-0 flex-1" style={{ backgroundColor: c }}>
            <span className="absolute left-[3px] right-[3px] top-[10px] h-[5px] rounded-full bg-white" />
            <span className="absolute bottom-[5px] left-1/2 h-[6px] w-[6px] -translate-x-1/2 rounded-xs border border-white/80" />
          </span>
        ))}
      </span>
    );
  }
  // Argon: mini 4K column-colour swatch.
  const cols = [ARGON_COLOR_YELLOW, ARGON_COLOR_ORANGE, ARGON_COLOR_PINK, ARGON_COLOR_PURPLE];
  return (
    <span aria-hidden="true" className="flex h-11 w-16 shrink-0 items-stretch gap-0.5 overflow-hidden rounded-xs border border-white/10 bg-[#0c0d15] p-1.5">
      {cols.map((c) => (
        <span key={c} className="min-w-0 flex-1 rounded-xs" style={{ backgroundColor: c }} />
      ))}
    </span>
  );
}

export default function SkinPicker({
  settings,
  update,
  onNotification,
  onUpdateNotification,
  onErrorNotification,
}: {
  settings: GameSettings;
  update: (patch: Partial<GameSettings>) => void;
  onNotification?: ((title: string, detail: string) => string | void) | undefined;
  onUpdateNotification?: ((id: string, title: string, detail: string) => void) | undefined;
  onErrorNotification?: ((detail: string) => void) | undefined;
}) {
  const selected = getSelectedStyle(settings);
  const [oskMetas, setOskMetas] = useState<Array<{ id: string; name: string; author: string; version: string; imageCount: number }>>([]);
  const [oskStatus, setOskStatus] = useState<string | null>(null);
  const oskFileRef = useRef<HTMLInputElement | null>(null);
  const selectedOskId = isOskSkinId(settings.skinId) ? oskSkinStorageId(settings.skinId!) : null;

  const refreshOskSkins = async () => {
    setOskMetas(await storageManager.listSkinMetas());
  };
  useEffect(() => {
    void refreshOskSkins();
  }, []);

  const handleOskFile = async (file: File) => {
    setOskStatus(`Importing ${file.name}...`);
    const notificationId = onNotification?.('Import in progress', `Processing skin ${file.name}…`);
    try {
      const skin = await importOskSkin(await file.arrayBuffer());
      await storageManager.saveSkin(skin);
      await refreshOskSkins();
      update({ skinId: `osk:${skin.id}`, barSkinStyle: undefined });
      const detail = `Skin "${skin.name}" is selected for gameplay.`;
      setOskStatus(`Imported ${detail}`);
      if (notificationId && onUpdateNotification) {
        onUpdateNotification(notificationId, 'Import complete', detail);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Skin import failed.';
      setOskStatus(message);
      if (notificationId && onUpdateNotification) {
        onUpdateNotification(notificationId, 'Import failed', message);
      }
      onErrorNotification?.(message);
    }
  };

  const handleDeleteOsk = async (id: string) => {
    await storageManager.deleteSkin(id);
    evictResolvedOskSkin(id);
    if (selectedOskId === id) update({ skinId: 'argon', barSkinStyle: undefined });
    await refreshOskSkins();
  };
  const apply = (style: SkinStyleId) => update(styleSettings(style));

  return (
    <div className="w-full space-y-1.5">
      {ALL_SKINS.map((skin) => {
        const isSelected = skin.id === selected && !selectedOskId;
        const isArgon = skin.id === 'argon';
        return (
          <button
            key={skin.id}
            type="button"
            aria-pressed={isSelected}
            onClick={() => apply(skin.id)}
            className={`group flex w-full items-center gap-2.5 rounded-xs border p-2 text-left transition duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300 ${
              isSelected
                ? isArgon
                  ? 'border-cyan-400/50 bg-cyan-950/30 text-white ring-1 ring-cyan-400/30'
                  : 'border-white/40 bg-white/[0.1] text-white'
                : 'border-white/[0.08] bg-white/[0.03] text-white/70 hover:border-white/20 hover:bg-white/[0.07] hover:text-white'
            }`}
          >
            <SkinThumb skin={skin} />
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1.5">
                <span className="truncate text-[13px] font-semibold text-white">{skin.label}</span>
                <span className={`rounded-xs px-1 py-px text-[8px] font-bold uppercase tracking-wider ${
                  isArgon ? 'bg-cyan-400/20 text-cyan-200' : 'bg-amber-400/15 text-amber-200'
                }`}>
                  {skin.badge}
                </span>
              </span>
              <span className="mt-0.5 block truncate text-[11px] leading-4 text-white/55">
                {skin.subtitle}
              </span>
            </span>
            <span className="flex h-6 w-6 shrink-0 items-center justify-center">
              {isSelected ? (
                <span className={`flex h-5 w-5 items-center justify-center rounded-full shadow-md ${
                  isArgon ? 'bg-cyan-400 text-slate-950' : 'bg-white text-slate-950'
                }`}>
                  <Check className="h-3.5 w-3.5" strokeWidth={3} />
                </span>
              ) : (
                <span className="h-4 w-4 rounded-full border border-white/20 group-hover:border-white/40" />
              )}
            </span>
          </button>
        );
      })}
      <div className="pt-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold uppercase tracking-wider text-white/50">Imported .osk skins</span>
          <button
            type="button"
            onClick={() => oskFileRef.current?.click()}
            className="flex items-center gap-1.5 rounded-xs border border-white/15 bg-white/[0.05] px-2 py-1 text-[11px] font-semibold text-white/80 transition hover:border-white/30 hover:bg-white/[0.09] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            Import .osk
          </button>
          <input
            ref={oskFileRef}
            type="file"
            accept=".osk,.zip"
            className="hidden"
            aria-label="Import an osu! .osk skin file"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void handleOskFile(file);
            }}
          />
        </div>
        <p className="mt-1 text-[11px] leading-4 text-white/45">
          Gameplay only: notes, holds, keys, lanes, judgement, combo, score and accuracy sprites. Menu and song-select art is ignored. Missing elements keep the current procedural look.
        </p>
        {oskStatus && <p className="mt-1 text-[11px] leading-4 text-cyan-200/90" role="status">{oskStatus}</p>}
        {oskMetas.length === 0 ? (
          <p className="mt-1.5 text-[11px] text-white/40">No imported skins yet.</p>
        ) : (
          <div className="mt-1.5 space-y-1.5">
            {oskMetas.map((meta) => {
              const isActive = meta.id === selectedOskId;
              return (
                <div
                  key={meta.id}
                  className={`flex w-full items-center gap-2.5 rounded-xs border p-2 text-left ${
                    isActive ? 'border-cyan-400/50 bg-cyan-950/30 text-white ring-1 ring-cyan-400/30' : 'border-white/[0.08] bg-white/[0.03] text-white/70'
                  }`}
                >
                  <button
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => update({ skinId: `osk:${meta.id}`, barSkinStyle: undefined })}
                    className="flex min-w-0 flex-1 items-center gap-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300"
                  >
                    <span className="flex h-11 w-16 shrink-0 items-center justify-center rounded-xs border border-white/10 bg-black/40 text-[9px] font-bold uppercase tracking-wider text-white/50">.osk</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-semibold text-white">{meta.name}</span>
                      <span className="mt-0.5 block truncate text-[11px] leading-4 text-white/55">
                        {[meta.author ? `by ${meta.author}` : '', meta.version ? `v${meta.version}` : '', `${meta.imageCount} images`].filter(Boolean).join(' · ')}
                      </span>
                    </span>
                    {isActive && (
                      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-cyan-400 text-slate-950 shadow-md">
                        <Check className="h-3.5 w-3.5" strokeWidth={3} />
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete skin ${meta.name}`}
                    onClick={() => void handleDeleteOsk(meta.id)}
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-xs text-white/50 transition hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
