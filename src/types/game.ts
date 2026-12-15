export type DirectionIndex = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;
// 0: N (Up), 1: NE, 2: E (Right), 3: SE, 4: S (Down), 5: SW, 6: W (Left), 7: NW

export type DirectionMode = '2-way' | '4-way' | '8-way';
export type ShieldMode = 'single' | 'dual';
export type Difficulty = 'easy' | 'normal' | 'hard' | 'undying' | 'tp-scaling';
export type ProjectileFilter = 'mixed' | 'only-normal' | 'only-reverses' | 'only-shells';
export type SynthPreset = 'chiptune' | 'synthwave' | 'piano' | 'musicbox' | 'soundfont';
export type HitSoundStyle = 'clank' | 'percussion' | 'sine' | 'silent';
export type ShieldWidthPreset = 'precision' | 'standard' | 'wide';
export type SoulShape = 'heart' | 'diamond' | 'star' | 'circle' | 'shield' | 'triangle';
export type ArrowStyle = 'spear' | 'chevron' | 'bolt' | 'orb';
export type BoxStyle = 'sharp' | 'rounded' | 'octagonal' | 'double';
export type GamePhase = 'lobby' | 'playing' | 'paused' | 'results';

export type ThemeId =
  | 'underground'
  | 'sanctuary'
  | 'heroine'
  | 'forge'
  | 'monochrome'
  | 'judgment'
  | 'cyber'
  | 'ruins'
  | 'scarlet'
  | 'arcade';

export type ColorOverrideKey =
  | 'canvasBg'
  | 'arenaBg'
  | 'arenaBorder'
  | 'gridLine'
  | 'soulColor'
  | 'shieldPrimary'
  | 'shieldSecondary'
  | 'arrowPrimary'
  | 'arrowSecondary'
  | 'arrowReverse'
  | 'arrowShell'
  | 'alertColor'
  | 'perfectColor'
  | 'goodColor'
  | 'missColor'
  | 'uiAccent';

export interface ThemeConfig {
  id: ThemeId;
  name: string;
  subtitle: string;
  canvasBg: string;
  arenaBg: string;
  arenaBorder: string;
  gridLine: string;
  soulColor: string;
  soulGlow: string;
  shieldPrimary: string;
  shieldSecondary: string;
  arrowPrimary: string;
  arrowSecondary: string;
  arrowReverse: string;
  arrowShell: string;
  alertColor: string;
  perfectColor: string;
  goodColor: string;
  missColor: string;
  uiAccent: string;
  uiSurface: string;
  uiBorder: string;
}

export interface MidiNoteEvent {
  midi: number;
  name: string;
  time: number; // seconds
  duration: number; // seconds
  velocity: number; // 0..1
  trackIndex: number;
  isDrum: boolean;
  program?: number;
}

export interface ParsedTrack {
  index: number;
  name: string;
  instrument: string;
  program: number;
  channel: number;
  isDrum: boolean;
  noteCount: number;
  avgPitch: number;
  minPitch: number;
  maxPitch: number;
  notes: MidiNoteEvent[];
}

export interface ParsedSong {
  id: string;
  title: string;
  source: 'midi';
  bpm: number;
  duration: number; // seconds
  tracks: ParsedTrack[];
  recommendedTrackIndex: number;
  recommendedLeadTracks: number[];
  secondaryTrackIndex: number | null;
  originalFileName?: string;
  rawMidiData?: Uint8Array;
}

export type ArrowType = 'normal' | 'reverse' | 'shell';
export type TrackSummonType = 'auto' | ArrowType;
export type TrackCadence = 'all' | 'beat';
export interface TrackSummonRule {
  type: TrackSummonType;
  cadence: TrackCadence;
}
export interface TrackAudioMix {
  volume: number; // 0..1.5 (1 = 100%)
  muted: boolean;
}
export type ReverseBehavior = 'flip' | 'back-shield';
export type RotationMode = 'sway' | 'spin';
export type BgVisualizerStyle = 'off' | 'bars' | 'rings' | 'starfield';
export type RankGrade = 'P' | 'S' | 'A' | 'B' | 'C' | 'D' | 'F';

export interface ChartNote {
  id: string;
  time: number; // target impact time in seconds
  direction: DirectionIndex; // final impact direction (0..7)
  approachDirection: DirectionIndex; // initial spawn / bounce wall direction
  type: ArrowType;
  reverseBehavior?: ReverseBehavior; // 'flip' (perimeter 180°) or 'back-shield' (pierces straight to hit back of shield)
  shellBounces?: number; // number of wall rebounds before reaching Soul (1 or 2)
  shellReboundInterval?: number; // seconds per bounce leg
  shellNextDirection?: DirectionIndex; // final impact direction after bounce
  shellBounceDirections?: DirectionIndex[]; // intermediate wall bounce directions
  shieldSlot: 0 | 1; // 0 = P1, 1 = P2 in VS mode
  speed: number; // pixels per second (virtual arena coords)
  midiPitch: number;
  velocity: number;
  isVsAttack?: boolean; // spawned by opponent's graze / combo pressure
}

