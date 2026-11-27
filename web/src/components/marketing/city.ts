import {
  BoxGeometry,
  Color,
  DynamicDrawUsage,
  Group,
  IcosahedronGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  Quaternion,
  Shape,
  ShapeGeometry,
  Vector3,
  type BufferGeometry,
  type Material,
} from "three";

/*
 * The market as a miniature city, built on the hero tile around the
 * distribution network: a block grid with roads between raised plots, a
 * river with two bridges along the far edge, parks, low rise blocks, a glass
 * downtown behind your company, rooftop plant, trees and slow traffic.
 *
 * Everything comes from a fixed seed, so the live scene and the poster match.
 * One instanced mesh per kind keeps draw calls low. Heights are capped so no
 * building cuts an outreach arc or hides a distributor or the hub from the
 * camera. Buildings rise in a wave out from the hub when the scene starts,
 * then the city holds still apart from the traffic.
 */

export type CityNode = { x: number; z: number; h: number; labelled: boolean };
export type CityArc = { x: number; z: number; topY: number; midY: number };

export type CityOptions = {
  nodes: CityNode[];
  arcs: CityArc[];
  sourceY: number;
  hub: { half: number; top: number };
  /** Ground direction towards the camera, and the tangent of its elevation. */
  view: { dirX: number; dirZ: number; tanEl: number };
  quality: "high" | "low";
};

const STEP = 0.68; // block pitch
const ROAD = 0.1; // road width
const LINES = Array.from({ length: 9 }, (_, i) => (i - 4) * STEP);
const EDGE = 2.96; // flat top of the tile
const PLOT_H = 0.014; // plots sit a kerb above the road
const bank = (x: number) => -2.3 + 0.08 * Math.sin(x * 1.3 + 0.7);

const PALETTE = {
  road: "#D2CABE",
  plot: "#F6F3EE",
  plaza: "#EAE3D8",
  park: "#CAD7B8",
  promenade: "#D5DEC5",
  water: "#A7C1D2",
  bridge: "#EEEAE4",
  low: ["#FBF9F6", "#F3EFE9", "#ECE7E0", "#F7F4EF", "#E6E1DA"],
  glass: ["#B3CDE4", "#A7C4DE", "#C1D7EA", "#9EBDD9", "#BCD3E8"],
  tree: ["#9FB38C", "#8CA47A", "#A9BC93"],
  car: ["#FFFFFF", "#F1ECE4", "#C9D7E3", "#FFFFFF", "#BF532C", "#E8E2D9"],
};

/** Small seeded generator (mulberry32). */
function seeded(seed: number) {
  let s = seed;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Darkens the sides of a building in thin bands, one per floor, in world height. */
function withFloors<T extends Material>(m: T, spacing: number, strength: number): T {
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying float vFloorY;\nvarying float vFloorSide;")
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        vec4 floorPos = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          floorPos = instanceMatrix * floorPos;
        #endif
        vFloorY = floorPos.y;
        vFloorSide = 1.0 - step(0.5, abs(normal.y));`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying float vFloorY;\nvarying float vFloorSide;")
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        float floorBand = smoothstep(0.74, 0.84, fract(vFloorY / ${spacing.toFixed(3)})) * vFloorSide;
        diffuseColor.rgb *= 1.0 - floorBand * ${strength.toFixed(2)};`,
      );
  };
  m.customProgramCacheKey = () => `floors-${spacing}-${strength}`;
  return m;
}

const easeOut = (x: number) => 1 - (1 - x) ** 4;

type Box = { x: number; z: number; w: number; d: number; h: number; delay: number };
type Detail = { parent: number; x: number; z: number; w: number; d: number; h: number };
type Tree = { x: number; z: number; s: number; delay: number };
type Car = { axis: "x" | "z"; line: number; from: number; to: number; dir: 1 | -1; speed: number; phase: number };

