import React, { useEffect, useRef, useState } from 'react';
import { LogOut, Pause, Play, RotateCcw, Shield, Swords } from 'lucide-react';
import { midiAudio } from '../audio/midiSynth';
import { resolveTheme } from '../data/themes';
import { DIRECTION_LABELS, dirIndexToRadians, inputManager } from '../engine/inputManager';
import { useGamepadMenuNav } from '../engine/useGamepadMenuNav';
import {
  ActiveInputState,
  ChartNote,
  Difficulty,
  DirectionIndex,
  GameSettings,
  ParsedSong,
  PlayerPlayStats,
  PlayStats,
  RankGrade,
  TrackAudioMix,
} from '../types/game';
import { getCustomSpriteSnapshot } from '../utils/customAssets';
import {
  clipBattleBox,
  drawArrowProjectile,
  drawBattleBoxBackground,
  drawBattleBoxBorder,
  drawShellProjectileShape,
  drawSoulShape,
} from './canvasShapes';

export interface PlayQueueEntry {
  song: ParsedSong;
  chartsByDifficulty: Record<Difficulty, ChartNote[]>;
  leadTrackIndices: number[];
  trackAudioMix?: Record<number, TrackAudioMix>;
}

interface GameArenaProps {
  queue: PlayQueueEntry[];
  initialQueueIndex: number;
  settings: GameSettings;
  onFinish: (stats: PlayStats, songsCleared: number) => void;
  onExit: () => void;
  onRestart: () => void;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  color: string;
  size: number;
}

interface FloatingCallout {
  text: string;
  x: number;
  y: number;
  life: number;
  maxLife: number;
  color: string;
}

interface Shockwave {
  angle: number;
  radius: number;
  life: number;
  maxLife: number;
  color: string;
}

interface RuntimeNote extends ChartNote {
  resolved: boolean;
  blocked: boolean;
  currentTargetTime: number;
  currentTargetDir: DirectionIndex;
  currentTargetAngle: number;
  bouncesLeft: number;
  bounceIndex: number;
  reboundStartTime: number;
  reboundFromAngle: number;
}

interface PlayerRuntime {
  notes: RuntimeNote[];
  targetAngle: number;
  visualAngle: number;
  lastTurnTime: number;
  hadInputPrevFrame: boolean;
  lastClickSeq: number;
  lastVsAttackTime: number;
  score: number;
  combo: number;
  maxCombo: number;
  perfect: number;
  good: number;
  miss: number;
  grazeCount: number;
  tp: number;
  level: number;
  hp: number;
  maxHp: number;
  attacksSent: number;
  particles: Particle[];
  callouts: FloatingCallout[];
  shockwaves: Shockwave[];
  shake: number;
  hurtFlash: number;
  grazeFlash: number;
}

const LEAD_IN_SEC = 1.65;
const DIFFICULTY_ORDER: Array<'easy' | 'normal' | 'hard' | 'undying'> = [
  'easy',
  'normal',
  'hard',
  'undying',
];

function flipAngle(rad: number): number {
  return rad + Math.PI;
}

