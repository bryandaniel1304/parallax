import { OrbitControls } from '@react-three/drei';
import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { useEffect, useMemo, useRef, type MutableRefObject, type ReactNode } from 'react';
import * as THREE from 'three';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import { QUANTILE_LEVELS, type SimSummary } from '../engine/types';
import { compactNumber } from '../lib/format';
import { monthLabel, monthOfStep } from '../lib/months';
import type { ThemeColors } from '../design/useThemeColors';
import type { CameraPreset } from '../store/types';

/* World dimensions: X = time, Y = value, Z = percentile depth (P5 front → P95 back). */
const W = 12;
const H = 4.2;
const D = 5;
const L = QUANTILE_LEVELS.length;
const KEY_LEVELS = [0.1, 0.25, 0.5, 0.75, 0.9];
const levelIndex = (p: number) => Math.round((p - QUANTILE_LEVELS[0]) / 0.05);
const zOf = (l: number) => D / 2 - (l / (L - 1)) * D;
const SPLIT_GAP = D + 1.4;

interface Domain {
  min: number;
  max: number;
  tMin: number;
  tMax: number;
  settled: boolean;
}

function surfaceRange(s: SimSummary | null): [number, number] {
  if (!s) return [Infinity, -Infinity];
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of s.surface) {
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  return [lo, hi];
}

function niceTicks(min: number, max: number, count = 4): number[] {
  const span = max - min;
  if (!(span > 0)) return [min];
  const raw = span / count;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => span / s <= count + 0.5) ?? raw;
  const out: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max + 1e-9; v += step) out.push(Math.abs(v) < step * 1e-6 ? 0 : v);
  return out;
}

const yOf = (v: number, d: Domain) => ((v - d.min) / (d.max - d.min || 1)) * H;
const xOf = (t: number, T: number) => (t / Math.max(1, T)) * W - W / 2;

/* ───────────────────────── Curtain shader (vertical strata with fading alpha) ───────────────────────── */

const curtainVert = /* glsl */ `
  attribute float aEdge;
  varying float vEdge;
  void main() {
    vEdge = aEdge;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const curtainFrag = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  varying float vEdge;
  void main() {
    float a = uOpacity * pow(vEdge, 2.4);
    gl_FragColor = vec4(uColor, a);
  }
`;

/* ───────────────────────── Terrain ───────────────────────── */

interface TerrainProps {
  summary: SimSummary;
  accent: string;
  colors: ThemeColors;
  zOffset: number;
  domain: MutableRefObject<Domain>;
  ghost?: boolean;
  onScrub?: (t: number) => void;
}

