import {
  ArrowType,
  ChartConfig,
  ChartNote,
  Difficulty,
  DirectionIndex,
  DirectionMode,
  MidiNoteEvent,
  ParsedSong,
  TrackCadence,
} from '../types/game';

const DIRS_2: DirectionIndex[] = [2, 6]; // E (Right), W (Left)
const DIRS_4: DirectionIndex[] = [0, 2, 4, 6]; // N, E, S, W
const DIRS_8: DirectionIndex[] = [0, 1, 2, 3, 4, 5, 6, 7];

interface DifficultySpec {
  minGapSec: number;
  baseSpeed: number;
  reverseChance: number;
  shellChance: number;
}

const DIFFICULTY_SPECS: Record<Difficulty, DifficultySpec> = {
  easy: {
    minGapSec: 0.34,
    baseSpeed: 215,
    reverseChance: 0.1,
    shellChance: 0.06,
  },
  normal: {
    minGapSec: 0.21,
    baseSpeed: 270,
    reverseChance: 0.18,
    shellChance: 0.13,
  },
  hard: {
    minGapSec: 0.135,
    baseSpeed: 330,
    reverseChance: 0.26,
    shellChance: 0.2,
  },
  undying: {
    minGapSec: 0.085,
    baseSpeed: 390,
    reverseChance: 0.32,
    shellChance: 0.25,
  },
  'tp-scaling': {
    minGapSec: 0.34,
    baseSpeed: 215,
    reverseChance: 0.1,
    shellChance: 0.06,
  },
};

function hashStep(timeMs: number, pitch: number, salt: number): number {
  let x = (timeMs * 73856093) ^ (pitch * 19349663) ^ (salt * 83492791);
  x = ((x >> 16) ^ x) * 0x45d9f3b;
  x = ((x >> 16) ^ x) * 0x45d9f3b;
  x = (x >> 16) ^ x;
  return (x >>> 0) / 4294967295;
}

function getOppositeDir(dir: DirectionIndex): DirectionIndex {
  return ((dir + 4) % 8) as DirectionIndex;
}

function getPalette(mode: DirectionMode): DirectionIndex[] {
  if (mode === '2-way') return DIRS_2;
  if (mode === '4-way') return DIRS_4;
  return DIRS_8;
}

function stepDir(
  current: DirectionIndex,
  stepDelta: number,
  mode: DirectionMode
): DirectionIndex {
  const palette = getPalette(mode);
  const idx = palette.indexOf(current);
  const safeIdx = idx === -1 ? 0 : idx;
  const nextIdx = ((safeIdx + stepDelta) % palette.length + palette.length) % palette.length;
  return palette[nextIdx];
}

function pickInitialDir(pitch: number, mode: DirectionMode): DirectionIndex {
  const palette = getPalette(mode);
  return palette[Math.abs(pitch) % palette.length];
}

const DRUM_BEAT_PRIORITY = new Set([35, 36, 38, 40, 41, 43, 45, 47, 48, 50]);

function applyTrackCadence(
  notes: MidiNoteEvent[],
  cadence: TrackCadence,
  bpm: number,
  isDrum: boolean
): MidiNoteEvent[] {
  if (cadence !== 'beat' || notes.length === 0) return notes;
  const beatSec = 60 / Math.max(40, bpm);
  const byBeat = new Map<number, MidiNoteEvent>();

  for (const n of notes) {
    const bucket = Math.floor((n.time + beatSec * 0.28) / beatSec);
    const existing = byBeat.get(bucket);
    if (!existing) {
      byBeat.set(bucket, n);
      continue;
    }
    const nPriority = isDrum && DRUM_BEAT_PRIORITY.has(n.midi) ? 1 : 0;
    const exPriority = isDrum && DRUM_BEAT_PRIORITY.has(existing.midi) ? 1 : 0;
    if (
      nPriority > exPriority ||
      (nPriority === exPriority && n.velocity > existing.velocity + 0.05)
    ) {
      byBeat.set(bucket, n);
    }
  }

  return Array.from(byBeat.values()).sort((a, b) => a.time - b.time);
}