function shortestAngleDiff(a: number, b: number): number {
  let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

export function computeRank(
  accuracy: number,
  perfect: number,
  good: number,
  miss: number,
  cleared: boolean
): RankGrade {
  if (!cleared) return 'F';
  const judged = perfect + good + miss;
  if (judged === 0) return 'P';
  if (miss === 0 && good === 0 && perfect > 0) return 'P';
  if (accuracy >= 94) return 'S';
  if (accuracy >= 85) return 'A';
  if (accuracy >= 73) return 'B';
  if (accuracy >= 60) return 'C';
  if (accuracy >= 45) return 'D';
  return 'F';
}

export function rankColor(rank: RankGrade): string {
  switch (rank) {
    case 'P':
      return '#FACC15';
    case 'S':
      return '#38BDF8';
    case 'A':
      return '#4ADE80';
    case 'B':
      return '#A78BFA';
    case 'C':
      return '#FB923C';
    case 'D':
      return '#F87171';
    case 'F':
      return '#EF4444';
  }
}

function toRuntimeNotes(notes: ChartNote[]): RuntimeNote[] {
  return notes.map((c) => {
    const targetAng = dirIndexToRadians(c.direction);
    return {
      ...c,
      resolved: false,
      blocked: false,
      currentTargetTime: c.time,
      currentTargetDir: c.direction,
      currentTargetAngle: targetAng,
      bouncesLeft: c.type === 'shell' ? 1 : 0,
      bounceIndex: 0,
      reboundStartTime: c.time,
      reboundFromAngle: targetAng,
    };
  });
}

function createPlayerRuntime(initialHp: number, initialDir: DirectionIndex): PlayerRuntime {
  const startAngle = dirIndexToRadians(initialDir);
  return {
    notes: [],
    targetAngle: startAngle,
    visualAngle: startAngle,
    lastTurnTime: -10,
    hadInputPrevFrame: false,
    lastClickSeq: -1,
    lastVsAttackTime: -10,
    score: 0,
    combo: 0,
    maxCombo: 0,
    perfect: 0,
    good: 0,
    miss: 0,
    grazeCount: 0,
    tp: 0,
    level: 1,
    hp: initialHp,
    maxHp: initialHp,
    attacksSent: 0,
    particles: [],
    callouts: [],
    shockwaves: [],
    shake: 0,
    hurtFlash: 0,
    grazeFlash: 0,
  };
}

function summarizePlayer(p: PlayerRuntime, survived: boolean): PlayerPlayStats {
  const judged = p.perfect + p.good + p.miss;
  const accuracy =
    judged === 0
      ? 100
      : Math.round(((p.perfect * 1 + p.good * 0.7) / judged) * 1000) / 10;
  return {
    score: p.score,
    maxCombo: p.maxCombo,
    combo: p.combo,
    perfect: p.perfect,
    good: p.good,
    miss: p.miss,
    grazeCount: p.grazeCount,
    hp: Math.max(0, p.hp),
    maxHp: p.maxHp,
    accuracy,
    grade: computeRank(accuracy, p.perfect, p.good, p.miss, survived),
    attacksSent: p.attacksSent,
  };
}

export const GameArena: React.FC<GameArenaProps> = ({
  queue,
  initialQueueIndex,
  settings,
  onFinish,
  onExit,
  onRestart,
}) => {
  const theme = resolveTheme(settings);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pauseMenuRef = useRef<HTMLDivElement | null>(null);
  const isVs = settings.shieldMode === 'dual';
  const tpScalingActive = settings.difficulty === 'tp-scaling' && !isVs;

  const [isPaused, setIsPaused] = useState(false);
  const isPausedRef = useRef(false);

  const baseDiffIdx =
    settings.difficulty === 'tp-scaling'
      ? 0
      : Math.max(0, DIFFICULTY_ORDER.indexOf(settings.difficulty));
  const initialMaxHp = settings.modGlassSoul
    ? 1
    : tpScalingActive
    ? 5
    : settings.maxHp;

  const queueIdxRef = useRef(initialQueueIndex);
  const songsClearedRef = useRef(0);
  const activeDiffIdxRef = useRef(baseDiffIdx);
  const intermissionTimerRef = useRef(0);
  const totalNotesSeenRef = useRef(0);
  const finishedRef = useRef(false);

  const p1Ref = useRef<PlayerRuntime>(
    createPlayerRuntime(initialMaxHp, settings.directionMode === '2-way' ? 6 : 0)
  );
  const p2Ref = useRef<PlayerRuntime>(
    createPlayerRuntime(initialMaxHp, settings.directionMode === '2-way' ? 2 : 0)
  );

  const [intermission, setIntermission] = useState<{
    nextTitle: string;
    tempo: number;
    speed: number;
    trackNum: number;
  } | null>(null);

  const [hud, setHud] = useState({
    songTitle: queue[initialQueueIndex]?.song.title ?? 'Song',
    p1: summarizePlayer(p1Ref.current, true),
    p2: summarizePlayer(p2Ref.current, true),
    tp: 0,
    tpMax: 100 + baseDiffIdx * 50,
    level: 1,
    activeDifficulty: DIFFICULTY_ORDER[baseDiffIdx] ?? 'easy',
    progress: 0,
    tempoMult: settings.tempoMultiplier,
    speedBoostMult: 1.0,
    songsCleared: 0,
    activeInput: null as ActiveInputState | null,
  });

  const startButtonPrevRef = useRef(false);
  const songEndTimeRef = useRef(30);
  const arenaElapsedRef = useRef(0);

  const getCurrentEntry = (): PlayQueueEntry => queue[queueIdxRef.current] ?? queue[0];

  const getEffectiveTempo = () => {
    const bonus = settings.endlessMode ? songsClearedRef.current * settings.endlessTempoStep : 0;
    return Math.min(2.2, settings.tempoMultiplier + bonus);
  };

  const getEndlessNoteSpeedMult = () => {
    return settings.endlessMode
      ? Math.min(2.2, 1 + songsClearedRef.current * settings.endlessSpeedStep)
      : 1.0;
  };

  const loadSongEntry = (idx: number) => {
    queueIdxRef.current = idx;
    const entry = queue[idx] ?? queue[0];
    if (!entry) return;

    const activeDiff = DIFFICULTY_ORDER[activeDiffIdxRef.current] ?? settings.difficulty;
    const chosenChart =
      entry.chartsByDifficulty[activeDiff] ?? entry.chartsByDifficulty[settings.difficulty];

    p1Ref.current.notes = toRuntimeNotes(chosenChart);
    p1Ref.current.particles = [];
    p1Ref.current.callouts = [];
    p1Ref.current.shockwaves = [];
    p1Ref.current.lastTurnTime = -10;
    p1Ref.current.lastVsAttackTime = -10;

    if (isVs) {
      p2Ref.current.notes = toRuntimeNotes(chosenChart);
      p2Ref.current.particles = [];
      p2Ref.current.callouts = [];
      p2Ref.current.shockwaves = [];
      p2Ref.current.lastTurnTime = -10;
      p2Ref.current.lastVsAttackTime = -10;
    }

    totalNotesSeenRef.current += chosenChart.length;

    const lastNoteEnd =
      chosenChart.length > 0
        ? Math.max(
            ...chosenChart.map((c) => c.time + (c.shellReboundInterval ?? 0) + 1.35)
          )
        : entry.song.duration;
    songEndTimeRef.current = Math.max(entry.song.duration, lastNoteEnd);

    midiAudio.setConfig({
      preset: settings.synthPreset,
      musicVolume: settings.musicVolume,
      sfxVolume: settings.sfxVolume,
      trackMix: entry.trackAudioMix ?? {},
    });
    midiAudio.startSong(
      entry.song,
      entry.leadTrackIndices,
      LEAD_IN_SEC,
      getEffectiveTempo()
    );
  };

  const finishGame = (cleared: boolean, koWinner?: 'p1' | 'p2') => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    midiAudio.stop();

    const p1Summary = summarizePlayer(p1Ref.current, p1Ref.current.hp > 0 || settings.noFailMode);
    if (isVs) {
      const p2Summary = summarizePlayer(p2Ref.current, p2Ref.current.hp > 0 || settings.noFailMode);
      let winner: 'p1' | 'p2' | 'tie' = 'tie';
      let winReason: 'ko' | 'score' = 'score';
      if (koWinner) {
        winner = koWinner;
        winReason = 'ko';
      } else if (p1Summary.score > p2Summary.score) {
        winner = 'p1';
      } else if (p2Summary.score > p1Summary.score) {
        winner = 'p2';
      } else if (p1Summary.accuracy > p2Summary.accuracy) {
        winner = 'p1';
      } else if (p2Summary.accuracy > p1Summary.accuracy) {
        winner = 'p2';
      }

      const bestSummary =
        winner === 'p2' ? p2Summary : p1Summary;

      onFinish(
        {
          ...bestSummary,
          tp: Math.round(p1Ref.current.tp),
          level: p1Ref.current.level,
          totalNotes: totalNotesSeenRef.current,
          cleared: true,
          vsData: {
            p1: p1Summary,
            p2: p2Summary,
            winner,
            winReason,
          },
        },
        songsClearedRef.current
      );
      return;
    }

    onFinish(
      {
        ...p1Summary,
        tp: Math.round(p1Ref.current.tp),
        level: p1Ref.current.level,
        totalNotes: totalNotesSeenRef.current,
        cleared,
      },
      songsClearedRef.current
    );
  };

  const togglePause = () => {
    if (finishedRef.current) return;
    setIsPaused((prev) => {
      const next = !prev;
      isPausedRef.current = next;
      if (next) midiAudio.pause();
      else midiAudio.resume();
      return next;
    });
  };

  const pauseGamepad = useGamepadMenuNav({
    enabled: isPaused,
    containerRef: pauseMenuRef,
    deadzone: settings.gamepadDeadzone,
    onBack: () => {
      if (isPausedRef.current) togglePause();
    },
    onPrevMenu: () => {
      midiAudio.stop();
      onExit();
    },
  });

  useEffect(() => {
    inputManager.attach();
    queueIdxRef.current = initialQueueIndex;
    songsClearedRef.current = 0;
    activeDiffIdxRef.current = baseDiffIdx;
    intermissionTimerRef.current = 0;
    totalNotesSeenRef.current = 0;
    finishedRef.current = false;
    setIntermission(null);

    const startHp = settings.modGlassSoul
      ? 1
      : tpScalingActive
      ? 5
      : settings.maxHp;
    const initDir: DirectionIndex = settings.directionMode === '2-way' ? 6 : 0;
    p1Ref.current = createPlayerRuntime(startHp, initDir);
    p2Ref.current = createPlayerRuntime(
      startHp,
      settings.directionMode === '2-way' ? 2 : 0
    );

    arenaElapsedRef.current = 0;
    isPausedRef.current = false;
    setIsPaused(false);

    loadSongEntry(initialQueueIndex);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        e.preventDefault();
        return;
      }
      if (e.code === 'Escape' || e.code === 'KeyP') {
        e.preventDefault();
        togglePause();
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      midiAudio.stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queue, initialQueueIndex]);

  useEffect(() => {
    let rafId = 0;
    let lastFrameTime = performance.now();
    let hudSyncAcc = 0;

    const canvasW = isVs ? 1120 : 800;
    const canvasH = isVs ? 560 : 800;
    const boxSize = isVs
      ? settings.modShrinkBox
        ? 360
        : 450
      : settings.modShrinkBox
      ? 520
      : 700;
    const shieldR = isVs ? 48 : 58;
    const soulR = isVs ? 14 : 17;
    const spawnRadius = boxSize * 0.52;

    const baseHalfArcRad = (() => {
      if (settings.directionMode === '2-way') {
        if (settings.shieldWidth === 'precision') return (48 * Math.PI) / 180;
        if (settings.shieldWidth === 'wide') return (76 * Math.PI) / 180;
        return (62 * Math.PI) / 180;
      } else if (settings.directionMode === '8-way') {
        if (settings.shieldWidth === 'precision') return (22 * Math.PI) / 180;
        if (settings.shieldWidth === 'wide') return (32 * Math.PI) / 180;
        return (26 * Math.PI) / 180;
      } else {
        if (settings.shieldWidth === 'precision') return (32 * Math.PI) / 180;
        if (settings.shieldWidth === 'wide') return (48 * Math.PI) / 180;
        return (40 * Math.PI) / 180;
      }
    })();

    const swapUpcomingDifficulty = (newDiffIdx: number, songTime: number) => {
      activeDiffIdxRef.current = newDiffIdx;
      const entry = getCurrentEntry();
      const newDiff = DIFFICULTY_ORDER[newDiffIdx] ?? settings.difficulty;
      const targetChart = entry.chartsByDifficulty[newDiff];
      if (!targetChart) return;

      const cutoffTime = songTime + 1.35;
      const applySwap = (p: PlayerRuntime) => {
        const kept = p.notes.filter((n) => n.time <= cutoffTime);
        const upcoming = toRuntimeNotes(targetChart.filter((c) => c.time > cutoffTime));
        p.notes = [...kept, ...upcoming];
      };
      applySwap(p1Ref.current);
      if (isVs) applySwap(p2Ref.current);
    };

    const getTpThresholdForLevel = (level: number): number => {
      const tierStep = Math.max(0, baseDiffIdx + (level - 1));
      return 100 + tierStep * 50;
    };

    const getScaledMaxHp = (level: number): number => {
      if (settings.modGlassSoul) return 1;
      if (!tpScalingActive) return settings.maxHp;
      return Math.round(5 + ((Math.max(1, level) - 1) * 85) / 9);
    };

    const getMissDamage = (level: number): number => {
      if (tpScalingActive) {
        return level >= 9 ? 4 : level >= 6 ? 3 : level >= 3 ? 2 : 1;
      }
      if (settings.difficulty === 'undying' && settings.maxHp === 92) {
        return 4;
      }
      return 1;
    };

    const adjustTp = (p: PlayerRuntime, tpDelta: number, songTime: number) => {
      if (!tpScalingActive) return;
      p.tp += tpDelta;

      let threshold = getTpThresholdForLevel(p.level);
      while (p.tp >= threshold) {
        p.tp -= threshold;
        p.level += 1;
        if (!settings.modGlassSoul) {
          const prevMax = p.maxHp;
          const nextMax = getScaledMaxHp(p.level);
          const hpBonus = Math.max(0, nextMax - prevMax);
          p.maxHp = nextMax;
          p.hp = Math.min(p.maxHp, p.hp + hpBonus);
        }
        const nextDiffIdx = Math.min(3, baseDiffIdx + (p.level - 1));
        if (nextDiffIdx !== activeDiffIdxRef.current) {
          swapUpcomingDifficulty(nextDiffIdx, songTime);
        }
        threshold = getTpThresholdForLevel(p.level);
      }

      while (p.tp < 0) {
        if (p.level > 1) {
          p.level -= 1;
          const prevThreshold = getTpThresholdForLevel(p.level);
          p.tp += Math.round(prevThreshold * 0.65);
          if (!settings.modGlassSoul) {
            p.maxHp = getScaledMaxHp(p.level);
            p.hp = Math.min(p.maxHp, p.hp);
          }
          const nextDiffIdx = Math.min(3, baseDiffIdx + (p.level - 1));
          if (nextDiffIdx !== activeDiffIdxRef.current) {
            swapUpcomingDifficulty(nextDiffIdx, songTime);
          }
        } else {
          p.tp = 0;
          break;
        }
      }
    };

    const spawnSparks = (
      p: PlayerRuntime,
      x: number,
      y: number,
      baseAngle: number,
      color: string,
      count: number
    ) => {
      const sparkScale = settings.hitParticlesScale ?? 1;
      if (sparkScale <= 0.05) return;
      const scaledCount = Math.max(1, Math.round(count * sparkScale));
      const sizeBase = count >= 9 ? 4 : 3;
      const scaledSize = sizeBase * Math.max(0.65, Math.min(1.5, sparkScale));
      for (let i = 0; i < scaledCount; i++) {
        const spread = baseAngle + (Math.random() - 0.5) * 1.4;
        const spd = 90 + Math.random() * 160;
        p.particles.push({
          x,
          y,
          vx: Math.cos(spread) * spd,
          vy: Math.sin(spread) * spd,
          life: 0.28 + Math.random() * 0.14,
          maxLife: 0.42,
          color,
          size: scaledSize,
        });
      }
    };

    const maybeSendVsAttack = (
      sender: PlayerRuntime,
      receiver: PlayerRuntime | null,
      songTime: number,
      senderCx: number,
      senderCy: number
    ) => {
      if (!isVs || !receiver) return;
      if (songTime - sender.lastVsAttackTime < 1.65) return;
      sender.lastVsAttackTime = songTime;
      sender.attacksSent += 1;

      const dirs: DirectionIndex[] =
        settings.directionMode === '2-way'
          ? [2, 6]
          : settings.directionMode === '4-way'
          ? [0, 2, 4, 6]
          : [0, 1, 2, 3, 4, 5, 6, 7];
      const d = dirs[Math.floor(Math.random() * dirs.length)];
      const randAng = dirIndexToRadians(d);

      let atkType: ChartNote['type'] = 'reverse';
      if (settings.projectileFilter === 'only-normal') {
        atkType = 'normal';
      } else if (settings.projectileFilter === 'only-reverses') {
        atkType = 'reverse';
      } else if (settings.projectileFilter === 'only-shells') {
        atkType = 'shell';
      } else {
        const pool: ChartNote['type'][] = [];
        if (settings.allowReverseArrows) pool.push('reverse', 'reverse');
        if (settings.allowShells) pool.push('shell');
        if (settings.allowNormalNotes || pool.length === 0) pool.push('normal');
        atkType = pool[Math.floor(Math.random() * pool.length)];
      }

      const targetTime = songTime + 1.25;
      const bounceDir = dirs.find((cand) => cand !== d) ?? d;

      receiver.notes.push({
        id: `vs-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        time: targetTime,
        direction: d,
        approachDirection: atkType === 'reverse' ? ((d + 4) % 8) as DirectionIndex : d,
        type: atkType,
        reverseBehavior: atkType === 'reverse' ? settings.reverseBehavior : undefined,
        shellBounces: atkType === 'shell' ? 1 : undefined,
        shellReboundInterval: atkType === 'shell' ? 0.42 : undefined,
        shellNextDirection: atkType === 'shell' ? bounceDir : undefined,
        shellBounceDirections: atkType === 'shell' ? [bounceDir] : undefined,
        shieldSlot: 0,
        speed: 310,
        midiPitch: 72,
        velocity: 0.9,
        isVsAttack: true,
        resolved: false,
        blocked: false,
        currentTargetTime: targetTime,
        currentTargetDir: d,
        currentTargetAngle: randAng,
        bouncesLeft: atkType === 'shell' ? 1 : 0,
        bounceIndex: 0,
        reboundStartTime: targetTime,
        reboundFromAngle: randAng,
      });

      sender.callouts.push({
        text: 'VS ATTACK!',
        x: senderCx,
        y: senderCy - shieldR - 36,
        life: 0.65,
        maxLife: 0.65,
        color: theme.alertColor,
      });
    };

    const getDynamicSpeedMult = () => {
      const tpBoost = tpScalingActive
        ? Math.min(1.65, 1 + (p1Ref.current.level - 1) * 0.1)
        : 1;
      return tpBoost * getEndlessNoteSpeedMult();
    };

    const getDynamicHalfArc = () => {
      if (!tpScalingActive) return baseHalfArcRad;
      const shrinkRad = Math.min(0.12, (p1Ref.current.level - 1) * 0.022);
      return Math.max(0.28, baseHalfArcRad - shrinkRad);
    };

    const stepPlayer = (
      p: PlayerRuntime,
      opponent: PlayerRuntime | null,
      playerId: 'p1' | 'p2',
      cx: number,
      cy: number,
      inputAngle: number | null,
      clickSeq: number,
      dt: number,
      songTime: number,
      speedMult: number,
      halfArcRad: number,
      tempoMult: number
    ) => {
      if (p.lastClickSeq < 0) {
        p.lastClickSeq = clickSeq;
      }
      const clickedNew = clickSeq !== p.lastClickSeq;
      p.lastClickSeq = clickSeq;

      if (inputAngle !== null) {
        const nextA = settings.modMirrorControls ? flipAngle(inputAngle) : inputAngle;
        const angleDelta = Math.abs(shortestAngleDiff(p.targetAngle, nextA));
        if (clickedNew || !p.hadInputPrevFrame || angleDelta > 0.14) {
          p.lastTurnTime = songTime;
        }
        p.targetAngle = nextA;
        p.hadInputPrevFrame = true;
      } else {
        if (clickedNew) {
          p.lastTurnTime = songTime;
        }
        p.hadInputPrevFrame = false;
      }

      // Snap rigidly to the discrete target direction
      p.visualAngle = p.targetAngle;

      const shieldColor =
        isVs && playerId === 'p2' ? theme.shieldSecondary : theme.shieldPrimary;

      for (let i = 0; i < p.notes.length; i++) {
        const n = p.notes[i];
        if (n.resolved) continue;

        const visualSpeed = (n.speed * speedMult) / tempoMult;
        const timeToImpact = n.currentTargetTime - songTime;

        const isReboundingShell = n.type === 'shell' && n.bounceIndex > 0;
        let currentRadius = shieldR + timeToImpact * visualSpeed;
        let allowBlockCheck = true;

        if (isReboundingShell) {
          const reboundDur = Math.max(0.14, n.currentTargetTime - n.reboundStartTime);
          const tRebound = (songTime - n.reboundStartTime) / reboundDur;
          const arcScale = Math.max(0.45, Math.min(1.2, reboundDur / 0.45));
          const bouncePeak = Math.min(
            spawnRadius - shieldR - 14,
            (isVs ? 95 : 135) * arcScale
          );
          if (tRebound <= 1) {
            currentRadius = shieldR + Math.sin(Math.max(0, tRebound) * Math.PI) * bouncePeak;
          } else {
            currentRadius = shieldR - (songTime - n.currentTargetTime) * visualSpeed;
          }
          allowBlockCheck = tRebound >= 0.52;
        }

        const isBackShieldReverse =
          n.type === 'reverse' &&
          (n.reverseBehavior ?? settings.reverseBehavior) === 'back-shield';

        if (isBackShieldReverse) {
          const exitR = shieldR - timeToImpact * visualSpeed;

          if (exitR >= soulR + 2 && exitR <= shieldR + 13) {
            const targetAngle = n.currentTargetAngle;
            const angleError = Math.abs(shortestAngleDiff(p.targetAngle, targetAngle));

            if (angleError <= halfArcRad) {
              n.resolved = true;
              n.blocked = true;
              const hitX = cx + Math.cos(targetAngle) * shieldR;
              const hitY = cy + Math.sin(targetAngle) * shieldR;
              const snappedRightOnTime =
                songTime - p.lastTurnTime <= 0.135 * tempoMult &&
                Math.abs(timeToImpact) <= 0.085 * tempoMult;
              const isGraze = snappedRightOnTime;
              const isPerfect =
                Math.abs(timeToImpact) <= 0.068 * tempoMult && angleError <= halfArcRad * 0.72;

              p.combo += 1;
              if (p.combo > p.maxCombo) p.maxCombo = p.combo;

              const mult =
                1 + Math.min(3, Math.floor(p.combo / 10)) * 0.25 + (p.level - 1) * 0.15;
              if (isPerfect) {
                p.perfect += 1;
                p.score += Math.round(310 * mult);
                if (isGraze) {
                  p.grazeCount += 1;
                  p.grazeFlash = 0.22;
                  adjustTp(p, 5, songTime);
                  if (!n.isVsAttack) maybeSendVsAttack(p, opponent, songTime, cx, cy);
                } else {
                  adjustTp(p, 1, songTime);
                }
                if (!settings.modGlassSoul && p.combo > 0 && p.combo % 15 === 0 && p.hp < p.maxHp) {
                  const healAmt = Math.max(1, Math.round(p.maxHp / 30));
                  p.hp = Math.min(p.maxHp, p.hp + healAmt);
                }
              } else {
                p.good += 1;
                p.score += Math.round(160 * mult);
                if (isGraze) {
                  p.grazeCount += 1;
                  p.grazeFlash = 0.18;
                  adjustTp(p, 5, songTime);
                }
              }

              if (isVs && p.combo > 0 && p.combo % 10 === 0 && !n.isVsAttack) {
                maybeSendVsAttack(p, opponent, songTime, cx, cy);
              }

              midiAudio.playShieldBlock(isPerfect, settings.hitSoundStyle);
              spawnSparks(
                p,
                hitX,
                hitY,
                targetAngle + Math.PI,
                isGraze ? '#FACC15' : isPerfect ? theme.perfectColor : theme.arrowReverse,
                isPerfect ? 10 : 6
              );
              p.shockwaves.push({
                angle: targetAngle,
                radius: shieldR,
                life: 0.22,
                maxLife: 0.22,
                color: isGraze ? '#FACC15' : isPerfect ? theme.perfectColor : theme.arrowReverse,
              });
              p.callouts.push({
                text: isGraze ? 'GRAZE' : isPerfect ? 'PERFECT' : 'GOOD',
                x: hitX + Math.cos(targetAngle) * 24,
                y: hitY + Math.sin(targetAngle) * 24,
                life: 0.48,
                maxLife: 0.48,
                color: isGraze
                  ? '#FACC15'
                  : isPerfect
                  ? theme.perfectColor
                  : theme.goodColor,
              });
              continue;
            }
          }

          if (!n.resolved && exitR > shieldR + 13) {
            n.resolved = true;
            n.blocked = false;
            p.combo = 0;
            p.miss += 1;
            adjustTp(p, -7, songTime);

            if (!settings.noFailMode) {
              if (settings.modGlassSoul) {
                p.hp = 0;
              } else {
                p.hp = Math.max(0, p.hp - getMissDamage(p.level));
              }
            }

            midiAudio.playSoulDamage();
            p.hurtFlash = 0.26;
            if (settings.screenShake) p.shake = 9;

            const targetAngle = n.currentTargetAngle;
            p.callouts.push({
              text: 'MISS',
              x: cx + Math.cos(targetAngle) * 38,
              y: cy + Math.sin(targetAngle) * 38,
              life: 0.55,
              maxLife: 0.55,
              color: theme.missColor,
            });

            if (p.hp <= 0 && !settings.noFailMode) {
              if (isVs) {
                finishGame(true, playerId === 'p1' ? 'p2' : 'p1');
              } else {
                finishGame(false);
              }
            }
          }
          continue;
        }

        if (allowBlockCheck && currentRadius <= shieldR + 11 && currentRadius >= soulR + 4) {
          const targetAngle = n.currentTargetAngle;
          const angleError = Math.abs(shortestAngleDiff(p.targetAngle, targetAngle));

          if (angleError <= halfArcRad) {
            const hitX = cx + Math.cos(targetAngle) * shieldR;
            const hitY = cy + Math.sin(targetAngle) * shieldR;
            const snappedRightOnTime =
              songTime - p.lastTurnTime <= 0.135 * tempoMult &&
              Math.abs(timeToImpact) <= 0.085 * tempoMult;
            const isGraze = snappedRightOnTime;
            const isPerfect =
              Math.abs(timeToImpact) <= 0.068 * tempoMult && angleError <= halfArcRad * 0.72;

            p.combo += 1;
            if (p.combo > p.maxCombo) p.maxCombo = p.combo;

            const mult =
              1 + Math.min(3, Math.floor(p.combo / 10)) * 0.25 + (p.level - 1) * 0.15;
            if (isPerfect) {
              p.perfect += 1;
              p.score += Math.round(300 * mult);
              if (isGraze) {
                p.grazeCount += 1;
                p.grazeFlash = 0.22;
                adjustTp(p, 5, songTime);
                if (!n.isVsAttack) maybeSendVsAttack(p, opponent, songTime, cx, cy);
              } else {
                adjustTp(p, 1, songTime);
              }
              if (!settings.modGlassSoul && p.combo > 0 && p.combo % 15 === 0 && p.hp < p.maxHp) {
                const healAmt = Math.max(1, Math.round(p.maxHp / 30));
                p.hp = Math.min(p.maxHp, p.hp + healAmt);
              }
            } else {
              p.good += 1;
              p.score += Math.round(150 * mult);
              if (isGraze) {
                p.grazeCount += 1;
                p.grazeFlash = 0.18;
                adjustTp(p, 5, songTime);
              }
            }

            if (isVs && p.combo > 0 && p.combo % 10 === 0 && !n.isVsAttack) {
              maybeSendVsAttack(p, opponent, songTime, cx, cy);
            }

            // First hit on a Shell triggers a rebound off the shield instead of resolving
            if (n.type === 'shell' && n.bouncesLeft > 0) {
              n.bouncesLeft -= 1;
              n.bounceIndex += 1;
              n.reboundStartTime = songTime;
              n.reboundFromAngle = targetAngle;
              const nextDir = n.shellNextDirection ?? n.direction;
              n.currentTargetDir = nextDir;
              n.currentTargetAngle = dirIndexToRadians(nextDir);
              const exactReboundTime = n.time + (n.shellReboundInterval ?? 0.42);
              n.currentTargetTime = Math.max(songTime + 0.16, exactReboundTime);

              midiAudio.playShellBounce(1, settings.hitSoundStyle);
              midiAudio.playShieldBlock(isPerfect, settings.hitSoundStyle);
              spawnSparks(
                p,
                hitX,
                hitY,
                targetAngle,
                isGraze ? '#FACC15' : theme.arrowShell,
                8
              );
              p.shockwaves.push({
                angle: targetAngle,
                radius: shieldR,
                life: 0.22,
                maxLife: 0.22,
                color: isGraze ? '#FACC15' : theme.arrowShell,
              });
              p.callouts.push({
                text: isGraze ? 'GRAZE BOUNCE!' : 'BOUNCE!',
                x: hitX + Math.cos(targetAngle) * 26,
                y: hitY + Math.sin(targetAngle) * 26,
                life: 0.45,
                maxLife: 0.45,
                color: isGraze ? '#FACC15' : theme.arrowShell,
              });
              continue;
            }

            n.resolved = true;
            n.blocked = true;
            midiAudio.playShieldBlock(isPerfect, settings.hitSoundStyle);

            const pColor = n.type === 'shell' ? theme.arrowShell : shieldColor;
            spawnSparks(
              p,
              hitX,
              hitY,
              targetAngle,
              isGraze ? '#FACC15' : isPerfect ? theme.perfectColor : pColor,
              isPerfect ? 10 : 6
            );
            p.shockwaves.push({
              angle: targetAngle,
              radius: shieldR,
              life: 0.22,
              maxLife: 0.22,
              color: isGraze ? '#FACC15' : isPerfect ? theme.perfectColor : pColor,
            });
            p.callouts.push({
              text: isGraze ? 'GRAZE' : isPerfect ? 'PERFECT' : 'GOOD',
              x: hitX + Math.cos(targetAngle) * 24,
              y: hitY + Math.sin(targetAngle) * 24,
              life: 0.48,
              maxLife: 0.48,
              color: isGraze
                ? '#FACC15'
                : isPerfect
                ? theme.perfectColor
                : theme.goodColor,
            });
            continue;
          }
        }

        if (
          !n.resolved &&
          (!isReboundingShell || songTime > n.currentTargetTime) &&
          currentRadius <= soulR + 4
        ) {
          n.resolved = true;
          n.blocked = false;
          p.combo = 0;
          p.miss += 1;
          adjustTp(p, -7, songTime);

          if (!settings.noFailMode) {
            if (settings.modGlassSoul) {
              p.hp = 0;
            } else {
              p.hp = Math.max(0, p.hp - getMissDamage(p.level));
            }
          }

          midiAudio.playSoulDamage();
          p.hurtFlash = 0.26;
          if (settings.screenShake) p.shake = 9;

          const targetAngle = n.currentTargetAngle;
          p.callouts.push({
            text: 'MISS',
            x: cx + Math.cos(targetAngle) * 38,
            y: cy + Math.sin(targetAngle) * 38,
            life: 0.55,
            maxLife: 0.55,
            color: theme.missColor,
          });

          if (p.hp <= 0 && !settings.noFailMode) {
            if (isVs) {
              finishGame(true, playerId === 'p1' ? 'p2' : 'p1');
            } else {
              finishGame(false);
            }
          }
        }
      }

      p.particles = p.particles.filter((pt) => {
        pt.x += pt.vx * dt;
        pt.y += pt.vy * dt;
        pt.vx *= 0.92;
        pt.vy *= 0.92;
        pt.life -= dt;
        return pt.life > 0;
      });
      p.callouts = p.callouts.filter((c) => {
        c.y -= 28 * dt;
        c.life -= dt;
        return c.life > 0;
      });
      p.shockwaves = p.shockwaves.filter((sw) => {
        sw.life -= dt;
        sw.radius += 55 * dt;
        return sw.life > 0;
      });
      if (p.shake > 0) p.shake = Math.max(0, p.shake - 35 * dt);
      if (p.hurtFlash > 0) p.hurtFlash = Math.max(0, p.hurtFlash - dt);
      if (p.grazeFlash > 0) p.grazeFlash = Math.max(0, p.grazeFlash - dt);
    };

    const drawArenaBox = (
      ctx: CanvasRenderingContext2D,
      p: PlayerRuntime,
      cx: number,
      cy: number,
      playerId: 'p1' | 'p2',
      songTime: number,
      halfArcRad: number,
      speedMult: number,
      tempoMult: number
    ) => {
      ctx.save();
      if (p.shake > 0.2) {
        const sx = (Math.random() - 0.5) * p.shake * 1.4;
        const sy = (Math.random() - 0.5) * p.shake * 1.4;
        ctx.translate(sx, sy);
      }

      const activeSongBpm = Math.max(40, getCurrentEntry()?.song.bpm || 120);
      const beatSec = 60 / activeSongBpm;
      const beatPhase = ((songTime / beatSec) % 1 + 1) % 1;
      const beatPulse = settings.beatPulseEnabled
        ? Math.pow(Math.max(0, 1 - beatPhase * 2.8), 2.2)
        : 0;
      const pulseIntensity = settings.beatPulseIntensity ?? 1;

      if (settings.beatPulseEnabled && beatPulse > 0.002) {
        const boxScale = 1 + beatPulse * 0.026 * pulseIntensity;
        ctx.translate(cx, cy);
        ctx.scale(boxScale, boxScale);
        ctx.translate(-cx, -cy);
      }

      if (settings.modRotatingArena) {
        const rotSpeed = settings.rotationSpeed ?? 1.15;
        const rotDeg = settings.rotationDegrees ?? 28;
        const rot =
          settings.rotationMode === 'spin'
            ? arenaElapsedRef.current * rotSpeed
            : Math.sin(arenaElapsedRef.current * rotSpeed) * ((rotDeg * Math.PI) / 180);
        ctx.translate(cx, cy);
        ctx.rotate(rot);
        ctx.translate(-cx, -cy);
      }

      const boxX = cx - boxSize / 2;
      const boxY = cy - boxSize / 2;
      drawBattleBoxBackground(ctx, boxX, boxY, boxSize, settings.boxStyle, theme.arenaBg);

      const shieldColor =
        isVs && playerId === 'p2' ? theme.shieldSecondary : theme.shieldPrimary;

      // Ambient / beat-synced background visualizer clipped inside the battle box
      const bgVis = settings.bgVisualizer ?? 'rings';
      if (bgVis !== 'off') {
        ctx.save();
        clipBattleBox(ctx, boxX, boxY, boxSize, settings.boxStyle);
        const vizColor = isVs ? shieldColor : theme.uiAccent;

        if (bgVis === 'rings') {
          for (let rIdx = 0; rIdx < 2; rIdx++) {
            const pPhase = (beatPhase + rIdx * 0.5) % 1;
            const ringR = shieldR * 0.75 + pPhase * (boxSize * 0.48);
            ctx.strokeStyle = vizColor;
            ctx.globalAlpha = (1 - pPhase) * (0.14 + beatPulse * 0.16 * pulseIntensity);
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
            ctx.stroke();
          }
        } else if (bgVis === 'bars') {
          const barCount = 32;
          const innerR = shieldR + 22;
          const maxLen = boxSize * 0.19;
          ctx.strokeStyle = vizColor;
          ctx.lineCap = 'round';
          ctx.lineWidth = 3;
          for (let b = 0; b < barCount; b++) {
            const ang = (b / barCount) * Math.PI * 2 + arenaElapsedRef.current * 0.18;
            const wave =
              0.32 +
              0.42 * Math.abs(Math.sin(arenaElapsedRef.current * 4.5 + b * 0.72)) +
              beatPulse * 0.55 * pulseIntensity;
            const len = Math.min(maxLen, maxLen * wave);
            ctx.globalAlpha = 0.14 + beatPulse * 0.18 * pulseIntensity;
            ctx.beginPath();
            ctx.moveTo(cx + Math.cos(ang) * innerR, cy + Math.sin(ang) * innerR);
            ctx.lineTo(cx + Math.cos(ang) * (innerR + len), cy + Math.sin(ang) * (innerR + len));
            ctx.stroke();
          }
        } else if (bgVis === 'starfield') {
          const starCount = 28;
          ctx.fillStyle = vizColor;
          for (let s = 0; s < starCount; s++) {
            const baseAng = s * 2.39996 + arenaElapsedRef.current * (s % 2 === 0 ? 0.04 : -0.03);
            const prog = ((arenaElapsedRef.current * (0.16 + (s % 5) * 0.045) + s * 0.13) % 1);
            const dist = 24 + prog * (boxSize * 0.52);
            const sx = cx + Math.cos(baseAng) * dist;
            const sy = cy + Math.sin(baseAng) * dist;
            const sz = 1.2 + prog * 2.2 + beatPulse * 1.4 * pulseIntensity;
            ctx.globalAlpha = (1 - Math.abs(prog - 0.5) * 1.6) * (0.28 + beatPulse * 0.25);
            ctx.beginPath();
            ctx.arc(sx, sy, Math.max(0.8, sz), 0, Math.PI * 2);
            ctx.fill();
          }
        }
        ctx.restore();
      }

      if (settings.showGuideLines) {
        ctx.strokeStyle = theme.gridLine;
        ctx.lineWidth = 1;
        const dirs =
          settings.directionMode === '2-way'
            ? [2, 6]
            : settings.directionMode === '4-way'
            ? [0, 2, 4, 6]
            : [0, 1, 2, 3, 4, 5, 6, 7];
        const maxLineR = boxSize / 2 - 14;
        for (const d of dirs) {
          const ang = dirIndexToRadians(d as DirectionIndex);
          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(ang) * 26, cy + Math.sin(ang) * 26);
          ctx.lineTo(cx + Math.cos(ang) * maxLineR, cy + Math.sin(ang) * maxLineR);
          ctx.stroke();
        }
        const rings = isVs
          ? [100, 165]
          : settings.modShrinkBox
          ? [115, 180, 240]
          : [140, 230, 320];
        rings.forEach((r) => {
          ctx.beginPath();
          ctx.arc(cx, cy, r, 0, Math.PI * 2);
          ctx.stroke();
        });
      }

      // Shield track ring (glows gently on each beat)
      ctx.save();
      ctx.strokeStyle =
        settings.beatPulseEnabled && beatPulse > 0.05
          ? shieldColor
          : 'rgba(255,255,255,0.08)';
      ctx.globalAlpha =
        settings.beatPulseEnabled && beatPulse > 0.05
          ? 0.08 + beatPulse * 0.24 * pulseIntensity
          : 1;
      ctx.lineWidth = 1.5 + beatPulse * 1.6 * pulseIntensity;
      ctx.beginPath();
      ctx.arc(cx, cy, shieldR, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      if (settings.beatPulseEnabled && beatPhase < 0.55) {
        const beatFade = 1 - beatPhase / 0.55;
        ctx.save();
        ctx.strokeStyle = isVs ? shieldColor : theme.uiAccent;
        ctx.globalAlpha = beatFade * 0.24 * pulseIntensity;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.arc(cx, cy, shieldR + beatPhase * 92, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      if (p.grazeFlash > 0) {
        const gAlpha = Math.min(1, p.grazeFlash / 0.22);
        ctx.save();
        ctx.strokeStyle = '#FFFFFF';
        ctx.globalAlpha = gAlpha * 0.75;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(cx, cy, 24 + (1 - gAlpha) * 10, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      const borderCol = isVs ? shieldColor : theme.arenaBorder;
      ctx.save();
      if (settings.beatPulseEnabled && beatPulse > 0.02) {
        ctx.shadowColor = borderCol;
        ctx.shadowBlur = beatPulse * 14 * pulseIntensity;
      }
      drawBattleBoxBorder(
        ctx,
        boxX,
        boxY,
        boxSize,
        settings.boxStyle,
        borderCol,
        (isVs ? 3 : 4) + beatPulse * 1.4 * pulseIntensity
      );
      ctx.restore();

      if (settings.modRotatingArena) {
        ctx.fillStyle = theme.soulColor;
        ctx.beginPath();
        ctx.moveTo(cx, boxY - 7);
        ctx.lineTo(cx - 7, boxY + 4);
        ctx.lineTo(cx + 7, boxY + 4);
        ctx.closePath();
        ctx.fill();
      }

      ctx.save();
      clipBattleBox(ctx, boxX, boxY, boxSize, settings.boxStyle);

      let leadNoteId: string | null = null;
      let minLeadTime = Infinity;
      for (let i = 0; i < p.notes.length; i++) {
        const n = p.notes[i];
        if (n.resolved) continue;
        if (n.currentTargetTime - songTime > -0.06 && n.currentTargetTime < minLeadTime) {
          minLeadTime = n.currentTargetTime;
          leadNoteId = n.id;
        }
      }

      const computeStealthAlpha = (r: number): number => {
        if (!settings.modStealthArrows) return 1;
        if (r >= 200) return 1;
        if (r <= 95) return 0.08;
        return 0.08 + ((r - 95) / (200 - 95)) * 0.92;
      };

      const defaultArrowCol =
        isVs && playerId === 'p2' ? theme.arrowSecondary : theme.arrowPrimary;
      const projScale = isVs ? 0.86 : 1;
      const sprites = getCustomSpriteSnapshot();

      for (let i = 0; i < p.notes.length; i++) {
        const n = p.notes[i];
        if (n.resolved) continue;

        const visualSpeed = (n.speed * speedMult) / tempoMult;
        const isLead = n.id === leadNoteId;

        if (
          n.type === 'reverse' &&
          (n.reverseBehavior ?? settings.reverseBehavior) === 'back-shield'
        ) {
          const timeToImpact = n.currentTargetTime - songTime;
          const exitR = shieldR - timeToImpact * visualSpeed;
          if ((exitR < 0 && -exitR > spawnRadius + 40) || exitR > spawnRadius + 40) continue;

          const targetAngle = n.currentTargetAngle;
          const posAngle = exitR < 0 ? targetAngle + Math.PI : targetAngle;
          const r = Math.abs(exitR);
          const x = cx + Math.cos(posAngle) * r;
          const y = cy + Math.sin(posAngle) * r;
          const bx = cx + Math.cos(targetAngle) * shieldR;
          const by = cy + Math.sin(targetAngle) * shieldR;
          const arrowColor = n.isVsAttack ? theme.alertColor : theme.arrowReverse;
          const baseAlpha = computeStealthAlpha(shieldR + Math.max(0, timeToImpact) * visualSpeed);

          ctx.save();
          if (settings.projectileTrails) {
            ctx.strokeStyle = isLead ? theme.alertColor : arrowColor;
            ctx.globalAlpha = 0.24 * baseAlpha;
            ctx.lineWidth = 5 * projScale;
            ctx.lineCap = 'round';
            ctx.beginPath();
            ctx.moveTo(x, y);
            ctx.lineTo(x - Math.cos(targetAngle) * 22, y - Math.sin(targetAngle) * 22);
            ctx.stroke();
          }

          ctx.strokeStyle = isLead ? theme.alertColor : theme.arrowReverse;
          ctx.globalAlpha = (exitR >= 0 ? 0.5 : 0.3) * baseAlpha;
          ctx.setLineDash([4, 4]);
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(bx, by);
          ctx.stroke();
          ctx.setLineDash([]);

          ctx.fillStyle = isLead ? theme.alertColor : theme.arrowReverse;
          ctx.globalAlpha = (exitR >= -45 ? 0.8 : 0.42) * baseAlpha;
          ctx.beginPath();
          ctx.arc(bx, by, 3.6, 0, Math.PI * 2);
          ctx.fill();

          ctx.globalAlpha = baseAlpha * (exitR < 0 ? 0.78 : 1);
          drawArrowProjectile(
            ctx,
            x,
            y,
            targetAngle,
            settings.arrowStyle,
            arrowColor,
            isLead,
            projScale,
            n.isVsAttack,
            theme.alertColor,
            sprites.arrowReverse ?? sprites.arrowNormal,
            sprites.arrowRotationDeg,
            sprites.arrowHighlight
          );
          ctx.restore();
          continue;
        }

        const timeToImpact = n.currentTargetTime - songTime;
        if (n.type === 'shell') {
          const shellColor = n.isVsAttack ? theme.alertColor : theme.arrowShell;

          if (n.bounceIndex === 0) {
            // Phase 1: Comes in normally along initial direction
            const radius = shieldR + timeToImpact * visualSpeed;
            if (radius > spawnRadius + 40 || radius < 0) continue;

            const sx = cx + Math.cos(n.currentTargetAngle) * radius;
            const sy = cy + Math.sin(n.currentTargetAngle) * radius;
            const shellPointAngle = n.currentTargetAngle + Math.PI;
            const stealthAlpha = computeStealthAlpha(radius);

            ctx.save();
            if (settings.projectileTrails && radius > shieldR + 8) {
              const backAng = shellPointAngle + Math.PI;
              ctx.strokeStyle = isLead ? theme.alertColor : shellColor;
              ctx.lineCap = 'round';
              ctx.lineWidth = 5 * projScale;
              ctx.globalAlpha = 0.24 * stealthAlpha;
              ctx.beginPath();
              ctx.moveTo(sx, sy);
              ctx.lineTo(sx + Math.cos(backAng) * 24, sy + Math.sin(backAng) * 24);
              ctx.stroke();
            }

            ctx.globalAlpha = stealthAlpha;
            drawShellProjectileShape(
              ctx,
              sx,
              sy,
              shellPointAngle,
              shellColor,
              isLead,
              projScale,
              theme.alertColor,
              sprites.arrowShell,
              sprites.arrowRotationDeg
            );
            ctx.restore();
            continue;
          } else {
            // Phase 2: Post-hit rebound arc from shield back to landing angle
            const reboundDur = Math.max(0.14, n.currentTargetTime - n.reboundStartTime);
            const tRebound = (songTime - n.reboundStartTime) / reboundDur;
            const arcScale = Math.max(0.45, Math.min(1.2, reboundDur / 0.45));
            const bouncePeak = Math.min(
              spawnRadius - shieldR - 14,
              (isVs ? 95 : 135) * arcScale
            );
            const angDiff = shortestAngleDiff(n.reboundFromAngle, n.currentTargetAngle);

            const evalShellArc = (tVal: number) => {
              const r =
                tVal <= 1
                  ? shieldR + Math.sin(Math.max(0, tVal) * Math.PI) * bouncePeak
                  : shieldR - (tVal - 1) * reboundDur * visualSpeed;
              const ct = Math.max(0, Math.min(1, tVal));
              const eased = ct * ct * (3 - 2 * ct);
              const ang = n.reboundFromAngle + angDiff * eased;
              return {
                x: cx + Math.cos(ang) * r,
                y: cy + Math.sin(ang) * r,
                r,
              };
            };

            const pos = evalShellArc(tRebound);
            if (pos.r < 0) continue;

            const ahead = evalShellArc(tRebound + 0.03);
            const shellPointAngle = Math.atan2(ahead.y - pos.y, ahead.x - pos.x);
            const stealthAlpha = computeStealthAlpha(pos.r);

            ctx.save();
            if (tRebound < 1) {
              ctx.strokeStyle = isLead ? theme.alertColor : shellColor;
              ctx.globalAlpha = 0.36 * stealthAlpha;
              ctx.setLineDash([4, 4]);
              ctx.lineWidth = 2;
              ctx.beginPath();
              ctx.moveTo(pos.x, pos.y);
              const steps = 10;
              for (let s = 1; s <= steps; s++) {
                const ts = tRebound + ((1 - tRebound) * s) / steps;
                const pt = evalShellArc(ts);
                ctx.lineTo(pt.x, pt.y);
              }
              ctx.stroke();
              ctx.setLineDash([]);

              // Landing indicator on the shield ring
              const lx = cx + Math.cos(n.currentTargetAngle) * shieldR;
              const ly = cy + Math.sin(n.currentTargetAngle) * shieldR;
              ctx.fillStyle = isLead ? theme.alertColor : shellColor;
              ctx.globalAlpha = 0.72 * stealthAlpha;
              ctx.beginPath();
              ctx.arc(lx, ly, 4, 0, Math.PI * 2);
              ctx.fill();
            }

            ctx.globalAlpha = stealthAlpha;
            drawShellProjectileShape(
              ctx,
              pos.x,
              pos.y,
              shellPointAngle,
              shellColor,
              isLead,
              projScale,
              theme.alertColor,
              sprites.arrowShell,
              sprites.arrowRotationDeg
            );
            ctx.restore();
            continue;
          }
        }

        const radius = shieldR + timeToImpact * visualSpeed;
        if (radius > spawnRadius + 40 || radius < 0) continue;

        let posAngle = n.currentTargetAngle;
        let pointAngle = posAngle + Math.PI;

        if (n.type === 'reverse') {
          const endAngle = n.currentTargetAngle;
          const startAngle = endAngle + Math.PI;
          const flipStart = isVs ? 150 : settings.modShrinkBox ? 165 : 210;
          const flipEnd = isVs ? 82 : settings.modShrinkBox ? 95 : 115;

          if (radius >= flipStart) {
            posAngle = startAngle;
            pointAngle = startAngle + Math.PI;
          } else if (radius > flipEnd) {
            const t = (flipStart - radius) / (flipStart - flipEnd);
            const eased = t * t * (3 - 2 * t);
            posAngle = startAngle + Math.PI * eased;
            pointAngle = posAngle + Math.PI;

            ctx.save();
            ctx.strokeStyle = isLead ? theme.alertColor : theme.arrowReverse;
            ctx.globalAlpha = 0.28;
            ctx.setLineDash([4, 5]);
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(cx, cy, radius, startAngle, startAngle + Math.PI, false);
            ctx.stroke();
            ctx.restore();
          } else {
            posAngle = endAngle;
            pointAngle = endAngle + Math.PI;
          }
        }

        const x = cx + Math.cos(posAngle) * radius;
        const y = cy + Math.sin(posAngle) * radius;
        const arrowColor = n.isVsAttack
          ? theme.alertColor
          : n.type === 'reverse'
          ? theme.arrowReverse
          : defaultArrowCol;
        const stealthAlpha = computeStealthAlpha(radius);

        if (settings.projectileTrails && radius > shieldR + 8) {
          const trailCol = isLead ? theme.alertColor : arrowColor;
          const backAng = pointAngle + Math.PI;
          ctx.save();
          ctx.strokeStyle = trailCol;
          ctx.lineCap = 'round';
          ctx.lineWidth = 5 * projScale;
          ctx.globalAlpha = 0.24 * stealthAlpha;
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x + Math.cos(backAng) * 24, y + Math.sin(backAng) * 24);
          ctx.stroke();
          ctx.restore();
        }

        ctx.save();
        ctx.globalAlpha = stealthAlpha;
        drawArrowProjectile(
          ctx,
          x,
          y,
          pointAngle,
          settings.arrowStyle,
          arrowColor,
          isLead,
          projScale,
          n.isVsAttack,
          theme.alertColor,
          n.type === 'reverse'
            ? sprites.arrowReverse ?? sprites.arrowNormal
            : sprites.arrowNormal,
          sprites.arrowRotationDeg,
          sprites.arrowHighlight
        );
        ctx.restore();
      }

      ctx.restore();

      for (const sw of p.shockwaves) {
        const alpha = Math.max(0, sw.life / sw.maxLife);
        ctx.save();
        ctx.strokeStyle = sw.color;
        ctx.globalAlpha = alpha * 0.8;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(cx, cy, sw.radius, sw.angle - halfArcRad, sw.angle + halfArcRad);
        ctx.stroke();
        ctx.restore();
      }

      // Draw shield arc
      const glowMult = settings.shieldGlowIntensity ?? 1;
      ctx.save();
      ctx.strokeStyle = shieldColor;
      ctx.lineWidth = isVs ? 5 : 6;
      ctx.lineCap = 'round';
      ctx.shadowColor = shieldColor;
      ctx.shadowBlur = 10 * glowMult;
      ctx.beginPath();
      ctx.arc(cx, cy, shieldR, p.visualAngle - halfArcRad, p.visualAngle + halfArcRad);
      ctx.stroke();
      const tipX = cx + Math.cos(p.visualAngle) * (shieldR + 7);
      const tipY = cy + Math.sin(p.visualAngle) * (shieldR + 7);
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(tipX, tipY, 3.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // Combo aura halo around Soul
      if (settings.comboAuraEnabled && p.combo >= 5) {
        const auraStrength = Math.min(1, (p.combo - 4) / 36);
        const auraR = (isVs ? 19 : 23) + auraStrength * 6 + beatPulse * 4 * pulseIntensity;
        const spin = arenaElapsedRef.current * (1.6 + auraStrength * 1.4);
        const auraCol = isVs ? shieldColor : theme.soulGlow;
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(spin);
        ctx.strokeStyle = auraCol;
        ctx.globalAlpha = 0.25 + auraStrength * 0.45;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        for (let k = 0; k < 4; k++) {
          const a = (k * Math.PI) / 2;
          const px = Math.cos(a) * auraR;
          const py = Math.sin(a) * auraR;
          if (k === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.stroke();
        ctx.rotate(Math.PI / 4);
        ctx.globalAlpha = 0.16 + auraStrength * 0.32;
        ctx.strokeRect(-auraR * 0.72, -auraR * 0.72, auraR * 1.44, auraR * 1.44);
        ctx.restore();
      }

      const isHurt = p.hurtFlash > 0;
      const soulCol =
        isHurt && Math.floor(p.hurtFlash * 30) % 2 === 0
          ? theme.missColor
          : isVs
          ? shieldColor
          : theme.soulColor;
      const soulBeatScale = settings.beatPulseEnabled
        ? 1 + beatPulse * 0.15 * pulseIntensity
        : 1;
      drawSoulShape(
        ctx,
        cx,
        cy,
        (isVs ? 13 : 15) * soulBeatScale,
        settings.soulShape,
        soulCol,
        isVs ? shieldColor : theme.soulGlow,
        sprites.soul
      );

      for (const pt of p.particles) {
        ctx.save();
        ctx.globalAlpha = Math.max(0, pt.life / pt.maxLife);
        ctx.fillStyle = pt.color;
        ctx.fillRect(pt.x - pt.size / 2, pt.y - pt.size / 2, pt.size, pt.size);
        ctx.restore();
      }

      for (const c of p.callouts) {
        ctx.save();
        ctx.globalAlpha = Math.min(1, (c.life / c.maxLife) * 1.3);
        ctx.fillStyle = c.color;
        ctx.font = '700 13px "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(c.text, c.x, c.y);
        ctx.restore();
      }

      if (isVs) {
        ctx.fillStyle = shieldColor;
        ctx.font = '700 13px "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.fillText(
          playerId === 'p1' ? 'PLAYER 1 (WASD / L-STICK)' : 'PLAYER 2 (ARROWS / R-STICK)',
          cx,
          boxY - 14
        );
      }

      ctx.restore();
    };

    const drawAll = (
      songTime: number,
      halfArcRad: number,
      speedMult: number,
      tempoMult: number
    ) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (canvas.width !== canvasW * dpr || canvas.height !== canvasH * dpr) {
        canvas.width = canvasW * dpr;
        canvas.height = canvasH * dpr;
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.fillStyle = theme.canvasBg;
      ctx.fillRect(0, 0, canvasW, canvasH);

      if (isVs) {
        drawArenaBox(
          ctx,
          p1Ref.current,
          285,
          canvasH / 2 + 8,
          'p1',
          songTime,
          halfArcRad,
          speedMult,
          tempoMult
        );

        // Center VS Divider
        ctx.save();
        ctx.strokeStyle = 'rgba(255,255,255,0.08)';
        ctx.setLineDash([6, 6]);
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(canvasW / 2, 48);
        ctx.lineTo(canvasW / 2, canvasH - 48);
        ctx.stroke();
        ctx.fillStyle = 'rgba(255,255,255,0.35)';
        ctx.font = '800 16px "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.fillText('VS', canvasW / 2, canvasH / 2 + 6);
        ctx.restore();

        drawArenaBox(
          ctx,
          p2Ref.current,
          835,
          canvasH / 2 + 8,
          'p2',
          songTime,
          halfArcRad,
          speedMult,
          tempoMult
        );
      } else {
        drawArenaBox(
          ctx,
          p1Ref.current,
          400,
          400,
          'p1',
          songTime,
          halfArcRad,
          speedMult,
          tempoMult
        );
      }

      ctx.restore();
    };

    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - lastFrameTime) / 1000);
      lastFrameTime = now;

      const pads = navigator.getGamepads ? navigator.getGamepads() : [];
      let startPressed = false;
      for (let i = 0; i < pads.length; i++) {
        if (pads[i]?.connected && pads[i]?.buttons[9]?.pressed) {
          startPressed = true;
          break;
        }
      }
      if (startPressed && !startButtonPrevRef.current) {
        togglePause();
      }
      startButtonPrevRef.current = startPressed;

      const input = inputManager.poll(settings.directionMode, settings.gamepadDeadzone);
      const tempoMult = getEffectiveTempo();
      const songTime = midiAudio.getSongTime() - settings.audioOffsetMs / 1000;
      const speedMult = getDynamicSpeedMult();
      const halfArcRad = getDynamicHalfArc();

      if (!isPausedRef.current && !finishedRef.current) {
        arenaElapsedRef.current += dt;

        if (intermissionTimerRef.current > 0) {
          intermissionTimerRef.current -= dt;
          if (intermissionTimerRef.current <= 0) {
            intermissionTimerRef.current = 0;
            setIntermission(null);
            let nextIdx = (queueIdxRef.current + 1) % queue.length;
            if (settings.endlessShuffle && queue.length > 1) {
              const candidates = queue
                .map((_, idx) => idx)
                .filter((idx) => idx !== queueIdxRef.current);
              nextIdx = candidates[Math.floor(Math.random() * candidates.length)];
            }
            loadSongEntry(nextIdx);
          }
          drawAll(0, halfArcRad, speedMult, tempoMult);
          rafId = requestAnimationFrame(loop);
          return;
        }

        if (isVs) {
          stepPlayer(
            p1Ref.current,
            p2Ref.current,
            'p1',
            285,
            canvasH / 2 + 8,
            input.leftAngleRad,
            input.leftClickSeq,
            dt,
            songTime,
            speedMult,
            halfArcRad,
            tempoMult
          );
          if (!finishedRef.current) {
            stepPlayer(
              p2Ref.current,
              p1Ref.current,
              'p2',
              835,
              canvasH / 2 + 8,
              input.rightAngleRad,
              input.rightClickSeq,
              dt,
              songTime,
              speedMult,
              halfArcRad,
              tempoMult
            );
          }
        } else {
          stepPlayer(
            p1Ref.current,
            null,
            'p1',
            400,
            400,
            input.combinedAngleRad,
            input.combinedClickSeq,
            dt,
            songTime,
            speedMult,
            halfArcRad,
            tempoMult
          );
        }

        if (songTime >= songEndTimeRef.current && !finishedRef.current) {
          if (!settings.endlessMode) {
            finishGame(true);
          } else {
            songsClearedRef.current += 1;
            midiAudio.stop();
            const peekNext = (queueIdxRef.current + 1) % queue.length;
            const nextEntry = queue[peekNext] ?? queue[0];
            intermissionTimerRef.current = 1.6;
            setIntermission({
              nextTitle: nextEntry.song.title,
              tempo: getEffectiveTempo(),
              speed: getEndlessNoteSpeedMult(),
              trackNum: songsClearedRef.current + 1,
            });
          }
        }

        hudSyncAcc += dt;
        if (hudSyncAcc >= 0.065) {
          hudSyncAcc = 0;
          const entry = getCurrentEntry();
          setHud({
            songTitle: entry.song.title,
            p1: summarizePlayer(p1Ref.current, true),
            p2: summarizePlayer(p2Ref.current, true),
            tp: Math.round(p1Ref.current.tp),
            tpMax: getTpThresholdForLevel(p1Ref.current.level),
            level: p1Ref.current.level,
            activeDifficulty: DIFFICULTY_ORDER[activeDiffIdxRef.current] ?? settings.difficulty,
            progress: Math.max(0, Math.min(1, songTime / songEndTimeRef.current)),
            tempoMult: getEffectiveTempo(),
            speedBoostMult: getEndlessNoteSpeedMult(),
            songsCleared: songsClearedRef.current,
            activeInput: input,
          });
        }
      }

      drawAll(songTime, halfArcRad, speedMult, tempoMult);
      rafId = requestAnimationFrame(loop);
    };

    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings, theme, queue]);

  const p1HpPct = Math.max(0, Math.min(100, (hud.p1.hp / hud.p1.maxHp) * 100));
  const p2HpPct = Math.max(0, Math.min(100, (hud.p2.hp / hud.p2.maxHp) * 100));
  const tpPct = Math.max(0, Math.min(100, (hud.tp / Math.max(1, hud.tpMax)) * 100));

  const vsScoreTotal = hud.p1.score + hud.p2.score;
  const p1LeadShare = vsScoreTotal === 0 ? 50 : (hud.p1.score / vsScoreTotal) * 100;

  const renderTouchPad = (side: 'left' | 'right', label: string, accentColor: string) => {
    const dirs: Array<{ dir: DirectionIndex; row: number; col: number }> =
      settings.directionMode === '2-way'
        ? [
            { dir: 6, row: 2, col: 1 },
            { dir: 2, row: 2, col: 3 },
          ]
        : settings.directionMode === '4-way'
        ? [
            { dir: 0, row: 1, col: 2 },
            { dir: 6, row: 2, col: 1 },
            { dir: 2, row: 2, col: 3 },
            { dir: 4, row: 3, col: 2 },
          ]
        : [
            { dir: 7, row: 1, col: 1 },
            { dir: 0, row: 1, col: 2 },
            { dir: 1, row: 1, col: 3 },
            { dir: 6, row: 2, col: 1 },
            { dir: 2, row: 2, col: 3 },
            { dir: 5, row: 3, col: 1 },
            { dir: 4, row: 3, col: 2 },
            { dir: 3, row: 3, col: 3 },
          ];

    return (
      <div className="flex flex-col items-center gap-2 select-none">
        <span className="text-xs font-medium text-zinc-400">{label}</span>
        <div className="grid grid-cols-3 grid-rows-3 gap-1.5">
          {dirs.map(({ dir, row, col }) => (
            <button
              key={dir}
              type="button"
              style={{ gridRow: row, gridColumn: col, borderColor: accentColor }}
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                inputManager.setTouchDir(side, dir);
              }}
              onPointerUp={() => inputManager.setTouchDir(side, null)}
              onPointerCancel={() => inputManager.setTouchDir(side, null)}
              className="w-12 h-12 rounded-lg border bg-zinc-900/90 text-xs font-mono-tabular font-semibold text-zinc-100 active:scale-95 transition-transform flex items-center justify-center touch-none"
            >
              {DIRECTION_LABELS[dir]}
            </button>
          ))}
        </div>
      </div>
    );
  };

  return (
    <div className="flex flex-col items-center w-full max-w-6xl mx-auto px-4 py-4 gap-3.5">
      {isVs ? (
        <div className="w-full max-w-[980px] flex flex-col gap-2 px-4 py-3 rounded-xl bg-zinc-900/90 border border-white/10">
          <div className="flex flex-wrap items-center justify-between gap-4">
            {/* P1 Compact Status */}
            <div className="flex items-center gap-4">
              <div>
                <div className="text-xs font-semibold" style={{ color: theme.shieldPrimary }}>
                  PLAYER 1 · {hud.p1.grade}
                </div>
                <div className="font-mono-tabular text-lg font-bold text-white">
                  {hud.p1.score.toLocaleString()}{' '}
                  <span className="text-xs text-emerald-400 font-normal">{hud.p1.combo}x</span>
                </div>
              </div>
              <div className="flex flex-col gap-1">
                <span className="text-[11px] font-mono-tabular text-zinc-300">
                  HP {hud.p1.hp}/{hud.p1.maxHp}
                </span>
                <div className="w-24 h-2.5 bg-zinc-800 rounded-sm overflow-hidden border border-white/15">
                  <div
                    className="h-full transition-all duration-150"
                    style={{ width: `${p1HpPct}%`, backgroundColor: theme.shieldPrimary }}
                  />
                </div>
              </div>
            </div>

            {/* Center Song + Pause */}
            <div className="flex items-center gap-3">
              <div className="text-center">
                <div className="flex items-center justify-center gap-1.5 text-xs font-semibold text-zinc-300">
                  <Swords className="w-3.5 h-3.5 text-amber-300" />
                  <span className="truncate max-w-[160px]">{hud.songTitle}</span>
                </div>
                <div className="text-[11px] font-mono-tabular text-zinc-400">
                  {hud.tempoMult.toFixed(2)}x · {settings.directionMode.toUpperCase()}
                </div>
              </div>
              <button
                type="button"
                onClick={togglePause}
                className="p-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-100 border border-white/10 transition-colors cursor-pointer"
                aria-label={isPaused ? 'Resume game' : 'Pause game'}
              >
                {isPaused ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
              </button>
            </div>

            {/* P2 Compact Status */}
            <div className="flex items-center gap-4">
              <div className="flex flex-col gap-1 items-end">
                <span className="text-[11px] font-mono-tabular text-zinc-300">
                  HP {hud.p2.hp}/{hud.p2.maxHp}
                </span>
                <div className="w-24 h-2.5 bg-zinc-800 rounded-sm overflow-hidden border border-white/15">
                  <div
                    className="h-full transition-all duration-150"
                    style={{ width: `${p2HpPct}%`, backgroundColor: theme.shieldSecondary }}
                  />
                </div>
              </div>
              <div className="text-right">
                <div className="text-xs font-semibold" style={{ color: theme.shieldSecondary }}>
                  PLAYER 2 · {hud.p2.grade}
                </div>
                <div className="font-mono-tabular text-lg font-bold text-white">
                  <span className="text-xs text-emerald-400 font-normal">{hud.p2.combo}x</span>{' '}
                  {hud.p2.score.toLocaleString()}
                </div>
              </div>
            </div>
          </div>

          {/* VS Score Tug of War */}
          <div className="w-full h-2 rounded-full bg-zinc-950 overflow-hidden flex border border-white/10">
            <div
              className="h-full transition-all duration-200"
              style={{ width: `${p1LeadShare}%`, backgroundColor: theme.shieldPrimary }}
            />
            <div
              className="h-full flex-1 transition-all duration-200"
              style={{ backgroundColor: theme.shieldSecondary }}
            />
          </div>
        </div>
      ) : (
        <div className="w-full max-w-[840px] flex flex-wrap items-center justify-between gap-4 px-4 py-3 rounded-xl bg-zinc-900/90 border border-white/10">
          <div className="min-w-0">
            <div className="text-sm font-semibold text-white truncate max-w-[200px]">
              {hud.songTitle}
            </div>
            <div className="text-xs text-zinc-400 flex flex-wrap items-center gap-1.5 font-mono-tabular">
              {tpScalingActive && (
                <>
                  <span>LV {hud.level}</span>
                  <span aria-hidden="true">·</span>
                </>
              )}
              <span className="capitalize">
                {tpScalingActive ? `TP Scaling (${hud.activeDifficulty})` : hud.activeDifficulty}
              </span>
              <span aria-hidden="true">·</span>
              <span>{hud.tempoMult.toFixed(2)}x Tempo</span>
              {settings.endlessMode && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-emerald-400">Endless #{hud.songsCleared + 1}</span>
                </>
              )}
            </div>
          </div>

          <div className="flex items-center gap-4">
            <div className="flex flex-col gap-1">
              <div className="flex items-center justify-between text-[11px] font-mono-tabular">
                <span className="text-zinc-300 font-semibold">
                  HP {hud.p1.hp}/{hud.p1.maxHp}
                </span>
              </div>
              <div className="w-24 h-2.5 bg-zinc-800 rounded-sm overflow-hidden border border-white/15">
                <div
                  className="h-full transition-all duration-150"
                  style={{
                    width: `${p1HpPct}%`,
                    backgroundColor: p1HpPct > 35 ? theme.soulColor : theme.missColor,
                  }}
                />
              </div>
            </div>

            {tpScalingActive && (
              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between text-[11px] font-mono-tabular">
                  <span className="text-amber-300 font-semibold">
                    TP {hud.tp}/{hud.tpMax}
                  </span>
                </div>
                <div className="w-24 h-2.5 bg-zinc-800 rounded-sm overflow-hidden border border-white/15">
                  <div
                    className="h-full transition-all duration-100 bg-amber-400"
                    style={{ width: `${tpPct}%` }}
                  />
                </div>
              </div>
            )}
          </div>

          <div className="flex items-center gap-4 font-mono-tabular text-sm">
            <div className="text-right">
              <div className="text-[10px] text-zinc-400">SCORE</div>
              <div className="font-bold text-white">{hud.p1.score.toLocaleString()}</div>
            </div>
            <div className="text-right">
              <div className="text-[10px] text-zinc-400">COMBO</div>
              <div className="font-bold text-emerald-400">{hud.p1.combo}x</div>
            </div>
            <div className="text-right">
              <div className="text-[10px] text-zinc-400">ACC</div>
              <div className="font-bold text-zinc-100">{hud.p1.accuracy.toFixed(1)}%</div>
            </div>
            <div className="text-center pl-1 pr-1">
              <div className="text-[10px] text-zinc-400">RANK</div>
              <div
                className="font-display text-xl font-extrabold leading-none"
                style={{ color: rankColor(hud.p1.grade) }}
              >
                {hud.p1.grade}
              </div>
            </div>
            <button
              type="button"
              onClick={togglePause}
              className="p-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-100 border border-white/10 transition-colors cursor-pointer"
              aria-label={isPaused ? 'Resume game' : 'Pause game'}
            >
              {isPaused ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
            </button>
          </div>
        </div>
      )}

      <div
        className={`w-full h-1.5 bg-zinc-900 rounded-full overflow-hidden border border-white/5 ${
          isVs ? 'max-w-[980px]' : 'max-w-[840px]'
        }`}
      >
        <div
          className="h-full transition-all duration-100"
          style={{
            width: `${hud.progress * 100}%`,
            backgroundColor: theme.uiAccent,
          }}
        />
      </div>

      <div className="relative flex flex-col lg:flex-row items-center justify-center gap-6 w-full">
        {settings.showOnScreenPad && (
          <div className="order-2 lg:order-1">
            {renderTouchPad(
              'left',
              isVs ? 'P1 (WASD / L-Stick)' : 'Left Pad',
              theme.shieldPrimary
            )}
          </div>
        )}

        <div
          className={`relative order-1 lg:order-2 w-full ${
            isVs ? 'max-w-[980px] aspect-[2/1]' : 'max-w-[600px] aspect-square'
          }`}
        >
          <canvas
            ref={canvasRef}
            className="w-full h-full rounded-xl border border-white/10 shadow-2xl block"
          />

          {intermission && !isPaused && (
            <div className="absolute inset-x-6 top-8 rounded-xl bg-black/80 border border-white/15 px-5 py-4 flex flex-col items-center gap-1 text-center pointer-events-none">
              <span className="text-xs font-mono-tabular text-emerald-400">
                Track #{intermission.trackNum} Incoming
              </span>
              <div className="font-display text-lg font-bold text-white truncate max-w-full">
                {intermission.nextTitle}
              </div>
              <div className="text-xs font-mono-tabular text-zinc-300">
                Tempo {intermission.tempo.toFixed(2)}x · Note Speed{' '}
                {(settings.speedMultiplier * intermission.speed).toFixed(2)}x
              </div>
            </div>
          )}

          {isPaused && (
            <div
              ref={pauseMenuRef}
              className="absolute inset-0 rounded-xl bg-black/80 backdrop-blur-xs flex flex-col items-center justify-center gap-5 p-6"
            >
              <div className="flex items-center gap-2 text-emerald-400">
                <Shield className="w-6 h-6" />
                <span className="font-display text-2xl font-bold text-white">Paused</span>
              </div>
              <p className="text-sm text-zinc-400 text-center max-w-xs">
                {pauseGamepad.hasGamepad
                  ? 'D-Pad / L-Stick Navigate · A Select · B Resume · LT Setup'
                  : 'Press Esc, P, or Controller Start to resume the rhythm battle.'}
              </p>
              <div className="flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={togglePause}
                  className="px-5 py-2.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-semibold text-sm flex items-center gap-2 transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Play className="w-4 h-4" />
                  Resume
                </button>
                <button
                  type="button"
                  onClick={() => {
                    midiAudio.stop();
                    onRestart();
                  }}
                  className="px-4 py-2.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-white font-medium text-sm flex items-center gap-2 border border-white/10 transition-colors whitespace-nowrap cursor-pointer"
                >
                  <RotateCcw className="w-4 h-4" />
                  Restart
                </button>
                {settings.endlessMode && (
                  <button
                    type="button"
                    onClick={() => finishGame(true)}
                    className="px-4 py-2.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 font-medium text-sm border border-amber-400/30 transition-colors whitespace-nowrap cursor-pointer"
                  >
                    End Run &amp; Save Score
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    midiAudio.stop();
                    onExit();
                  }}
                  className="px-4 py-2.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-300 font-medium text-sm flex items-center gap-2 border border-white/10 transition-colors whitespace-nowrap cursor-pointer"
                >
                  <LogOut className="w-4 h-4" />
                  Quit to Setup
                </button>
              </div>
            </div>
          )}
        </div>

        {settings.showOnScreenPad && (
          <div className="order-3">
            {renderTouchPad(
              'right',
              isVs ? 'P2 (Arrows / R-Stick)' : 'Right Pad',
              isVs ? theme.shieldSecondary : theme.shieldPrimary
            )}
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-center gap-4 text-xs text-zinc-400">
        <span>
          {isVs ? 'P1' : 'Left'}:{' '}
          <strong className="text-zinc-200 font-mono-tabular">
            {hud.activeInput?.leftDir !== null && hud.activeInput?.leftDir !== undefined
              ? `${DIRECTION_LABELS[hud.activeInput.leftDir]} (${hud.activeInput.activeSourceLeft})`
              : 'Idle'}
          </strong>
        </span>
        <span aria-hidden="true">·</span>
        <span>
          {isVs ? 'P2' : 'Right'}:{' '}
          <strong className="text-zinc-200 font-mono-tabular">
            {hud.activeInput?.rightDir !== null && hud.activeInput?.rightDir !== undefined
              ? `${DIRECTION_LABELS[hud.activeInput.rightDir]} (${hud.activeInput.activeSourceRight})`
              : 'Idle'}
          </strong>
        </span>
        <span aria-hidden="true">·</span>
        <span>
          Grazes: <strong className="text-amber-300 font-mono-tabular">{isVs ? `${hud.p1.grazeCount} vs ${hud.p2.grazeCount}` : hud.p1.grazeCount}</strong>
        </span>
        {settings.modMirrorControls && (
          <>
            <span aria-hidden="true">·</span>
            <span className="text-amber-300 font-semibold">Mirrored Controls</span>
          </>
        )}
        <span aria-hidden="true">·</span>
        <span>
          Gamepads:{' '}
          <strong className="text-zinc-200 font-mono-tabular">
            {hud.activeInput?.connectedGamepads.length ?? 0} connected
          </strong>
        </span>
      </div>
    </div>
  );
};