function Terrain({ summary, accent, colors, zOffset, domain, ghost = false, onScrub }: TerrainProps) {
  const T = summary.horizon;
  const rows = T + 1;
  const invalidate = useThree((s) => s.invalidate);

  const target = useRef<Float32Array>(summary.surface);
  const cur = useRef<Float32Array>(Float32Array.from(summary.surface));

  useEffect(() => {
    target.current = summary.surface;
    invalidate();
  }, [summary, invalidate]);

  const { surfaceGeo, curtainGeos, contourGeo, isoGeo } = useMemo(() => {
    const surfaceGeo = new THREE.BufferGeometry();
    surfaceGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(rows * L * 3), 3));
    surfaceGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(rows * L * 3), 3));
    const idx: number[] = [];
    for (let t = 0; t < rows - 1; t++) {
      for (let l = 0; l < L - 1; l++) {
        const a = t * L + l;
        const b = (t + 1) * L + l;
        idx.push(a, b, a + 1, b, b + 1, a + 1);
      }
    }
    surfaceGeo.setIndex(idx);

    const curtainGeos = KEY_LEVELS.map(() => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(rows * 2 * 3), 3));
      const edge = new Float32Array(rows * 2);
      for (let t = 0; t < rows; t++) {
        edge[t * 2] = 1;
        edge[t * 2 + 1] = 0;
      }
      g.setAttribute('aEdge', new THREE.BufferAttribute(edge, 1));
      const ci: number[] = [];
      for (let t = 0; t < rows - 1; t++) {
        const a = t * 2;
        ci.push(a, a + 2, a + 1, a + 2, a + 3, a + 1);
      }
      g.setIndex(ci);
      return g;
    });

    // Contour segments along each key percentile (pairs of vertices per segment).
    const contourGeo = new THREE.BufferGeometry();
    contourGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(KEY_LEVELS.length * (rows - 1) * 2 * 3), 3));
    contourGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(KEY_LEVELS.length * (rows - 1) * 2 * 3), 3));
    // Year isolines across the percentile axis.
    const years = Math.floor(T / 12);
    const isoGeo = new THREE.BufferGeometry();
    isoGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(Math.max(1, years) * (L - 1) * 2 * 3), 3));
    return { surfaceGeo, curtainGeos, contourGeo, isoGeo };
  }, [rows, T]);

  useEffect(
    () => () => {
      surfaceGeo.dispose();
      curtainGeos.forEach((g) => g.dispose());
      contourGeo.dispose();
      isoGeo.dispose();
    },
    [surfaceGeo, curtainGeos, contourGeo, isoGeo],
  );

  const curtainMats = useMemo(
    () =>
      KEY_LEVELS.map(
        (p) =>
          new THREE.ShaderMaterial({
            vertexShader: curtainVert,
            fragmentShader: curtainFrag,
            transparent: true,
            depthWrite: false,
            side: THREE.DoubleSide,
            uniforms: { uColor: { value: new THREE.Color() }, uOpacity: { value: p === 0.5 ? 0.5 : 0.16 } },
          }),
      ),
    [],
  );
  useEffect(() => () => curtainMats.forEach((m) => m.dispose()), [curtainMats]);

  const palette = useMemo(() => {
    const acc = new THREE.Color(accent);
    const dim = new THREE.Color(colors.ink3).lerp(new THREE.Color(colors.base), 0.55);
    const crimson = new THREE.Color(colors.crimson);
    const line = new THREE.Color(colors.ink2);
    curtainMats.forEach((m, i) => (m.uniforms.uColor.value as THREE.Color).copy(KEY_LEVELS[i] === 0.5 ? acc : line));
    return { acc, dim, crimson, line };
  }, [accent, colors, curtainMats]);

  const tmp = useMemo(() => new THREE.Color(), []);

  useFrame((_, delta) => {
    const c = cur.current;
    const tg = target.current;
    if (tg.length !== c.length) return;
    const k = 1 - Math.exp(-Math.min(delta, 0.05) * 11);
    let moving = false;
    const d = domain.current;
    const scale = d.max - d.min || 1;
    for (let i = 0; i < c.length; i++) {
      const diff = tg[i] - c[i];
      if (Math.abs(diff) > scale * 1e-4) {
        c[i] += diff * k;
        moving = true;
      } else c[i] = tg[i];
    }

    const pos = surfaceGeo.attributes.position.array as Float32Array;
    const col = surfaceGeo.attributes.color.array as Float32Array;
    for (let t = 0; t < rows; t++) {
      const x = xOf(t, T);
      for (let l = 0; l < L; l++) {
        const i = t * L + l;
        const v = c[i];
        pos[i * 3] = x;
        pos[i * 3 + 1] = yOf(v, d);
        pos[i * 3 + 2] = zOf(l) + zOffset;
        const dist = Math.abs(QUANTILE_LEVELS[l] - 0.5) / 0.45;
        tmp.copy(palette.acc).lerp(palette.dim, Math.pow(dist, 0.55));
        if (v < 0) tmp.lerp(palette.crimson, Math.min(1, 0.55 + (-v / scale) * 4));
        col[i * 3] = tmp.r;
        col[i * 3 + 1] = tmp.g;
        col[i * 3 + 2] = tmp.b;
      }
    }
    surfaceGeo.attributes.position.needsUpdate = true;
    surfaceGeo.attributes.color.needsUpdate = true;
    surfaceGeo.computeVertexNormals();
    surfaceGeo.computeBoundingSphere();

    const floor = yOf(Math.max(d.min, Math.min(0, d.max)), d);
    KEY_LEVELS.forEach((p, j) => {
      const l = levelIndex(p);
      const g = curtainGeos[j];
      const a = g.attributes.position.array as Float32Array;
      for (let t = 0; t < rows; t++) {
        const x = xOf(t, T);
        const y = yOf(c[t * L + l], d);
        const z = zOf(l) + zOffset;
        a[t * 6] = x;
        a[t * 6 + 1] = y;
        a[t * 6 + 2] = z;
        a[t * 6 + 3] = x;
        a[t * 6 + 4] = Math.min(floor, y);
        a[t * 6 + 5] = z;
      }
      g.attributes.position.needsUpdate = true;
      g.computeBoundingSphere();
    });

    const cp = contourGeo.attributes.position.array as Float32Array;
    const cc = contourGeo.attributes.color.array as Float32Array;
    let o = 0;
    KEY_LEVELS.forEach((p) => {
      const l = levelIndex(p);
      const z = zOf(l) + zOffset + 0.002;
      const lc = p === 0.5 ? palette.acc : palette.line;
      for (let t = 0; t < rows - 1; t++) {
        for (const tt of [t, t + 1]) {
          cp[o * 3] = xOf(tt, T);
          cp[o * 3 + 1] = yOf(c[tt * L + l], d) + 0.004;
          cp[o * 3 + 2] = z;
          cc[o * 3] = lc.r;
          cc[o * 3 + 1] = lc.g;
          cc[o * 3 + 2] = lc.b;
          o++;
        }
      }
    });
    contourGeo.attributes.position.needsUpdate = true;
    contourGeo.attributes.color.needsUpdate = true;
    contourGeo.computeBoundingSphere();

    const ip = isoGeo.attributes.position.array as Float32Array;
    let q = 0;
    for (let yr = 1; yr * 12 <= T; yr++) {
      const t = yr * 12;
      for (let l = 0; l < L - 1; l++) {
        for (const ll of [l, l + 1]) {
          ip[q * 3] = xOf(t, T);
          ip[q * 3 + 1] = yOf(c[t * L + ll], d) + 0.003;
          ip[q * 3 + 2] = zOf(ll) + zOffset;
          q++;
        }
      }
    }
    isoGeo.setDrawRange(0, q);
    isoGeo.attributes.position.needsUpdate = true;
    isoGeo.computeBoundingSphere();

    if (moving || !d.settled) invalidate();
  });

  const onMove = (e: ThreeEvent<PointerEvent>) => {
    if (!onScrub || e.buttons === 2) return;
    const t = Math.round(((e.point.x + W / 2) / W) * T);
    onScrub(Math.max(0, Math.min(T, t)));
  };

  return (
    <group>
      <mesh geometry={surfaceGeo} onPointerMove={onMove} onPointerDown={onMove} renderOrder={1}>
        <meshStandardMaterial vertexColors transparent opacity={ghost ? 0.38 : 0.9} roughness={0.72} metalness={0.06} side={THREE.DoubleSide} depthWrite={!ghost} />
      </mesh>
      {curtainGeos.map((g, i) => (
        <mesh key={KEY_LEVELS[i]} geometry={g} material={curtainMats[i]} renderOrder={2} />
      ))}
      <lineSegments geometry={contourGeo} renderOrder={3}>
        <lineBasicMaterial vertexColors transparent opacity={0.95} />
      </lineSegments>
      <lineSegments geometry={isoGeo} renderOrder={3}>
        <lineBasicMaterial color={colors.ink} transparent opacity={0.22} />
      </lineSegments>
    </group>
  );
}

