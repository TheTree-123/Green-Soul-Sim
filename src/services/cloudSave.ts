import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { COLOR_CUSTOMIZER_FIELDS, DEFAULT_SETTINGS, THEMES } from '../data/themes';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  ColorOverrideKey,
  Difficulty,
  DirectionMode,
  GameSettings,
  ProjectileFilter,
  RankGrade,
  SavedPreset,
  ScoreRecord,
  ShieldMode,
  SynthPreset,
} from '../types/game';

const VALID_COLOR_KEYS = new Set<string>(COLOR_CUSTOMIZER_FIELDS.map((f) => f.key));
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
const VALID_SYNTH_PRESETS = new Set<SynthPreset>([
  'chiptune',
  'synthwave',
  'piano',
  'musicbox',
  'soundfont',
]);

export function sanitizeCustomColors(
  colors: Partial<Record<ColorOverrideKey, string>> | undefined
): Partial<Record<ColorOverrideKey, string>> {
  const out: Partial<Record<ColorOverrideKey, string>> = {};
  if (!colors || typeof colors !== 'object') return out;
  for (const [key, val] of Object.entries(colors)) {
    if (VALID_COLOR_KEYS.has(key) && typeof val === 'string' && val.length <= 64) {
      out[key as ColorOverrideKey] = val;
    }
  }
  return out;
}

export function extractSettingsMap(settings: GameSettings): Record<string, unknown> {
  return {
    difficulty: settings.difficulty,
    allowNormalNotes: Boolean(settings.allowNormalNotes),
    normalRate: Number(settings.normalRate),
    allowReverseArrows: Boolean(settings.allowReverseArrows),
    reverseRate: Number(settings.reverseRate),
    reverseBehavior: settings.reverseBehavior,
    allowShells: Boolean(settings.allowShells),
    shellRate: Number(settings.shellRate),
    speedMultiplier: Number(settings.speedMultiplier),
    tempoMultiplier: Number(settings.tempoMultiplier),
    dualChordRate: Number(settings.dualChordRate),
    shieldWidth: settings.shieldWidth,
    synthPreset: settings.synthPreset,
    hitSoundStyle: settings.hitSoundStyle,
    musicVolume: Number(settings.musicVolume),
    sfxVolume: Number(settings.sfxVolume),
    audioOffsetMs: Number(settings.audioOffsetMs),
    gamepadDeadzone: Number(settings.gamepadDeadzone),
    noFailMode: Boolean(settings.noFailMode),
    maxHp: settings.maxHp,
    endlessMode: Boolean(settings.endlessMode),
    endlessShuffle: Boolean(settings.endlessShuffle),
    endlessTempoStep: Number(settings.endlessTempoStep),
    endlessSpeedStep: Number(settings.endlessSpeedStep),
    modRotatingArena: Boolean(settings.modRotatingArena),
    visualFx: {
      rotationMode: settings.rotationMode,
      rotationSpeed: Number(settings.rotationSpeed),
      rotationDegrees: Number(settings.rotationDegrees),
      beatPulseEnabled: Boolean(settings.beatPulseEnabled),
      beatPulseIntensity: Number(settings.beatPulseIntensity),
      bgVisualizer: settings.bgVisualizer,
      projectileTrails: Boolean(settings.projectileTrails),
      shieldGlowIntensity: Number(settings.shieldGlowIntensity),
      comboAuraEnabled: Boolean(settings.comboAuraEnabled),
      hitParticlesScale: Number(settings.hitParticlesScale),
    },
    modStealthArrows: Boolean(settings.modStealthArrows),
    modMirrorControls: Boolean(settings.modMirrorControls),
    modShrinkBox: Boolean(settings.modShrinkBox),
    modGlassSoul: Boolean(settings.modGlassSoul),
    soulShape: settings.soulShape,
    arrowStyle: settings.arrowStyle,
    boxStyle: settings.boxStyle,
    showGuideLines: Boolean(settings.showGuideLines),
    screenShake: Boolean(settings.screenShake),
    showOnScreenPad: Boolean(settings.showOnScreenPad),
  };
}

