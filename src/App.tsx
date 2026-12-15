import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  Check,
  Cloud,
  Download,
  FileAudio,
  Image as ImageIcon,
  Infinity as InfinityIcon,
  LogIn,
  LogOut,
  Music,
  Palette,
  Play,
  RotateCcw,
  Save,
  Shield,
  Sliders,
  Sparkles,
  Swords,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { onAuthStateChanged, User } from 'firebase/auth';
import { parseMidiBuffer } from './audio/midiParser';
import { midiAudio } from './audio/midiSynth';
import { parseSoundFont, SoundFontBank } from './audio/soundfont';
import { ArenaPreview } from './components/ArenaPreview';
import { GameArena, PlayQueueEntry, rankColor } from './components/GameArena';
import { InputVisualizer } from './components/InputVisualizer';
import { ResultsView } from './components/ResultsView';
import { TutorialView } from './components/TutorialView';
import {
  COLOR_CUSTOMIZER_FIELDS,
  DEFAULT_SETTINGS,
  normalizeHexColor,
  resolveTheme,
  THEMES,
} from './data/themes';
import { generateAllDifficultyCharts, generateChart } from './engine/chartGenerator';
import { useGamepadMenuNav } from './engine/useGamepadMenuNav';
import { auth, signInWithGoogle, signOutUser } from './firebase';
import {
  deleteCloudPreset,
  loadCloudUserData,
  saveCloudPreset,
  saveCloudScore,
  saveCloudSettings,
} from './services/cloudSave';
import {
  ArrowStyle,
  BgVisualizerStyle,
  BoxStyle,
  ColorOverrideKey,
  Difficulty,
  DirectionMode,
  GamePhase,
  GameSettings,
  HitSoundStyle,
  ParsedSong,
  PlayStats,
  ProjectileFilter,
  ReverseBehavior,
  RotationMode,
  SavedPreset,
  ScoreRecord,
  ShieldMode,
  ShieldWidthPreset,
  SoulShape,
  SynthPreset,
  ThemeId,
  TrackAudioMix,
  TrackCadence,
  TrackSummonRule,
  TrackSummonType,
} from './types/game';
import {
  ArrowImageRotation,
  clearAllCustomSprites,
  clearSoundFontRecord,
  CustomSpriteData,
  fileToSpriteDataUrl,
  getCustomSpriteData,
  initCustomSprites,
  loadSoundFontRecord,
  saveSoundFontRecord,
  setArrowImageRotation,
  setCustomSpriteImage,
  subscribeCustomSprites,
} from './utils/customAssets';
import { exportSongAsZip, importSongFromZip } from './utils/songZip';

type LobbyTab = 'play' | 'midi' | 'themes' | 'controls' | 'tutorial';
const LOBBY_TABS: LobbyTab[] = ['play', 'midi', 'themes', 'controls', 'tutorial'];

const STORAGE_SETTINGS_KEY = 'green_soul_settings_v3';
const STORAGE_SCORES_KEY = 'green_soul_scores_v2';
const STORAGE_PRESETS_KEY = 'green_soul_presets_v1';
const STORAGE_TRACK_RULES_KEY = 'green_soul_track_rules_v1';
const STORAGE_TRACK_MIX_KEY = 'green_soul_track_mix_v1';

const VALID_SUMMON_TYPES = new Set<TrackSummonType>(['auto', 'normal', 'reverse', 'shell']);
const DIFFICULTY_OPTIONS: Array<[Difficulty, string]> = [
  ['easy', 'Easy'],
  ['normal', 'Normal'],
  ['hard', 'Hard'],
  ['undying', 'Undying'],
  ['tp-scaling', 'TP Scaling'],
];