function pickShellBounceDir(
  targetDir: DirectionIndex,
  rng: number,
  mode: DirectionMode
): DirectionIndex {
  if (mode === '2-way') {
    return getOppositeDir(targetDir);
  }
  const palette = getPalette(mode);
  const candidates = palette.filter((d) => d !== targetDir);
  if (candidates.length === 0) return getOppositeDir(targetDir);
  const idx = Math.floor(rng * candidates.length) % candidates.length;
  return candidates[idx];
}

function normalizeTrackType(t: unknown): 'auto' | ArrowType {
  if (t === 'normal' || t === 'reverse' || t === 'shell') return t;
  return 'auto';
}

export function generateAllDifficultyCharts(
  song: ParsedSong,
  baseConfig: ChartConfig
): Record<Difficulty, ChartNote[]> {
  const easy = generateChart(song, { ...baseConfig, difficulty: 'easy' });
  return {
    easy,
    normal: generateChart(song, { ...baseConfig, difficulty: 'normal' }),
    hard: generateChart(song, { ...baseConfig, difficulty: 'hard' }),
    undying: generateChart(song, { ...baseConfig, difficulty: 'undying' }),
    'tp-scaling': easy,
  };
}

function computeNoteDirection(
  midi: number,
  prevDir: DirectionIndex,
  prevPitch: number,
  dt: number,
  rng: number,
  isFirst: boolean,
  mode: DirectionMode
): DirectionIndex {
  if (isFirst) {
    return pickInitialDir(midi, mode);
  }
  const pitchDiff = midi - prevPitch;
  if (pitchDiff === 0 && dt < 0.45) {
    return prevDir;
  }
  if (mode === '2-way') {
    if (pitchDiff !== 0 || dt >= 0.45) {
      return pitchDiff > 0
        ? 2
        : pitchDiff < 0
        ? 6
        : stepDir(prevDir, rng > 0.45 ? 1 : 0, '2-way');
    }
    return prevDir;
  }
  if (Math.abs(pitchDiff) >= 7) {
    return rng > 0.5
      ? getOppositeDir(prevDir)
      : stepDir(prevDir, mode === '8-way' ? 2 : 1, mode);
  }
  if (pitchDiff > 0) {
    const steps = pitchDiff >= 4 && mode === '8-way' ? 2 : 1;
    return stepDir(prevDir, steps, mode);
  }
  if (pitchDiff < 0) {
    const steps = pitchDiff <= -4 && mode === '8-way' ? -2 : -1;
    return stepDir(prevDir, steps, mode);
  }
  return stepDir(prevDir, rng > 0.5 ? 1 : -1, mode);
}