export function hydrateSettingsFromCloud(data: Record<string, unknown>): GameSettings {
  const rawMap =
    data.settingsMap && typeof data.settingsMap === 'object'
      ? (data.settingsMap as Record<string, unknown>)
      : {};
  const visualFx =
    rawMap.visualFx && typeof rawMap.visualFx === 'object'
      ? (rawMap.visualFx as Partial<GameSettings>)
      : {};
  const map = rawMap as Partial<GameSettings>;
  const themeId =
    typeof data.themeId === 'string' && data.themeId in THEMES
      ? (data.themeId as GameSettings['themeId'])
      : DEFAULT_SETTINGS.themeId;
  const directionMode = VALID_DIRECTIONS.has(data.directionMode as DirectionMode)
    ? (data.directionMode as DirectionMode)
    : DEFAULT_SETTINGS.directionMode;
  const shieldMode = VALID_SHIELDS.has(data.shieldMode as ShieldMode)
    ? (data.shieldMode as ShieldMode)
    : DEFAULT_SETTINGS.shieldMode;
  const rawDifficulty =
    typeof data.difficulty === 'string' ? data.difficulty : map.difficulty;
  const difficulty = VALID_DIFFICULTIES.has(rawDifficulty as Difficulty)
    ? (rawDifficulty as Difficulty)
    : DEFAULT_SETTINGS.difficulty;
  const projectileFilter = VALID_FILTERS.has(data.projectileFilter as ProjectileFilter)
    ? (data.projectileFilter as ProjectileFilter)
    : DEFAULT_SETTINGS.projectileFilter;
  const synthPreset = VALID_SYNTH_PRESETS.has(map.synthPreset as SynthPreset)
    ? (map.synthPreset as SynthPreset)
    : DEFAULT_SETTINGS.synthPreset;

  const merged: GameSettings = {
    ...DEFAULT_SETTINGS,
    ...map,
    ...visualFx,
    themeId,
    directionMode,
    shieldMode,
    difficulty,
    projectileFilter,
    synthPreset,
    customColors: sanitizeCustomColors(
      data.customColors as Partial<Record<ColorOverrideKey, string>> | undefined
    ),
  };
  delete (merged as unknown as Record<string, unknown>).visualFx;
  delete (merged as unknown as Record<string, unknown>).allowRings;
  delete (merged as unknown as Record<string, unknown>).ringRate;
  delete (merged as unknown as Record<string, unknown>).tpScalingEnabled;
  return merged;
}