export interface ChartConfig {
  directionMode: DirectionMode;
  shieldMode: ShieldMode;
  difficulty: Difficulty;
  leadTrackIndices: number[];
  secondaryTrackIndex: number | null;
  trackRules?: Record<number, TrackSummonRule>;
  projectileFilter: ProjectileFilter;
  allowNormalNotes: boolean;
  normalRate: number; // 0.05..1
  allowReverseArrows: boolean;
  reverseRate: number; // 0.05..1
  reverseBehavior: ReverseBehavior;
  allowShells: boolean;
  shellRate: number; // 0.05..1
  speedMultiplier: number; // 0.7 to 2.0
  dualChordRate: number; // 0 to 1
}

export interface GameSettings {
  themeId: ThemeId;
  customColors: Partial<Record<ColorOverrideKey, string>>;
  directionMode: DirectionMode;
  shieldMode: ShieldMode;
  difficulty: Difficulty;
  projectileFilter: ProjectileFilter;
  allowNormalNotes: boolean;
  normalRate: number; // 0.05..1
  allowReverseArrows: boolean;
  reverseRate: number; // 0.05..1
  reverseBehavior: ReverseBehavior;
  allowShells: boolean;
  shellRate: number; // 0.05..1
  speedMultiplier: number; // note approach speed
  tempoMultiplier: number; // song & chart tempo playback speed (0.75..1.5)
  dualChordRate: number;
  shieldWidth: ShieldWidthPreset;
  synthPreset: SynthPreset;
  hitSoundStyle: HitSoundStyle;
  musicVolume: number; // 0..1
  sfxVolume: number; // 0..1
  audioOffsetMs: number; // -200..+200
  gamepadDeadzone: number; // 0.1..0.6
  noFailMode: boolean;
  maxHp: 20 | 92;
  endlessMode: boolean;
  endlessShuffle: boolean;
  endlessTempoStep: number; // +0.00 to +0.15 per song
  endlessSpeedStep: number; // +0.00 to +0.15 per song
  modRotatingArena: boolean;
  rotationMode: RotationMode;
  rotationSpeed: number; // 0.2..3.5
  rotationDegrees: number; // 5..180
  beatPulseEnabled: boolean;
  beatPulseIntensity: number; // 0.2..2.0
  bgVisualizer: BgVisualizerStyle;
  projectileTrails: boolean;
  shieldGlowIntensity: number; // 0..2.0
  comboAuraEnabled: boolean;
  hitParticlesScale: number; // 0..2.0
  modStealthArrows: boolean;
  modMirrorControls: boolean;
  modShrinkBox: boolean;
  modGlassSoul: boolean;
  soulShape: SoulShape;
  arrowStyle: ArrowStyle;
  boxStyle: BoxStyle;
  showGuideLines: boolean;
  screenShake: boolean;
  showOnScreenPad: boolean;
}

export interface ActiveInputState {
  leftDir: DirectionIndex | null; // WASD + Left Stick + D-Pad (or Pad 0 in 2P)
  rightDir: DirectionIndex | null; // Arrows + Right Stick + Face Buttons (or Pad 1 in 2P)
  combinedDir: DirectionIndex | null;
  leftAngleRad: number | null; // Exact 360° analog or sector radians for Left/P1
  rightAngleRad: number | null; // Exact 360° analog or sector radians for Right/P2
  combinedAngleRad: number | null;
  leftClickSeq: number;
  rightClickSeq: number;
  combinedClickSeq: number;
  activeSourceLeft: string | null;
  activeSourceRight: string | null;
  connectedGamepads: { index: number; id: string }[];
  rawGamepadDebug: {
    leftStick: { x: number; y: number };
    rightStick: { x: number; y: number };
    dpad: DirectionIndex | null;
    face: DirectionIndex | null;
  };
}

export interface PlayerPlayStats {
  score: number;
  maxCombo: number;
  combo: number;
  perfect: number;
  good: number;
  miss: number;
  grazeCount: number;
  hp: number;
  maxHp: number;
  accuracy: number;
  grade: RankGrade;
  attacksSent: number;
}

export interface PlayStats {
  score: number;
  maxCombo: number;
  combo: number;
  perfect: number;
  good: number;
  miss: number;
  grazeCount: number;
  tp: number;
  level: number;
  hp: number;
  maxHp: number;
  totalNotes: number;
  cleared: boolean;
  accuracy: number; // 0..100
  grade: RankGrade;
  vsData?: {
    p1: PlayerPlayStats;
    p2: PlayerPlayStats;
    winner: 'p1' | 'p2' | 'tie';
    winReason: 'ko' | 'score';
  };
}

export interface ScoreRecord {
  songId: string;
  songTitle?: string;
  modeKey: string;
  score: number;
  accuracy: number;
  grade: RankGrade;
  maxCombo: number;
  isVsWin?: boolean;
  updatedAt: number;
}

export interface SavedPreset {
  id: string;
  name: string;
  updatedAt: number;
  settings: GameSettings;
}
