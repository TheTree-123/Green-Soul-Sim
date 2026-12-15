import JSZip from 'jszip';
import { parseMidiBuffer } from '../audio/midiParser';
import {
  Difficulty,
  DirectionMode,
  GameSettings,
  ParsedSong,
  ProjectileFilter,
  ReverseBehavior,
  ShieldMode,
  ShieldWidthPreset,
  TrackAudioMix,
  TrackCadence,
  TrackSummonRule,
  TrackSummonType,
} from '../types/game';

export interface SongZipSettingsSnapshot {
  directionMode: DirectionMode;
  shieldMode: ShieldMode;
  difficulty: Difficulty;
  projectileFilter: ProjectileFilter;
  allowNormalNotes: boolean;
  normalRate: number;
  allowReverseArrows: boolean;
  reverseRate: number;
  reverseBehavior: ReverseBehavior;
  allowShells: boolean;
  shellRate: number;
  speedMultiplier: number;
  tempoMultiplier: number;
  dualChordRate: number;
  shieldWidth: ShieldWidthPreset;
  maxHp: 20 | 92;
}

export interface SongZipSettingsPayload {
  version: 1;
  title: string;
  midiFileName: string;
  leadTracks: number[];
  secondaryTrack: number | null;
  trackRules: Record<number, TrackSummonRule>;
  trackMix?: Record<number, TrackAudioMix>;
  settings: SongZipSettingsSnapshot;
}

export interface ImportedSongZipResult {
  song: ParsedSong;
  leadTracks: number[];
  secondaryTrack: number | null;
  trackRules: Record<number, TrackSummonRule>;
  trackMix: Record<number, TrackAudioMix>;
  partialSettings: Partial<GameSettings>;
}

const VALID_DIRECTIONS = new Set<DirectionMode>(['2-way', '4-way', '8-way']);
const VALID_SHIELDS = new Set<ShieldMode>(['single', 'dual']);
const VALID_DIFFICULTIES = new Set<Difficulty>([
  'easy',
  'normal',
  'hard',
  'undying',
  'tp-scaling',
]);
const VALID_FILTERS = new Set<ProjectileFilter>([
  'mixed',
  'only-normal',
  'only-reverses',
  'only-shells',
]);
const VALID_REVERSE_BEHAVIORS = new Set<ReverseBehavior>(['flip', 'back-shield']);
const VALID_SHIELD_WIDTHS = new Set<ShieldWidthPreset>(['precision', 'standard', 'wide']);
const VALID_SUMMON_TYPES = new Set<TrackSummonType>(['auto', 'normal', 'reverse', 'shell']);

function clampNum(val: unknown, min: number, max: number, fallback: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.max(min, Math.min(max, val));
}

function sanitizeFilenameSlug(input: string): string {
  return (
    input
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'song'
  );
}