function fnv1aHash(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(36)}_${(h2 >>> 0).toString(36)}`;
}

function timestampToMs(val: unknown): number {
  if (val && typeof val === 'object' && 'toMillis' in val) {
    return (val as { toMillis: () => number }).toMillis();
  }
  if (typeof val === 'number') return val;
  return Date.now();
}

export interface CloudUserBundle {
  settings: GameSettings | null;
  presets: SavedPreset[];
  scores: Record<string, ScoreRecord>;
}

export async function loadCloudUserData(uid: string): Promise<CloudUserBundle> {
  let cloudSettings: GameSettings | null = null;
  const presets: SavedPreset[] = [];
  const scores: Record<string, ScoreRecord> = {};

  const settingsPath = `userSettings/${uid}`;
  try {
    const settingsSnap = await getDoc(doc(db, 'userSettings', uid));
    if (settingsSnap.exists()) {
      cloudSettings = hydrateSettingsFromCloud(settingsSnap.data());
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, settingsPath);
  }

  try {
    const presetsQuery = query(
      collection(db, 'userPresets'),
      where('ownerId', '==', uid),
      limit(30)
    );
    const presetsSnap = await getDocs(presetsQuery);
    presetsSnap.forEach((docSnap) => {
      const data = docSnap.data();
      presets.push({
        id: docSnap.id,
        name: typeof data.name === 'string' ? data.name : 'Saved Preset',
        updatedAt: timestampToMs(data.updatedAt),
        settings: hydrateSettingsFromCloud(data),
      });
    });
    presets.sort((a, b) => b.updatedAt - a.updatedAt);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'userPresets');
  }

  try {
    const scoresQuery = query(
      collection(db, 'userScores'),
      where('ownerId', '==', uid),
      limit(100)
    );
    const scoresSnap = await getDocs(scoresQuery);
    scoresSnap.forEach((docSnap) => {
      const data = docSnap.data();
      const songId = typeof data.songId === 'string' ? data.songId : '';
      const modeKey = typeof data.modeKey === 'string' ? data.modeKey : '';
      if (!songId || !modeKey) return;
      scores[`${songId}::${modeKey}`] = {
        songId,
        songTitle: typeof data.songTitle === 'string' ? data.songTitle : undefined,
        modeKey,
        score: typeof data.score === 'number' ? data.score : 0,
        accuracy: typeof data.accuracy === 'number' ? data.accuracy : 0,
        grade: (data.grade as RankGrade) ?? 'C',
        maxCombo: typeof data.maxCombo === 'number' ? data.maxCombo : 0,
        isVsWin: Boolean(data.isVsWin),
        updatedAt: timestampToMs(data.updatedAt),
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'userScores');
  }

  return { settings: cloudSettings, presets, scores };
}

export async function saveCloudSettings(
  uid: string,
  settings: GameSettings
): Promise<void> {
  const path = `userSettings/${uid}`;
  const ref = doc(db, 'userSettings', uid);
  const commonPayload = {
    themeId: settings.themeId,
    directionMode: settings.directionMode,
    shieldMode: settings.shieldMode,
    difficulty: settings.difficulty,
    projectileFilter: settings.projectileFilter,
    settingsMap: extractSettingsMap(settings),
    customColors: sanitizeCustomColors(settings.customColors),
    updatedAt: serverTimestamp(),
  };

  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, commonPayload);
    } else {
      await setDoc(ref, {
        ownerId: uid,
        ...commonPayload,
        createdAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function saveCloudPreset(
  uid: string,
  rawName: string,
  settings: GameSettings,
  existingId?: string
): Promise<SavedPreset> {
  const cleanName = (rawName.trim() || 'Custom Setup').slice(0, 48);
  const presetId =
    existingId && /^[a-zA-Z0-9_-]{1,128}$/.test(existingId)
      ? existingId
      : `preset_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const path = `userPresets/${presetId}`;
  const ref = doc(db, 'userPresets', presetId);

  const commonPayload = {
    name: cleanName,
    themeId: settings.themeId,
    directionMode: settings.directionMode,
    shieldMode: settings.shieldMode,
    projectileFilter: settings.projectileFilter,
    settingsMap: extractSettingsMap(settings),
    customColors: sanitizeCustomColors(settings.customColors),
    updatedAt: serverTimestamp(),
  };

  try {
    if (existingId) {
      const existing = await getDoc(ref);
      if (existing.exists()) {
        await updateDoc(ref, commonPayload);
      } else {
        await setDoc(ref, {
          ownerId: uid,
          ...commonPayload,
          createdAt: serverTimestamp(),
        });
      }
    } else {
      await setDoc(ref, {
        ownerId: uid,
        ...commonPayload,
        createdAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }

  return {
    id: presetId,
    name: cleanName,
    updatedAt: Date.now(),
    settings: {
      ...settings,
      customColors: sanitizeCustomColors(settings.customColors),
    },
  };
}

export async function deleteCloudPreset(presetId: string): Promise<void> {
  const path = `userPresets/${presetId}`;
  try {
    await deleteDoc(doc(db, 'userPresets', presetId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function saveCloudScore(
  uid: string,
  record: ScoreRecord
): Promise<void> {
  const songId = record.songId.slice(0, 160);
  const songTitle = (record.songTitle || record.songId || 'MIDI Track').slice(0, 120);
  const modeKey = record.modeKey.slice(0, 80);
  const docId = `sc_${fnv1aHash(`${uid}::${songId}::${modeKey}`)}`;
  const path = `userScores/${docId}`;
  const ref = doc(db, 'userScores', docId);

  const clampedScore = Math.max(0, Math.min(1_000_000_000, Math.round(record.score)));
  const clampedAccuracy = Math.max(0, Math.min(100, Number(record.accuracy.toFixed(2))));
  const clampedCombo = Math.max(0, Math.min(1_000_000, Math.round(record.maxCombo)));

  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, {
        songTitle,
        score: clampedScore,
        accuracy: clampedAccuracy,
        grade: record.grade,
        maxCombo: clampedCombo,
        isVsWin: Boolean(record.isVsWin),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ownerId: uid,
        songId,
        songTitle,
        modeKey,
        score: clampedScore,
        accuracy: clampedAccuracy,
        grade: record.grade,
        maxCombo: clampedCombo,
        isVsWin: Boolean(record.isVsWin),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}
