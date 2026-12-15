import React, { useRef } from 'react';
import { RotateCcw, SlidersHorizontal, Swords, Trophy } from 'lucide-react';
import { resolveTheme } from '../data/themes';
import { useGamepadMenuNav } from '../engine/useGamepadMenuNav';
import { GameSettings, ParsedSong, PlayStats, ScoreRecord } from '../types/game';
import { rankColor } from './GameArena';

interface ResultsViewProps {
  song: ParsedSong;
  stats: PlayStats;
  bestRecord: ScoreRecord | null;
  isNewBest: boolean;
  settings: GameSettings;
  endlessSongsCleared: number;
  onReplay: () => void;
  onBackToLobby: (tab?: 'play' | 'midi' | 'themes' | 'controls' | 'tutorial') => void;
}

export const ResultsView: React.FC<ResultsViewProps> = ({
  song,
  stats,
  bestRecord,
  isNewBest,
  settings,
  endlessSongsCleared,
  onReplay,
  onBackToLobby,
}) => {
  const theme = resolveTheme(settings);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const gamepadNav = useGamepadMenuNav({
    enabled: true,
    containerRef,
    deadzone: settings.gamepadDeadzone,
    onBack: () => onBackToLobby('play'),
    onPrevMenu: () => onBackToLobby('play'),
    onNextMenu: () => onBackToLobby('midi'),
    onStart: onReplay,
    onSecondaryAction: onReplay,
  });

  const vs = stats.vsData;

  return (
    <div ref={containerRef} className="w-full max-w-3xl mx-auto px-4 py-10">
      <div className="rounded-2xl bg-zinc-900/90 border border-white/10 p-8 flex flex-col gap-7">
        <div className="flex flex-wrap items-start justify-between gap-6 border-b border-white/10 pb-6">
          <div className="flex flex-col gap-1.5">
            <span
              className="text-xs font-semibold tracking-wide flex items-center gap-1.5"
              style={{
                color: vs
                  ? vs.winner === 'p1'
                    ? theme.shieldPrimary
                    : vs.winner === 'p2'
                    ? theme.shieldSecondary
                    : theme.uiAccent
                  : stats.cleared
                  ? theme.perfectColor
                  : theme.missColor,
              }}
            >
              {vs ? (
                <>
                  <Swords className="w-3.5 h-3.5" />
                  {vs.winner === 'tie'
                    ? 'Dual VS Draw!'
                    : `${vs.winner === 'p1' ? 'Player 1' : 'Player 2'} Wins ${
                        vs.winReason === 'ko' ? 'by KO!' : 'by Score!'
                      }`}
                </>
              ) : settings.endlessMode ? (
                `Endless Run Ended · ${endlessSongsCleared} ${
                  endlessSongsCleared === 1 ? 'Song' : 'Songs'
                } Cleared`
              ) : stats.cleared ? (
                'Song Cleared'
              ) : (
                'Soul Shattered'
              )}
            </span>
            <h2 className="font-display text-3xl font-bold text-white">{song.title}</h2>
            <div className="text-xs text-zinc-400 flex flex-wrap items-center gap-2">
              <span className="uppercase">{settings.directionMode}</span>
              <span aria-hidden="true">·</span>
              <span>{settings.shieldMode === 'dual' ? 'Dual VS Mode' : 'Single Shield'}</span>
              <span aria-hidden="true">·</span>
              <span className="capitalize">
                {settings.difficulty === 'tp-scaling' ? 'TP Scaling' : settings.difficulty}
              </span>
              {!vs && settings.difficulty === 'tp-scaling' && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono-tabular">Reached Lv {stats.level}</span>
                </>
              )}
              {settings.noFailMode && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>No-Fail Practice</span>
                </>
              )}
            </div>
          </div>

          {!vs && (
            <div className="flex flex-col items-end">
              <span className="text-xs text-zinc-400">Rank</span>
              <span
                className="font-display text-5xl font-extrabold leading-none"
                style={{ color: rankColor(stats.grade) }}
              >
                {stats.grade}
              </span>
            </div>
          )}
        </div>

        {vs ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
            {(
              [
                ['Player 1 (Left)', vs.p1, theme.shieldPrimary, vs.winner === 'p1'],
                ['Player 2 (Right)', vs.p2, theme.shieldSecondary, vs.winner === 'p2'],
              ] as const
            ).map(([label, p, accent, isWinner]) => (
              <div
                key={label}
                className={`p-5 rounded-xl bg-zinc-950/75 border flex flex-col gap-4 ${
                  isWinner ? 'border-white/30' : 'border-white/10'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold" style={{ color: accent }}>
                      {label}
                    </div>
                    <div className="font-mono-tabular text-2xl font-bold text-white mt-0.5">
                      {p.score.toLocaleString()}
                    </div>
                  </div>
                  <div className="text-right">
                    {isWinner && (
                      <div className="text-[11px] font-semibold text-amber-300">WINNER</div>
                    )}
                    <div
                      className="font-display text-3xl font-extrabold leading-none"
                      style={{ color: rankColor(p.grade) }}
                    >
                      {p.grade}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2 text-center text-xs font-mono-tabular">
                  <div className="p-2 rounded bg-zinc-900 border border-white/6">
                    <div className="text-zinc-400">ACC</div>
                    <div className="font-bold text-white mt-0.5">{p.accuracy.toFixed(1)}%</div>
                  </div>
                  <div className="p-2 rounded bg-zinc-900 border border-white/6">
                    <div className="text-zinc-400">MAX</div>
                    <div className="font-bold text-emerald-400 mt-0.5">{p.maxCombo}x</div>
                  </div>
                  <div className="p-2 rounded bg-zinc-900 border border-white/6">
                    <div className="text-zinc-400">HP</div>
                    <div className="font-bold text-zinc-100 mt-0.5">
                      {p.hp}/{p.maxHp}
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between text-xs font-mono-tabular text-zinc-400 pt-1 border-t border-white/8">
                  <span style={{ color: theme.perfectColor }}>P {p.perfect}</span>
                  <span style={{ color: theme.goodColor }}>G {p.good}</span>
                  <span style={{ color: theme.missColor }}>M {p.miss}</span>
                  <span className="text-amber-300">Grazes {p.grazeCount}</span>
                  <span>Sent {p.attacksSent}</span>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              <div className="p-4 rounded-xl bg-zinc-950/70 border border-white/8">
                <div className="text-xs text-zinc-400">Final Score</div>
                <div className="font-mono-tabular text-2xl font-bold text-white mt-1">
                  {stats.score.toLocaleString()}
                </div>
              </div>
              <div className="p-4 rounded-xl bg-zinc-950/70 border border-white/8">
                <div className="text-xs text-zinc-400">Accuracy</div>
                <div className="font-mono-tabular text-2xl font-bold text-white mt-1">
                  {stats.accuracy.toFixed(1)}%
                </div>
              </div>
              <div className="p-4 rounded-xl bg-zinc-950/70 border border-white/8">
                <div className="text-xs text-zinc-400">Max Combo</div>
                <div className="font-mono-tabular text-2xl font-bold text-emerald-400 mt-1">
                  {stats.maxCombo}x
                </div>
              </div>
              <div className="p-4 rounded-xl bg-zinc-950/70 border border-white/8">
                <div className="text-xs text-zinc-400">TP Grazes</div>
                <div className="font-mono-tabular text-2xl font-bold text-amber-300 mt-1">
                  {stats.grazeCount}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-4 gap-3 text-center">
              <div className="py-3 px-3 rounded-lg bg-zinc-950/50 border border-white/6">
                <div className="text-xs text-zinc-400">Perfect</div>
                <div
                  className="font-mono-tabular text-xl font-bold mt-0.5"
                  style={{ color: theme.perfectColor }}
                >
                  {stats.perfect}
                </div>
              </div>
              <div className="py-3 px-3 rounded-lg bg-zinc-950/50 border border-white/6">
                <div className="text-xs text-zinc-400">Good</div>
                <div
                  className="font-mono-tabular text-xl font-bold mt-0.5"
                  style={{ color: theme.goodColor }}
                >
                  {stats.good}
                </div>
              </div>
              <div className="py-3 px-3 rounded-lg bg-zinc-950/50 border border-white/6">
                <div className="text-xs text-zinc-400">Miss</div>
                <div
                  className="font-mono-tabular text-xl font-bold mt-0.5"
                  style={{ color: theme.missColor }}
                >
                  {stats.miss}
                </div>
              </div>
              <div className="py-3 px-3 rounded-lg bg-zinc-950/50 border border-white/6">
                <div className="text-xs text-zinc-400">Final HP</div>
                <div className="font-mono-tabular text-xl font-bold text-zinc-100 mt-0.5">
                  {stats.hp}/{stats.maxHp}
                </div>
              </div>
            </div>
          </>
        )}

        {bestRecord && (
          <div className="flex items-center justify-between gap-4 px-4 py-3 rounded-lg bg-zinc-950/60 border border-white/8 text-sm">
            <div className="flex items-center gap-2 text-zinc-300">
              <Trophy className="w-4 h-4 text-amber-400" />
              <span>{isNewBest ? 'New Personal Best!' : 'Personal Best for this Mode'}</span>
            </div>
            <div className="font-mono-tabular text-zinc-200 flex items-center gap-2">
              <span>{bestRecord.score.toLocaleString()}</span>
              <span aria-hidden="true">·</span>
              <span>{bestRecord.accuracy.toFixed(1)}%</span>
              <span aria-hidden="true">·</span>
              <span className="font-bold" style={{ color: rankColor(bestRecord.grade) }}>
                {bestRecord.grade}
              </span>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
          <div className="text-xs font-mono-tabular text-zinc-400">
            {gamepadNav.hasGamepad
              ? 'D-Pad Navigate · A Select · B / LT Basic · RT Adv · Start Replay'
              : ''}
          </div>
          <div className="flex flex-wrap items-center justify-end gap-3 ml-auto">
            <button
              type="button"
              onClick={() => onBackToLobby('play')}
              className="px-5 py-2.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-sm font-medium border border-white/10 flex items-center gap-2 transition-colors whitespace-nowrap cursor-pointer"
            >
              <SlidersHorizontal className="w-4 h-4" />
              Change Song or Mode
            </button>
            <button
              type="button"
              onClick={onReplay}
              className="px-6 py-2.5 rounded-lg text-zinc-950 text-sm font-semibold flex items-center gap-2 transition-opacity hover:opacity-90 whitespace-nowrap cursor-pointer"
              style={{ backgroundColor: theme.uiAccent }}
            >
              <RotateCcw className="w-4 h-4" />
              Play Again
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