export async function exportSongAsZip(params: {
  song: ParsedSong;
  leadTracks: number[];
  secondaryTrack: number | null;
  trackRules: Record<number, TrackSummonRule>;
  trackMix?: Record<number, TrackAudioMix>;
  settings: GameSettings;
}): Promise<void> {
  const { song, leadTracks, secondaryTrack, trackRules, trackMix, settings } = params;

  if (!song.rawMidiData || song.rawMidiData.byteLength === 0) {
    throw new Error(
      'Original MIDI file data is unavailable for this song. Re-import the .mid file to export it as a .zip.'
    );
  }

  const slug = sanitizeFilenameSlug(song.title);
  const rawName = song.originalFileName?.split(/[/\\]/).pop() ?? '';
  const midiFileName = /\.(mid|midi)$/i.test(rawName) ? rawName : `${slug}.mid`;

  const cleanedRules: Record<number, TrackSummonRule> = {};
  for (const [key, rule] of Object.entries(trackRules)) {
    const idx = Number(key);
    if (!Number.isInteger(idx) || idx < 0 || idx >= song.tracks.length) continue;
    if (rule && rule.type !== 'auto' && VALID_SUMMON_TYPES.has(rule.type)) {
      cleanedRules[idx] = {
        type: rule.type,
        cadence: rule.cadence === 'beat' ? 'beat' : 'all',
      };
    }
  }

  const cleanedMix: Record<number, TrackAudioMix> = {};
  if (trackMix) {
    for (const [key, mix] of Object.entries(trackMix)) {
      const idx = Number(key);
      if (!Number.isInteger(idx) || idx < 0 || idx >= song.tracks.length || !mix) continue;
      const vol = clampNum(mix.volume, 0, 1.5, 1);
      const muted = Boolean(mix.muted);
      if (muted || Math.abs(vol - 1) > 0.005) {
        cleanedMix[idx] = { volume: vol, muted };
      }
    }
  }

  const payload: SongZipSettingsPayload = {
    version: 1,
    title: song.title,
    midiFileName,
    leadTracks: leadTracks.filter((idx) => Number.isInteger(idx) && idx >= 0 && idx < song.tracks.length),
    secondaryTrack:
      secondaryTrack !== null &&
      Number.isInteger(secondaryTrack) &&
      secondaryTrack >= 0 &&
      secondaryTrack < song.tracks.length
        ? secondaryTrack
        : null,
    trackRules: cleanedRules,
    trackMix: cleanedMix,
    settings: {
      directionMode: settings.directionMode,
      shieldMode: settings.shieldMode,
      difficulty: settings.difficulty,
      projectileFilter: settings.projectileFilter,
      allowNormalNotes: Boolean(settings.allowNormalNotes),
      normalRate: settings.normalRate,
      allowReverseArrows: Boolean(settings.allowReverseArrows),
      reverseRate: settings.reverseRate,
      reverseBehavior: settings.reverseBehavior,
      allowShells: Boolean(settings.allowShells),
      shellRate: settings.shellRate,
      speedMultiplier: settings.speedMultiplier,
      tempoMultiplier: settings.tempoMultiplier,
      dualChordRate: settings.dualChordRate,
      shieldWidth: settings.shieldWidth,
      maxHp: settings.maxHp,
    },
  };

  const zip = new JSZip();
  zip.file(midiFileName, song.rawMidiData);
  zip.file('song-settings.json', JSON.stringify(payload, null, 2));

  const blob = await zip.generateAsync({ type: 'blob' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `${slug}.zip`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1200);
}

export async function importSongFromZip(file: File): Promise<ImportedSongZipResult> {
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  const entries = Object.values(zip.files).filter((entry) => {
    if (entry.dir) return false;
    const norm = entry.name.replace(/\\/g, '/');
    if (norm.startsWith('__MACOSX/') || norm.includes('/__MACOSX/')) return false;
    const base = norm.split('/').pop() ?? '';
    if (base.startsWith('._')) return false;
    return true;
  });

  const midiEntries = entries
    .filter((entry) => /\.(mid|midi)$/i.test(entry.name))
    .sort((a, b) => a.name.length - b.name.length);

  if (midiEntries.length === 0) {
    throw new Error(`"${file.name}" does not contain a .mid or .midi file.`);
  }

  const midiEntry = midiEntries[0];
  const midiBuffer = await midiEntry.async('arraybuffer');
  const midiFileName = midiEntry.name.split(/[/\\]/).pop() || `${file.name}.mid`;
  const song = parseMidiBuffer(midiBuffer, midiFileName);

  const jsonEntries = entries
    .filter((entry) => /\.json$/i.test(entry.name))
    .sort((a, b) => {
      const aPreferred = /song-settings\.json$/i.test(a.name) ? 0 : 1;
      const bPreferred = /song-settings\.json$/i.test(b.name) ? 0 : 1;
      return aPreferred - bPreferred || a.name.length - b.name.length;
    });

  let leadTracks = song.recommendedLeadTracks;
  let secondaryTrack = song.secondaryTrackIndex;
  const trackRules: Record<number, TrackSummonRule> = {};
  const trackMix: Record<number, TrackAudioMix> = {};
  const partialSettings: Partial<GameSettings> = {};

  if (jsonEntries.length > 0) {
    try {
      const jsonText = await jsonEntries[0].async('string');
      const raw = JSON.parse(jsonText) as Record<string, unknown>;

      if (raw && typeof raw === 'object') {
        if (typeof raw.title === 'string' && raw.title.trim().length > 0) {
          song.title = raw.title.trim().slice(0, 120);
        }

        if (Array.isArray(raw.leadTracks)) {
          const validLeads = raw.leadTracks
            .filter(
              (idx): idx is number =>
                typeof idx === 'number' &&
                Number.isInteger(idx) &&
                idx >= 0 &&
                idx < song.tracks.length
            );
          if (validLeads.length > 0) {
            leadTracks = Array.from(new Set(validLeads));
          }
        }

        if (raw.secondaryTrack === null) {
          secondaryTrack = null;
        } else if (
          typeof raw.secondaryTrack === 'number' &&
          Number.isInteger(raw.secondaryTrack) &&
          raw.secondaryTrack >= 0 &&
          raw.secondaryTrack < song.tracks.length
        ) {
          secondaryTrack = raw.secondaryTrack;
        }

        if (raw.trackRules && typeof raw.trackRules === 'object') {
          for (const [trackKey, ruleRaw] of Object.entries(
            raw.trackRules as Record<string, unknown>
          )) {
            const idx = Number(trackKey);
            if (!Number.isInteger(idx) || idx < 0 || idx >= song.tracks.length) continue;
            if (!ruleRaw || typeof ruleRaw !== 'object') continue;
            const r = ruleRaw as { type?: unknown; cadence?: unknown };
            if (
              typeof r.type === 'string' &&
              VALID_SUMMON_TYPES.has(r.type as TrackSummonType) &&
              r.type !== 'auto'
            ) {
              const cadence: TrackCadence = r.cadence === 'beat' ? 'beat' : 'all';
              trackRules[idx] = {
                type: r.type as TrackSummonType,
                cadence,
              };
            }
          }
        }

        if (raw.trackMix && typeof raw.trackMix === 'object') {
          for (const [trackKey, mixRaw] of Object.entries(
            raw.trackMix as Record<string, unknown>
          )) {
            const idx = Number(trackKey);
            if (!Number.isInteger(idx) || idx < 0 || idx >= song.tracks.length) continue;
            if (!mixRaw || typeof mixRaw !== 'object') continue;
            const m = mixRaw as { volume?: unknown; muted?: unknown };
            const vol = clampNum(m.volume, 0, 1.5, 1);
            const muted = Boolean(m.muted);
            if (muted || Math.abs(vol - 1) > 0.005) {
              trackMix[idx] = { volume: vol, muted };
            }
          }
        }

        if (raw.settings && typeof raw.settings === 'object') {
          const s = raw.settings as Record<string, unknown>;
          if (typeof s.directionMode === 'string' && VALID_DIRECTIONS.has(s.directionMode as DirectionMode)) {
            partialSettings.directionMode = s.directionMode as DirectionMode;
          }
          if (typeof s.shieldMode === 'string' && VALID_SHIELDS.has(s.shieldMode as ShieldMode)) {
            partialSettings.shieldMode = s.shieldMode as ShieldMode;
          }
          if (typeof s.difficulty === 'string' && VALID_DIFFICULTIES.has(s.difficulty as Difficulty)) {
            partialSettings.difficulty = s.difficulty as Difficulty;
          }
          if (
            typeof s.projectileFilter === 'string' &&
            VALID_FILTERS.has(s.projectileFilter as ProjectileFilter)
          ) {
            partialSettings.projectileFilter = s.projectileFilter as ProjectileFilter;
          }
          if (typeof s.allowNormalNotes === 'boolean') {
            partialSettings.allowNormalNotes = s.allowNormalNotes;
          }
          if (typeof s.normalRate === 'number') {
            partialSettings.normalRate = clampNum(s.normalRate, 0.05, 1, 1);
          }
          if (typeof s.allowReverseArrows === 'boolean') {
            partialSettings.allowReverseArrows = s.allowReverseArrows;
          }
          if (typeof s.reverseRate === 'number') {
            partialSettings.reverseRate = clampNum(s.reverseRate, 0.05, 1, 0.45);
          }
          if (
            typeof s.reverseBehavior === 'string' &&
            VALID_REVERSE_BEHAVIORS.has(s.reverseBehavior as ReverseBehavior)
          ) {
            partialSettings.reverseBehavior = s.reverseBehavior as ReverseBehavior;
          }
          if (typeof s.allowShells === 'boolean') {
            partialSettings.allowShells = s.allowShells;
          }
          if (typeof s.shellRate === 'number') {
            partialSettings.shellRate = clampNum(s.shellRate, 0.05, 1, 0.4);
          }
          if (typeof s.speedMultiplier === 'number') {
            partialSettings.speedMultiplier = clampNum(s.speedMultiplier, 0.65, 1.9, 1);
          }
          if (typeof s.tempoMultiplier === 'number') {
            partialSettings.tempoMultiplier = clampNum(s.tempoMultiplier, 0.75, 1.5, 1);
          }
          if (typeof s.dualChordRate === 'number') {
            partialSettings.dualChordRate = clampNum(s.dualChordRate, 0, 1, 0.25);
          }
          if (
            typeof s.shieldWidth === 'string' &&
            VALID_SHIELD_WIDTHS.has(s.shieldWidth as ShieldWidthPreset)
          ) {
            partialSettings.shieldWidth = s.shieldWidth as ShieldWidthPreset;
          }
          if (s.maxHp === 20 || s.maxHp === 92) {
            partialSettings.maxHp = s.maxHp;
          }
        }
      }
    } catch {
      throw new Error(`Invalid song-settings JSON inside "${file.name}".`);
    }
  }

  return {
    song,
    leadTracks,
    secondaryTrack,
    trackRules,
    trackMix,
    partialSettings,
  };
}