export function createCity({ nodes, arcs, sourceY, hub, view, quality }: CityOptions) {
  const rand = seeded(20261127);
  const group = new Group();
  const geos: BufferGeometry[] = [];
  const mats: Material[] = [];
  const keep = <T extends BufferGeometry | Material>(x: T): T => {
    if ("isMaterial" in x) mats.push(x as Material);
    else geos.push(x as BufferGeometry);
    return x;
  };

  // Unit box standing on its base, scaled per instance.
  const unitBox = keep(new BoxGeometry(1, 1, 1).translate(0, 0.5, 0));

  /* ------------------------------------------------------------ height caps */
  const objects = [
    ...nodes.map((n) => ({ x: n.x, z: n.z, half: 0.2, top: n.h + 0.06, strict: n.labelled })),
    { x: 0, z: 0, half: hub.half, top: hub.top, strict: false },
  ];
  const capHeight = (x: number, z: number, half: number, h: number) => {
    let out = h;
    // Stay under every outreach arc that passes overhead.
    for (const a of arcs) {
      const len2 = a.x * a.x + a.z * a.z;
      const t = Math.min(1, Math.max(0, (x * a.x + z * a.z) / len2));
      if (Math.hypot(x - t * a.x, z - t * a.z) < half + 0.12) {
        const y = (1 - t) ** 2 * sourceY + 2 * t * (1 - t) * a.midY + t * t * a.topY;
        out = Math.min(out, y - 0.22);
      }
    }
    // Stay below the line of sight from the camera to each distributor and the hub.
    for (const o of objects) {
      const rx = x - o.x;
      const rz = z - o.z;
      const f = rx * view.dirX + rz * view.dirZ;
      if (f <= 0) continue;
      const lateral = Math.abs(rx * view.dirZ - rz * view.dirX);
      if (lateral > o.half + half + 0.05) continue;
      out = Math.min(out, (o.strict ? o.top * 0.4 : o.top * 0.8) + f * view.tanEl * 0.85);
    }
    return Math.max(0.05, out);
  };
  const clearOfNodes = (x: number, z: number, half: number) => nodes.every((n) => Math.hypot(x - n.x, z - n.z) > half + 0.3);

  /* ------------------------------------------------------------ the layout */
  const plots: { x: number; z: number; w: number; d: number; color: string }[] = [];
  const low: Box[] = [];
  const glass: Box[] = [];
  const details: Detail[] = [];
  const trees: Tree[] = [];
  const hubDelay = (x: number, z: number) => 0.15 + Math.hypot(x, z) * 0.22 + rand() * 0.12;

  // Three park blocks, picked from blocks with no distributor on them.
  const occupied = (x0: number, x1: number, z0: number, z1: number) =>
    nodes.some((n) => n.x > x0 - 0.22 && n.x < x1 + 0.22 && n.z > z0 - 0.22 && n.z < z1 + 0.22);
  const parks = new Set<number>();
  const parkCandidates: number[] = [];
  for (let i = 0; i < 8; i++)
    for (let j = 1; j < 8; j++) {
      const x0 = LINES[i] + ROAD / 2;
      const z0 = LINES[j] + ROAD / 2;
      const cx = x0 + (STEP - ROAD) / 2;
      const cz = z0 + (STEP - ROAD) / 2;
      if (Math.abs(cx) < 0.7 && Math.abs(cz) < 0.7) continue;
      if (!occupied(x0, x0 + STEP - ROAD, z0, z0 + STEP - ROAD)) parkCandidates.push(i * 8 + j);
    }
  while (parks.size < 3 && parkCandidates.length) parks.add(parkCandidates.splice(Math.floor(rand() * parkCandidates.length), 1)[0]);

  const plant = (x: number, z: number) => trees.push({ x, z, s: 0.8 + rand() * 0.5, delay: 0.5 + Math.hypot(x, z) * 0.2 + rand() * 0.2 });

  for (let i = 0; i < 8; i++) {
    for (let j = 0; j < 8; j++) {
      const x0 = LINES[i] + ROAD / 2;
      const x1 = LINES[i + 1] - ROAD / 2;
      const z0 = LINES[j] + ROAD / 2;
      const z1 = LINES[j + 1] - ROAD / 2;
      const cx = (x0 + x1) / 2;
      const cz = (z0 + z1) / 2;

      // Riverside: a planted promenade between the water and the first road.
      if (j === 0) {
        const pz0 = -2.2;
        plots.push({ x: cx, z: (pz0 + z1) / 2, w: x1 - x0, d: z1 - pz0, color: PALETTE.promenade });
        for (let k = 0; k < 3; k++) plant(x0 + 0.1 + k * 0.19 + rand() * 0.03, (pz0 + z1) / 2);
        continue;
      }
      // The plaza your company stands on.
      if (Math.abs(cx) < 0.7 && Math.abs(cz) < 0.7) {
        plots.push({ x: cx, z: cz, w: x1 - x0, d: z1 - z0, color: PALETTE.plaza });
        continue;
      }
      if (parks.has(i * 8 + j)) {
        plots.push({ x: cx, z: cz, w: x1 - x0, d: z1 - z0, color: PALETTE.park });
        for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) if (rand() > 0.2) plant(x0 + 0.1 + a * 0.19 + (rand() - 0.5) * 0.06, z0 + 0.1 + b * 0.19 + (rand() - 0.5) * 0.06);
        continue;
      }
      plots.push({ x: cx, z: cz, w: x1 - x0, d: z1 - z0, color: PALETTE.plot });

      // Split the plot into one, two or four buildings.
      const w = x1 - x0;
      const d = z1 - z0;
      const gap = 0.045;
      const pattern = rand();
      const parts: { x: number; z: number; w: number; d: number }[] = [];
      const outer = Math.hypot(cx, cz) > 1.9;
      if (outer && pattern < 0.4) {
        // Older districts at the edge: a finer grain of small buildings.
        const cw = (w - 0.06 - gap * 2) / 3;
        const cd = (d - 0.06 - gap) / 2;
        for (let a = 0; a < 3; a++)
          for (let b = 0; b < 2; b++)
            if (rand() > 0.1) parts.push({ x: x0 + 0.03 + cw / 2 + a * (cw + gap), z: z0 + 0.03 + cd / 2 + b * (cd + gap), w: cw, d: cd });
      } else if (pattern < 0.22) parts.push({ x: cx, z: cz, w: w - 0.08, d: d - 0.08 });
      else if (pattern < 0.58) {
        const r = 0.38 + rand() * 0.24;
        if (rand() < 0.5) {
          const wa = (w - 0.06 - gap) * r;
          const wb = w - 0.06 - gap - wa;
          parts.push({ x: x0 + 0.03 + wa / 2, z: cz, w: wa, d: d - 0.08 });
          parts.push({ x: x1 - 0.03 - wb / 2, z: cz, w: wb, d: d - 0.08 });
        } else {
          const da = (d - 0.06 - gap) * r;
          const db = d - 0.06 - gap - da;
          parts.push({ x: cx, z: z0 + 0.03 + da / 2, w: w - 0.08, d: da });
          parts.push({ x: cx, z: z1 - 0.03 - db / 2, w: w - 0.08, d: db });
        }
      } else {
        const qw = (w - 0.06 - gap) / 2;
        const qd = (d - 0.06 - gap) / 2;
        for (let a = 0; a < 2; a++)
          for (let b = 0; b < 2; b++)
            if (rand() > 0.12) parts.push({ x: x0 + 0.03 + qw / 2 + a * (qw + gap), z: z0 + 0.03 + qd / 2 + b * (qd + gap), w: qw, d: qd });
      }

      for (const p of parts) {
        const half = Math.max(p.w, p.d) / 2;
        if (!clearOfNodes(p.x, p.z, half)) continue;
        // Downtown sits behind your company, away from the camera.
        const dd = Math.hypot(p.x + 0.45, p.z + 1.25);
        const towerChance = Math.max(0, 1 - dd / 2.3) * 0.9 + 0.05;
        let h: number;
        let isTower = false;
        if (rand() < towerChance && p.w > 0.16 && p.d > 0.16) {
          h = 0.5 + Math.max(0, 1 - dd / 2.6) * 0.95 + rand() * 0.35;
          isTower = true;
        } else {
          h = rand() < 0.24 ? 0.26 + rand() * 0.2 : 0.07 + rand() * 0.18;
        }
        h = capHeight(p.x, p.z, half, h);
        if (isTower && h < 0.45) isTower = false;
        const delay = hubDelay(p.x, p.z);
        if (isTower) {
          // A white podium with a slimmer glass tower on top of it.
          if (rand() < 0.55) {
            low.push({ x: p.x, z: p.z, w: p.w, d: p.d, h: 0.09, delay });
            glass.push({ x: p.x, z: p.z, w: p.w * 0.72, d: p.d * 0.72, h, delay: delay + 0.08 });
          } else {
            glass.push({ x: p.x, z: p.z, w: p.w, d: p.d, h, delay });
          }
        } else {
          low.push({ x: p.x, z: p.z, w: p.w, d: p.d, h, delay });
          // Rooftop plant on some of the larger low blocks.
          if (p.w * p.d > 0.035 && rand() < (quality === "high" ? 0.45 : 0.2)) {
            details.push({ parent: low.length - 1, x: p.x + (rand() - 0.5) * p.w * 0.4, z: p.z + (rand() - 0.5) * p.d * 0.4, w: 0.06, d: 0.05, h: 0.03 });
          }
        }
      }
    }
  }

  /* ---------------------------------------------------------------- meshes */
  const m4 = new Matrix4();
  const q = new Quaternion();
  const pos = new Vector3();
  const scl = new Vector3();
  const color = new Color();

  // Road surface across the whole tile; plots, water and bridges sit on it.
  const road = new Mesh(keep(new PlaneGeometry(EDGE * 2, EDGE * 2)), keep(new MeshStandardMaterial({ color: PALETTE.road, roughness: 0.95 })));
  road.rotation.x = -Math.PI / 2;
  road.position.y = 0.0008;
  road.receiveShadow = true;
  group.add(road);

  // Plots: static, flat, a kerb above the road.
  const plotMat = keep(new MeshStandardMaterial({ color: "#FFFFFF", roughness: 0.9 }));
  const plotMesh = new InstancedMesh(unitBox, plotMat, plots.length);
  plots.forEach((p, i) => {
    plotMesh.setMatrixAt(i, m4.compose(pos.set(p.x, 0, p.z), q.identity(), scl.set(p.w, PLOT_H, p.d)));
    plotMesh.setColorAt(i, color.set(p.color));
  });
  plotMesh.receiveShadow = true;
  group.add(plotMesh);

  // River and bridges.
  const river = new Shape();
  river.moveTo(-EDGE, EDGE);
  river.lineTo(EDGE, EDGE);
  for (let x = EDGE; x >= -EDGE - 0.001; x -= 0.2) river.lineTo(x, -bank(x));
  river.lineTo(-EDGE, -bank(-EDGE));
  const water = new Mesh(
    keep(new ShapeGeometry(river, 8)),
    keep(new MeshPhysicalMaterial({ color: PALETTE.water, roughness: 0.12, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.08 })),
  );
  water.rotation.x = -Math.PI / 2;
  water.position.y = 0.004;
  water.receiveShadow = true;
  group.add(water);
  const bridgeMat = keep(new MeshStandardMaterial({ color: PALETTE.bridge, roughness: 0.7 }));
  for (const bx of [LINES[2], LINES[6]]) {
    const bridge = new Mesh(unitBox, bridgeMat);
    bridge.scale.set(ROAD * 1.1, 0.02, EDGE - 2.1);
    bridge.position.set(bx, 0.012, -(EDGE + 2.1) / 2);
    bridge.castShadow = true;
    bridge.receiveShadow = true;
    group.add(bridge);
  }

  // Buildings.
  const lowMat = keep(withFloors(new MeshStandardMaterial({ color: "#FFFFFF", roughness: 0.72 }), 0.055, 0.06));
  const glassMat = keep(
    withFloors(new MeshPhysicalMaterial({ color: "#FFFFFF", roughness: 0.12, metalness: 0.15, clearcoat: 1, clearcoatRoughness: 0.05 }), 0.07, 0.06),
  );
  const makeInstanced = (boxes: Box[], mat: Material, colors: string[]) => {
    const mesh = new InstancedMesh(unitBox, mat, Math.max(1, boxes.length));
    mesh.count = boxes.length;
    mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    boxes.forEach((_, i) => mesh.setColorAt(i, color.set(colors[Math.floor(rand() * colors.length)])));
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    group.add(mesh);
    return mesh;
  };
  const lowMesh = makeInstanced(low, lowMat, PALETTE.low);
  const glassMesh = makeInstanced(glass, glassMat, PALETTE.glass);
  const detailMesh = new InstancedMesh(unitBox, lowMat, Math.max(1, details.length));
  detailMesh.count = details.length;
  detailMesh.instanceMatrix.setUsage(DynamicDrawUsage);
  details.forEach((_, i) => detailMesh.setColorAt(i, color.set("#E4DED6")));
  detailMesh.castShadow = true;
  detailMesh.frustumCulled = false;
  group.add(detailMesh);

  // Trees: low faceted crowns.
  const treeGeo = keep(new IcosahedronGeometry(0.05, 0));
  const treeMat = keep(new MeshStandardMaterial({ color: "#FFFFFF", roughness: 0.85, flatShading: true }));
  const treeMesh = new InstancedMesh(treeGeo, treeMat, Math.max(1, trees.length));
  treeMesh.count = trees.length;
  treeMesh.instanceMatrix.setUsage(DynamicDrawUsage);
  trees.forEach((_, i) => treeMesh.setColorAt(i, color.set(PALETTE.tree[i % PALETTE.tree.length])));
  treeMesh.castShadow = true;
  treeMesh.frustumCulled = false;
  group.add(treeMesh);

  /* ---------------------------------------------------------------- traffic */
  // Cars loop along free stretches of road: not through the hub, a distributor or the river.
  const cars: Car[] = [];
  const freeStretches = (axis: "x" | "z", line: number) => {
    const lo = axis === "x" ? bank(line) + 0.12 : -EDGE + 0.06;
    const blocks: [number, number][] = [];
    if (Math.abs(line) < hub.half + 0.1) blocks.push([-hub.half - 0.1, hub.half + 0.1]);
    for (const n of nodes) {
      const across = axis === "x" ? n.x : n.z;
      const along = axis === "x" ? n.z : n.x;
      if (Math.abs(across - line) < 0.26) blocks.push([along - 0.27, along + 0.27]);
    }
    blocks.sort((a, b) => a[0] - b[0]);
    const out: [number, number][] = [];
    let cursor = lo;
    for (const [b0, b1] of blocks) {
      if (b0 > cursor) out.push([cursor, b0]);
      cursor = Math.max(cursor, b1);
    }
    if (EDGE - 0.06 > cursor) out.push([cursor, EDGE - 0.06]);
    return out.filter(([a, b]) => b - a > 0.6);
  };
  const roads: { axis: "x" | "z"; line: number; from: number; to: number }[] = [];
  for (let k = 0; k < 9; k++) {
    if (k === 4) continue; // the avenues under the hub
    for (const [a, b] of freeStretches("x", LINES[k])) roads.push({ axis: "x", line: LINES[k], from: a, to: b });
    if (k === 0) continue; // under the river
    for (const [a, b] of freeStretches("z", LINES[k])) roads.push({ axis: "z", line: LINES[k], from: a, to: b });
  }
  const carCount = quality === "high" ? 44 : 24;
  for (let i = 0; i < carCount && roads.length; i++) {
    const r = roads[Math.floor(rand() * roads.length)];
    cars.push({ ...r, dir: rand() < 0.5 ? 1 : -1, speed: 0.16 + rand() * 0.16, phase: rand() });
  }
  const carMat = keep(new MeshStandardMaterial({ color: "#FFFFFF", roughness: 0.4, metalness: 0.2 }));
  const carMesh = new InstancedMesh(unitBox, carMat, Math.max(1, cars.length));
  carMesh.count = cars.length;
  carMesh.instanceMatrix.setUsage(DynamicDrawUsage);
  cars.forEach((_, i) => carMesh.setColorAt(i, color.set(PALETTE.car[Math.floor(rand() * PALETTE.car.length)])));
  carMesh.castShadow = true;
  carMesh.frustumCulled = false;
  group.add(carMesh);
  const alongX = new Quaternion();
  const alongZ = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI / 2);

  /* ------------------------------------------------------------- animation */
  const DUR = 0.9;
  const introEnd = Math.max(0, ...low.map((b) => b.delay), ...glass.map((b) => b.delay), ...trees.map((t) => t.delay)) + DUR;
  let built = false;
  const grow = (t: number, delay: number) => easeOut(Math.min(1, Math.max(0, (t - delay) / DUR)));

  const placeBoxes = (mesh: InstancedMesh, boxes: Box[], t: number, out?: number[]) => {
    boxes.forEach((b, i) => {
      const g = grow(t, b.delay);
      out?.push(b.h * g);
      mesh.setMatrixAt(i, m4.compose(pos.set(b.x, PLOT_H, b.z), q.identity(), scl.set(b.w, Math.max(0.0001, b.h * g), b.d)));
    });
    mesh.instanceMatrix.needsUpdate = true;
  };

  const update = (t: number) => {
    if (!built) {
      const lowHeights: number[] = [];
      placeBoxes(lowMesh, low, t, lowHeights);
      placeBoxes(glassMesh, glass, t);
      details.forEach((dt, i) => {
        const ph = lowHeights[dt.parent];
        const g = grow(t, low[dt.parent].delay + 0.2);
        detailMesh.setMatrixAt(i, m4.compose(pos.set(dt.x, PLOT_H + ph, dt.z), q.identity(), scl.set(dt.w, Math.max(0.0001, dt.h * g), dt.d)));
      });
      detailMesh.instanceMatrix.needsUpdate = true;
      trees.forEach((tr, i) => {
        const g = grow(t, tr.delay);
        const s = Math.max(0.0001, tr.s * g);
        treeMesh.setMatrixAt(i, m4.compose(pos.set(tr.x, PLOT_H + 0.04 * tr.s * g, tr.z), q.identity(), scl.set(s, s * 0.9, s)));
      });
      treeMesh.instanceMatrix.needsUpdate = true;
      if (t >= introEnd) built = true;
    }

    // Traffic joins once most of the city stands, and fades in and out at the ends of a stretch.
    const arrive = Math.min(1, Math.max(0, (t - introEnd * 0.6) / 0.8));
    cars.forEach((c, i) => {
      const len = c.to - c.from;
      const s = (((c.phase * len + t * c.speed) % len) + len) % len;
      const along = c.dir === 1 ? c.from + s : c.to - s;
      const lane = c.dir * 0.024;
      const ends = Math.min(1, s / 0.08, (len - s) / 0.08);
      const k = Math.max(0.0001, ends * arrive);
      if (c.axis === "x") m4.compose(pos.set(c.line + lane, 0.002, along), alongZ, scl.set(0.07 * k, 0.026 * k, 0.034 * k));
      else m4.compose(pos.set(along, 0.002, c.line - lane), alongX, scl.set(0.07 * k, 0.026 * k, 0.034 * k));
      carMesh.setMatrixAt(i, m4);
    });
    carMesh.instanceMatrix.needsUpdate = true;
  };

  update(0);

  return {
    group,
    update,
    dispose() {
      for (const g of geos) g.dispose();
      for (const m of mats) m.dispose();
      for (const o of [plotMesh, lowMesh, glassMesh, detailMesh, treeMesh, carMesh]) o.dispose();
    },
  };
}