function loadTrackSummonMap(): Record<string, Record<number, TrackSummonRule>> {
  try {
    const raw = localStorage.getItem(STORAGE_TRACK_RULES_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    const cleaned: Record<string, Record<number, TrackSummonRule>> = {};
    for (const [songId, rules] of Object.entries(parsed as Record<string, Record<string, unknown>>)) {
      if (!rules || typeof rules !== 'object') continue;
      const validSongRules: Record<number, TrackSummonRule> = {};
      for (const [trackKey, rule] of Object.entries(rules)) {
        const idx = Number(trackKey);
        if (!Number.isInteger(idx) || !rule || typeof rule !== 'object') continue;
        const r = rule as { type?: string; cadence?: string };
        if (r.type && VALID_SUMMON_TYPES.has(r.type as TrackSummonType) && r.type !== 'auto') {
          validSongRules[idx] = {
            type: r.type as TrackSummonType,
            cadence: r.cadence === 'beat' ? 'beat' : 'all',
          };
        }
      }
      if (Object.keys(validSongRules).length > 0) {
        cleaned[songId] = validSongRules;
      }
    }
    return cleaned;
  } catch {
    return {};
  }
}

function loadTrackMixMap(): Record<string, Record<number, TrackAudioMix>> {
  try {
    const raw = localStorage.getItem(STORAGE_TRACK_MIX_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    const cleaned: Record<string, Record<number, TrackAudioMix>> = {};
    for (const [songId, mixObj] of Object.entries(parsed as Record<string, Record<string, unknown>>)) {
      if (!mixObj || typeof mixObj !== 'object') continue;
      const validMix: Record<number, TrackAudioMix> = {};
      for (const [trackKey, entry] of Object.entries(mixObj)) {
        const idx = Number(trackKey);
        if (!Number.isInteger(idx) || !entry || typeof entry !== 'object') continue;
        const m = entry as { volume?: unknown; muted?: unknown };
        const vol =
          typeof m.volume === 'number' && Number.isFinite(m.volume)
            ? Math.max(0, Math.min(1.5, m.volume))
            : 1;
        const muted = Boolean(m.muted);
        if (muted || Math.abs(vol - 1) > 0.005) {
          validMix[idx] = { volume: vol, muted };
        }
      }
      if (Object.keys(validMix).length > 0) {
        cleaned[songId] = validMix;
      }
    }
    return cleaned;
  } catch {
    return {};
  }
}

function sanitizeSettings(raw: Partial<GameSettings> | null | undefined): GameSettings {
  const cleanRaw = { ...((raw ?? {}) as Record<string, unknown>) };
  delete cleanRaw.allowRings;
  delete cleanRaw.ringRate;
  delete cleanRaw.tpScalingEnabled;

  const merged = {
    ...DEFAULT_SETTINGS,
    ...(cleanRaw as Partial<GameSettings>),
    customColors: raw?.customColors ?? {},
  };
  const directionMode: DirectionMode =
    merged.directionMode === '2-way' ||
    merged.directionMode === '4-way' ||
    merged.directionMode === '8-way'
      ? merged.directionMode
      : '8-way';
  const difficulty: Difficulty =
    merged.difficulty === 'easy' ||
    merged.difficulty === 'normal' ||
    merged.difficulty === 'hard' ||
    merged.difficulty === 'undying' ||
    merged.difficulty === 'tp-scaling'
      ? merged.difficulty
      : 'normal';
  const projectileFilter: ProjectileFilter =
    merged.projectileFilter === 'mixed' ||
    merged.projectileFilter === 'only-normal' ||
    merged.projectileFilter === 'only-reverses' ||
    merged.projectileFilter === 'only-shells'
      ? merged.projectileFilter
      : 'mixed';
  const synthPreset: SynthPreset =
    merged.synthPreset === 'chiptune' ||
    merged.synthPreset === 'synthwave' ||
    merged.synthPreset === 'piano' ||
    merged.synthPreset === 'musicbox' ||
    merged.synthPreset === 'soundfont'
      ? merged.synthPreset
      : 'chiptune';
  return {
    ...merged,
    directionMode,
    difficulty,
    projectileFilter,
    synthPreset,
  };
}

function loadSettings(): GameSettings {
  try {
    const raw = localStorage.getItem(STORAGE_SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    return sanitizeSettings(JSON.parse(raw));
  } catch {
    return DEFAULT_SETTINGS;
  }
}

function loadScores(): Record<string, ScoreRecord> {
  try {
    const raw = localStorage.getItem(STORAGE_SCORES_KEY);
    if (!raw) return {};
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

function loadLocalPresets(): SavedPreset[] {
  try {
    const raw = localStorage.getItem(STORAGE_PRESETS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function formatTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export default function App() {
  const [songs, setSongs] = useState<ParsedSong[]>([]);
  const [selectedSongId, setSelectedSongId] = useState<string | null>(null);

  const [settings, setSettings] = useState<GameSettings>(loadSettings);
  const [scores, setScores] = useState<Record<string, ScoreRecord>>(loadScores);
  const [presets, setPresets] = useState<SavedPreset[]>(loadLocalPresets);
  const [presetNameInput, setPresetNameInput] = useState('');

  const [cloudUser, setCloudUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [cloudStatus, setCloudStatus] = useState<'idle' | 'syncing' | 'saved' | 'error'>('idle');
  const [cloudNotice, setCloudNotice] = useState<string | null>(null);
  const skipNextAutoSaveRef = useRef(false);

  const [phase, setPhase] = useState<GamePhase>('lobby');
  const [activeTab, setActiveTab] = useState<LobbyTab>('play');
  const [tutorialPracticeActive, setTutorialPracticeActive] = useState(false);
  const [runSeed, setRunSeed] = useState(0);
  const [lastStats, setLastStats] = useState<PlayStats | null>(null);
  const [lastSongsCleared, setLastSongsCleared] = useState(0);
  const [isNewBest, setIsNewBest] = useState(false);

  // Per-song multi-lead track selection, optional Shield 2 track, and per-instrument summon rules
  const [leadTracksMap, setLeadTracksMap] = useState<Record<string, number[]>>({});
  const [secondaryTrackMap, setSecondaryTrackMap] = useState<Record<string, number | null>>({});
  const [trackSummonMap, setTrackSummonMap] =
    useState<Record<string, Record<number, TrackSummonRule>>>(loadTrackSummonMap);
  const [trackMixMap, setTrackMixMap] =
    useState<Record<string, Record<number, TrackAudioMix>>>(loadTrackMixMap);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_TRACK_RULES_KEY, JSON.stringify(trackSummonMap));
    } catch {
      // ignore storage quota errors
    }
  }, [trackSummonMap]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_TRACK_MIX_KEY, JSON.stringify(trackMixMap));
    } catch {
      // ignore storage quota errors
    }
  }, [trackMixMap]);

  const [midiError, setMidiError] = useState<string | null>(null);
  const [isDraggingMidi, setIsDraggingMidi] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const sf2InputRef = useRef<HTMLInputElement | null>(null);
  const soulImgInputRef = useRef<HTMLInputElement | null>(null);
  const normalArrowImgInputRef = useRef<HTMLInputElement | null>(null);
  const highlightArrowImgInputRef = useRef<HTMLInputElement | null>(null);
  const reverseArrowImgInputRef = useRef<HTMLInputElement | null>(null);
  const shellImgInputRef = useRef<HTMLInputElement | null>(null);
  const lobbyMainRef = useRef<HTMLDivElement | null>(null);

  const [soundFontBank, setSoundFontBank] = useState<SoundFontBank | null>(null);
  const [soundFontError, setSoundFontError] = useState<string | null>(null);
  const [customSprites, setCustomSprites] = useState<CustomSpriteData>(() => getCustomSpriteData());
  const [spriteError, setSpriteError] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    const unsub = subscribeCustomSprites(() => {
      if (mounted) setCustomSprites({ ...getCustomSpriteData() });
    });
    void initCustomSprites().then(() => {
      if (mounted) setCustomSprites({ ...getCustomSpriteData() });
    });
    void loadSoundFontRecord().then((rec) => {
      if (!mounted || !rec) return;
      try {
        const bank = parseSoundFont(rec.buffer, rec.fileName);
        midiAudio.setSoundFont(bank);
        setSoundFontBank(bank);
      } catch {
        void clearSoundFontRecord();
      }
    });
    return () => {
      mounted = false;
      unsub();
    };
  }, []);

  const selectedSong = useMemo(
    () => (selectedSongId ? songs.find((s) => s.id === selectedSongId) ?? songs[0] ?? null : null),
    [songs, selectedSongId]
  );

  const getLeadTracksForSong = (song: ParsedSong): number[] =>
    leadTracksMap[song.id] ?? song.recommendedLeadTracks;

  const getSecondaryTrackForSong = (song: ParsedSong): number | null =>
    secondaryTrackMap[song.id] !== undefined
      ? secondaryTrackMap[song.id]
      : song.secondaryTrackIndex;

  const selectedLeadTracks = selectedSong ? getLeadTracksForSong(selectedSong) : [];
  const selectedSecondaryTrack = selectedSong ? getSecondaryTrackForSong(selectedSong) : null;
  const selectedTrackRules = useMemo(
    () => (selectedSong ? trackSummonMap[selectedSong.id] ?? {} : {}),
    [selectedSong, trackSummonMap]
  );
  const selectedTrackMix = useMemo(
    () => (selectedSong ? trackMixMap[selectedSong.id] ?? {} : {}),
    [selectedSong, trackMixMap]
  );

  const generatedChart = useMemo(() => {
    if (!selectedSong) return [];
    return generateChart(selectedSong, {
      directionMode: settings.directionMode,
      shieldMode: settings.shieldMode,
      difficulty: settings.difficulty,
      leadTrackIndices: selectedLeadTracks,
      secondaryTrackIndex: selectedSecondaryTrack,
      trackRules: selectedTrackRules,
      projectileFilter: settings.projectileFilter,
      allowNormalNotes: settings.allowNormalNotes,
      normalRate: settings.normalRate,
      allowReverseArrows: settings.allowReverseArrows,
      reverseRate: settings.reverseRate,
      reverseBehavior: settings.reverseBehavior,
      allowShells: settings.allowShells,
      shellRate: settings.shellRate,
      speedMultiplier: settings.speedMultiplier,
      dualChordRate: settings.dualChordRate,
    });
  }, [
    selectedSong,
    settings.directionMode,
    settings.shieldMode,
    settings.difficulty,
    selectedLeadTracks,
    selectedSecondaryTrack,
    selectedTrackRules,
    settings.projectileFilter,
    settings.allowNormalNotes,
    settings.normalRate,
    settings.allowReverseArrows,
    settings.reverseRate,
    settings.reverseBehavior,
    settings.allowShells,
    settings.shellRate,
    settings.speedMultiplier,
    settings.dualChordRate,
  ]);

  // Build full PlayQueueEntry list for Endless Mode & TP intensity scaling
  const playQueue: PlayQueueEntry[] = useMemo(() => {
    return songs.map((song) => {
      const leads = getLeadTracksForSong(song);
      const sec = getSecondaryTrackForSong(song);
      const rules = trackSummonMap[song.id] ?? {};
      return {
        song,
        leadTrackIndices: leads,
        trackAudioMix: trackMixMap[song.id] ?? {},
        chartsByDifficulty: generateAllDifficultyCharts(song, {
          directionMode: settings.directionMode,
          shieldMode: settings.shieldMode,
          difficulty: settings.difficulty,
          leadTrackIndices: leads,
          secondaryTrackIndex: sec,
          trackRules: rules,
          projectileFilter: settings.projectileFilter,
          allowNormalNotes: settings.allowNormalNotes,
          normalRate: settings.normalRate,
          allowReverseArrows: settings.allowReverseArrows,
          reverseRate: settings.reverseRate,
          reverseBehavior: settings.reverseBehavior,
          allowShells: settings.allowShells,
          shellRate: settings.shellRate,
          speedMultiplier: settings.speedMultiplier,
          dualChordRate: settings.dualChordRate,
        }),
      };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    songs,
    leadTracksMap,
    secondaryTrackMap,
    trackSummonMap,
    trackMixMap,
    settings.directionMode,
    settings.shieldMode,
    settings.difficulty,
    settings.projectileFilter,
    settings.allowNormalNotes,
    settings.normalRate,
    settings.allowReverseArrows,
    settings.reverseRate,
    settings.reverseBehavior,
    settings.allowShells,
    settings.shellRate,
    settings.speedMultiplier,
    settings.dualChordRate,
  ]);

  const initialQueueIndex = useMemo(() => {
    if (!selectedSong) return 0;
    const idx = playQueue.findIndex((q) => q.song.id === selectedSong.id);
    return idx >= 0 ? idx : 0;
  }, [playQueue, selectedSong]);

  const theme = resolveTheme(settings);

  // Firebase Auth & Cloud Hydration
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      setCloudUser(user);
      setAuthReady(true);

      if (!user || !user.emailVerified) {
        setCloudStatus('idle');
        return;
      }

      setCloudStatus('syncing');
      setCloudNotice(null);
      try {
        const bundle = await loadCloudUserData(user.uid);
        if (bundle.settings) {
          skipNextAutoSaveRef.current = true;
          setSettings(bundle.settings);
        } else {
          await saveCloudSettings(user.uid, settings);
        }

        if (bundle.presets.length > 0) {
          setPresets((localList) => {
            const byId = new Map<string, SavedPreset>();
            for (const p of localList) byId.set(p.id, p);
            for (const cp of bundle.presets) byId.set(cp.id, cp);
            const merged = Array.from(byId.values()).sort((a, b) => b.updatedAt - a.updatedAt);
            try {
              localStorage.setItem(STORAGE_PRESETS_KEY, JSON.stringify(merged));
            } catch {
              // ignore storage quota errors
            }
            return merged;
          });
        }

        if (Object.keys(bundle.scores).length > 0) {
          setScores((localScores) => {
            const merged = { ...localScores };
            for (const [k, rec] of Object.entries(bundle.scores)) {
              if (!merged[k] || rec.score >= merged[k].score) {
                merged[k] = rec;
              }
            }
            try {
              localStorage.setItem(STORAGE_SCORES_KEY, JSON.stringify(merged));
            } catch {
              // ignore storage errors
            }
            return merged;
          });
        }

        setCloudStatus('saved');
      } catch (err) {
        setCloudStatus('error');
        setCloudNotice(
          err instanceof Error ? 'Unable to sync cloud save data.' : 'Cloud sync failed.'
        );
      }
    });

    return () => unsub();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Save settings locally immediately + debounce cloud save
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      // ignore storage quota errors
    }
    midiAudio.setConfig({
      preset: settings.synthPreset,
      musicVolume: settings.musicVolume,
      sfxVolume: settings.sfxVolume,
    });

    if (!authReady || !cloudUser || !cloudUser.emailVerified) return;
    if (skipNextAutoSaveRef.current) {
      skipNextAutoSaveRef.current = false;
      return;
    }

    setCloudStatus('syncing');
    const timer = window.setTimeout(() => {
      void saveCloudSettings(cloudUser.uid, settings)
        .then(() => {
          setCloudStatus('saved');
          setCloudNotice(null);
        })
        .catch(() => {
          setCloudStatus('error');
          setCloudNotice('Cloud auto-save paused due to connection or permission error.');
        });
    }, 1600);

    return () => window.clearTimeout(timer);
  }, [settings, authReady, cloudUser]);

  useEffect(() => {
    if (phase !== 'lobby' || activeTab !== 'tutorial') {
      setTutorialPracticeActive(false);
    }
  }, [phase, activeTab]);

  // Sync selected song's instrument volume/mute mix to live audio engine
  useEffect(() => {
    midiAudio.setConfig({ trackMix: selectedTrackMix });
  }, [selectedTrackMix]);

  // Soft, drumless background music for whichever song is selected in the menu
  useEffect(() => {
    if (phase !== 'lobby' || !selectedSong || tutorialPracticeActive) {
      midiAudio.stopMenuPreview();
      return;
    }
    midiAudio.setConfig({ trackMix: selectedTrackMix });
    midiAudio.startMenuPreview(selectedSong, selectedLeadTracks, 1.0);
  }, [phase, selectedSong, selectedLeadTracks, selectedTrackMix, tutorialPracticeActive]);

  useEffect(() => {
    const unlock = () => midiAudio.unlockIfNeeded();
    window.addEventListener('pointerdown', unlock, { passive: true });
    window.addEventListener('keydown', unlock, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
      midiAudio.stopMenuPreview();
    };
  }, []);

  const modeKey = `${settings.directionMode}-${settings.shieldMode}-${settings.difficulty}-${settings.projectileFilter}`;
  const scoreKey = selectedSong ? `${selectedSong.id}::${modeKey}` : '';
  const currentBest = scoreKey ? scores[scoreKey] ?? null : null;

  const updateSetting = <K extends keyof GameSettings>(key: K, val: GameSettings[K]) => {
    setSettings((prev) => ({ ...prev, [key]: val }));
  };

  const updateCustomColor = (key: ColorOverrideKey, hex: string) => {
    setSettings((prev) => ({
      ...prev,
      customColors: { ...prev.customColors, [key]: hex },
    }));
  };

  const clearCustomColor = (key: ColorOverrideKey) => {
    setSettings((prev) => {
      const next = { ...prev.customColors };
      delete next[key];
      return { ...prev, customColors: next };
    });
  };

  const resetAllCustomColors = () => {
    setSettings((prev) => ({ ...prev, customColors: {} }));
  };

  const persistPresetsLocally = (next: SavedPreset[]) => {
    try {
      localStorage.setItem(STORAGE_PRESETS_KEY, JSON.stringify(next));
    } catch {
      // ignore quota errors
    }
  };

  const handleSavePreset = async (overwriteId?: string) => {
    const label = presetNameInput.trim() || `Setup ${presets.length + 1}`;
    if (authReady && cloudUser && cloudUser.emailVerified) {
      setCloudStatus('syncing');
      try {
        const saved = await saveCloudPreset(cloudUser.uid, label, settings, overwriteId);
        setPresets((prev) => {
          const filtered = prev.filter((p) => p.id !== saved.id);
          const next = [saved, ...filtered];
          persistPresetsLocally(next);
          return next;
        });
        setPresetNameInput('');
        setCloudStatus('saved');
        setCloudNotice(`Saved preset "${saved.name}" to Cloud.`);
      } catch {
        setCloudStatus('error');
        setCloudNotice('Could not save preset to Cloud.');
      }
      return;
    }

    const id =
      overwriteId ??
      `local_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const existing = presets.find((p) => p.id === id);
    const localPreset: SavedPreset = {
      id,
      name: overwriteId && existing ? existing.name : label.slice(0, 48),
      updatedAt: Date.now(),
      settings: JSON.parse(JSON.stringify(settings)) as GameSettings,
    };
    setPresets((prev) => {
      const next = [localPreset, ...prev.filter((p) => p.id !== id)];
      persistPresetsLocally(next);
      return next;
    });
    setPresetNameInput('');
    setCloudNotice(`Saved preset "${localPreset.name}" locally.`);
  };

  const handleDeletePreset = async (presetId: string) => {
    if (
      authReady &&
      cloudUser &&
      cloudUser.emailVerified &&
      !presetId.startsWith('local_')
    ) {
      setCloudStatus('syncing');
      try {
        await deleteCloudPreset(presetId);
        setCloudStatus('saved');
      } catch {
        setCloudStatus('error');
        setCloudNotice('Could not delete cloud preset.');
        return;
      }
    }
    setPresets((prev) => {
      const next = prev.filter((p) => p.id !== presetId);
      persistPresetsLocally(next);
      return next;
    });
  };

  const handleSaveCloudNow = async () => {
    if (!cloudUser || !cloudUser.emailVerified) return;
    setCloudStatus('syncing');
    try {
      await saveCloudSettings(cloudUser.uid, settings);
      setCloudStatus('saved');
      setCloudNotice('All settings & custom colors saved to Cloud.');
    } catch {
      setCloudStatus('error');
      setCloudNotice('Failed to save settings to Cloud.');
    }
  };

  const handleGoogleSignIn = async () => {
    setCloudNotice(null);
    try {
      await signInWithGoogle();
    } catch {
      setCloudNotice('Google sign-in was cancelled or blocked.');
    }
  };

  const handleSignOut = async () => {
    try {
      await signOutUser();
      setCloudNotice('Signed out. Local saves remain active.');
    } catch {
      setCloudNotice('Sign-out failed.');
    }
  };

  const handleMidiFiles = async (files: File[]) => {
    setMidiError(null);
    const validFiles = files.filter((f) => /\.(mid|midi|zip)$/i.test(f.name));
    if (validFiles.length === 0) {
      setMidiError('Please select Standard MIDI (.mid / .midi) or Song .zip files.');
      return;
    }
    try {
      const parsedSongs: ParsedSong[] = [];
      const zipLeads: Record<string, number[]> = {};
      const zipSecondary: Record<string, number | null> = {};
      const zipRules: Record<string, Record<number, TrackSummonRule>> = {};
      const zipMix: Record<string, Record<number, TrackAudioMix>> = {};
      let latestPartialSettings: Partial<GameSettings> | null = null;

      for (const f of validFiles) {
        if (/\.zip$/i.test(f.name)) {
          const imported = await importSongFromZip(f);
          parsedSongs.push(imported.song);
          zipLeads[imported.song.id] = imported.leadTracks;
          zipSecondary[imported.song.id] = imported.secondaryTrack;
          zipRules[imported.song.id] = imported.trackRules;
          zipMix[imported.song.id] = imported.trackMix;
          if (Object.keys(imported.partialSettings).length > 0) {
            latestPartialSettings = {
              ...(latestPartialSettings ?? {}),
              ...imported.partialSettings,
            };
          }
        } else {
          const buf = await f.arrayBuffer();
          parsedSongs.push(parseMidiBuffer(buf, f.name));
        }
      }

      if (Object.keys(zipLeads).length > 0) {
        setLeadTracksMap((prev) => ({ ...prev, ...zipLeads }));
      }
      if (Object.keys(zipSecondary).length > 0) {
        setSecondaryTrackMap((prev) => ({ ...prev, ...zipSecondary }));
      }
      if (Object.keys(zipRules).length > 0) {
        setTrackSummonMap((prev) => {
          const next = { ...prev };
          for (const [sid, rules] of Object.entries(zipRules)) {
            if (Object.keys(rules).length > 0) {
              next[sid] = rules;
            } else {
              delete next[sid];
            }
          }
          return next;
        });
      }
      if (Object.keys(zipMix).length > 0) {
        setTrackMixMap((prev) => {
          const next = { ...prev };
          for (const [sid, mix] of Object.entries(zipMix)) {
            if (Object.keys(mix).length > 0) {
              next[sid] = mix;
            } else {
              delete next[sid];
            }
          }
          return next;
        });
      }
      if (latestPartialSettings) {
        setSettings((prev) => sanitizeSettings({ ...prev, ...latestPartialSettings }));
      }

      setSongs((prev) => {
        const ids = new Set(parsedSongs.map((p) => p.id));
        return [...prev.filter((s) => !ids.has(s.id)), ...parsedSongs];
      });
      if (!selectedSongId && parsedSongs[0]) {
        setSelectedSongId(parsedSongs[0].id);
      } else if (parsedSongs.length === 1) {
        setSelectedSongId(parsedSongs[0].id);
      }
    } catch (err) {
      setMidiError(err instanceof Error ? err.message : 'Unable to parse MIDI or .zip file.');
    }
  };

  const handleExportSongZip = async (song: ParsedSong) => {
    setMidiError(null);
    try {
      await exportSongAsZip({
        song,
        leadTracks: getLeadTracksForSong(song),
        secondaryTrack: getSecondaryTrackForSong(song),
        trackRules: trackSummonMap[song.id] ?? {},
        trackMix: trackMixMap[song.id] ?? {},
        settings,
      });
    } catch (err) {
      setMidiError(err instanceof Error ? err.message : 'Unable to export song .zip.');
    }
  };

  const handleRemoveSong = (songId: string) => {
    setSongs((prev) => {
      const next = prev.filter((s) => s.id !== songId);
      if (selectedSongId === songId) {
        setSelectedSongId(next[0]?.id ?? null);
      }
      return next;
    });
  };

  const moveSongInQueue = (idx: number, delta: -1 | 1) => {
    setSongs((prev) => {
      const target = idx + delta;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      const [item] = copy.splice(idx, 1);
      copy.splice(target, 0, item);
      return copy;
    });
  };

  const toggleLeadTrack = (songId: string, trackIndex: number, fallback: number[]) => {
    setLeadTracksMap((prev) => {
      const current = prev[songId] ?? fallback;
      const exists = current.includes(trackIndex);
      if (exists) {
        if (current.length <= 1) return prev; // Keep at least 1 lead track active
        return { ...prev, [songId]: current.filter((i) => i !== trackIndex) };
      }
      return { ...prev, [songId]: [...current, trackIndex] };
    });
  };

  const handleSoundFontFile = async (file: File) => {
    setSoundFontError(null);
    try {
      const buffer = await file.arrayBuffer();
      const bank = parseSoundFont(buffer, file.name);
      await saveSoundFontRecord(file.name, buffer);
      midiAudio.setSoundFont(bank);
      setSoundFontBank(bank);
      updateSetting('synthPreset', 'soundfont');
    } catch (err) {
      setSoundFontError(
        err instanceof Error ? err.message : 'Unable to parse SoundFont (.sf2).'
      );
    }
  };

  const handleClearSoundFont = async () => {
    setSoundFontError(null);
    midiAudio.setSoundFont(null);
    setSoundFontBank(null);
    await clearSoundFontRecord();
    if (settings.synthPreset === 'soundfont') {
      updateSetting('synthPreset', 'chiptune');
    }
  };

  const handleSpriteUpload = async (
    target: 'soul' | 'arrowNormal' | 'arrowHighlight' | 'arrowReverse' | 'arrowShell',
    file: File
  ) => {
    setSpriteError(null);
    try {
      const dataUrl = await fileToSpriteDataUrl(file);
      await setCustomSpriteImage(target, dataUrl);
    } catch (err) {
      setSpriteError(err instanceof Error ? err.message : 'Unable to load image file.');
    }
  };

  const updateTrackSummonRule = (
    song: ParsedSong,
    trackIndex: number,
    isDrum: boolean,
    nextType: TrackSummonType,
    nextCadence?: TrackCadence
  ) => {
    setTrackSummonMap((prev) => {
      const songRules = { ...(prev[song.id] ?? {}) };
      const existing = songRules[trackIndex];
      const resolvedCadence: TrackCadence =
        nextCadence ??
        (existing && existing.type !== 'auto'
          ? existing.cadence
          : isDrum
          ? 'beat'
          : 'all');

      if (nextType === 'auto') {
        delete songRules[trackIndex];
      } else {
        songRules[trackIndex] = { type: nextType, cadence: resolvedCadence };
      }
      return { ...prev, [song.id]: songRules };
    });

    if (nextType !== 'auto') {
      setLeadTracksMap((prev) => {
        const current = prev[song.id] ?? song.recommendedLeadTracks;
        if (current.includes(trackIndex)) return prev;
        return { ...prev, [song.id]: [...current, trackIndex] };
      });
    }
  };

  const resetSongTrackRules = (songId: string) => {
    setTrackSummonMap((prev) => {
      const next = { ...prev };
      delete next[songId];
      return next;
    });
  };

  const updateTrackVolume = (songId: string, trackIndex: number, volume: number) => {
    const clamped = Math.max(0, Math.min(1.5, Math.round(volume * 100) / 100));
    setTrackMixMap((prev) => {
      const songMix = { ...(prev[songId] ?? {}) };
      const existing = songMix[trackIndex] ?? { volume: 1, muted: false };
      if (!existing.muted && Math.abs(clamped - 1) <= 0.005) {
        delete songMix[trackIndex];
      } else {
        songMix[trackIndex] = { ...existing, volume: clamped };
      }
      if (Object.keys(songMix).length === 0) {
        const next = { ...prev };
        delete next[songId];
        return next;
      }
      return { ...prev, [songId]: songMix };
    });
  };

  const toggleTrackMute = (songId: string, trackIndex: number) => {
    setTrackMixMap((prev) => {
      const songMix = { ...(prev[songId] ?? {}) };
      const existing = songMix[trackIndex] ?? { volume: 1, muted: false };
      const nextMuted = !existing.muted;
      if (!nextMuted && Math.abs(existing.volume - 1) <= 0.005) {
        delete songMix[trackIndex];
      } else {
        songMix[trackIndex] = { ...existing, muted: nextMuted };
      }
      if (Object.keys(songMix).length === 0) {
        const next = { ...prev };
        delete next[songId];
        return next;
      }
      return { ...prev, [songId]: songMix };
    });
  };

  const resetSongTrackMix = (songId: string) => {
    setTrackMixMap((prev) => {
      const next = { ...prev };
      delete next[songId];
      return next;
    });
  };

  const handleStartGame = () => {
    if (!selectedSong) {
      fileInputRef.current?.click();
      return;
    }
    if (generatedChart.length === 0) {
      const noTypesEnabled =
        settings.projectileFilter === 'mixed' &&
        !settings.allowNormalNotes &&
        !settings.allowReverseArrows &&
        !settings.allowShells;
      setMidiError(
        noTypesEnabled
          ? 'All projectile types are disabled in Mixed mode. Enable Normal, Reverses, or Shells.'
          : 'Selected tracks have no notes. Pick another track in Adv.'
      );
      return;
    }
    midiAudio.ensureContext();
    setRunSeed((n) => n + 1);
    setPhase('playing');
  };

  const handleGameFinish = (stats: PlayStats, songsCleared: number) => {
    if (!selectedSong) return;
    setLastStats(stats);
    setLastSongsCleared(songsCleared);

    const existing = scores[scoreKey];
    const beatBest =
      !settings.noFailMode &&
      !settings.endlessMode &&
      stats.cleared &&
      (!existing || stats.score > existing.score);

    setIsNewBest(beatBest);

    if (beatBest) {
      const nextRecord: ScoreRecord = {
        songId: selectedSong.id,
        songTitle: selectedSong.title,
        modeKey,
        score: stats.score,
        accuracy: stats.accuracy,
        grade: stats.grade,
        maxCombo: stats.maxCombo,
        isVsWin: stats.vsData?.winner === 'p1',
        updatedAt: Date.now(),
      };
      const updated = { ...scores, [scoreKey]: nextRecord };
      setScores(updated);
      try {
        localStorage.setItem(STORAGE_SCORES_KEY, JSON.stringify(updated));
      } catch {
        // ignore storage errors
      }
      if (authReady && cloudUser && cloudUser.emailVerified) {
        void saveCloudScore(cloudUser.uid, nextRecord).catch(() => {
          setCloudNotice('Could not sync score to Cloud.');
        });
      }
    }

    setPhase('results');
  };

  const chartBreakdown = useMemo(() => {
    let normal = 0;
    let reverse = 0;
    let shell = 0;
    for (const n of generatedChart) {
      if (n.type === 'normal') normal++;
      else if (n.type === 'reverse') reverse++;
      else if (n.type === 'shell') shell++;
    }
    return { normal, reverse, shell };
  }, [generatedChart]);

  const cycleLobbyTab = (delta: -1 | 1) => {
    setActiveTab((prev) => {
      const idx = LOBBY_TABS.indexOf(prev);
      const nextIdx = (idx + delta + LOBBY_TABS.length) % LOBBY_TABS.length;
      return LOBBY_TABS[nextIdx];
    });
  };

  const isTutorialTriggerLocked = activeTab === 'tutorial' && tutorialPracticeActive;

  const lobbyGamepad = useGamepadMenuNav({
    enabled: phase === 'lobby',
    containerRef: lobbyMainRef,
    deadzone: settings.gamepadDeadzone,
    resetKey: activeTab,
    onPrevMenu: isTutorialTriggerLocked ? undefined : () => cycleLobbyTab(-1),
    onNextMenu: isTutorialTriggerLocked ? undefined : () => cycleLobbyTab(1),
    onBack: () => {
      if (isTutorialTriggerLocked) {
        setTutorialPracticeActive(false);
      } else if (activeTab !== 'play') {
        setActiveTab('play');
      }
    },
    onStart: () => {
      if (selectedSong && generatedChart.length > 0) {
        handleStartGame();
      }
    },
    onSecondaryAction: () => {
      if (selectedSong && generatedChart.length > 0) {
        handleStartGame();
      }
    },
  });

  return (
    <div
      className="min-h-screen flex flex-col text-zinc-100 transition-colors duration-200"
      style={{ backgroundColor: theme.canvasBg }}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept=".mid,.midi,.zip"
        multiple
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          if (files.length > 0) void handleMidiFiles(files);
          e.target.value = '';
        }}
      />
      <input
        ref={sf2InputRef}
        type="file"
        accept=".sf2"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void handleSoundFontFile(file);
          e.target.value = '';
        }}
      />
      <input
        ref={soulImgInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void handleSpriteUpload('soul', file);
          e.target.value = '';
        }}
      />
      <input
        ref={normalArrowImgInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void handleSpriteUpload('arrowNormal', file);
          e.target.value = '';
        }}
      />
      <input
        ref={highlightArrowImgInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void handleSpriteUpload('arrowHighlight', file);
          e.target.value = '';
        }}
      />
      <input
        ref={reverseArrowImgInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void handleSpriteUpload('arrowReverse', file);
          e.target.value = '';
        }}
      />
      <input
        ref={shellImgInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void handleSpriteUpload('arrowShell', file);
          e.target.value = '';
        }}
      />

      {/* Top Bar Contract: 3 zones */}
      <header className="w-full border-b border-white/10 bg-black/35 backdrop-blur-sm">
        <div className="max-w-6xl mx-auto px-6 py-4 flex items-center justify-between gap-8">
          <button
            type="button"
            onClick={() => {
              midiAudio.stop();
              setPhase('lobby');
              setActiveTab('play');
            }}
            className="font-display text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0 cursor-pointer"
          >
            Green Soul Rhythm
          </button>

          {phase === 'lobby' && (
            <nav className="hidden md:flex items-center gap-5 text-sm font-medium text-zinc-400">
              {lobbyGamepad.hasGamepad && (
                <button
                  type="button"
                  onClick={() => cycleLobbyTab(-1)}
                  title="Previous menu (LT / LB)"
                  className="font-mono-tabular text-[11px] font-semibold text-zinc-300 px-1.5 py-0.5 rounded bg-zinc-900 border border-white/15 hover:border-white/30 cursor-pointer"
                >
                  LT
                </button>
              )}
              {(
                [
                  ['play', 'Basic'],
                  ['midi', 'Adv'],
                  ['themes', 'Themes'],
                  ['controls', 'Controls'],
                  ['tutorial', 'Tutorial'],
                ] as Array<[LobbyTab, string]>
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setActiveTab(id)}
                  className={`whitespace-nowrap shrink-0 pb-1 border-b-2 transition-colors cursor-pointer ${
                    activeTab === id
                      ? 'text-white border-emerald-400'
                      : 'border-transparent hover:text-zinc-200'
                  }`}
                >
                  {label}
                </button>
              ))}
              {lobbyGamepad.hasGamepad && (
                <button
                  type="button"
                  onClick={() => cycleLobbyTab(1)}
                  title="Next menu (RT / RB)"
                  className="font-mono-tabular text-[11px] font-semibold text-zinc-300 px-1.5 py-0.5 rounded bg-zinc-900 border border-white/15 hover:border-white/30 cursor-pointer"
                >
                  RT
                </button>
              )}
            </nav>
          )}

          <div className="flex items-center shrink-0">
            {phase === 'lobby' ? (
              <button
                type="button"
                onClick={handleStartGame}
                className="px-4 py-2 rounded-lg text-xs font-semibold text-zinc-950 transition-opacity hover:opacity-90 whitespace-nowrap shrink-0 flex items-center gap-1.5 cursor-pointer"
                style={{ backgroundColor: theme.uiAccent }}
              >
                {selectedSong ? (
                  <>
                    <Play className="w-3.5 h-3.5 fill-current" />
                    {settings.endlessMode ? 'Start Endless' : 'Start Battle'}
                  </>
                ) : (
                  <>
                    <Upload className="w-3.5 h-3.5" />
                    Import MIDI
                  </>
                )}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  midiAudio.stop();
                  setPhase('lobby');
                }}
                className="px-4 py-2 rounded-lg text-xs font-semibold bg-zinc-800 hover:bg-zinc-700 text-zinc-100 border border-white/10 whitespace-nowrap shrink-0 cursor-pointer"
              >
                Back to Setup
              </button>
            )}
          </div>
        </div>

        {phase === 'lobby' && (
          <div className="flex md:hidden items-center justify-center gap-4 px-4 pb-3 text-xs font-medium text-zinc-400 border-t border-white/5 pt-2.5">
            {lobbyGamepad.hasGamepad && (
              <span className="font-mono-tabular text-[10px] text-zinc-300 px-1.5 py-0.5 rounded bg-zinc-900 border border-white/15">
                LT
              </span>
            )}
            {(
              [
                ['play', 'Basic'],
                ['midi', 'Adv'],
                ['themes', 'Themes'],
                ['controls', 'Controls'],
                ['tutorial', 'Tutorial'],
              ] as Array<[LobbyTab, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                className={`whitespace-nowrap shrink-0 pb-0.5 border-b-2 ${
                  activeTab === id ? 'text-white border-emerald-400' : 'border-transparent'
                }`}
              >
                {label}
              </button>
            ))}
            {lobbyGamepad.hasGamepad && (
              <span className="font-mono-tabular text-[10px] text-zinc-300 px-1.5 py-0.5 rounded bg-zinc-900 border border-white/15">
                RT
              </span>
            )}
          </div>
        )}
      </header>

      <main className="flex-1 w-full">
        {phase === 'playing' && playQueue.length > 0 && (
          <GameArena
            key={runSeed}
            queue={playQueue}
            initialQueueIndex={initialQueueIndex}
            settings={settings}
            onFinish={handleGameFinish}
            onExit={() => setPhase('lobby')}
            onRestart={() => setRunSeed((n) => n + 1)}
          />
        )}

        {phase === 'results' && lastStats && selectedSong && (
          <ResultsView
            song={selectedSong}
            stats={lastStats}
            bestRecord={currentBest}
            isNewBest={isNewBest}
            settings={settings}
            endlessSongsCleared={lastSongsCleared}
            onReplay={() => {
              setRunSeed((n) => n + 1);
              setPhase('playing');
            }}
            onBackToLobby={(tab?: LobbyTab) => {
              if (tab) setActiveTab(tab);
              setPhase('lobby');
            }}
          />
        )}

        {phase === 'lobby' && (
          <div ref={lobbyMainRef} className="max-w-6xl mx-auto px-6 py-8 flex flex-col gap-8">
            {lobbyGamepad.hasGamepad && (
              <div className="px-4 py-2.5 rounded-lg bg-zinc-900/80 border border-white/10 text-xs text-zinc-300 flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium text-emerald-400">
                  {lobbyGamepad.isEditingSlider
                    ? 'Slider Edit Active: Left / Right adjusts value · A or B to finish'
                    : 'Controller Active'}
                </span>
                <span className="font-mono-tabular text-zinc-400">
                  D-Pad / L-Stick Move · A Select · R-Stick / A Slider · LT / RT Switch Menu · Start Battle
                </span>
              </div>
            )}
            {midiError && (
              <div className="px-4 py-3 rounded-xl bg-red-950/60 border border-red-500/30 text-sm text-red-200 flex items-center justify-between">
                <span>{midiError}</span>
                <button
                  type="button"
                  onClick={() => setMidiError(null)}
                  className="text-xs underline ml-4 cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            )}

            {/* TAB 1: SONG SELECT & MODE CONFIG */}
            {activeTab === 'play' && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
                <div className="lg:col-span-7 flex flex-col gap-6">
                  <div>
                    <h1 className="font-display text-3xl sm:text-4xl font-bold text-white tracking-tight text-balance">
                      Turn any MIDI into a Green Soul battle
                    </h1>
                    <p className="text-sm text-zinc-400 mt-2 max-w-xl leading-relaxed">
                      Import one or more MIDI files to build a single battle or continuous Endless Queue. Multiple complementary lead tracks are merged automatically so songs stay active.
                    </p>
                  </div>

                  {/* MIDI Dropzone */}
                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      setIsDraggingMidi(true);
                    }}
                    onDragLeave={() => setIsDraggingMidi(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setIsDraggingMidi(false);
                      const files = Array.from(e.dataTransfer.files ?? []);
                      if (files.length > 0) void handleMidiFiles(files);
                    }}
                    className={`rounded-xl border-2 border-dashed p-6 transition-colors flex flex-col sm:flex-row items-center justify-between gap-4 ${
                      isDraggingMidi
                        ? 'border-emerald-400 bg-emerald-500/10'
                        : 'border-white/15 bg-zinc-900/50 hover:border-white/25'
                    }`}
                  >
                    <div className="flex items-center gap-3.5">
                      <div className="w-11 h-11 rounded-lg bg-zinc-800 border border-white/10 flex items-center justify-center shrink-0">
                        <Upload className="w-5 h-5 text-emerald-400" />
                      </div>
                      <div>
                        <div className="text-sm font-semibold text-white">
                          Import MIDI or Song .zip (.mid / .midi / .zip)
                        </div>
                        <div className="text-xs text-zinc-400 mt-0.5">
                          Drop MIDIs or saved .zip bundles (MIDI + song settings) to build your queue
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="px-4 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold text-white border border-white/10 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Choose MIDI / .zip
                    </button>
                  </div>

                  {/* Imported MIDI Queue */}
                  <div className="flex flex-col gap-2.5">
                    <div className="flex items-center justify-between">
                      <h2 className="text-sm font-semibold text-zinc-200">
                        {settings.endlessMode ? 'Endless Song Queue' : 'Imported Songs'}
                      </h2>
                      <span className="text-xs text-zinc-400 font-mono-tabular">
                        {songs.length === 0
                          ? 'No MIDI loaded'
                          : `${songs.length} ${songs.length === 1 ? 'file' : 'files'} queued`}
                      </span>
                    </div>

                    {songs.length === 0 ? (
                      <div className="rounded-xl border border-white/10 bg-zinc-900/40 p-8 text-center flex flex-col items-center gap-3">
                        <Music className="w-7 h-7 text-zinc-500" />
                        <div className="text-sm font-medium text-zinc-200">
                          Your song queue is empty
                        </div>
                        <p className="text-xs text-zinc-400 max-w-md leading-relaxed">
                          Drop any Standard MIDI file above to auto-select complementary lead channels, preview audio, and jump right into battle.
                        </p>
                        <button
                          type="button"
                          onClick={() => setActiveTab('tutorial')}
                          className="mt-1 px-3.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold text-zinc-200 border border-white/10 flex items-center gap-1.5 cursor-pointer"
                        >
                          <BookOpen className="w-3.5 h-3.5 text-emerald-400" />
                          Open Tutorial &amp; Practice
                        </button>
                      </div>
                    ) : (
                      <div className="flex flex-col divide-y divide-white/8 rounded-xl border border-white/10 bg-zinc-900/60 overflow-hidden">
                        {songs.map((song, idx) => {
                          const isSelected = song.id === selectedSong?.id;
                          const rec = scores[`${song.id}::${modeKey}`];
                          const leadCount = getLeadTracksForSong(song).length;
                          return (
                            <div
                              key={song.id}
                              onClick={() => setSelectedSongId(song.id)}
                              role="button"
                              tabIndex={0}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  setSelectedSongId(song.id);
                                }
                              }}
                              className={`w-full text-left px-5 py-4 flex items-center justify-between gap-4 transition-colors cursor-pointer ${
                                isSelected ? 'bg-white/8' : 'hover:bg-white/4'
                              }`}
                            >
                              <div className="min-w-0 flex flex-col gap-1">
                                <div className="flex items-center gap-2.5">
                                  <span className="text-xs font-mono-tabular text-zinc-500 w-5 shrink-0">
                                    {idx + 1}.
                                  </span>
                                  <Music
                                    className="w-4 h-4 shrink-0"
                                    style={{ color: isSelected ? theme.uiAccent : '#71717A' }}
                                  />
                                  <span className="font-semibold text-sm text-white truncate">
                                    {song.title}
                                  </span>
                                </div>
                                <div className="text-xs text-zinc-400 flex flex-wrap items-center gap-2 pl-7">
                                  <span className="font-mono-tabular">{song.bpm} BPM</span>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-mono-tabular">{formatTime(song.duration)}</span>
                                  <span aria-hidden="true">·</span>
                                  <span>
                                    {leadCount} {leadCount === 1 ? 'lead' : 'leads'} active
                                  </span>
                                </div>
                              </div>

                              <div className="flex items-center gap-2 shrink-0">
                                {rec ? (
                                  <div className="font-mono-tabular text-xs mr-1">
                                    <span
                                      className="font-bold"
                                      style={{ color: rankColor(rec.grade) }}
                                    >
                                      {rec.grade}
                                    </span>
                                    <span className="text-zinc-400 ml-2">
                                      {rec.score.toLocaleString()}
                                    </span>
                                  </div>
                                ) : (
                                  <span className="text-xs text-zinc-500 mr-1">Unplayed</span>
                                )}
                                {songs.length > 1 && (
                                  <div className="flex items-center gap-0.5">
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        moveSongInQueue(idx, -1);
                                      }}
                                      aria-label={`Move ${song.title} up`}
                                      className="p-1 rounded text-zinc-500 hover:text-white hover:bg-white/5 cursor-pointer"
                                    >
                                      <ArrowUp className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        moveSongInQueue(idx, 1);
                                      }}
                                      aria-label={`Move ${song.title} down`}
                                      className="p-1 rounded text-zinc-500 hover:text-white hover:bg-white/5 cursor-pointer"
                                    >
                                      <ArrowDown className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                )}
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void handleExportSongZip(song);
                                  }}
                                  title={`Save ${song.title} as .zip (MIDI + song settings)`}
                                  aria-label={`Save ${song.title} as zip`}
                                  className="px-2 py-1 rounded-md bg-zinc-800 hover:bg-zinc-700 text-[11px] font-semibold text-zinc-200 border border-white/10 flex items-center gap-1 transition-colors cursor-pointer"
                                >
                                  <Download className="w-3 h-3 text-emerald-400" />
                                  .zip
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleRemoveSong(song.id);
                                  }}
                                  aria-label={`Remove ${song.title}`}
                                  className="p-1.5 rounded-md text-zinc-500 hover:text-red-400 hover:bg-white/5 transition-colors cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Fun Difficulty Modifiers Card */}
                  <div className="rounded-xl bg-zinc-900/60 border border-white/10 p-5 flex flex-col gap-3.5">
                    <div className="flex items-center justify-between">
                      <h3 className="text-sm font-semibold text-white">Challenge Modifiers</h3>
                      <span className="text-xs text-zinc-400">
                        Stackable rules for extra intensity
                      </span>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      {(
                        [
                          [
                            'modRotatingArena',
                            'Rotating Arena',
                            settings.rotationMode === 'spin'
                              ? `360° spin (${(settings.rotationSpeed ?? 1.15).toFixed(1)}x)`
                              : `±${settings.rotationDegrees ?? 28}° sway (${(settings.rotationSpeed ?? 1.15).toFixed(1)}x)`,
                          ],
                          ['modStealthArrows', 'Stealth Fade', 'Arrows fade near shield'],
                          ['modMirrorControls', 'Mirror Controls', 'Flips N↔S & E↔W'],
                          ['modShrinkBox', 'Compact Box', 'Tighter reaction space'],
                          ['modGlassSoul', 'Glass Soul', '1 HP sudden death'],
                          ['noFailMode', 'No-Fail Practice', 'Survive charts at 0 HP'],
                        ] as Array<[keyof GameSettings, string, string]>
                      ).map(([key, title, desc]) => {
                        const active = Boolean(settings[key]);
                        return (
                          <button
                            key={key}
                            type="button"
                            onClick={() => updateSetting(key, !active as never)}
                            className={`text-left p-3 rounded-lg border transition-colors cursor-pointer ${
                              active
                                ? 'bg-emerald-500/12 border-emerald-400/50 text-white'
                                : 'bg-zinc-950/70 border-white/10 text-zinc-400 hover:border-white/20'
                            }`}
                          >
                            <div className="text-xs font-semibold">{title}</div>
                            <div className="text-[11px] opacity-80 mt-0.5">{desc}</div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Cloud Save & Saved Loadout Presets */}
                  <div className="rounded-xl bg-zinc-900/60 border border-white/10 p-5 flex flex-col gap-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5">
                        <Cloud
                          className="w-4 h-4 shrink-0"
                          style={{ color: cloudUser ? theme.uiAccent : '#A1A1AA' }}
                        />
                        <div>
                          <h3 className="text-sm font-semibold text-white">
                            Cloud Save &amp; Loadout Presets
                          </h3>
                          <p className="text-[11px] text-zinc-400">
                            {cloudUser
                              ? `Signed in as ${cloudUser.displayName || cloudUser.email || 'Player'} · ${
                                  cloudStatus === 'syncing'
                                    ? 'Syncing...'
                                    : cloudStatus === 'error'
                                    ? 'Sync issue'
                                    : 'Synced'
                                }`
                              : 'Auto-saving locally — sign in with Google to sync colors, presets & high scores'}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        {cloudUser ? (
                          <>
                            <button
                              type="button"
                              onClick={() => void handleSaveCloudNow()}
                              className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold text-white border border-white/10 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                            >
                              {cloudStatus === 'saved' ? (
                                <Check className="w-3.5 h-3.5 text-emerald-400" />
                              ) : (
                                <Save className="w-3.5 h-3.5" />
                              )}
                              Save Now
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleSignOut()}
                              className="px-3 py-1.5 rounded-lg bg-zinc-950 hover:bg-zinc-800 text-xs font-semibold text-zinc-300 border border-white/10 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                            >
                              <LogOut className="w-3.5 h-3.5" />
                              Sign Out
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void handleGoogleSignIn()}
                            className="px-3.5 py-1.5 rounded-lg text-xs font-semibold text-zinc-950 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                            style={{ backgroundColor: theme.uiAccent }}
                          >
                            <LogIn className="w-3.5 h-3.5" />
                            Sign in to Cloud Save
                          </button>
                        )}
                      </div>
                    </div>

                    {cloudNotice && (
                      <div className="text-xs text-zinc-300 px-3 py-2 rounded-lg bg-zinc-950/70 border border-white/10 flex items-center justify-between gap-2">
                        <span>{cloudNotice}</span>
                        <button
                          type="button"
                          onClick={() => setCloudNotice(null)}
                          className="text-zinc-500 hover:text-white underline cursor-pointer"
                        >
                          Dismiss
                        </button>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        maxLength={48}
                        value={presetNameInput}
                        onChange={(e) => setPresetNameInput(e.target.value)}
                        placeholder="Preset name (e.g. Neo Arcade Setup)"
                        className="flex-1 min-w-[180px] px-3 py-2 rounded-lg bg-zinc-950 border border-white/10 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-emerald-400/60"
                      />
                      <button
                        type="button"
                        onClick={() => void handleSavePreset()}
                        className="px-3.5 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold text-white border border-white/10 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                      >
                        <Save className="w-3.5 h-3.5 text-emerald-400" />
                        Save Preset
                      </button>
                    </div>

                    {presets.length > 0 && (
                      <div className="flex flex-col divide-y divide-white/8 rounded-lg border border-white/10 bg-zinc-950/70 overflow-hidden">
                        {presets.map((preset) => (
                          <div
                            key={preset.id}
                            className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2"
                          >
                            <div className="min-w-0">
                              <div className="text-xs font-semibold text-white truncate">
                                {preset.name}
                              </div>
                              <div className="text-[11px] text-zinc-400 font-mono-tabular">
                                {preset.settings.directionMode} · {preset.settings.shieldMode === 'dual' ? 'VS 2P' : 'Single'} · {preset.settings.projectileFilter} · {preset.settings.themeId}
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => {
                                  setSettings(sanitizeSettings(preset.settings));
                                  setCloudNotice(`Loaded preset "${preset.name}".`);
                                }}
                                className="px-2.5 py-1 rounded bg-emerald-500/15 border border-emerald-400/40 text-emerald-300 text-[11px] font-semibold hover:bg-emerald-500/25 cursor-pointer"
                              >
                                Load
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleSavePreset(preset.id)}
                                className="px-2.5 py-1 rounded bg-zinc-800 border border-white/10 text-zinc-200 text-[11px] font-semibold hover:bg-zinc-700 cursor-pointer"
                              >
                                Overwrite
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDeletePreset(preset.id)}
                                aria-label={`Delete preset ${preset.name}`}
                                className="p-1 rounded text-zinc-500 hover:text-red-400 hover:bg-white/5 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {/* Right Column: Mode, Endless, Speed & Preview */}
                <div className="lg:col-span-5 rounded-xl bg-zinc-900/75 border border-white/10 p-6 flex flex-col gap-5">
                  <div className="flex justify-center">
                    <ArenaPreview settings={settings} />
                  </div>

                  {/* Endless Mode Toggle */}
                  <div className="p-3.5 rounded-lg bg-zinc-950/80 border border-white/10 flex flex-col gap-3">
                    <label className="flex items-center justify-between gap-3 cursor-pointer">
                      <div className="flex items-center gap-2.5">
                        <InfinityIcon className="w-4 h-4 text-emerald-400 shrink-0" />
                        <div>
                          <div className="text-xs font-semibold text-white">Endless Queue Mode</div>
                          <div className="text-[11px] text-zinc-400">
                            Loops your queue continuously while ramping tempo &amp; note speed
                          </div>
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        checked={settings.endlessMode}
                        onChange={(e) => updateSetting('endlessMode', e.target.checked)}
                        className="w-4 h-4 accent-emerald-400"
                      />
                    </label>

                    {settings.endlessMode && (
                      <div className="grid grid-cols-2 gap-3 pt-2 border-t border-white/8">
                        <div className="flex flex-col gap-1">
                          <div className="flex justify-between text-[11px]">
                            <span className="text-zinc-400">Tempo / Song</span>
                            <span className="font-mono-tabular text-zinc-200">
                              +{settings.endlessTempoStep.toFixed(2)}x
                            </span>
                          </div>
                          <input
                            type="range"
                            min="0"
                            max="0.15"
                            step="0.01"
                            value={settings.endlessTempoStep}
                            onChange={(e) =>
                              updateSetting('endlessTempoStep', parseFloat(e.target.value))
                            }
                            className="accent-emerald-400"
                          />
                        </div>
                        <div className="flex flex-col gap-1">
                          <div className="flex justify-between text-[11px]">
                            <span className="text-zinc-400">Speed / Song</span>
                            <span className="font-mono-tabular text-zinc-200">
                              +{settings.endlessSpeedStep.toFixed(2)}x
                            </span>
                          </div>
                          <input
                            type="range"
                            min="0"
                            max="0.15"
                            step="0.01"
                            value={settings.endlessSpeedStep}
                            onChange={(e) =>
                              updateSetting('endlessSpeedStep', parseFloat(e.target.value))
                            }
                            className="accent-emerald-400"
                          />
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Direction Mode */}
                  <div className="flex flex-col gap-2">
                    <label className="text-xs font-medium text-zinc-400">
                      Directional Mode
                    </label>
                    <div className="grid grid-cols-3 gap-1.5 p-1 rounded-lg bg-zinc-950 border border-white/10">
                      {(['2-way', '4-way', '8-way'] as DirectionMode[]).map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => updateSetting('directionMode', m)}
                          className={`py-2 px-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                            settings.directionMode === m
                              ? 'bg-zinc-800 text-white'
                              : 'text-zinc-400 hover:text-zinc-200'
                          }`}
                        >
                          {m === '2-way'
                            ? '2-Way L/R'
                            : m === '4-way'
                            ? '4-Way Classic'
                            : '8-Way Octo'}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Shield Mode */}
                  <div className="flex flex-col gap-2">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-medium text-zinc-400">
                        Battle Setup
                      </label>
                      {settings.shieldMode === 'dual' && (
                        <span className="text-[11px] text-amber-300 flex items-center gap-1 font-medium">
                          <Swords className="w-3 h-3" />
                          P1 (WASD) vs P2 (Arrows)
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-2 gap-1.5 p-1 rounded-lg bg-zinc-950 border border-white/10">
                      {(['single', 'dual'] as ShieldMode[]).map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => updateSetting('shieldMode', m)}
                          className={`py-2 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                            settings.shieldMode === m
                              ? 'bg-zinc-800 text-white'
                              : 'text-zinc-400 hover:text-zinc-200'
                          }`}
                        >
                          {m === 'single' ? 'Solo Green Soul' : 'Dual VS (2P)'}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Difficulty Slider */}
                  <div className="flex flex-col gap-2">
                    <div className="flex items-center justify-between text-xs">
                      <label htmlFor="difficulty-slider" className="font-medium text-zinc-400">
                        Difficulty
                      </label>
                      <span
                        className={`font-semibold ${
                          settings.difficulty === 'tp-scaling' ? 'text-amber-300' : 'text-white'
                        }`}
                      >
                        {DIFFICULTY_OPTIONS.find(([d]) => d === settings.difficulty)?.[1] ?? 'Normal'}
                      </span>
                    </div>
                    <div className="p-3 rounded-lg bg-zinc-950 border border-white/10 flex flex-col gap-2">
                      <input
                        id="difficulty-slider"
                        type="range"
                        min={0}
                        max={DIFFICULTY_OPTIONS.length - 1}
                        step={1}
                        aria-label="Difficulty"
                        value={Math.max(
                          0,
                          DIFFICULTY_OPTIONS.findIndex(([d]) => d === settings.difficulty)
                        )}
                        onChange={(e) => {
                          const entry = DIFFICULTY_OPTIONS[Number(e.target.value)];
                          if (entry) updateSetting('difficulty', entry[0]);
                        }}
                        className={`w-full cursor-pointer ${
                          settings.difficulty === 'tp-scaling'
                            ? 'accent-amber-400'
                            : 'accent-emerald-400'
                        }`}
                      />
                      <div className="grid grid-cols-5 gap-1">
                        {DIFFICULTY_OPTIONS.map(([d, label]) => (
                          <button
                            key={d}
                            type="button"
                            onClick={() => updateSetting('difficulty', d)}
                            className={`text-[10px] font-semibold py-0.5 rounded text-center transition-colors cursor-pointer whitespace-nowrap ${
                              settings.difficulty === d
                                ? d === 'tp-scaling'
                                  ? 'text-amber-300 bg-amber-500/15'
                                  : 'text-emerald-300 bg-emerald-500/15'
                                : 'text-zinc-500 hover:text-zinc-300'
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>
                    {settings.difficulty === 'tp-scaling' && (
                      <p className="text-[11px] text-amber-300/90">
                        Dynamic LV 1 (5 HP) → LV 10 (90 HP) · Click direction on hit to Graze (+5 TP) · Misses -7 TP
                      </p>
                    )}
                  </div>

                  {/* Note Speed & Tempo Speed */}
                  <div className="grid grid-cols-2 gap-4">
                    <div className="flex flex-col gap-1.5">
                      <div className="flex justify-between text-xs">
                        <span className="text-zinc-400">Note Speed</span>
                        <span className="font-mono-tabular text-white">
                          {settings.speedMultiplier.toFixed(2)}x
                        </span>
                      </div>
                      <input
                        type="range"
                        min="0.65"
                        max="1.9"
                        step="0.05"
                        value={settings.speedMultiplier}
                        onChange={(e) =>
                          updateSetting('speedMultiplier', parseFloat(e.target.value))
                        }
                        className="accent-emerald-400"
                      />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <div className="flex justify-between text-xs">
                        <span className="text-zinc-400">Tempo Speed</span>
                        <span className="font-mono-tabular text-white">
                          {settings.tempoMultiplier.toFixed(2)}x
                        </span>
                      </div>
                      <input
                        type="range"
                        min="0.75"
                        max="1.5"
                        step="0.05"
                        value={settings.tempoMultiplier}
                        onChange={(e) =>
                          updateSetting('tempoMultiplier', parseFloat(e.target.value))
                        }
                        className="accent-emerald-400"
                      />
                    </div>
                  </div>

                  {/* Projectile Filter Preset + Special Projectiles */}
                  <div className="flex flex-col gap-2">
                    <label className="text-xs font-medium text-zinc-400">
                      Projectile Mode
                    </label>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-1 p-1 rounded-lg bg-zinc-950 border border-white/10">
                      {(
                        [
                          ['mixed', 'Mixed'],
                          ['only-normal', 'Only Normal'],
                          ['only-reverses', 'Only Reverses'],
                          ['only-shells', 'Only Shells'],
                        ] as Array<[ProjectileFilter, string]>
                      ).map(([f, label]) => (
                        <button
                          key={f}
                          type="button"
                          onClick={() => updateSetting('projectileFilter', f)}
                          className={`py-1.5 px-2 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                            settings.projectileFilter === f
                              ? 'bg-zinc-800 text-white'
                              : 'text-zinc-400 hover:text-zinc-200'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>

                    {settings.projectileFilter === 'mixed' && (
                      <div className="flex flex-col gap-2 pt-1">
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                          {(
                            [
                              [
                                'allowNormalNotes',
                                'normalRate',
                                'Normal',
                                'border-sky-400/45 bg-sky-500/12 text-sky-200',
                                'accent-sky-400',
                              ],
                              [
                                'allowReverseArrows',
                                'reverseRate',
                                'Reverses',
                                'border-yellow-400/45 bg-yellow-500/12 text-yellow-200',
                                'accent-yellow-400',
                              ],
                              [
                                'allowShells',
                                'shellRate',
                                'Shells',
                                'border-orange-400/45 bg-orange-500/12 text-orange-200',
                                'accent-orange-400',
                              ],
                            ] as Array<
                              [
                                keyof GameSettings,
                                keyof GameSettings,
                                string,
                                string,
                                string,
                              ]
                            >
                          ).map(([toggleKey, rateKey, label, activeCls, sliderCls]) => {
                            const enabled = Boolean(settings[toggleKey]);
                            const rateVal = Number(settings[rateKey] ?? 0.5);
                            return (
                              <div
                                key={String(toggleKey)}
                                className={`p-2 rounded-lg border transition-colors flex flex-col gap-1.5 ${
                                  enabled
                                    ? activeCls
                                    : 'bg-zinc-950/75 border-white/10 text-zinc-500'
                                }`}
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <button
                                    type="button"
                                    onClick={() => updateSetting(toggleKey, !enabled as never)}
                                    className="text-xs font-semibold text-left flex-1 cursor-pointer flex items-center gap-1.5"
                                  >
                                    <span
                                      className={`w-2 h-2 rounded-xs ${
                                        enabled ? 'bg-current' : 'bg-zinc-600'
                                      }`}
                                    />
                                    <span>{label}</span>
                                  </button>
                                  <span className="font-mono-tabular text-[11px]">
                                    {enabled ? `${Math.round(rateVal * 100)}%` : 'Off'}
                                  </span>
                                </div>
                                <input
                                  type="range"
                                  min="0.05"
                                  max="1"
                                  step="0.05"
                                  disabled={!enabled}
                                  aria-label={`${label} intensity`}
                                  value={rateVal}
                                  onChange={(e) =>
                                    updateSetting(rateKey, parseFloat(e.target.value) as never)
                                  }
                                  className={`w-full h-1.5 ${sliderCls} ${
                                    enabled ? 'opacity-100' : 'opacity-30 cursor-not-allowed'
                                  }`}
                                />
                              </div>
                            );
                          })}
                        </div>
                        {!settings.allowNormalNotes &&
                          !settings.allowReverseArrows &&
                          !settings.allowShells && (
                            <div className="text-[11px] text-amber-300 px-2">
                              All projectile types are disabled — turn Normal, Reverses, or Shells on to play.
                            </div>
                          )}
                      </div>
                    )}

                    {(settings.projectileFilter === 'only-reverses' ||
                      (settings.projectileFilter === 'mixed' && settings.allowReverseArrows)) && (
                      <div className="flex items-center justify-between gap-2 pt-1.5">
                        <span className="text-[11px] font-medium text-zinc-400">
                          Reverse Arrow Style
                        </span>
                        <div className="grid grid-cols-2 gap-1 p-0.5 rounded-md bg-zinc-950 border border-white/10">
                          {(
                            [
                              ['flip', 'Flip 180°'],
                              ['back-shield', 'Hit from Back'],
                            ] as Array<[ReverseBehavior, string]>
                          ).map(([mode, label]) => (
                            <button
                              key={mode}
                              type="button"
                              onClick={() => updateSetting('reverseBehavior', mode)}
                              className={`px-2.5 py-1 rounded text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                                settings.reverseBehavior === mode
                                  ? 'bg-zinc-800 text-yellow-300'
                                  : 'text-zinc-400 hover:text-zinc-200'
                              }`}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>

                  {selectedSong && (
                    <div className="flex items-center justify-between text-xs text-zinc-400 pt-2 border-t border-white/8">
                      <span className="font-mono-tabular">
                        {generatedChart.length} total · {chartBreakdown.normal} norm ·{' '}
                        {chartBreakdown.reverse} rev · {chartBreakdown.shell} shell
                      </span>
                      <button
                        type="button"
                        onClick={() => setActiveTab('midi')}
                        className="text-emerald-400 hover:underline font-medium cursor-pointer whitespace-nowrap"
                      >
                        Adv Track Mapping
                      </button>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={handleStartGame}
                    className="w-full py-3 rounded-xl font-semibold text-sm text-zinc-950 flex items-center justify-center gap-2 transition-opacity hover:opacity-90 cursor-pointer"
                    style={{ backgroundColor: theme.uiAccent }}
                  >
                    {selectedSong ? (
                      <>
                        <Play className="w-4 h-4 fill-current" />
                        {settings.endlessMode
                          ? `Start Endless Run (${songs.length} ${songs.length === 1 ? 'Song' : 'Songs'})`
                          : `Start Battle (${selectedSong.title})`}
                      </>
                    ) : (
                      <>
                        <Upload className="w-4 h-4" />
                        Import a MIDI File to Play
                      </>
                    )}
                  </button>
                </div>
              </div>
            )}

            {/* TAB 2: ADV GENERATOR & INSTRUMENT MAPPING */}
            {activeTab === 'midi' && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
                <div className="lg:col-span-7 flex flex-col gap-5">
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <h2 className="font-display text-2xl font-bold text-white">
                        Adv Instrument &amp; Track Mapping
                      </h2>
                      <p className="text-xs text-zinc-400 mt-1">
                        Assign tracks as leads, or bind specific instruments (like Drums → Reverse Arrows · 1/Beat) to summon projectiles directly.
                      </p>
                    </div>
                    <div className="flex items-center gap-2 flex-wrap">
                      {selectedSong && (
                        <button
                          type="button"
                          onClick={() => void handleExportSongZip(selectedSong)}
                          className="px-3 py-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-xs font-semibold text-emerald-300 border border-emerald-400/30 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" />
                          Save .zip
                        </button>
                      )}
                      {selectedSong && Object.keys(selectedTrackRules).length > 0 && (
                        <button
                          type="button"
                          onClick={() => resetSongTrackRules(selectedSong.id)}
                          className="px-3 py-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-xs font-semibold text-zinc-300 border border-white/10 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          Reset Summons
                        </button>
                      )}
                      {selectedSong && Object.keys(selectedTrackMix).length > 0 && (
                        <button
                          type="button"
                          onClick={() => resetSongTrackMix(selectedSong.id)}
                          className="px-3 py-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-xs font-semibold text-zinc-300 border border-white/10 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          Reset Mix
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="px-4 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold text-white border border-white/10 flex items-center gap-2 whitespace-nowrap cursor-pointer"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        Load MIDI / .zip
                      </button>
                    </div>
                  </div>

                  {!selectedSong ? (
                    <div className="rounded-xl border border-white/10 bg-zinc-900/50 p-10 text-center flex flex-col items-center gap-3">
                      <FileAudio className="w-8 h-8 text-zinc-500" />
                      <div className="text-sm font-semibold text-white">
                        No MIDI file loaded yet
                      </div>
                      <p className="text-xs text-zinc-400 max-w-sm">
                        Import a `.mid`, `.midi`, or saved `.zip` bundle to inspect channels, preview instruments, and bind tracks to specific projectile types.
                      </p>
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="mt-2 px-4 py-2 rounded-lg bg-emerald-500 text-zinc-950 text-xs font-semibold cursor-pointer"
                      >
                        Choose MIDI / .zip
                      </button>
                    </div>
                  ) : (
                    <div className="flex flex-col divide-y divide-white/8 rounded-xl border border-white/10 bg-zinc-900/70 overflow-hidden">
                      {selectedSong.tracks.map((track) => {
                        const isLead = selectedLeadTracks.includes(track.index);
                        const isSecondary =
                          settings.shieldMode === 'dual' &&
                          track.index === selectedSecondaryTrack;
                        const rule = selectedTrackRules[track.index] ?? {
                          type: 'auto' as TrackSummonType,
                          cadence: 'all' as TrackCadence,
                        };
                        const hasCustomSummon = rule.type !== 'auto';
                        const mix = selectedTrackMix[track.index] ?? {
                          volume: 1,
                          muted: false,
                        };
                        const isTrackSilent = mix.muted || mix.volume <= 0.001;

                        return (
                          <div
                            key={track.index}
                            className={`p-4 flex flex-col gap-3 transition-opacity ${
                              isTrackSilent ? 'bg-zinc-950/40' : ''
                            }`}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-3">
                              <div className="flex items-center gap-3 min-w-0">
                                <FileAudio
                                  className={`w-4 h-4 shrink-0 ${
                                    isTrackSilent
                                      ? 'text-zinc-600'
                                      : hasCustomSummon
                                      ? 'text-fuchsia-400'
                                      : track.isDrum
                                      ? 'text-amber-400'
                                      : 'text-zinc-400'
                                  }`}
                                />
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <span
                                      className={`text-sm font-semibold truncate ${
                                        isTrackSilent ? 'text-zinc-400' : 'text-white'
                                      }`}
                                    >
                                      {track.name}
                                    </span>
                                    {hasCustomSummon && (
                                      <span className="px-1.5 py-0.5 rounded bg-fuchsia-500/20 border border-fuchsia-400/40 text-[10px] font-semibold uppercase tracking-wide text-fuchsia-200 whitespace-nowrap">
                                        {rule.type} · {rule.cadence === 'beat' ? '1/Beat' : 'All'}
                                      </span>
                                    )}
                                    {mix.muted ? (
                                      <span className="px-1.5 py-0.5 rounded bg-red-500/20 border border-red-400/40 text-[10px] font-semibold uppercase tracking-wide text-red-200 whitespace-nowrap">
                                        Muted
                                      </span>
                                    ) : (
                                      Math.abs(mix.volume - 1) > 0.005 && (
                                        <span className="px-1.5 py-0.5 rounded bg-sky-500/15 border border-sky-400/35 text-[10px] font-semibold font-mono-tabular text-sky-200 whitespace-nowrap">
                                          Vol {Math.round(mix.volume * 100)}%
                                        </span>
                                      )
                                    )}
                                  </div>
                                  <div className="text-xs text-zinc-400 flex items-center gap-2">
                                    <span>{track.instrument}</span>
                                    <span aria-hidden="true">·</span>
                                    <span className="font-mono-tabular">{track.noteCount} notes</span>
                                    <span aria-hidden="true">·</span>
                                    <span className="font-mono-tabular">
                                      {track.isDrum
                                        ? 'Percussion'
                                        : `Pitch ${track.minPitch}–${track.maxPitch}`}
                                    </span>
                                  </div>
                                </div>
                              </div>

                              <div className="flex flex-wrap items-center gap-2 shrink-0">
                                <button
                                  type="button"
                                  onClick={() =>
                                    midiAudio.previewTrackSnippet(selectedSong, track.index)
                                  }
                                  className="px-3 py-1.5 rounded-md bg-zinc-800 hover:bg-zinc-700 text-xs text-zinc-200 border border-white/10 flex items-center gap-1.5 cursor-pointer"
                                >
                                  <Volume2 className="w-3.5 h-3.5" />
                                  Preview
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    toggleLeadTrack(
                                      selectedSong.id,
                                      track.index,
                                      selectedSong.recommendedLeadTracks
                                    )
                                  }
                                  className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                                    isLead
                                      ? 'bg-emerald-500 text-zinc-950'
                                      : 'bg-zinc-950 text-zinc-300 border border-white/10 hover:bg-zinc-800'
                                  }`}
                                >
                                  {isLead ? 'Lead Active' : 'Add Lead'}
                                </button>
                                {settings.shieldMode === 'dual' && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setSecondaryTrackMap((prev) => ({
                                        ...prev,
                                        [selectedSong.id]: isSecondary ? null : track.index,
                                      }))
                                    }
                                    className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                                      isSecondary
                                        ? 'bg-amber-400 text-zinc-950'
                                        : 'bg-zinc-950 text-zinc-300 border border-white/10 hover:bg-zinc-800'
                                    }`}
                                  >
                                    {isSecondary ? 'Shield 2 Track' : 'Set Shield 2'}
                                  </button>
                                )}
                              </div>
                            </div>

                            {/* Per-instrument Audio Volume & Mute */}
                            <div className="flex flex-wrap items-center justify-between gap-3 pl-7 pt-1.5 border-t border-white/6">
                              <div className="flex items-center gap-2.5 flex-1 min-w-[200px]">
                                <button
                                  type="button"
                                  onClick={() => toggleTrackMute(selectedSong.id, track.index)}
                                  aria-label={mix.muted ? `Unmute ${track.name}` : `Mute ${track.name}`}
                                  className={`px-2.5 py-1 rounded-md text-[11px] font-semibold border flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors ${
                                    mix.muted
                                      ? 'bg-red-500/20 border-red-400/50 text-red-200 hover:bg-red-500/30'
                                      : 'bg-zinc-950 border-white/15 text-zinc-300 hover:bg-zinc-800'
                                  }`}
                                >
                                  {mix.muted ? (
                                    <VolumeX className="w-3.5 h-3.5 text-red-300" />
                                  ) : (
                                    <Volume2 className="w-3.5 h-3.5 text-emerald-400" />
                                  )}
                                  {mix.muted ? 'Muted' : 'Mute'}
                                </button>
                                <input
                                  type="range"
                                  aria-label={`Volume for ${track.name}`}
                                  min="0"
                                  max="1.5"
                                  step="0.05"
                                  value={mix.volume}
                                  onChange={(e) =>
                                    updateTrackVolume(
                                      selectedSong.id,
                                      track.index,
                                      parseFloat(e.target.value)
                                    )
                                  }
                                  className={`flex-1 max-w-[220px] accent-emerald-400 cursor-pointer ${
                                    mix.muted ? 'opacity-45' : ''
                                  }`}
                                />
                                <span
                                  className={`text-[11px] font-mono-tabular w-12 text-right ${
                                    mix.muted
                                      ? 'text-red-300'
                                      : mix.volume <= 0.001
                                      ? 'text-zinc-500'
                                      : 'text-zinc-200'
                                  }`}
                                >
                                  {mix.muted ? 'MUTED' : `${Math.round(mix.volume * 100)}%`}
                                </span>
                              </div>
                            </div>

                            {/* Per-instrument Projectile Summon Rule */}
                            <div className="flex flex-wrap items-center justify-between gap-2 pl-7 pt-1.5 border-t border-white/6">
                              <div className="flex items-center gap-2">
                                <span className="text-[11px] font-medium text-zinc-400">
                                  Summons:
                                </span>
                                <select
                                  aria-label={`Summon type for ${track.name}`}
                                  value={rule.type}
                                  onChange={(e) =>
                                    updateTrackSummonRule(
                                      selectedSong,
                                      track.index,
                                      track.isDrum,
                                      e.target.value as TrackSummonType
                                    )
                                  }
                                  className="px-2.5 py-1 rounded-md bg-zinc-950 border border-white/15 text-xs font-medium text-zinc-100 focus:outline-none focus:border-emerald-400 cursor-pointer"
                                >
                                  <option value="auto">Auto (Mixed Rules)</option>
                                  <option value="normal">Normal Spears</option>
                                  <option value="reverse">Reverse Arrows</option>
                                  <option value="shell">Ricochet Shells</option>
                                </select>
                              </div>

                              {hasCustomSummon && (
                                <div className="flex items-center gap-1.5">
                                  <span className="text-[11px] text-zinc-400">Cadence:</span>
                                  <div className="grid grid-cols-2 gap-0.5 p-0.5 rounded-md bg-zinc-950 border border-white/10">
                                    {(
                                      [
                                        ['all', 'All Hits'],
                                        ['beat', '1 / Beat'],
                                      ] as Array<[TrackCadence, string]>
                                    ).map(([cad, cadLabel]) => (
                                      <button
                                        key={cad}
                                        type="button"
                                        onClick={() =>
                                          updateTrackSummonRule(
                                            selectedSong,
                                            track.index,
                                            track.isDrum,
                                            rule.type,
                                            cad
                                          )
                                        }
                                        className={`px-2 py-0.5 rounded text-[11px] font-semibold cursor-pointer whitespace-nowrap ${
                                          rule.cadence === cad
                                            ? 'bg-zinc-800 text-fuchsia-300'
                                            : 'text-zinc-400 hover:text-zinc-200'
                                        }`}
                                      >
                                        {cadLabel}
                                      </button>
                                    ))}
                                  </div>
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Generator & Audio Rules */}
                <div className="lg:col-span-5 rounded-xl bg-zinc-900/75 border border-white/10 p-6 flex flex-col gap-5">
                  <div className="flex items-center gap-2">
                    <Sliders className="w-4 h-4 text-emerald-400" />
                    <h3 className="font-display text-lg font-bold text-white">
                      Adv Chart Generator
                    </h3>
                  </div>

                  {/* Projectile Filter Override in Adv */}
                  <div className="flex flex-col gap-2 pb-3 border-b border-white/8">
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-medium text-white">Projectile Filter</span>
                      <span className="text-[11px] text-zinc-400">Mixed or Single-Type Challenge</span>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-1 p-1 rounded-lg bg-zinc-950 border border-white/10">
                      {(
                        [
                          ['mixed', 'Mixed'],
                          ['only-normal', 'Only Normal'],
                          ['only-reverses', 'Only Reverses'],
                          ['only-shells', 'Only Shells'],
                        ] as Array<[ProjectileFilter, string]>
                      ).map(([f, label]) => (
                        <button
                          key={f}
                          type="button"
                          onClick={() => updateSetting('projectileFilter', f)}
                          className={`py-1.5 px-2 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                            settings.projectileFilter === f
                              ? 'bg-zinc-800 text-white'
                              : 'text-zinc-400 hover:text-zinc-200'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    {settings.projectileFilter !== 'mixed' && (
                      <div className="text-[11px] text-amber-300">
                        {`Active override: every spawned projectile uses ${settings.projectileFilter.replace('only-', '').replace('-', ' ').toUpperCase()}.`}
                      </div>
                    )}
                  </div>

                  {/* SoundFont (.sf2) Quick Loader */}
                  <div className="flex flex-col gap-2 pb-3 border-b border-white/8">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="text-sm font-medium text-white">SoundFont (.sf2)</div>
                        <div className="text-xs text-zinc-400">
                          {soundFontBank
                            ? `${soundFontBank.fileName} (${soundFontBank.presets.length} presets)`
                            : 'Play MIDI files with a custom SF2 soundbank'}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {soundFontBank && (
                          <button
                            type="button"
                            onClick={() => void handleClearSoundFont()}
                            className="p-1.5 rounded-md bg-zinc-950 hover:bg-zinc-800 text-zinc-400 hover:text-red-400 border border-white/10 cursor-pointer"
                            title="Clear SoundFont"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => sf2InputRef.current?.click()}
                          className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold text-white border border-white/10 flex items-center gap-1.5 cursor-pointer"
                        >
                          <Upload className="w-3.5 h-3.5 text-emerald-400" />
                          {soundFontBank ? 'Replace .sf2' : 'Load .sf2'}
                        </button>
                      </div>
                    </div>
                    {soundFontError && (
                      <div className="text-[11px] text-red-300">{soundFontError}</div>
                    )}
                  </div>

                  {/* Normal Notes */}
                  <div className="flex flex-col gap-2.5 pb-3 border-b border-white/8">
                    <label className="flex items-center justify-between gap-4 cursor-pointer">
                      <div>
                        <div className="text-sm font-medium text-white">Normal Spears</div>
                        <div className="text-xs text-zinc-400">
                          Standard directional projectiles — uncheck to play reverses-only in Mixed
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        checked={settings.allowNormalNotes}
                        onChange={(e) => updateSetting('allowNormalNotes', e.target.checked)}
                        className="w-4 h-4 accent-sky-400"
                      />
                    </label>
                    {settings.allowNormalNotes && (
                      <div className="flex items-center gap-3">
                        <span className="text-xs text-zinc-400 w-24 shrink-0">Intensity</span>
                        <input
                          type="range"
                          min="0.05"
                          max="1"
                          step="0.05"
                          value={settings.normalRate}
                          onChange={(e) => updateSetting('normalRate', parseFloat(e.target.value))}
                          className="w-full accent-sky-400"
                        />
                        <span className="font-mono-tabular text-xs text-zinc-200 w-10 text-right">
                          {Math.round(settings.normalRate * 100)}%
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Reverse Yellow Arrows */}
                  <div className="flex flex-col gap-2.5 pb-3 border-b border-white/8">
                    <label className="flex items-center justify-between gap-4 cursor-pointer">
                      <div>
                        <div className="text-sm font-medium text-white">Reverse Arrows (Yellow)</div>
                        <div className="text-xs text-zinc-400">
                          {settings.reverseBehavior === 'back-shield'
                            ? 'Pierce straight through the center to hit the back of your shield'
                            : 'Spears arc 180 degrees around the arena before striking'}
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        checked={settings.allowReverseArrows}
                        onChange={(e) => updateSetting('allowReverseArrows', e.target.checked)}
                        className="w-4 h-4 accent-yellow-400"
                      />
                    </label>
                    {settings.allowReverseArrows && (
                      <div className="flex items-center gap-3">
                        <span className="text-xs text-zinc-400 w-24 shrink-0">Intensity</span>
                        <input
                          type="range"
                          min="0.05"
                          max="1"
                          step="0.05"
                          value={settings.reverseRate}
                          onChange={(e) => updateSetting('reverseRate', parseFloat(e.target.value))}
                          className="w-full accent-yellow-400"
                        />
                        <span className="font-mono-tabular text-xs text-zinc-200 w-10 text-right">
                          {Math.round(settings.reverseRate * 100)}%
                        </span>
                      </div>
                    )}
                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      <span className="text-xs text-zinc-400">Reverse Mode</span>
                      <div className="grid grid-cols-2 gap-1 p-0.5 rounded-md bg-zinc-950 border border-white/10">
                        {(
                          [
                            ['flip', 'Flip 180°'],
                            ['back-shield', 'Hit from Back'],
                          ] as Array<[ReverseBehavior, string]>
                        ).map(([mode, label]) => (
                          <button
                            key={mode}
                            type="button"
                            onClick={() => updateSetting('reverseBehavior', mode)}
                            className={`px-2.5 py-1 rounded text-[11px] font-semibold transition-colors cursor-pointer ${
                              settings.reverseBehavior === mode
                                ? 'bg-zinc-800 text-yellow-300'
                                : 'text-zinc-400 hover:text-zinc-200'
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Ricochet Shells */}
                  <div className="flex flex-col gap-2.5 pb-3 border-b border-white/8">
                    <label className="flex items-center justify-between gap-4 cursor-pointer">
                      <div>
                        <div className="text-sm font-medium text-white">Ricochet Shells</div>
                        <div className="text-xs text-zinc-400">
                          Come in normally, then bounce once off your shield toward another (or the same) angle
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        checked={settings.allowShells}
                        onChange={(e) => updateSetting('allowShells', e.target.checked)}
                        className="w-4 h-4 accent-orange-400"
                      />
                    </label>
                    {settings.allowShells && (
                      <div className="flex items-center gap-3">
                        <span className="text-xs text-zinc-400 w-24 shrink-0">Intensity</span>
                        <input
                          type="range"
                          min="0.05"
                          max="1"
                          step="0.05"
                          value={settings.shellRate}
                          onChange={(e) => updateSetting('shellRate', parseFloat(e.target.value))}
                          className="w-full accent-orange-400"
                        />
                        <span className="font-mono-tabular text-xs text-zinc-200 w-10 text-right">
                          {Math.round(settings.shellRate * 100)}%
                        </span>
                      </div>
                    )}
                  </div>

                  {settings.shieldMode === 'dual' && (
                    <div className="flex flex-col gap-2">
                      <div className="flex justify-between text-xs">
                        <span className="text-zinc-400">Dual-Shield Simultaneous Chords</span>
                        <span className="font-mono-tabular text-white">
                          {Math.round(settings.dualChordRate * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min="0"
                        max="1"
                        step="0.05"
                        value={settings.dualChordRate}
                        onChange={(e) =>
                          updateSetting('dualChordRate', parseFloat(e.target.value))
                        }
                        className="w-full accent-emerald-400"
                      />
                    </div>
                  )}

                  <label className="flex items-center justify-between gap-4 py-2 border-t border-white/8 cursor-pointer">
                    <div>
                      <div className="text-sm font-medium text-white">No-Fail Practice Mode</div>
                      <div className="text-xs text-zinc-400">
                        Play through the full MIDI chart even if HP hits zero
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={settings.noFailMode}
                      onChange={(e) => updateSetting('noFailMode', e.target.checked)}
                      className="w-4 h-4 accent-emerald-400"
                    />
                  </label>

                  <label className="flex items-center justify-between gap-4 py-2 border-t border-white/8 cursor-pointer">
                    <div>
                      <div className="text-sm font-medium text-white">Shuffle Endless Queue</div>
                      <div className="text-xs text-zinc-400">
                        Pick a random next song from your queue during Endless runs
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={settings.endlessShuffle}
                      onChange={(e) => updateSetting('endlessShuffle', e.target.checked)}
                      className="w-4 h-4 accent-emerald-400"
                    />
                  </label>

                  <div className="flex flex-col gap-2 pt-2 border-t border-white/8">
                    <label className="text-xs font-medium text-zinc-400">
                      Base Soul HP (Standard / Dual VS)
                    </label>
                    <div className="grid grid-cols-2 gap-1.5 p-1 rounded-lg bg-zinc-950 border border-white/10">
                      {([20, 92] as const).map((hp) => (
                        <button
                          key={hp}
                          type="button"
                          onClick={() => updateSetting('maxHp', hp)}
                          className={`py-2 rounded-md text-xs font-semibold font-mono-tabular cursor-pointer ${
                            settings.maxHp === hp
                              ? 'bg-zinc-800 text-white'
                              : 'text-zinc-400 hover:text-zinc-200'
                          }`}
                        >
                          {hp === 20 ? '20 HP (Standard)' : '92 HP (Undying)'}
                        </button>
                      ))}
                    </div>
                    <p className="text-[11px] text-zinc-500">
                      In TP Scaling difficulty (Basic tab), solo Max HP scales dynamically from 5 (LV1) up to 90 (LV10).
                    </p>
                  </div>
                </div>
              </div>
            )}

            {/* TAB 3: THEMES & AUDIO/VISUAL CUSTOMIZATION */}
            {activeTab === 'themes' && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
                <div className="lg:col-span-7 flex flex-col gap-6">
                  {/* Shape Customization Card */}
                  <div className="rounded-xl bg-zinc-900/75 border border-white/10 p-5 flex flex-col gap-4">
                    <div>
                      <h2 className="font-display text-xl font-bold text-white">
                        Soul, Projectile &amp; Box Shapes
                      </h2>
                      <p className="text-xs text-zinc-400 mt-0.5">
                        Customize how your Soul, incoming projectiles, and battle frame look. The next incoming hit always flashes red.
                      </p>
                    </div>

                    <div className="flex flex-col gap-2">
                      <label className="text-xs font-medium text-zinc-400">Soul Shape</label>
                      <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5 p-1 rounded-lg bg-zinc-950 border border-white/10">
                        {(
                          [
                            ['heart', 'Heart'],
                            ['diamond', 'Diamond'],
                            ['star', 'Star'],
                            ['circle', 'Orb'],
                            ['shield', 'Crest'],
                            ['triangle', 'Triad'],
                          ] as Array<[SoulShape, string]>
                        ).map(([id, label]) => (
                          <button
                            key={id}
                            type="button"
                            onClick={() => updateSetting('soulShape', id)}
                            className={`py-2 px-2 rounded-md text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                              settings.soulShape === id
                                ? 'bg-zinc-800 text-white'
                                : 'text-zinc-400 hover:text-zinc-200'
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div className="flex flex-col gap-2">
                        <label className="text-xs font-medium text-zinc-400">
                          Projectile Style
                        </label>
                        <div className="grid grid-cols-4 gap-1 p-1 rounded-lg bg-zinc-950 border border-white/10">
                          {(
                            [
                              ['spear', 'Spear'],
                              ['chevron', 'Dart'],
                              ['bolt', 'Bolt'],
                              ['orb', 'Comet'],
                            ] as Array<[ArrowStyle, string]>
                          ).map(([id, label]) => (
                            <button
                              key={id}
                              type="button"
                              onClick={() => updateSetting('arrowStyle', id)}
                              className={`py-1.5 px-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                                settings.arrowStyle === id
                                  ? 'bg-zinc-800 text-white'
                                  : 'text-zinc-400 hover:text-zinc-200'
                              }`}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="flex flex-col gap-2">
                        <label className="text-xs font-medium text-zinc-400">
                          Battle Box Frame
                        </label>
                        <div className="grid grid-cols-4 gap-1 p-1 rounded-lg bg-zinc-950 border border-white/10">
                          {(
                            [
                              ['sharp', 'Sharp'],
                              ['rounded', 'Rounded'],
                              ['octagonal', 'Octagon'],
                              ['double', 'Double'],
                            ] as Array<[BoxStyle, string]>
                          ).map(([id, label]) => (
                            <button
                              key={id}
                              type="button"
                              onClick={() => updateSetting('boxStyle', id)}
                              className={`py-1.5 px-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                                settings.boxStyle === id
                                  ? 'bg-zinc-800 text-white'
                                  : 'text-zinc-400 hover:text-zinc-200'
                              }`}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    {/* Custom Sprite Images for Soul & Arrows */}
                    <div className="pt-3 border-t border-white/8 flex flex-col gap-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <ImageIcon className="w-4 h-4 text-emerald-400 shrink-0" />
                          <div>
                            <div className="text-xs font-semibold text-white">
                              Custom Soul &amp; Arrow Images
                            </div>
                            <div className="text-[11px] text-zinc-400">
                              Upload PNG, WebP, or SVG sprites (saved locally in browser)
                            </div>
                          </div>
                        </div>
                        {(customSprites.soulDataUrl ||
                          customSprites.arrowNormalDataUrl ||
                          customSprites.arrowHighlightDataUrl ||
                          customSprites.arrowReverseDataUrl ||
                          customSprites.arrowShellDataUrl) && (
                          <button
                            type="button"
                            onClick={() => void clearAllCustomSprites()}
                            className="px-2.5 py-1 rounded-md bg-zinc-950 hover:bg-zinc-800 text-[11px] font-semibold text-zinc-300 border border-white/10 flex items-center gap-1 cursor-pointer"
                          >
                            <RotateCcw className="w-3 h-3" />
                            Reset Images
                          </button>
                        )}
                      </div>

                      {spriteError && (
                        <div className="text-[11px] text-red-300">{spriteError}</div>
                      )}

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {(
                          [
                            ['soul', 'Soul Image', customSprites.soulDataUrl, soulImgInputRef],
                            [
                              'arrowNormal',
                              'Normal Arrow',
                              customSprites.arrowNormalDataUrl,
                              normalArrowImgInputRef,
                            ],
                            [
                              'arrowHighlight',
                              'Highlighted Arrow',
                              customSprites.arrowHighlightDataUrl,
                              highlightArrowImgInputRef,
                            ],
                            [
                              'arrowReverse',
                              'Reverse Arrow',
                              customSprites.arrowReverseDataUrl,
                              reverseArrowImgInputRef,
                            ],
                            [
                              'arrowShell',
                              'Shell Image',
                              customSprites.arrowShellDataUrl,
                              shellImgInputRef,
                            ],
                          ] as Array<
                            [
                              'soul' | 'arrowNormal' | 'arrowHighlight' | 'arrowReverse' | 'arrowShell',
                              string,
                              string | null,
                              React.RefObject<HTMLInputElement | null>,
                            ]
                          >
                        ).map(([slotKey, label, dataUrl, inputRef]) => (
                          <div
                            key={slotKey}
                            className="p-2.5 rounded-lg bg-zinc-950/80 border border-white/10 flex items-center justify-between gap-2"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <div className="w-8 h-8 rounded bg-zinc-900 border border-white/10 flex items-center justify-center overflow-hidden shrink-0">
                                {dataUrl ? (
                                  <img
                                    src={dataUrl}
                                    alt={label}
                                    className="w-6 h-6 object-contain"
                                  />
                                ) : (
                                  <ImageIcon className="w-3.5 h-3.5 text-zinc-600" />
                                )}
                              </div>
                              <div className="min-w-0">
                                <div className="text-[11px] font-semibold text-zinc-200 truncate">
                                  {label}
                                </div>
                                <div className="text-[10px] text-zinc-500">
                                  {dataUrl ? 'Custom' : 'Default'}
                                </div>
                              </div>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => inputRef.current?.click()}
                                className="px-2 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-[11px] font-semibold text-white cursor-pointer"
                              >
                                Pick
                              </button>
                              {dataUrl && (
                                <button
                                  type="button"
                                  onClick={() => void setCustomSpriteImage(slotKey, null)}
                                  title={`Clear ${label}`}
                                  className="p-1 rounded bg-zinc-900 hover:bg-zinc-800 text-zinc-400 hover:text-red-400 cursor-pointer"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>

                      {(customSprites.arrowNormalDataUrl ||
                        customSprites.arrowHighlightDataUrl ||
                        customSprites.arrowReverseDataUrl ||
                        customSprites.arrowShellDataUrl) && (
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                          <span className="text-[11px] text-zinc-400">
                            Arrow Sprite Base Facing (adjust if image points Up/Left instead of Right)
                          </span>
                          <div className="grid grid-cols-4 gap-1 p-0.5 rounded-md bg-zinc-950 border border-white/10">
                            {(
                              [
                                [0, '0° →'],
                                [90, '90° ↓'],
                                [180, '180° ←'],
                                [270, '270° ↑'],
                              ] as Array<[ArrowImageRotation, string]>
                            ).map(([deg, label]) => (
                              <button
                                key={deg}
                                type="button"
                                onClick={() => void setArrowImageRotation(deg)}
                                className={`px-2 py-1 rounded text-[11px] font-semibold font-mono-tabular cursor-pointer whitespace-nowrap ${
                                  customSprites.arrowRotationDeg === deg
                                    ? 'bg-zinc-800 text-emerald-300'
                                    : 'text-zinc-400 hover:text-zinc-200'
                                }`}
                              >
                                {label}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Visual Effects, Beat Pulse & Arena Motion */}
                  <div className="rounded-xl bg-zinc-900/75 border border-white/10 p-5 flex flex-col gap-4">
                    <div className="flex items-center gap-2">
                      <Sparkles className="w-4 h-4 text-emerald-400 shrink-0" />
                      <div>
                        <h3 className="font-display text-lg font-bold text-white">
                          Visual Effects &amp; Arena Motion
                        </h3>
                        <p className="text-xs text-zinc-400">
                          Tune beat pulses, background visualizers, projectile trails, and arena rotation speed/angle
                        </p>
                      </div>
                    </div>

                    {/* Beat Pulse */}
                    <div className="p-3.5 rounded-lg bg-zinc-950/75 border border-white/8 flex flex-col gap-3">
                      <label className="flex items-center justify-between gap-4 cursor-pointer">
                        <div>
                          <div className="text-xs font-semibold text-white">Beat Pulse</div>
                          <div className="text-[11px] text-zinc-400">
                            Arena box, Soul &amp; shield ring pulse subtly on every song beat
                          </div>
                        </div>
                        <input
                          type="checkbox"
                          checked={settings.beatPulseEnabled}
                          onChange={(e) => updateSetting('beatPulseEnabled', e.target.checked)}
                          className="w-4 h-4 accent-emerald-400"
                        />
                      </label>
                      {settings.beatPulseEnabled && (
                        <div className="flex items-center gap-3 pt-1 border-t border-white/8">
                          <span className="text-xs text-zinc-400 w-28 shrink-0">
                            Pulse Strength
                          </span>
                          <input
                            type="range"
                            min="0.2"
                            max="2"
                            step="0.1"
                            value={settings.beatPulseIntensity}
                            onChange={(e) =>
                              updateSetting('beatPulseIntensity', parseFloat(e.target.value))
                            }
                            className="w-full accent-emerald-400"
                          />
                          <span className="font-mono-tabular text-xs text-zinc-200 w-10 text-right">
                            {settings.beatPulseIntensity.toFixed(1)}x
                          </span>
                        </div>
                      )}
                    </div>

                    {/* Background Visualizer */}
                    <div className="flex flex-col gap-2">
                      <label className="text-xs font-medium text-zinc-400">
                        Background Visualizer
                      </label>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 p-1 rounded-lg bg-zinc-950 border border-white/10">
                        {(
                          [
                            ['off', 'Off'],
                            ['rings', 'Sonic Rings'],
                            ['bars', 'Spectrum Bars'],
                            ['starfield', 'Starfield'],
                          ] as Array<[BgVisualizerStyle, string]>
                        ).map(([id, label]) => (
                          <button
                            key={id}
                            type="button"
                            onClick={() => updateSetting('bgVisualizer', id)}
                            className={`py-1.5 px-2 rounded-md text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                              settings.bgVisualizer === id
                                ? 'bg-zinc-800 text-white'
                                : 'text-zinc-400 hover:text-zinc-200'
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Arena Rotation Controls */}
                    <div className="p-3.5 rounded-lg bg-zinc-950/75 border border-white/8 flex flex-col gap-3">
                      <label className="flex items-center justify-between gap-4 cursor-pointer">
                        <div>
                          <div className="text-xs font-semibold text-white">Rotating Arena</div>
                          <div className="text-[11px] text-zinc-400">
                            Rotate the battle frame smoothly while keeping directional controls intact
                          </div>
                        </div>
                        <input
                          type="checkbox"
                          checked={settings.modRotatingArena}
                          onChange={(e) => updateSetting('modRotatingArena', e.target.checked)}
                          className="w-4 h-4 accent-emerald-400"
                        />
                      </label>

                      <div className="flex flex-col gap-2.5 pt-2 border-t border-white/8">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs text-zinc-400">Rotation Style</span>
                          <div className="grid grid-cols-2 gap-1 p-0.5 rounded-md bg-zinc-900 border border-white/10">
                            {(
                              [
                                ['sway', 'Sway (±°)'],
                                ['spin', 'Continuous Spin'],
                              ] as Array<[RotationMode, string]>
                            ).map(([mode, label]) => (
                              <button
                                key={mode}
                                type="button"
                                onClick={() => updateSetting('rotationMode', mode)}
                                className={`px-2.5 py-1 rounded text-[11px] font-semibold cursor-pointer whitespace-nowrap ${
                                  settings.rotationMode === mode
                                    ? 'bg-zinc-800 text-emerald-300'
                                    : 'text-zinc-400 hover:text-zinc-200'
                                }`}
                              >
                                {label}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="flex items-center gap-3">
                          <span className="text-xs text-zinc-400 w-28 shrink-0">
                            Rotation Speed
                          </span>
                          <input
                            type="range"
                            min="0.2"
                            max="3.5"
                            step="0.05"
                            value={settings.rotationSpeed}
                            onChange={(e) =>
                              updateSetting('rotationSpeed', parseFloat(e.target.value))
                            }
                            className="w-full accent-emerald-400"
                          />
                          <span className="font-mono-tabular text-xs text-zinc-200 w-10 text-right">
                            {settings.rotationSpeed.toFixed(2)}x
                          </span>
                        </div>

                        {settings.rotationMode === 'sway' && (
                          <div className="flex items-center gap-3">
                            <span className="text-xs text-zinc-400 w-28 shrink-0">
                              Sway Angle
                            </span>
                            <input
                              type="range"
                              min="5"
                              max="180"
                              step="5"
                              value={settings.rotationDegrees}
                              onChange={(e) =>
                                updateSetting('rotationDegrees', parseInt(e.target.value, 10))
                              }
                              className="w-full accent-emerald-400"
                            />
                            <span className="font-mono-tabular text-xs text-zinc-200 w-10 text-right">
                              ±{settings.rotationDegrees}°
                            </span>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Additional FX Toggles & Intensity Sliders */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                      <label className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg bg-zinc-950/75 border border-white/8 cursor-pointer">
                        <span className="text-xs font-medium text-zinc-200">Projectile Trails</span>
                        <input
                          type="checkbox"
                          checked={settings.projectileTrails}
                          onChange={(e) => updateSetting('projectileTrails', e.target.checked)}
                          className="w-4 h-4 accent-emerald-400"
                        />
                      </label>
                      <label className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg bg-zinc-950/75 border border-white/8 cursor-pointer">
                        <span className="text-xs font-medium text-zinc-200">Combo Soul Aura</span>
                        <input
                          type="checkbox"
                          checked={settings.comboAuraEnabled}
                          onChange={(e) => updateSetting('comboAuraEnabled', e.target.checked)}
                          className="w-4 h-4 accent-emerald-400"
                        />
                      </label>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div className="flex flex-col gap-1.5">
                        <div className="flex justify-between text-xs">
                          <span className="text-zinc-400">Shield Glow</span>
                          <span className="font-mono-tabular text-zinc-200">
                            {Math.round(settings.shieldGlowIntensity * 100)}%
                          </span>
                        </div>
                        <input
                          type="range"
                          min="0"
                          max="2"
                          step="0.1"
                          value={settings.shieldGlowIntensity}
                          onChange={(e) =>
                            updateSetting('shieldGlowIntensity', parseFloat(e.target.value))
                          }
                          className="accent-emerald-400"
                        />
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <div className="flex justify-between text-xs">
                          <span className="text-zinc-400">Hit Sparks</span>
                          <span className="font-mono-tabular text-zinc-200">
                            {Math.round(settings.hitParticlesScale * 100)}%
                          </span>
                        </div>
                        <input
                          type="range"
                          min="0"
                          max="2"
                          step="0.1"
                          value={settings.hitParticlesScale}
                          onChange={(e) =>
                            updateSetting('hitParticlesScale', parseFloat(e.target.value))
                          }
                          className="accent-emerald-400"
                        />
                      </div>
                    </div>
                  </div>

                  {/* 10 Arena Themes */}
                  <div className="flex flex-col gap-3">
                    <div>
                      <h2 className="font-display text-2xl font-bold text-white">
                        Arena Themes
                      </h2>
                      <p className="text-xs text-zinc-400 mt-1">
                        Choose from 10 color palettes for the battle box, soul glow, spears, and shields.
                      </p>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      {(Object.keys(THEMES) as ThemeId[]).map((tid) => {
                        const t = THEMES[tid];
                        const active = settings.themeId === tid;
                        return (
                          <button
                            key={tid}
                            type="button"
                            onClick={() => updateSetting('themeId', tid)}
                            className={`text-left p-4 rounded-xl border transition-colors flex flex-col gap-2.5 cursor-pointer ${
                              active
                                ? 'bg-zinc-900 border-emerald-400'
                                : 'bg-zinc-900/50 border-white/10 hover:border-white/25'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-display font-bold text-sm text-white">
                                {t.name}
                              </span>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <span
                                  className="w-3 h-3 rounded-sm border border-white/20"
                                  style={{ backgroundColor: t.soulColor }}
                                />
                                <span
                                  className="w-3 h-3 rounded-sm border border-white/20"
                                  style={{ backgroundColor: t.shieldPrimary }}
                                />
                                <span
                                  className="w-3 h-3 rounded-sm border border-white/20"
                                  style={{ backgroundColor: t.arrowReverse }}
                                />
                              </div>
                            </div>
                            <p className="text-xs text-zinc-400 leading-relaxed">{t.subtitle}</p>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Independent 18-Color Customizer */}
                  <div className="rounded-xl bg-zinc-900/75 border border-white/10 p-5 flex flex-col gap-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-2">
                        <Palette className="w-4 h-4 text-emerald-400 shrink-0" />
                        <div>
                          <h3 className="font-display text-lg font-bold text-white">
                            Independent Color Customizer
                          </h3>
                          <p className="text-xs text-zinc-400">
                            Override any individual element color on top of your selected theme
                          </p>
                        </div>
                      </div>
                      {Object.keys(settings.customColors ?? {}).length > 0 && (
                        <button
                          type="button"
                          onClick={resetAllCustomColors}
                          className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold text-zinc-200 border border-white/10 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          Reset All Colors
                        </button>
                      )}
                    </div>

                    {(['Arena & Soul', 'Projectiles', 'Judgement & UI'] as const).map((groupName) => (
                      <div key={groupName} className="flex flex-col gap-2">
                        <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400 border-b border-white/8 pb-1">
                          {groupName}
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {COLOR_CUSTOMIZER_FIELDS.filter((f) => f.group === groupName).map(
                            (field) => {
                              const currentVal = normalizeHexColor(theme[field.key]);
                              const hasOverride = Boolean(settings.customColors?.[field.key]);
                              return (
                                <div
                                  key={field.key}
                                  className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-zinc-950/75 border border-white/8"
                                >
                                  <div className="min-w-0">
                                    <div className="text-xs font-medium text-zinc-200 truncate">
                                      {field.label}
                                    </div>
                                    <div className="text-[10px] font-mono-tabular text-zinc-500">
                                      {currentVal.toUpperCase()}
                                      {hasOverride ? ' · Custom' : ''}
                                    </div>
                                  </div>
                                  <div className="flex items-center gap-1.5 shrink-0">
                                    {hasOverride && (
                                      <button
                                        type="button"
                                        onClick={() => clearCustomColor(field.key)}
                                        title={`Reset ${field.label}`}
                                        className="p-1 rounded text-zinc-400 hover:text-white hover:bg-white/10 cursor-pointer"
                                      >
                                        <RotateCcw className="w-3 h-3" />
                                      </button>
                                    )}
                                    <input
                                      type="color"
                                      aria-label={field.label}
                                      value={currentVal}
                                      onChange={(e) =>
                                        updateCustomColor(field.key, e.target.value)
                                      }
                                      className="w-8 h-7 rounded bg-transparent border border-white/15 cursor-pointer"
                                    />
                                  </div>
                                </div>
                              );
                            }
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="lg:col-span-5 rounded-xl bg-zinc-900/75 border border-white/10 p-6 flex flex-col gap-5">
                  <div className="flex justify-center">
                    <ArenaPreview settings={settings} />
                  </div>

                  <div className="flex flex-col gap-2.5">
                    <label className="text-xs font-medium text-zinc-400">
                      MIDI Synth Instrument
                    </label>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 p-1 rounded-lg bg-zinc-950 border border-white/10">
                      {(
                        [
                          ['chiptune', '8-Bit Chiptune'],
                          ['synthwave', 'Synthwave'],
                          ['piano', 'Warm Keys'],
                          ['musicbox', 'Music Box'],
                          ['soundfont', 'Custom SF2'],
                        ] as Array<[SynthPreset, string]>
                      ).map(([id, label]) => (
                        <button
                          key={id}
                          type="button"
                          onClick={() => {
                            if (id === 'soundfont' && !soundFontBank) {
                              sf2InputRef.current?.click();
                            } else {
                              updateSetting('synthPreset', id);
                            }
                          }}
                          className={`py-2 px-1.5 rounded-md text-xs font-semibold cursor-pointer whitespace-nowrap ${
                            settings.synthPreset === id
                              ? id === 'soundfont'
                                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/40'
                                : 'bg-zinc-800 text-white'
                              : 'text-zinc-400 hover:text-zinc-200'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>

                    <div className="p-3 rounded-lg bg-zinc-950/80 border border-white/10 flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold text-white truncate">
                          {soundFontBank
                            ? soundFontBank.fileName
                            : 'No SoundFont (.sf2) loaded'}
                        </div>
                        <div className="text-[11px] text-zinc-400">
                          {soundFontBank
                            ? `${soundFontBank.presets.length} presets · ${soundFontBank.sampleCount} samples`
                            : 'Select a .sf2 file to replace synth voices'}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => sf2InputRef.current?.click()}
                          className="px-2.5 py-1.5 rounded-md bg-zinc-800 hover:bg-zinc-700 text-[11px] font-semibold text-white border border-white/10 flex items-center gap-1 cursor-pointer"
                        >
                          <Upload className="w-3 h-3 text-emerald-400" />
                          {soundFontBank ? 'Change .sf2' : 'Load .sf2'}
                        </button>
                        {soundFontBank && (
                          <button
                            type="button"
                            onClick={() => void handleClearSoundFont()}
                            title="Clear SoundFont"
                            className="p-1.5 rounded-md bg-zinc-900 hover:bg-zinc-800 text-zinc-400 hover:text-red-400 border border-white/10 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                    {soundFontError && (
                      <div className="text-[11px] text-red-300">{soundFontError}</div>
                    )}
                  </div>

                  <div className="flex flex-col gap-2">
                    <label className="text-xs font-medium text-zinc-400">
                      Shield Block Sound
                    </label>
                    <div className="grid grid-cols-4 gap-1 p-1 rounded-lg bg-zinc-950 border border-white/10">
                      {(
                        [
                          ['clank', 'Clank'],
                          ['percussion', 'Tick'],
                          ['sine', 'Chime'],
                          ['silent', 'Off'],
                        ] as Array<[HitSoundStyle, string]>
                      ).map(([id, label]) => (
                        <button
                          key={id}
                          type="button"
                          onClick={() => updateSetting('hitSoundStyle', id)}
                          className={`py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
                            settings.hitSoundStyle === id
                              ? 'bg-zinc-800 text-white'
                              : 'text-zinc-400 hover:text-zinc-200'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-col gap-2">
                    <label className="text-xs font-medium text-zinc-400">Shield Arc Size</label>
                    <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-zinc-950 border border-white/10">
                      {(['precision', 'standard', 'wide'] as ShieldWidthPreset[]).map((w) => (
                        <button
                          key={w}
                          type="button"
                          onClick={() => updateSetting('shieldWidth', w)}
                          className={`py-1.5 rounded-md text-xs font-semibold capitalize cursor-pointer ${
                            settings.shieldWidth === w
                              ? 'bg-zinc-800 text-white'
                              : 'text-zinc-400 hover:text-zinc-200'
                          }`}
                        >
                          {w}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-4">
                    <div className="flex flex-col gap-1.5">
                      <div className="flex justify-between text-xs">
                        <span className="text-zinc-400">Music Vol</span>
                        <span className="font-mono-tabular">
                          {Math.round(settings.musicVolume * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min="0"
                        max="1"
                        step="0.05"
                        value={settings.musicVolume}
                        onChange={(e) => updateSetting('musicVolume', parseFloat(e.target.value))}
                        className="accent-emerald-400"
                      />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <div className="flex justify-between text-xs">
                        <span className="text-zinc-400">SFX Vol</span>
                        <span className="font-mono-tabular">
                          {Math.round(settings.sfxVolume * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min="0"
                        max="1"
                        step="0.05"
                        value={settings.sfxVolume}
                        onChange={(e) => updateSetting('sfxVolume', parseFloat(e.target.value))}
                        className="accent-emerald-400"
                      />
                    </div>
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <div className="flex justify-between text-xs">
                      <span className="text-zinc-400">Audio Offset Calibration</span>
                      <span className="font-mono-tabular">
                        {settings.audioOffsetMs > 0
                          ? `+${settings.audioOffsetMs}`
                          : settings.audioOffsetMs}{' '}
                        ms
                      </span>
                    </div>
                    <input
                      type="range"
                      min="-200"
                      max="200"
                      step="5"
                      value={settings.audioOffsetMs}
                      onChange={(e) => updateSetting('audioOffsetMs', parseInt(e.target.value, 10))}
                      className="accent-emerald-400"
                    />
                  </div>

                  <div className="flex flex-col gap-2.5 pt-2 border-t border-white/8 text-sm">
                    <label className="flex items-center justify-between cursor-pointer">
                      <span className="text-zinc-300">Show Reticle Guide Lines</span>
                      <input
                        type="checkbox"
                        checked={settings.showGuideLines}
                        onChange={(e) => updateSetting('showGuideLines', e.target.checked)}
                        className="w-4 h-4 accent-emerald-400"
                      />
                    </label>
                    <label className="flex items-center justify-between cursor-pointer">
                      <span className="text-zinc-300">Damage Screen Shake</span>
                      <input
                        type="checkbox"
                        checked={settings.screenShake}
                        onChange={(e) => updateSetting('screenShake', e.target.checked)}
                        className="w-4 h-4 accent-emerald-400"
                      />
                    </label>
                    <label className="flex items-center justify-between cursor-pointer">
                      <span className="text-zinc-300">Show On-Screen Touch Pad</span>
                      <input
                        type="checkbox"
                        checked={settings.showOnScreenPad}
                        onChange={(e) => updateSetting('showOnScreenPad', e.target.checked)}
                        className="w-4 h-4 accent-emerald-400"
                      />
                    </label>
                  </div>
                </div>
              </div>
            )}

            {/* TAB 4: CONTROLS & GAMEPAD SUPPORT */}
            {activeTab === 'controls' && (
              <div className="flex flex-col gap-6">
                <div className="flex flex-wrap items-end justify-between gap-4">
                  <div>
                    <h2 className="font-display text-2xl font-bold text-white">
                      Keyboard &amp; Controller Support
                    </h2>
                    <p className="text-sm text-zinc-400 mt-1 max-w-2xl">
                      Full simultaneous support for WASD, Arrow Keys, Left &amp; Right Joysticks, D-Pad, and Face Buttons (ABXY / Cross-Circle-Square-Triangle). Hold two perpendicular keys or tilt diagonally for 8-way directions.
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-xs text-zinc-400">Stick Deadzone</span>
                    <input
                      type="range"
                      min="0.1"
                      max="0.6"
                      step="0.02"
                      value={settings.gamepadDeadzone}
                      onChange={(e) =>
                        updateSetting('gamepadDeadzone', parseFloat(e.target.value))
                      }
                      className="w-32 accent-emerald-400"
                    />
                    <span className="font-mono-tabular text-xs text-white w-10">
                      {settings.gamepadDeadzone.toFixed(2)}
                    </span>
                  </div>
                </div>

                <InputVisualizer
                  directionMode={settings.directionMode}
                  shieldMode={settings.shieldMode}
                  deadzone={settings.gamepadDeadzone}
                  primaryColor={theme.shieldPrimary}
                  secondaryColor={theme.shieldSecondary}
                />

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div className="p-5 rounded-xl bg-zinc-900/70 border border-white/10 flex flex-col gap-3">
                    <div className="flex items-center gap-2">
                      <Shield className="w-4 h-4" style={{ color: theme.shieldPrimary }} />
                      <h3 className="font-display font-bold text-base text-white">
                        Left / Player 1 Group (Dual VS P1)
                      </h3>
                    </div>
                    <ul className="text-sm text-zinc-300 flex flex-col gap-2">
                      <li className="flex justify-between border-b border-white/6 pb-1.5">
                        <span className="text-zinc-400">Keyboard</span>
                        <span className="font-mono-tabular">W / A / S / D (chords for diagonals)</span>
                      </li>
                      <li className="flex justify-between border-b border-white/6 pb-1.5">
                        <span className="text-zinc-400">Gamepad Analog</span>
                        <span className="font-mono-tabular">Left Joystick (2 / 4 / 8-Way)</span>
                      </li>
                      <li className="flex justify-between">
                        <span className="text-zinc-400">Gamepad Digital</span>
                        <span className="font-mono-tabular">D-Pad (Pad 1 in 2-Controller VS)</span>
                      </li>
                    </ul>
                  </div>

                  <div className="p-5 rounded-xl bg-zinc-900/70 border border-white/10 flex flex-col gap-3">
                    <div className="flex items-center gap-2">
                      <Shield
                        className="w-4 h-4"
                        style={{
                          color:
                            settings.shieldMode === 'dual'
                              ? theme.shieldSecondary
                              : theme.shieldPrimary,
                        }}
                      />
                      <h3 className="font-display font-bold text-base text-white">
                        Right / Player 2 Group (Dual VS P2)
                      </h3>
                    </div>
                    <ul className="text-sm text-zinc-300 flex flex-col gap-2">
                      <li className="flex justify-between border-b border-white/6 pb-1.5">
                        <span className="text-zinc-400">Keyboard</span>
                        <span className="font-mono-tabular">Arrow Keys (chords for diagonals)</span>
                      </li>
                      <li className="flex justify-between border-b border-white/6 pb-1.5">
                        <span className="text-zinc-400">Gamepad Analog</span>
                        <span className="font-mono-tabular">Right Stick (or Pad 2 Stick in 2P VS)</span>
                      </li>
                      <li className="flex justify-between">
                        <span className="text-zinc-400">Face Buttons</span>
                        <span className="font-mono-tabular">Y/△ Up · B/○ Right · A/✕ Down · X/□ Left</span>
                      </li>
                    </ul>
                  </div>
                </div>

                <div className="p-5 rounded-xl bg-zinc-900/70 border border-white/10 flex flex-col gap-3">
                  <h3 className="font-display font-bold text-base text-white">
                    Menu &amp; Trigger Navigation
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-2 text-sm text-zinc-300">
                    <div className="flex justify-between gap-2 border-b border-white/6 pb-1.5">
                      <span className="text-zinc-400">Move Cursor</span>
                      <span className="font-mono-tabular">D-Pad / Left Stick</span>
                    </div>
                    <div className="flex justify-between gap-2 border-b border-white/6 pb-1.5">
                      <span className="text-zinc-400">Select / Toggle</span>
                      <span className="font-mono-tabular">A / Cross</span>
                    </div>
                    <div className="flex justify-between gap-2 border-b border-white/6 pb-1.5">
                      <span className="text-zinc-400">Switch Menus</span>
                      <span className="font-mono-tabular">LT / RT (or LB / RB)</span>
                    </div>
                    <div className="flex justify-between gap-2 border-b border-white/6 pb-1.5 sm:border-b-0 sm:pb-0">
                      <span className="text-zinc-400">Adjust Slider</span>
                      <span className="font-mono-tabular">Right Stick or A + Left/Right</span>
                    </div>
                    <div className="flex justify-between gap-2 border-b border-white/6 pb-1.5 sm:border-b-0 sm:pb-0">
                      <span className="text-zinc-400">Back / Resume</span>
                      <span className="font-mono-tabular">B / Circle</span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-zinc-400">Start / Pause / Replay</span>
                      <span className="font-mono-tabular">Start / Y</span>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* TAB 5: TUTORIAL & LIVE PRACTICE */}
            {activeTab === 'tutorial' && (
              <TutorialView
                settings={settings}
                practiceActive={tutorialPracticeActive}
                onTogglePractice={setTutorialPracticeActive}
                onGoToSongs={() => {
                  setTutorialPracticeActive(false);
                  setActiveTab('play');
                }}
              />
            )}
          </div>
        )}
      </main>
    </div>
  );
}
