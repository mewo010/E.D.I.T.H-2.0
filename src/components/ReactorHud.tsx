import React, { useEffect, useRef } from 'react';
import type { AssistantState } from '../types';

interface ReactorHudProps {
  state: AssistantState;
  color: string;
  styleMode: 'reactor' | 'face';
  assistantName: string;
  micActive: boolean;
}

export const ReactorHud: React.FC<ReactorHudProps> = ({
  state,
  color,
  styleMode,
  assistantName,
  micActive,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let phase = 0;

    const draw = () => {
      const dpr = window.devicePixelRatio || 1;
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      if (canvas.width !== Math.floor(width * dpr) || canvas.height !== Math.floor(height * dpr)) {
        canvas.width = Math.floor(width * dpr);
        canvas.height = Math.floor(height * dpr);
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, width, height);

      const cx = width / 2;
      const cy = height / 2 - 12;
      const maxR = Math.min(width, height) * 0.34;

      const speed =
        state === 'thinking' ? 0.045 : state === 'speaking' ? 0.032 : state === 'listening' ? 0.026 : 0.01;
      phase += speed;

      const activeColor =
        state === 'listening' || micActive
          ? '#00ff88'
          : state === 'thinking'
            ? '#ff6b00'
            : color;

      // Ambient radial glow
      const glow = ctx.createRadialGradient(cx, cy, maxR * 0.1, cx, cy, maxR * 1.45);
      glow.addColorStop(0, `${activeColor}33`);
      glow.addColorStop(0.55, `${activeColor}12`);
      glow.addColorStop(1, 'transparent');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(cx, cy, maxR * 1.45, 0, Math.PI * 2);
      ctx.fill();

      // Outer segmented ring
      ctx.strokeStyle = `${activeColor}66`;
      ctx.lineWidth = 1.5;
      for (let i = 0; i < 12; i++) {
        const a0 = phase * 0.6 + (i * Math.PI * 2) / 12;
        ctx.beginPath();
        ctx.arc(cx, cy, maxR, a0, a0 + Math.PI / 16);
        ctx.stroke();
      }

      // Counter-rotating dashed arc
      ctx.save();
      ctx.strokeStyle = activeColor;
      ctx.lineWidth = 2.2;
      ctx.setLineDash([12, 8, 4, 8]);
      ctx.beginPath();
      ctx.arc(cx, cy, maxR * 0.82, -phase * 0.9, -phase * 0.9 + Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      // Inner geometric core / holographic matrix
      if (styleMode === 'face') {
        // Stylized holographic lattice nodes
        const rings = [0.62, 0.42];
        for (const rMul of rings) {
          ctx.strokeStyle = `${activeColor}99`;
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          const pts = 8;
          for (let i = 0; i <= pts; i++) {
            const ang = (i * Math.PI * 2) / pts + phase * (rMul === 0.62 ? 0.4 : -0.6);
            const r = maxR * rMul + (state === 'speaking' ? Math.sin(phase * 5 + i) * 3 : 0);
            const x = cx + Math.cos(ang) * r;
            const y = cy + Math.sin(ang) * r;
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.stroke();
        }
        // Optic bars
        const pulse = state === 'speaking' ? 1 + Math.sin(phase * 8) * 0.28 : 1;
        ctx.fillStyle = activeColor;
        ctx.beginPath();
        ctx.arc(cx - maxR * 0.2, cy - maxR * 0.08, 3.5 * pulse, 0, Math.PI * 2);
        ctx.arc(cx + maxR * 0.2, cy - maxR * 0.08, 3.5 * pulse, 0, Math.PI * 2);
        ctx.fill();
      } else {
        // Arc reactor segments
        const pulse =
          state === 'speaking'
            ? 1 + Math.sin(phase * 7) * 0.08
            : state === 'thinking'
              ? 1 + Math.sin(phase * 4) * 0.05
              : 1 + Math.sin(phase * 2) * 0.025;
        ctx.strokeStyle = activeColor;
        ctx.lineWidth = 3;
        for (let i = 0; i < 6; i++) {
          const a0 = phase * 1.1 + (i * Math.PI * 2) / 6;
          ctx.beginPath();
          ctx.arc(cx, cy, maxR * 0.58 * pulse, a0, a0 + Math.PI / 5);
          ctx.stroke();
        }

        // Core circle
        ctx.fillStyle = `${activeColor}28`;
        ctx.strokeStyle = activeColor;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(cx, cy, maxR * 0.3 * pulse, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }

      // Bottom audio / telemetry waveform
      const waveY = height - 22;
      const barCount = 32;
      const barW = 4;
      const gap = 4;
      const totalW = barCount * (barW + gap) - gap;
      const startX = cx - totalW / 2;

      for (let i = 0; i < barCount; i++) {
        const amp =
          state === 'speaking' || micActive
            ? 4 + Math.abs(Math.sin(phase * 6 + i * 0.45)) * 18
            : state === 'thinking'
              ? 3 + Math.abs(Math.sin(phase * 4 + i * 0.35)) * 10
              : 2 + Math.abs(Math.sin(phase * 1.6 + i * 0.25)) * 4;
        ctx.fillStyle = `${activeColor}cc`;
        ctx.fillRect(startX + i * (barW + gap), waveY - amp / 2, barW, amp);
      }

      ctx.restore();
      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [state, color, styleMode, micActive]);

  const statusLabel =
    state === 'listening' || micActive
      ? 'LISTENING'
      : state === 'thinking'
        ? 'PROCESSING'
        : state === 'speaking'
          ? 'TRANSMITTING'
          : 'STANDBY';

  return (
    <div className="relative flex flex-col items-center justify-center w-full h-56 select-none overflow-hidden rounded border border-[var(--hud-border)] bg-[#00090f]">
      <canvas ref={canvasRef} className="w-full h-full block" />
      <div className="pointer-events-none absolute top-2.5 left-3 flex items-center gap-2 text-[10px] tracking-[0.2em] uppercase text-[var(--hud-dim)]">
        <span
          className="inline-block w-2 h-2 rounded-full"
          style={{
            backgroundColor:
              state === 'listening' || micActive
                ? '#00ff88'
                : state === 'thinking'
                  ? '#ff6b00'
                  : color,
          }}
        />
        <span>{assistantName} CORE</span>
      </div>
      <div className="pointer-events-none absolute top-2.5 right-3 text-[10px] font-mono tracking-[0.18em] uppercase text-[var(--hud-white)]">
        {statusLabel}
      </div>
    </div>
  );
};
