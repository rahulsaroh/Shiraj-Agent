import type { VoiceModeState } from '@/common/voice/types';
import { getLiveMicAudioLevel } from '@/renderer/services/voice/WebAudioVad';
import React, { useEffect, useRef } from 'react';

type JarvisCanvas3DProps = {
  voiceState: VoiceModeState;
  isRunning: boolean;
  isUserSpeaking: boolean;
  hasPendingApproval: boolean;
  activeToolCount: number;
};

type OrbitParticle = {
  theta: number;
  phi: number;
  radius: number;
  speed: number;
  size: number;
  amber: boolean;
};

type TiltedRing = {
  radius: number;
  tiltX: number;
  tiltY: number;
  spinSpeed: number;
  segments: number;
  gapRatio: number;
  amber: boolean;
  width: number;
  alpha: number;
};

const PARTICLE_COUNT = 84;
const TICK_COUNT = 144;
const SPECTRUM_BARS = 72;

function createParticles(): OrbitParticle[] {
  const list: OrbitParticle[] = [];
  for (let i = 0; i < PARTICLE_COUNT; i++) {
    list.push({
      theta: (i / PARTICLE_COUNT) * Math.PI * 2 + (i % 5) * 0.37,
      phi: ((i * 73) % 180) * (Math.PI / 180) - Math.PI / 2,
      radius: 0.56 + ((i * 29) % 48) / 100,
      speed: (0.18 + ((i * 17) % 35) / 100) * (i % 2 === 0 ? 1 : -1),
      size: 1.1 + ((i * 13) % 20) / 10,
      amber: i % 3 === 0,
    });
  }
  return list;
}

const GIMBAL_RINGS: TiltedRing[] = [
  {
    radius: 0.94,
    tiltX: 0.42,
    tiltY: 0.18,
    spinSpeed: 0.22,
    segments: 6,
    gapRatio: 0.28,
    amber: false,
    width: 2.2,
    alpha: 0.72,
  },
  {
    radius: 0.82,
    tiltX: -0.52,
    tiltY: 0.36,
    spinSpeed: -0.34,
    segments: 4,
    gapRatio: 0.34,
    amber: true,
    width: 2.4,
    alpha: 0.78,
  },
  {
    radius: 0.67,
    tiltX: 0.28,
    tiltY: -0.48,
    spinSpeed: 0.48,
    segments: 8,
    gapRatio: 0.24,
    amber: false,
    width: 1.8,
    alpha: 0.82,
  },
  {
    radius: 0.51,
    tiltX: -0.36,
    tiltY: -0.25,
    spinSpeed: -0.62,
    segments: 3,
    gapRatio: 0.38,
    amber: true,
    width: 2.6,
    alpha: 0.88,
  },
];

function project3D(
  x: number,
  y: number,
  z: number,
  cx: number,
  cy: number,
  fov: number
): { sx: number; sy: number; scale: number } {
  const depth = fov / Math.max(120, fov + z);
  return { sx: cx + x * depth, sy: cy + y * depth, scale: depth };
}

function rotatePoint3D(
  x: number,
  y: number,
  z: number,
  ax: number,
  ay: number,
  az: number
): { x: number; y: number; z: number } {
  // Rotate around Z
  const cz = Math.cos(az);
  const sz = Math.sin(az);
  const x1 = x * cz - y * sz;
  const y1 = x * sz + y * cz;
  const z1 = z;
  // Rotate around X
  const cx = Math.cos(ax);
  const sx = Math.sin(ax);
  const y2 = y1 * cx - z1 * sx;
  const z2 = y1 * sx + z1 * cx;
  // Rotate around Y
  const cy = Math.cos(ay);
  const sy = Math.sin(ay);
  const x3 = x1 * cy + z2 * sy;
  const z3 = -x1 * sy + z2 * cy;
  return { x: x3, y: y2, z: z3 };
}