/* ───────────────────────── Frame: grid, axes, rulers ───────────────────────── */

function Frame({ T, domain, colors, depth, tickVals }: { T: number; domain: MutableRefObject<Domain>; colors: ThemeColors; depth: number; tickVals: number[] }) {
  const zBack = -D / 2 - (depth - D);
  const geo = useMemo(() => {
    const pts: number[] = [];
    const zf = D / 2;
    // Floor border + month rules.
    const step = T > 60 ? 12 : T > 24 ? 6 : 3;
    for (let t = 0; t <= T; t += step) pts.push(xOf(t, T), 0, zf, xOf(t, T), 0, zBack);
    pts.push(-W / 2, 0, zf, W / 2, 0, zf, -W / 2, 0, zBack, W / 2, 0, zBack);
    // Back wall verticals at years.
    for (let t = 0; t <= T; t += 12) pts.push(xOf(t, T), 0, zBack, xOf(t, T), H, zBack);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    return g;
  }, [T, zBack]);
  useEffect(() => () => geo.dispose(), [geo]);

  const tickRefs = useRef<(THREE.Mesh | null)[]>([]);
  const zeroRef = useRef<THREE.Mesh>(null);

  useFrame(() => {
    const d = domain.current;
    tickVals.forEach((v, i) => {
      const m = tickRefs.current[i];
      if (m) {
        const y = yOf(v, d);
        m.position.y = y;
        m.visible = y >= -0.01 && y <= H + 0.01;
      }
    });
    if (zeroRef.current) {
      zeroRef.current.visible = d.min < 0;
      zeroRef.current.position.y = yOf(0, d);
    }
  });

  return (
    <group>
      <lineSegments geometry={geo}>
        <lineBasicMaterial color={colors.ink} transparent opacity={0.1} />
      </lineSegments>
      {/* Insolvency floor: everything below the crimson plane means cash < 0. */}
      <mesh ref={zeroRef} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, (D / 2 + zBack) / 2]} renderOrder={0}>
        <planeGeometry args={[W, D / 2 - zBack]} />
        <meshBasicMaterial color={colors.crimson} transparent opacity={0.09} depthWrite={false} side={THREE.DoubleSide} />
      </mesh>
      {tickVals.map((v, i) => (
        <mesh
          key={i}
          ref={(el) => {
            tickRefs.current[i] = el;
          }}
          position={[0, 0, zBack]}
        >
          <boxGeometry args={[W, 0.004, 0.004]} />
          <meshBasicMaterial color={v === 0 ? colors.crimson : colors.ink} transparent opacity={v === 0 ? 0.6 : 0.12} />
        </mesh>
      ))}
    </group>
  );
}

