import React, { useEffect, useState } from 'react';
import { Gamepad2, Keyboard } from 'lucide-react';
import { DIRECTION_LABELS, inputManager } from '../engine/inputManager';
import { ActiveInputState, DirectionIndex, DirectionMode, ShieldMode } from '../types/game';

interface InputVisualizerProps {
  directionMode: DirectionMode;
  shieldMode: ShieldMode;
  deadzone: number;
  primaryColor: string;
  secondaryColor: string;
}

const COMPASS_DIRS: Array<{ dir: DirectionIndex; label: string; row: number; col: number }> = [
  { dir: 7, label: 'NW', row: 1, col: 1 },
  { dir: 0, label: 'N', row: 1, col: 2 },
  { dir: 1, label: 'NE', row: 1, col: 3 },
  { dir: 6, label: 'W', row: 2, col: 1 },
  { dir: 2, label: 'E', row: 2, col: 3 },
  { dir: 5, label: 'SW', row: 3, col: 1 },
  { dir: 4, label: 'S', row: 3, col: 2 },
  { dir: 3, label: 'SE', row: 3, col: 3 },
];

export const InputVisualizer: React.FC<InputVisualizerProps> = ({
  directionMode,
  shieldMode,
  deadzone,
  primaryColor,
  secondaryColor,
}) => {
  const [snap, setSnap] = useState<ActiveInputState>(() =>
    inputManager.poll(directionMode, deadzone)
  );

  useEffect(() => {
    inputManager.attach();
    let raf = 0;
    const tick = () => {
      setSnap(inputManager.poll(directionMode, deadzone));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [directionMode, deadzone]);

  const renderStickDot = (x: number, y: number, color: string) => {
    const clampX = Math.max(-1, Math.min(1, x));
    const clampY = Math.max(-1, Math.min(1, y));
    return (
      <div className="relative w-14 h-14 rounded-full bg-zinc-950 border border-white/15 flex items-center justify-center">
        <div
          className="absolute rounded-full border border-dashed border-white/15"
          style={{ width: `${deadzone * 100}%`, height: `${deadzone * 100}%` }}
        />
        <div
          className="w-3 h-3 rounded-full transition-transform duration-75"
          style={{
            backgroundColor: Math.hypot(x, y) >= deadzone ? color : '#71717A',
            transform: `translate(${clampX * 18}px, ${clampY * 18}px)`,
          }}
        />
      </div>
    );
  };

  return (
    <div className="rounded-xl bg-zinc-900/80 border border-white/10 p-5 flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <Gamepad2 className="w-4 h-4 text-emerald-400" />
          <h3 className="font-display text-base font-bold text-white">
            Live Input &amp; Controller Test
          </h3>
        </div>
        <span className="text-xs text-zinc-400">
          {snap.connectedGamepads.length > 0
            ? `${snap.connectedGamepads.length} pad(s): ${snap.connectedGamepads[0].id.slice(0, 26)}`
            : 'No gamepad detected'}
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {/* Left Group / Player 1 */}
        <div className="p-4 rounded-lg bg-zinc-950/70 border border-white/8 flex items-center justify-between gap-4">
          <div className="flex flex-col gap-1.5">
            <div className="text-xs font-semibold text-zinc-200">
              {shieldMode === 'dual' ? 'Player 1 (Left)' : 'Left Control Group'}
            </div>
            <div className="text-xs text-zinc-400 flex items-center gap-1.5">
              <Keyboard className="w-3.5 h-3.5" />
              <span>WASD · D-Pad · L-Stick</span>
            </div>
            <div className="text-xs font-mono-tabular mt-1" style={{ color: primaryColor }}>
              {snap.leftDir !== null
                ? `${DIRECTION_LABELS[snap.leftDir]} via ${snap.activeSourceLeft}`
                : 'Idle'}
            </div>
          </div>

          <div className="flex items-center gap-3">
            {renderStickDot(
              snap.rawGamepadDebug.leftStick.x,
              snap.rawGamepadDebug.leftStick.y,
              primaryColor
            )}
            <div className="grid grid-cols-3 grid-rows-3 gap-1 w-20 h-20">
              {COMPASS_DIRS.map(({ dir, label, row, col }) => {
                const disabled =
                  (directionMode === '4-way' && dir % 2 === 1) ||
                  (directionMode === '2-way' && dir !== 2 && dir !== 6);
                const active = snap.leftDir === dir;
                return (
                  <div
                    key={dir}
                    style={{
                      gridRow: row,
                      gridColumn: col,
                      backgroundColor: active ? primaryColor : undefined,
                    }}
                    className={`rounded text-[10px] font-mono-tabular font-semibold flex items-center justify-center border ${
                      disabled
                        ? 'opacity-20 border-white/5 text-zinc-600'
                        : active
                        ? 'text-zinc-950 border-transparent'
                        : 'border-white/10 bg-zinc-900 text-zinc-400'
                    }`}
                  >
                    {label}
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Right Group / Player 2 */}
        <div className="p-4 rounded-lg bg-zinc-950/70 border border-white/8 flex items-center justify-between gap-4">
          <div className="flex flex-col gap-1.5">
            <div className="text-xs font-semibold text-zinc-200">
              {shieldMode === 'dual' ? 'Player 2 (Right)' : 'Right Control Group'}
            </div>
            <div className="text-xs text-zinc-400 flex items-center gap-1.5">
              <Keyboard className="w-3.5 h-3.5" />
              <span>Arrows · ABXY · R-Stick</span>
            </div>
            <div
              className="text-xs font-mono-tabular mt-1"
              style={{ color: shieldMode === 'dual' ? secondaryColor : primaryColor }}
            >
              {snap.rightDir !== null
                ? `${DIRECTION_LABELS[snap.rightDir]} via ${snap.activeSourceRight}`
                : 'Idle'}
            </div>
          </div>

          <div className="flex items-center gap-3">
            {renderStickDot(
              snap.rawGamepadDebug.rightStick.x,
              snap.rawGamepadDebug.rightStick.y,
              shieldMode === 'dual' ? secondaryColor : primaryColor
            )}
            <div className="grid grid-cols-3 grid-rows-3 gap-1 w-20 h-20">
              {COMPASS_DIRS.map(({ dir, label, row, col }) => {
                const disabled =
                  (directionMode === '4-way' && dir % 2 === 1) ||
                  (directionMode === '2-way' && dir !== 2 && dir !== 6);
                const active = snap.rightDir === dir;
                const colActive = shieldMode === 'dual' ? secondaryColor : primaryColor;
                return (
                  <div
                    key={dir}
                    style={{
                      gridRow: row,
                      gridColumn: col,
                      backgroundColor: active ? colActive : undefined,
                    }}
                    className={`rounded text-[10px] font-mono-tabular font-semibold flex items-center justify-center border ${
                      disabled
                        ? 'opacity-20 border-white/5 text-zinc-600'
                        : active
                        ? 'text-zinc-950 border-transparent'
                        : 'border-white/10 bg-zinc-900 text-zinc-400'
                    }`}
                  >
                    {label}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