/** 60fps 3D-projected Stark holographic motion-graphics reactor canvas. */
export const JarvisCanvas3D: React.FC<JarvisCanvas3DProps> = ({
  voiceState,
  isRunning,
  isUserSpeaking,
  hasPendingApproval,
  activeToolCount,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef({ voiceState, isRunning, isUserSpeaking, hasPendingApproval, activeToolCount });
  stateRef.current = { voiceState, isRunning, isUserSpeaking, hasPendingApproval, activeToolCount };
  const pointerRef = useRef({ targetX: 0, targetY: 0, x: 0, y: 0 });
  const particlesRef = useRef<OrbitParticle[]>(createParticles());

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let frameId = 0;
    let width = 0;
    let height = 0;
    let dpr = 1;
    let time = 0;
    let lastTs = performance.now();
    let smoothedEnergy = 0.15;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = Math.max(0, rect.width);
      height = Math.max(0, rect.height);
      canvas.width = Math.max(1, Math.round(width * dpr));
      canvas.height = Math.max(1, Math.round(height * dpr));
    };

    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
    observer?.observe(canvas);
    resize();

    const onPointerMove = (event: MouseEvent) => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      pointerRef.current.targetX = ((event.clientX - rect.left) / rect.width - 0.5) * 2;
      pointerRef.current.targetY = ((event.clientY - rect.top) / rect.height - 0.5) * 2;
    };
    window.addEventListener('mousemove', onPointerMove, { passive: true });

    const render = (now: number) => {
      const dt = Math.min(0.05, Math.max(0, (now - lastTs) / 1000));
      lastTs = now;

      if (width <= 0 || height <= 0) {
        frameId = window.requestAnimationFrame(render);
        return;
      }

      const s = stateRef.current;
      const busy =
        s.isRunning || s.voiceState === 'thinking' || s.voiceState === 'transcribing' || s.activeToolCount > 0;
      const speaking = s.voiceState === 'speaking';
      const listening = s.voiceState === 'listening';
      const speedMul = s.hasPendingApproval ? 2.1 : busy ? 1.85 : speaking ? 1.55 : s.isUserSpeaking ? 1.45 : 1;
      time += dt * speedMul;

      // Smooth pointer parallax
      pointerRef.current.x += (pointerRef.current.targetX - pointerRef.current.x) * Math.min(1, dt * 4);
      pointerRef.current.y += (pointerRef.current.targetY - pointerRef.current.y) * Math.min(1, dt * 4);

      // Compute reactive energy (real mic RMS + synthesized speech/thinking cadence)
      const micLevel = getLiveMicAudioLevel();
      const targetEnergy = s.hasPendingApproval
        ? 0.72 + Math.sin(time * 7) * 0.22
        : speaking
          ? 0.55 + Math.abs(Math.sin(time * 9.5) * Math.cos(time * 4.2)) * 0.45
          : busy
            ? 0.48 + Math.sin(time * 5.2) * 0.22
            : s.isUserSpeaking
              ? Math.max(0.45, Math.min(1, 0.35 + micLevel * 1.1))
              : listening
                ? Math.max(0.22, Math.min(0.9, 0.2 + micLevel * 0.9))
                : 0.14 + Math.sin(time * 1.4) * 0.04;
      smoothedEnergy += (targetEnergy - smoothedEnergy) * Math.min(1, dt * 9);

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, width, height);

      const cx = width * 0.5 + pointerRef.current.x * 14;
      const cy = height * 0.5 + pointerRef.current.y * 10;
      const baseR = Math.min(width * 0.255, height * 0.31);
      const fov = baseR * 3.4;

      const cyanRgb = s.hasPendingApproval ? '255, 168, 38' : '0, 229, 255';
      const amberRgb = s.voiceState === 'error' ? '255, 68, 68' : '255, 128, 16';
      const whiteCyan = '210, 250, 255';

      // 1. Ambient Dual-Tone Volumetric Backglow (Stark Cyan Left / Arc Amber Right)
      const leftGlow = ctx.createRadialGradient(
        cx - baseR * 0.28,
        cy,
        baseR * 0.05,
        cx - baseR * 0.2,
        cy,
        baseR * 1.45
      );
      leftGlow.addColorStop(0, `rgba(${cyanRgb}, ${0.22 + smoothedEnergy * 0.14})`);
      leftGlow.addColorStop(0.55, `rgba(${cyanRgb}, 0.05)`);
      leftGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = leftGlow;
      ctx.fillRect(0, 0, width, height);

      const rightGlow = ctx.createRadialGradient(
        cx + baseR * 0.34,
        cy - baseR * 0.05,
        baseR * 0.04,
        cx + baseR * 0.28,
        cy,
        baseR * 1.3
      );
      rightGlow.addColorStop(0, `rgba(${amberRgb}, ${0.18 + (busy ? 0.18 : smoothedEnergy * 0.1)})`);
      rightGlow.addColorStop(0.5, `rgba(${amberRgb}, 0.04)`);
      rightGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = rightGlow;
      ctx.fillRect(0, 0, width, height);

      // 2. Technical Crosshair & Subtle Blueprint Grid
      ctx.save();
      ctx.strokeStyle = `rgba(${cyanRgb}, 0.08)`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, cy);
      ctx.lineTo(width, cy);
      ctx.moveTo(cx, 0);
      ctx.lineTo(cx, height);
      ctx.stroke();

      // Subtle outer framing circles
      for (const mult of [1.14, 1.32]) {
        ctx.beginPath();
        ctx.strokeStyle = `rgba(${cyanRgb}, ${mult === 1.14 ? 0.14 : 0.07})`;
        ctx.setLineDash(mult === 1.14 ? [6, 10] : [2, 14]);
        ctx.arc(cx, cy, baseR * mult, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.setLineDash([]);
      ctx.restore();

      // 3. Radial Callout Leader Filaments toward Left & Right Telemetry Wings
      ctx.save();
      const connectors = [
        { angle: -Math.PI * 0.82, dir: -1, yOff: -baseR * 0.52 },
        { angle: Math.PI * 0.84, dir: -1, yOff: baseR * 0.5 },
        { angle: -Math.PI * 0.18, dir: 1, yOff: -baseR * 0.52 },
        { angle: Math.PI * 0.16, dir: 1, yOff: baseR * 0.5 },
      ];
      for (const c of connectors) {
        const ax = cx + Math.cos(c.angle) * baseR * 1.06;
        const ay = cy + Math.sin(c.angle) * baseR * 1.06;
        const mx = cx + c.dir * baseR * 1.38;
        const my = cy + c.yOff;
        const ex = cx + c.dir * Math.min(width * 0.42, baseR * 1.95);
        ctx.strokeStyle = c.dir > 0 ? `rgba(${amberRgb}, 0.34)` : `rgba(${cyanRgb}, 0.34)`;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(mx, my);
        ctx.lineTo(ex, my);
        ctx.stroke();

        ctx.fillStyle = c.dir > 0 ? `rgba(${amberRgb}, 0.9)` : `rgba(${cyanRgb}, 0.9)`;
        ctx.beginPath();
        ctx.arc(ax, ay, 3.2, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      // 4. Dense Precision Sunburst Tick Ring (144 ticks)
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(time * 0.08);
      for (let i = 0; i < TICK_COUNT; i++) {
        const a = (i / TICK_COUNT) * Math.PI * 2;
        const isMajor = i % 12 === 0;
        const isMid = i % 4 === 0;
        const inner = baseR * 0.98;
        const len = isMajor ? baseR * 0.11 : isMid ? baseR * 0.075 : baseR * 0.042;
        const isAmberSector = Math.cos(a - time * 0.3) > 0.25;
        ctx.strokeStyle = isAmberSector
          ? `rgba(${amberRgb}, ${isMajor ? 0.92 : isMid ? 0.55 : 0.28})`
          : `rgba(${cyanRgb}, ${isMajor ? 0.92 : isMid ? 0.55 : 0.26})`;
        ctx.lineWidth = isMajor ? 2.1 : 1.1;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * inner, Math.sin(a) * inner);
        ctx.lineTo(Math.cos(a) * (inner + len), Math.sin(a) * (inner + len));
        ctx.stroke();
      }
      ctx.restore();

      // 5. Real-Time Circular Audio-Reactive Waveform Ring
      ctx.save();
      ctx.translate(cx, cy);
      for (let i = 0; i < SPECTRUM_BARS; i++) {
        const a = (i / SPECTRUM_BARS) * Math.PI * 2 - time * 0.14;
        const harmonic =
          Math.sin(i * 0.45 + time * 6.5) * 0.5 +
          Math.cos(i * 0.9 - time * 4.1) * 0.35 +
          Math.sin(i * 1.7 + time * 9.2) * 0.15;
        const amp = Math.max(0.06, Math.abs(harmonic)) * smoothedEnergy * baseR * 0.24;
        const r0 = baseR * 0.87;
        const r1 = r0 + amp;
        const amberSide = Math.cos(a) > 0.15;
        ctx.strokeStyle = amberSide
          ? `rgba(${amberRgb}, ${0.42 + smoothedEnergy * 0.52})`
          : `rgba(${cyanRgb}, ${0.45 + smoothedEnergy * 0.52})`;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * r0, Math.sin(a) * r0);
        ctx.lineTo(Math.cos(a) * r1, Math.sin(a) * r1);
        ctx.stroke();
      }
      ctx.restore();

      // 6. True 3D-Projected Gimbal Rings (Rotating in 3D space with perspective depth)
      const camTiltX = pointerRef.current.y * 0.32 + Math.sin(time * 0.45) * 0.14;
      const camTiltY = pointerRef.current.x * 0.36 + Math.cos(time * 0.38) * 0.16;

      for (const ring of GIMBAL_RINGS) {
        const rPx = baseR * ring.radius;
        const segArc = (Math.PI * 2) / ring.segments;
        const drawArc = segArc * (1 - ring.gapRatio);
        const ax = ring.tiltX + camTiltX + Math.sin(time * 0.5 + ring.radius * 4) * 0.18;
        const ay = ring.tiltY + camTiltY + Math.cos(time * 0.42 + ring.radius * 3) * 0.18;
        const az = time * ring.spinSpeed;

        for (let seg = 0; seg < ring.segments; seg++) {
          const startAngle = seg * segArc;
          const steps = 22;
          ctx.beginPath();
          let avgZ = 0;
          for (let step = 0; step <= steps; step++) {
            const theta = startAngle + (step / steps) * drawArc;
            const p = rotatePoint3D(Math.cos(theta) * rPx, Math.sin(theta) * rPx, 0, ax, ay, az);
            avgZ += p.z;
            const proj = project3D(p.x, p.y, p.z, cx, cy, fov);
            if (step === 0) ctx.moveTo(proj.sx, proj.sy);
            else ctx.lineTo(proj.sx, proj.sy);
          }
          avgZ /= steps + 1;
          const depthAlpha = Math.max(0.18, Math.min(1, ring.alpha * (1 - avgZ / (baseR * 2.2))));
          const rgb = ring.amber ? amberRgb : cyanRgb;
          ctx.strokeStyle = `rgba(${rgb}, ${depthAlpha})`;
          ctx.lineWidth = ring.width * Math.max(0.7, 1 - avgZ / (baseR * 2.8));
          ctx.shadowColor = `rgba(${rgb}, 0.85)`;
          ctx.shadowBlur = 12;
          ctx.stroke();
        }
      }
      ctx.shadowBlur = 0;

      // 7. Flat High-Precision Mechanical Arc Reactor Sectors
      ctx.save();
      ctx.translate(cx, cy);

      const drawArcSector = (
        radius: number,
        start: number,
        end: number,
        color: string,
        lineWidth: number,
        glow: number
      ) => {
        ctx.save();
        ctx.strokeStyle = color;
        ctx.lineWidth = lineWidth;
        ctx.shadowColor = color;
        ctx.shadowBlur = glow;
        ctx.beginPath();
        ctx.arc(0, 0, radius, start, end);
        ctx.stroke();
        ctx.restore();
      };

      const spin1 = time * 0.42;
      const spin2 = -time * 0.65;
      drawArcSector(baseR * 0.74, spin1 + 0.2, spin1 + 2.1, `rgba(${cyanRgb}, 0.92)`, 4.5, 16);
      drawArcSector(baseR * 0.74, spin1 + 3.25, spin1 + 4.85, `rgba(${amberRgb}, 0.92)`, 4.5, 16);
      drawArcSector(baseR * 0.6, spin2, spin2 + 1.55, `rgba(${amberRgb}, 0.85)`, 3.2, 12);
      drawArcSector(baseR * 0.6, spin2 + 2.3, spin2 + 4.5, `rgba(${cyanRgb}, 0.85)`, 3.2, 12);
      drawArcSector(baseR * 0.42, spin1 * 1.4, spin1 * 1.4 + 2.4, `rgba(${whiteCyan}, 0.88)`, 2.2, 14);
      drawArcSector(baseR * 0.42, spin1 * 1.4 + 3.4, spin1 * 1.4 + 5.1, `rgba(${amberRgb}, 0.9)`, 2.8, 12);

      // Inner precision dashed dial
      ctx.rotate(-time * 0.35);
      ctx.strokeStyle = `rgba(${cyanRgb}, 0.55)`;
      ctx.lineWidth = 1.4;
      ctx.setLineDash([4, 6]);
      ctx.beginPath();
      ctx.arc(0, 0, baseR * 0.52, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();

      // 8. 3D Orbiting Holographic Data Particles
      const particles = particlesRef.current;
      for (const p of particles) {
        const tAngle = p.theta + time * p.speed;
        const r = baseR * p.radius * (1 + smoothedEnergy * 0.08);
        const px = Math.cos(tAngle) * Math.cos(p.phi) * r;
        const py = Math.sin(p.phi) * r * 0.78;
        const pz = Math.sin(tAngle) * Math.cos(p.phi) * r;
        const rot = rotatePoint3D(px, py, pz, camTiltX, camTiltY, 0);
        const proj = project3D(rot.x, rot.y, rot.z, cx, cy, fov);
        const alpha = Math.max(0.12, Math.min(0.95, (1 - rot.z / (baseR * 1.6)) * 0.78));
        const rgb = p.amber ? amberRgb : cyanRgb;
        ctx.fillStyle = `rgba(${rgb}, ${alpha})`;
        ctx.beginPath();
        ctx.arc(proj.sx, proj.sy, Math.max(0.8, p.size * proj.scale), 0, Math.PI * 2);
        ctx.fill();
      }

      // 9. White-Hot Energy Flares on Cardinal Orbital Nodes
      const flareNodes = [
        { angle: spin1 + 0.2, r: baseR * 0.74, rgb: cyanRgb },
        { angle: spin1 + 3.25, r: baseR * 0.74, rgb: amberRgb },
        { angle: Math.PI * 0.5, r: baseR * 0.87, rgb: whiteCyan },
      ];
      for (const f of flareNodes) {
        const fx = cx + Math.cos(f.angle) * f.r;
        const fy = cy + Math.sin(f.angle) * f.r;
        const flare = ctx.createRadialGradient(fx, fy, 0, fx, fy, 18 + smoothedEnergy * 16);
        flare.addColorStop(0, 'rgba(255, 255, 255, 0.85)');
        flare.addColorStop(0.3, `rgba(${f.rgb}, 0.55)`);
        flare.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = flare;
        ctx.beginPath();
        ctx.arc(fx, fy, 20 + smoothedEnergy * 16, 0, Math.PI * 2);
        ctx.fill();
      }

      // 10. Center Plasma Arc-Reactor Core & Target Reticle
      const corePulse = baseR * (0.24 + smoothedEnergy * 0.08);
      const coreGrad = ctx.createRadialGradient(cx, cy, 2, cx, cy, corePulse * 1.6);
      coreGrad.addColorStop(0, `rgba(255, 255, 255, ${0.75 + smoothedEnergy * 0.2})`);
      coreGrad.addColorStop(0.28, `rgba(${busy ? amberRgb : cyanRgb}, 0.7)`);
      coreGrad.addColorStop(0.65, `rgba(${cyanRgb}, 0.16)`);
      coreGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = coreGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, corePulse * 1.6, 0, Math.PI * 2);
      ctx.fill();

      // Inner precision reticle ring
      ctx.save();
      ctx.translate(cx, cy);
      ctx.strokeStyle = `rgba(${whiteCyan}, 0.85)`;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(0, 0, baseR * 0.25, 0, Math.PI * 2);
      ctx.stroke();

      // 4 inward target brackets
      ctx.rotate(time * 0.25);
      for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2;
        ctx.strokeStyle = i % 2 === 0 ? `rgba(${cyanRgb}, 0.9)` : `rgba(${amberRgb}, 0.9)`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * baseR * 0.16, Math.sin(a) * baseR * 0.16);
        ctx.lineTo(Math.cos(a) * baseR * 0.31, Math.sin(a) * baseR * 0.31);
        ctx.stroke();
      }
      ctx.restore();

      ctx.restore();
      frameId = window.requestAnimationFrame(render);
    };

    frameId = window.requestAnimationFrame(render);

    return () => {
      window.cancelAnimationFrame(frameId);
      observer?.disconnect();
      window.removeEventListener('mousemove', onPointerMove);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      className='absolute inset-0 w-full h-full pointer-events-none select-none'
      aria-hidden='true'
    />
  );
};