export function generateChart(song: ParsedSong, config: ChartConfig): ChartNote[] {
  const spec = DIFFICULTY_SPECS[config.difficulty];
  const filter = config.projectileFilter ?? 'mixed';
  const trackRules = config.trackRules ?? {};

  const validIndices =
    config.leadTrackIndices.length > 0
      ? config.leadTrackIndices.filter((idx) => Boolean(song.tracks[idx]))
      : song.recommendedLeadTracks.filter((idx) => Boolean(song.tracks[idx]));

  const baseIndices =
    validIndices.length > 0 ? [...validIndices] : [song.recommendedTrackIndex];

  // Include any track explicitly assigned a custom summon type in Mixed mode
  if (filter === 'mixed') {
    for (const track of song.tracks) {
      const rule = trackRules[track.index];
      const ruleType = normalizeTrackType(rule?.type);
      if (ruleType !== 'auto' && !baseIndices.includes(track.index)) {
        baseIndices.push(track.index);
      }
    }
  }

  const mergedRaw: Array<{ note: MidiNoteEvent; priority: number }> = [];

  baseIndices.forEach((trackIdx, order) => {
    const t = song.tracks[trackIdx];
    if (!t) return;
    const rule = filter === 'mixed' ? trackRules[trackIdx] : undefined;
    const ruleType = normalizeTrackType(rule?.type);
    const filteredTrackNotes = applyTrackCadence(
      t.notes,
      rule?.cadence ?? 'all',
      song.bpm,
      t.isDrum
    );

    const isForced = ruleType !== 'auto';
    const priority = isForced ? order : order + 100;
    for (const n of filteredTrackNotes) {
      mergedRaw.push({ note: n, priority });
    }
  });

  if (mergedRaw.length === 0) return [];

  mergedRaw.sort((a, b) => a.note.time - b.note.time || a.priority - b.priority);

  const filteredPrimary = thinMergedNotes(mergedRaw, spec.minGapSec);

  const hasAnyExplicitTrackRule =
    filter === 'mixed' &&
    baseIndices.some((idx) => normalizeTrackType(trackRules[idx]?.type) !== 'auto');

  if (
    filter === 'mixed' &&
    !hasAnyExplicitTrackRule &&
    !config.allowNormalNotes &&
    !config.allowReverseArrows &&
    !config.allowShells
  ) {
    return [];
  }

  const notes: ChartNote[] = [];
  let prevDir: DirectionIndex =
    filteredPrimary.length > 0
      ? pickInitialDir(filteredPrimary[0].midi, config.directionMode)
      : 0;
  let prevPitch = filteredPrimary[0]?.midi ?? 60;
  let prevReverseTime = -10;
  let prevShellTime = -10;

  for (let i = 0; i < filteredPrimary.length; i++) {
    const ev = filteredPrimary[i];
    const dt = i > 0 ? ev.time - filteredPrimary[i - 1].time : 1;
    const rng = hashStep(Math.round(ev.time * 1000), ev.midi, i);
    const rngType = hashStep(Math.round(ev.time * 1000) + 31, ev.midi, i + 17);

    const dir = computeNoteDirection(
      ev.midi,
      prevDir,
      prevPitch,
      dt,
      rng,
      i === 0,
      config.directionMode
    );

    const nextEv = i + 1 < filteredPrimary.length ? filteredPrimary[i + 1] : null;
    const nextGap = nextEv ? nextEv.time - ev.time : Infinity;
    const nextForced = nextEv ? normalizeTrackType(trackRules[nextEv.trackIndex]?.type) : 'auto';
    const canPairNextAsShell =
      nextEv !== null &&
      nextGap >= 0.14 &&
      nextGap <= 1.45 &&
      (filter !== 'mixed' || nextForced === 'auto' || nextForced === 'shell');

    let type: ArrowType = 'normal';

    if (filter === 'only-normal') {
      type = 'normal';
    } else if (filter === 'only-reverses') {
      type = 'reverse';
    } else if (filter === 'only-shells') {
      type = 'shell';
    } else {
      // Mixed mode (honors explicit per-track summon overrides first, then intensity weights)
      const forcedType = normalizeTrackType(trackRules[ev.trackIndex]?.type);

      if (forcedType !== 'auto') {
        type = forcedType;
      } else {
        const normalDisabled = !config.allowNormalNotes;
        const normalRate = Math.max(0.05, Math.min(1, config.normalRate ?? 0.65));
        const reverseRate = Math.max(0.05, Math.min(1, config.reverseRate ?? 0.5));
        const shellRate = Math.max(0.05, Math.min(1, config.shellRate ?? 0.4));

        const reverseCooldown = normalDisabled
          ? Math.max(0.16, spec.minGapSec * 1.2)
          : Math.max(0.4, 1.35 - reverseRate * 0.85);
        const shellCooldown = normalDisabled
          ? Math.max(0.24, spec.minGapSec * 1.5)
          : Math.max(0.55, 1.65 - shellRate * 0.95);

        const canReverse =
          config.allowReverseArrows &&
          ev.time - prevReverseTime >= reverseCooldown &&
          dt >= spec.minGapSec * 1.05;
        const canShell =
          config.allowShells &&
          canPairNextAsShell &&
          ev.time - prevShellTime >= shellCooldown &&
          dt >= spec.minGapSec * 1.15;

        const candidates: Array<{ type: ArrowType; weight: number }> = [];
        if (config.allowNormalNotes) {
          candidates.push({
            type: 'normal',
            weight: 0.08 + normalRate * 1.75,
          });
        }
        if (canReverse) {
          candidates.push({
            type: 'reverse',
            weight:
              (0.08 + Math.pow(reverseRate, 1.1) * 1.5) *
              (spec.reverseChance / 0.18),
          });
        }
        if (canShell) {
          candidates.push({
            type: 'shell',
            weight:
              (0.08 + Math.pow(shellRate, 1.1) * 1.45) *
              (spec.shellChance / 0.13),
          });
        }

        if (candidates.length === 0) {
          if (config.allowReverseArrows) candidates.push({ type: 'reverse', weight: reverseRate });
          if (config.allowShells) candidates.push({ type: 'shell', weight: shellRate });
        }

        if (candidates.length === 0) {
          prevDir = dir;
          prevPitch = ev.midi;
          continue;
        }

        const totalWeight = candidates.reduce((sum, c) => sum + c.weight, 0);
        let cursor = rngType * totalWeight;
        let picked: ArrowType = candidates[candidates.length - 1].type;
        for (let cIdx = 0; cIdx < candidates.length; cIdx++) {
          cursor -= candidates[cIdx].weight;
          if (cursor <= 0) {
            picked = candidates[cIdx].type;
            break;
          }
        }

        type = picked;
      }

      if (type === 'reverse') {
        prevReverseTime = ev.time;
      }
    }

    const speed =
      spec.baseSpeed *
      config.speedMultiplier *
      (type === 'reverse' ? 0.92 : type === 'shell' ? 0.96 : 1);

    if (type === 'shell') {
      if (canPairNextAsShell && nextEv) {
        // Replaces both note `i` (Hit 1) and note `i + 1` (Hit 2 after bouncing off the shield)
        const rng2 = hashStep(Math.round(nextEv.time * 1000), nextEv.midi, i + 1);
        const dir2 = computeNoteDirection(
          nextEv.midi,
          dir,
          ev.midi,
          nextGap,
          rng2,
          false,
          config.directionMode
        );
        notes.push({
          id: `n-${i}-0-${Math.round(ev.time * 1000)}`,
          time: ev.time,
          direction: dir,
          approachDirection: dir,
          type: 'shell',
          shellBounces: 1,
          shellReboundInterval: nextGap,
          shellNextDirection: dir2,
          shellBounceDirections: [dir2],
          shieldSlot: 0,
          speed,
          midiPitch: ev.midi,
          velocity: ev.velocity,
        });
        prevShellTime = nextEv.time;
        prevDir = dir2;
        prevPitch = nextEv.midi;
        i += 1; // Consume the second note replaced by this shell
        continue;
      } else {
        // Tail note or wide silence gap fallback
        const nextDir = rng > 0.3 ? pickShellBounceDir(dir, rng, config.directionMode) : dir;
        const beatRebound = Math.max(0.32, Math.min(0.46, (60 / Math.max(60, song.bpm)) * 0.85));
        notes.push({
          id: `n-${i}-0-${Math.round(ev.time * 1000)}`,
          time: ev.time,
          direction: dir,
          approachDirection: dir,
          type: 'shell',
          shellBounces: 1,
          shellReboundInterval: beatRebound,
          shellNextDirection: nextDir,
          shellBounceDirections: [nextDir],
          shieldSlot: 0,
          speed,
          midiPitch: ev.midi,
          velocity: ev.velocity,
        });
        prevShellTime = ev.time;
      }
    } else {
      notes.push({
        id: `n-${i}-0-${Math.round(ev.time * 1000)}`,
        time: ev.time,
        direction: dir,
        approachDirection: type === 'reverse' ? getOppositeDir(dir) : dir,
        type,
        reverseBehavior: type === 'reverse' ? (config.reverseBehavior ?? 'flip') : undefined,
        shieldSlot: 0,
        speed,
        midiPitch: ev.midi,
        velocity: ev.velocity,
      });
    }

    prevDir = dir;
    prevPitch = ev.midi;
  }

  notes.sort((a, b) => a.time - b.time);
  return notes;
}

function thinMergedNotes(
  raw: Array<{ note: MidiNoteEvent; priority: number }>,
  minGapSec: number
): MidiNoteEvent[] {
  const result: MidiNoteEvent[] = [];
  let lastTime = -999;
  let lastPriority = 999;

  for (const item of raw) {
    const n = item.note;
    if (n.time - lastTime < 0.035 && result.length > 0) {
      const prev = result[result.length - 1];
      if (item.priority < lastPriority || (item.priority === lastPriority && n.midi > prev.midi)) {
        result[result.length - 1] = n;
        lastPriority = item.priority;
      }
      continue;
    }
    if (n.time - lastTime >= minGapSec) {
      result.push(n);
      lastTime = n.time;
      lastPriority = item.priority;
    }
  }
  return result;
}