/* ───────────────────────── Scrubber plane ───────────────────────── */

function Scrubber({ t, T, colors, depth }: { t: number; T: number; colors: ThemeColors; depth: number }) {
  const x = xOf(t, T);
  const zBack = -D / 2 - (depth - D);
  return (
    <group position={[x, 0, 0]}>
      <mesh position={[0, H / 2, (D / 2 + zBack) / 2]} rotation={[0, Math.PI / 2, 0]} renderOrder={4}>
        <planeGeometry args={[D / 2 - zBack, H]} />
        <meshBasicMaterial color={colors.ink} transparent opacity={0.05} depthWrite={false} side={THREE.DoubleSide} />
      </mesh>
      <mesh position={[0, H / 2, D / 2]}>
        <boxGeometry args={[0.006, H, 0.006]} />
        <meshBasicMaterial color={colors.ink} transparent opacity={0.5} />
      </mesh>
    </group>
  );
}

/* ───────────────────────── Labels: one DOM layer, projected every frame ─────────────────────────
   drei <Html> mounts a separate React root per label; dozens of roots churn on every domain change.
   Instead, labels live in the app's own tree and a single useFrame writes their screen transforms. */

type Vec3 = [number, number, number];

interface LabelSpec {
  id: string;
  /** World anchor for the current domain, or null to hide. */
  anchor: (d: Domain) => Vec3 | null;
  content: ReactNode;
  /** CSS translate applied after positioning, e.g. '-100%, -50%'. */
  offset?: string;
}

type Registry = MutableRefObject<Map<string, HTMLDivElement>>;

function LabelLayer({ specs, registry }: { specs: LabelSpec[]; registry: Registry }) {
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
      {specs.map((s) => (
        <div
          key={s.id}
          ref={(el) => {
            if (el) registry.current.set(s.id, el);
            else registry.current.delete(s.id);
          }}
          className="absolute left-0 top-0"
          style={{ visibility: 'hidden', willChange: 'transform' }}
        >
          {s.content}
        </div>
      ))}
    </div>
  );
}

function LabelProjector({ specs, registry, domain }: { specs: LabelSpec[]; registry: Registry; domain: MutableRefObject<Domain> }) {
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const invalidate = useThree((s) => s.invalidate);
  const v = useMemo(() => new THREE.Vector3(), []);
  useEffect(() => invalidate(), [specs, invalidate]);
  useFrame(() => {
    camera.updateMatrixWorld();
    const d = domain.current;
    for (const s of specs) {
      const el = registry.current.get(s.id);
      if (!el) continue;
      const p = s.anchor(d);
      if (!p) {
        el.style.visibility = 'hidden';
        continue;
      }
      v.set(p[0], p[1], p[2]).project(camera);
      if (v.z > 1 || v.z < -1) {
        el.style.visibility = 'hidden';
        continue;
      }
      const x = (v.x * 0.5 + 0.5) * size.width;
      const y = (-v.y * 0.5 + 0.5) * size.height;
      el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(${s.offset ?? '-50%, -50%'})`;
      el.style.visibility = 'visible';
    }
  });
  return null;
}

/* ───────────────────────── Camera rig (aspect-fitted presets) ───────────────────────── */

const PRESETS: Record<CameraPreset, { dir: Vec3; look: Vec3; fit: number }> = {
  isometric: { dir: [9.2, 6.4, 10.4], look: [0, H * 0.36, -0.2], fit: 0.8 },
  side: { dir: [0, 0.18, 1], look: [0, H * 0.42, 0], fit: 0.74 },
  top: { dir: [0, 1, 0.0006], look: [0, 0, 0], fit: 0.74 },
  split: { dir: [12.5, 8.2, 12.5], look: [0, H * 0.3, -SPLIT_GAP / 2], fit: 0.84 },
};
const FOV = 34;

function presetPose(preset: CameraPreset, aspect: number, depth: number): { pos: THREE.Vector3; look: THREE.Vector3 } {
  const p = PRESETS[preset];
  const r = 0.5 * Math.sqrt(W * W + H * H + depth * depth);
  const half = (FOV * Math.PI) / 360;
  const hHalf = Math.atan(Math.tan(half) * aspect);
  // Portrait panels see the terrain's long diagonal edge-on: give them more room.
  const fit = p.fit * (aspect < 1.25 ? 1.24 : aspect < 1.5 ? 1.08 : 1);
  const dist = (fit * r) / Math.sin(Math.min(half, hHalf));
  const look = new THREE.Vector3(...p.look);
  const pos = new THREE.Vector3(...p.dir).normalize().multiplyScalar(dist).add(look);
  return { pos, look };
}

function CameraRig({ preset, depth, controls }: { preset: CameraPreset; depth: number; controls: MutableRefObject<OrbitControlsImpl | null> }) {
  const camera = useThree((s) => s.camera);
  const invalidate = useThree((s) => s.invalidate);
  const width = useThree((s) => s.size.width);
  const height = useThree((s) => s.size.height);
  // Re-fit only for meaningful aspect changes, not every pixel of a resize.
  const aspect = Math.round((width / Math.max(1, height)) * 10) / 10;
  const animating = useRef(true);
  const goal = useMemo(() => presetPose(preset, aspect, depth), [preset, aspect, depth]);

  useEffect(() => {
    animating.current = true;
    invalidate();
    const c = controls.current;
    const stop = () => {
      animating.current = false;
    };
    c?.addEventListener('start', stop);
    return () => c?.removeEventListener('start', stop);
  }, [goal, controls, invalidate]);

  useFrame((_, delta) => {
    if (!animating.current) return;
    const c = controls.current;
    const k = 1 - Math.exp(-Math.min(delta, 0.05) * 5.5);
    camera.position.lerp(goal.pos, k);
    if (c) {
      c.target.lerp(goal.look, k);
      c.update();
    } else camera.lookAt(goal.look);
    if (camera.position.distanceTo(goal.pos) < 0.01) animating.current = false;
    invalidate();
  });
  return null;
}

/* ───────────────────────── Domain damping ───────────────────────── */

function targetDomain(a: SimSummary, b: SimSummary | null): [number, number] {
  const [a0, a1] = surfaceRange(a);
  const [b0, b1] = surfaceRange(b);
  const lo = Math.min(a0, b0, 0);
  let hi = Math.max(a1, b1);
  if (hi <= lo) hi = lo + 1;
  const pad = (hi - lo) * 0.06;
  return [lo < 0 ? lo - pad : 0, hi + pad];
}

function DomainDriver({ domain, target }: { domain: MutableRefObject<Domain>; target: [number, number] }) {
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => {
    domain.current.tMin = target[0];
    domain.current.tMax = target[1];
    domain.current.settled = false;
    invalidate();
  }, [target, domain, invalidate]);

  useFrame((_, delta) => {
    const d = domain.current;
    const k = 1 - Math.exp(-Math.min(delta, 0.05) * 7);
    const span = Math.abs(d.tMax - d.tMin) || 1;
    d.min += (d.tMin - d.min) * k;
    d.max += (d.tMax - d.max) * k;
    if (Math.abs(d.tMin - d.min) < span * 1e-4 && Math.abs(d.tMax - d.max) < span * 1e-4) {
      d.min = d.tMin;
      d.max = d.tMax;
      d.settled = true;
    } else {
      d.settled = false;
      invalidate();
    }
  }, -1);
  return null;
}

/* ───────────────────────── Public scene ───────────────────────── */

export interface HorizonSceneProps {
  a: SimSummary;
  b: SimSummary | null;
  accentA: string;
  accentB: string;
  camera: CameraPreset;
  scrub: number | null;
  onScrub: (t: number) => void;
  startMonth: string;
  colors: ThemeColors;
}

function ScrubHud({ t, a, b, startMonth, colors, accentB }: { t: number; a: SimSummary; b: SimSummary | null; startMonth: string; colors: ThemeColors; accentB: string }) {
  const rows: [string, keyof SimSummary['primary']][] = [
    ['P90', 'p90'],
    ['P75', 'p75'],
    ['P50', 'p50'],
    ['P25', 'p25'],
    ['P10', 'p10'],
  ];
  return (
    <div className="slab-raised fig mb-2 min-w-[150px] rounded-lg px-2.5 py-2 text-[12px] leading-[1.55]">
      <div className="mb-1 font-sans text-[12px] font-medium" style={{ color: colors.ink }}>
        {t === 0 ? 'Today' : monthLabel(monthOfStep(startMonth, t))} · M{t}
      </div>
      {rows.map(([label, k]) => {
        const va = a.primary[k][t];
        const vb = b ? b.primary[k][t] : null;
        return (
          <div key={k} className="flex justify-between gap-3">
            <span style={{ color: k === 'p50' ? colors.signal : colors.ink3 }}>{label}</span>
            <span style={{ color: va < 0 ? colors.crimson : colors.ink }}>{compactNumber(va)}</span>
            {vb !== null && <span style={{ color: accentB }}>{compactNumber(vb)}</span>}
          </div>
        );
      })}
    </div>
  );
}

export default function HorizonScene({ a, b, accentA, accentB, camera, scrub, onScrub, startMonth, colors }: HorizonSceneProps) {
  const target = useMemo(() => targetDomain(a, b), [a, b]);
  const ticks = useMemo(() => niceTicks(target[0], target[1], 4), [target]);
  const domain = useRef<Domain | null>(null);
  if (domain.current === null) domain.current = { min: target[0], max: target[1], tMin: target[0], tMax: target[1], settled: true };
  const dom = domain as MutableRefObject<Domain>;
  const controls = useRef<OrbitControlsImpl | null>(null);
  const registry = useRef(new Map<string, HTMLDivElement>());
  const split = camera === 'split' && !!b;
  const depth = split ? D + SPLIT_GAP : D;
  const T = a.horizon;
  const zBack = -D / 2 - (depth - D);
  const s = scrub !== null && scrub >= 0 && scrub <= T ? scrub : null;

  const labels = useMemo<LabelSpec[]>(() => {
    const out: LabelSpec[] = [];
    const cls = 'fig whitespace-nowrap text-[10.5px]';
    for (const v of ticks) {
      out.push({
        id: `y:${v}`,
        offset: '-100%, -50%',
        anchor: (d) => {
          const y = yOf(v, d);
          return y >= -0.01 && y <= H + 0.01 ? [-W / 2 - 0.2, y, zBack] : null;
        },
        content: (
          <span className={cls} style={{ color: v === 0 ? colors.crimson : colors.ink3 }}>
            {compactNumber(v)}
          </span>
        ),
      });
    }
    const step = T > 60 ? 12 : T > 24 ? 6 : 3;
    for (let t = 0; t <= T; t += step) {
      out.push({
        id: `x:${t}`,
        anchor: () => [xOf(t, T), -0.05, D / 2 + 0.45],
        content: (
          <span className={cls} style={{ color: colors.ink3 }}>
            {t === 0 ? 'Now' : monthLabel(monthOfStep(startMonth, t))}
          </span>
        ),
      });
    }
    for (const p of [0.1, 0.5, 0.9]) {
      out.push({
        id: `p:${p}`,
        offset: '0, -50%',
        anchor: () => [W / 2 + 0.25, 0, zOf(levelIndex(p))],
        content: (
          <span className={cls} style={{ color: p === 0.5 ? colors.signal : colors.ink3 }}>
            P{Math.round(p * 100)}
          </span>
        ),
      });
    }
    if (s !== null) {
      out.push({
        id: 'hud',
        offset: '-50%, -100%',
        anchor: () => [xOf(s, T), H + 0.1, zBack],
        content: <ScrubHud t={s} a={a} b={b} startMonth={startMonth} colors={colors} accentB={accentB} />,
      });
    }
    return out;
  }, [ticks, T, zBack, startMonth, colors, s, a, b, accentB]);

  const initial = useMemo(() => presetPose('isometric', 1.6, D).pos.toArray() as Vec3, []);

  return (
    <div className="relative h-full w-full">
      <Canvas
        frameloop="demand"
        dpr={[1, 2]}
        gl={{ antialias: true, alpha: true, powerPreference: 'high-performance' }}
        camera={{ position: initial, fov: FOV, near: 0.1, far: 200 }}
        aria-label="Probability terrain"
      >
        <fog attach="fog" args={[colors.base, 24, 60]} />
        <ambientLight intensity={0.42} />
        <directionalLight position={[6, 12, 8]} intensity={1.35} />
        <directionalLight position={[-8, 4, -10]} intensity={0.45} color={colors.signal} />
        <DomainDriver domain={dom} target={target} />
        <Frame T={T} domain={dom} colors={colors} depth={depth} tickVals={ticks} />
        <Terrain key={`a-${T}`} summary={a} accent={accentA} colors={colors} zOffset={0} domain={dom} onScrub={onScrub} />
        {b && b.horizon === T && <Terrain key={`b-${T}-${split}`} summary={b} accent={accentB} colors={colors} zOffset={split ? -SPLIT_GAP : 0} domain={dom} ghost={!split} />}
        {s !== null && <Scrubber t={s} T={T} colors={colors} depth={depth} />}
        <OrbitControls ref={controls} makeDefault enableDamping dampingFactor={0.08} minDistance={6} maxDistance={60} maxPolarAngle={Math.PI * 0.495} enablePan={false} />
        <CameraRig preset={split ? 'split' : camera === 'split' ? 'isometric' : camera} depth={depth} controls={controls} />
        <LabelProjector specs={labels} registry={registry} domain={dom} />
      </Canvas>
      <LabelLayer specs={labels} registry={registry} />
    </div>
  );
}
