import {
  BoxGeometry,
  Color,
  CylinderGeometry,
  DynamicDrawUsage,
  ExtrudeGeometry,
  Group,
  IcosahedronGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Path,
  Quaternion,
  Shape,
  ShapeGeometry,
  Vector3,
  type BufferGeometry,
  type Material,
} from "three";

/*
 * The market as a small, friendly town on the hero platform, built around the
 * distribution network: light paving, a ring road around your company and a
 * second ring near the edge joined by four avenues, all lit by orange light
 * lines; green lawns full of round trees; a few small white buildings; and a
 * pale skyline rising behind the platform.
 *
 * Everything comes from a fixed seed, so the live scene and the poster match.
 * One instanced mesh per kind keeps draw calls low. Heights are capped so no
 * building cuts an outreach arc or hides a distributor or the hub from the
 * camera. Buildings and trees rise in a wave out from the hub when the scene
 * starts, then the town holds still apart from the traffic.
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

/** Half size of the town's ground, inside the platform's white rim. */
export const GROUND = 3.08;
/** Ring roads (centre lines) and the road width; distributors stand clear of them. */
export const ROADS = { inner: 1.0, outer: 2.86, width: 0.15 };
const ROAD_W = ROADS.width;
const INNER = ROADS.inner;
const INNER_R = 0.3;
const OUTER = ROADS.outer;
const OUTER_R = 0.5;
const LAWN_H = 0.014; // lawns sit a kerb above the paving
const GAP = 0.045; // paving between a road and a lawn

const PALETTE = {
  paving: "#F3EFEA",
  road: "#E2DCD4",
  lawn: "#CFE5B5",
  pad: "#FBF9F6",
  glow: "#FF6A1F",
  house: ["#FFFFFF", "#F8F5F1", "#F1EDE8", "#FFFFFF"],
  roof: "#E6E1DA",
  ghost: "#FFFFFF",
  tree: ["#6CBB4E", "#5AAA44", "#7DC55D", "#4F9F3F", "#88CB68"],
  trunk: "#9A7A5B",
  car: ["#FFFFFF", "#F1ECE4", "#FF6A1F", "#FFFFFF", "#E8E2D9"],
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

/*
 * Flat shapes are drawn in the XY plane and laid down with a -90° turn about X,
 * which maps shape (x, y) to world (x, -y). These helpers take world (x, z).
 */
type Pt = [x: number, z: number];

/** A closed outline through `pts`, each corner rounded by its own radius. */
function outline<T extends Path>(p: T, pts: Pt[], radii: number[]): T {
  const n = pts.length;
  const at = (i: number) => pts[(i + n) % n];
  const toward = (from: Pt, to: Pt, d: number): Pt => {
    const len = Math.hypot(to[0] - from[0], to[1] - from[1]);
    return [from[0] + ((to[0] - from[0]) / len) * d, from[1] + ((to[1] - from[1]) / len) * d];
  };
  for (let i = 0; i < n; i++) {
    const v = at(i);
    const start = toward(v, at(i - 1), radii[i]);
    const end = toward(v, at(i + 1), radii[i]);
    if (i === 0) p.moveTo(start[0], -start[1]);
    else p.lineTo(start[0], -start[1]);
    p.quadraticCurveTo(v[0], -v[1], end[0], -end[1]);
  }
  p.closePath();
  return p;
}
const rect = (x0: number, z0: number, x1: number, z1: number): Pt[] => [
  [x0, z0],
  [x1, z0],
  [x1, z1],
  [x0, z1],
];
const roundRect = (x0: number, z0: number, x1: number, z1: number, r: number) => outline(new Shape(), rect(x0, z0, x1, z1), [r, r, r, r]);
/** A rounded square ring (a ring road), centred on the hub. */
function ringShape(half: number, radius: number, width: number) {
  const o = half + width / 2;
  const i = half - width / 2;
  const s = roundRect(-o, -o, o, o, radius + width / 2);
  const r = Math.max(0.01, radius - width / 2);
  s.holes.push(outline(new Path(), rect(-i, -i, i, i), [r, r, r, r]));
  return s;
}

type Box = { x: number; z: number; w: number; d: number; h: number; delay: number };
type Tree = { x: number; z: number; s: number; delay: number };
type Car = { axis: "x" | "z"; line: number; from: number; to: number; dir: 1 | -1; speed: number; phase: number };

const AXES: Pt[] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];
const QUARTERS: Pt[] = [
  [1, 1],
  [-1, 1],
  [1, -1],
  [-1, -1],
];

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
  const surface = (c: string) => keep(new MeshStandardMaterial({ color: c, roughness: 0.9 }));
  const pavingMat = surface(PALETTE.paving);
  const roadMat = surface(PALETTE.road);
  const lawnMat = surface(PALETTE.lawn);
  const padMat = surface(PALETTE.pad);
  /** Lays a flat shape on the ground; with `depth` it becomes a slab that tall. */
  const flat = (shape: Shape, mat: Material, y: number, depth = 0) => {
    const geo = depth ? new ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 10 }) : new ShapeGeometry(shape, 10);
    const mesh = new Mesh(keep(geo), mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = y;
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  };

  // Unit box standing on its base, scaled per instance.
  const unitBox = keep(new BoxGeometry(1, 1, 1).translate(0, 0.5, 0));

  /* ------------------------------------------------------------ height caps */
  const objects = [
    ...nodes.map((n) => ({ x: n.x, z: n.z, half: 0.3, top: n.h + 0.06, strict: n.labelled })),
    { x: 0, z: 0, half: hub.half, top: hub.top, strict: false },
  ];
  const capHeight = (x: number, z: number, half: number, h: number) => {
    let out = h;
    // Stay under every outreach arc that passes overhead.
    for (const arc of arcs) {
      const len2 = arc.x * arc.x + arc.z * arc.z;
      const t = Math.min(1, Math.max(0, (x * arc.x + z * arc.z) / len2));
      if (Math.hypot(x - t * arc.x, z - t * arc.z) < half + 0.12) {
        const y = (1 - t) ** 2 * sourceY + 2 * t * (1 - t) * arc.midY + t * t * arc.topY;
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
  const hubDelay = (x: number, z: number) => 0.15 + Math.hypot(x, z) * 0.22 + rand() * 0.12;

  /* ----------------------------------------------------------------- ground */
  // Paving across the town, then the two ring roads and the four avenues.
  flat(roundRect(-GROUND, -GROUND, GROUND, GROUND, 0.42), pavingMat, 0.001);
  flat(ringShape(INNER, INNER_R, ROAD_W), roadMat, 0.002);
  flat(ringShape(OUTER, OUTER_R, ROAD_W), roadMat, 0.002);
  const spokeFrom = INNER + ROAD_W / 2 - 0.01;
  const spokeTo = OUTER - ROAD_W / 2 + 0.01;
  const spokeLen = spokeTo - spokeFrom;
  const spokeMid = (spokeTo + spokeFrom) / 2;
  for (const [sx, sz] of AXES) {
    const avenue = new Mesh(unitBox, roadMat);
    avenue.scale.set(sx ? spokeLen : ROAD_W, 0.0005, sz ? spokeLen : ROAD_W);
    avenue.position.set(sx * spokeMid, 0.0018, sz * spokeMid);
    avenue.receiveShadow = true;
    group.add(avenue);
  }

  // Orange light lines down the middle of every road, each with a soft halo.
  const glowMat = keep(new MeshStandardMaterial({ color: PALETTE.glow, emissive: new Color(PALETTE.glow), emissiveIntensity: 1.3, toneMapped: false }));
  const haloMat = keep(
    new MeshStandardMaterial({
      color: PALETTE.glow,
      emissive: new Color(PALETTE.glow),
      emissiveIntensity: 0.6,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
      toneMapped: false,
    }),
  );
  const lightLines = (width: number, mat: Material, y: number) => {
    for (const [half, r] of [
      [INNER, INNER_R],
      [OUTER, OUTER_R],
    ]) {
      const ring = new Mesh(keep(new ShapeGeometry(ringShape(half, r, width), 16)), mat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = y;
      group.add(ring);
    }
    for (const [sx, sz] of AXES) {
      const line = new Mesh(unitBox, mat);
      line.scale.set(sx ? spokeLen + 0.04 : width, 0.0005, sz ? spokeLen + 0.04 : width);
      line.position.set(sx * spokeMid, y, sz * spokeMid);
      group.add(line);
    }
  };
  lightLines(0.1, haloMat, 0.0035);
  lightLines(0.024, glowMat, 0.004);

  // Lawns: an L shaped block in each quarter, between the rings and the avenues,
  // and a strip around the outer ring.
  const a = ROAD_W / 2 + GAP;
  const c = INNER + ROAD_W / 2 + GAP;
  const e = OUTER - ROAD_W / 2 - GAP;
  const lawnCorner = OUTER_R - ROAD_W / 2 - GAP;
  const lawnPts: Pt[] = [
    [c, a],
    [e, a],
    [e, e],
    [a, e],
    [a, c],
    [c, c],
  ];
  const lawnRadii = [0.06, 0.06, lawnCorner, 0.06, 0.06, 0.14];
  for (const [sx, sz] of QUARTERS) flat(outline(new Shape(), lawnPts.map(([x, z]) => [x * sx, z * sz] as Pt), lawnRadii), lawnMat, 0, LAWN_H);
  const stripOut = GROUND - 0.06;
  const stripIn = OUTER + ROAD_W / 2 + GAP;
  {
    const strip = roundRect(-stripOut, -stripOut, stripOut, stripOut, 0.36);
    const r = OUTER_R + ROAD_W / 2 + GAP;
    strip.holes.push(outline(new Path(), rect(-stripIn, -stripIn, stripIn, stripIn), [r, r, r, r]));
    flat(strip, lawnMat, 0, LAWN_H);
  }
  const inLawn = (x: number, z: number, margin: number) => {
    const ax = Math.abs(x);
    const az = Math.abs(z);
    if (ax < a + margin || az < a + margin || ax > e - margin || az > e - margin) return false;
    if (ax < c + margin && az < c + margin) return false;
    // Keep off the rounded outer corner.
    const k = OUTER - OUTER_R;
    return !(ax > k && az > k && Math.hypot(ax - k, az - k) > lawnCorner - margin);
  };

  /* ------------------------------------------------------------- the layout */
  // White paved pads under every distributor's shop.
  for (const n of nodes) flat(roundRect(n.x - 0.37, n.z - 0.37, n.x + 0.37, n.z + 0.37, 0.1), padMat, LAWN_H + 0.001);

  // A few small white buildings on the lawns, clear of the shops.
  const low: Box[] = [];
  const houseTarget = quality === "high" ? 8 : 6;
  for (let tries = 0; tries < 400 && low.length < houseTarget; tries++) {
    const x = (rand() * 2 - 1) * e;
    const z = (rand() * 2 - 1) * e;
    const w = 0.34 + rand() * 0.16;
    const d = 0.3 + rand() * 0.16;
    const half = Math.max(w, d) / 2;
    if (!inLawn(x, z, half + 0.05)) continue;
    if (nodes.some((n) => Math.hypot(x - n.x, z - n.z) < 0.7 + half)) continue;
    if (low.some((b) => Math.hypot(x - b.x, z - b.z) < 0.75)) continue;
    low.push({ x, z, w, d, h: capHeight(x, z, half, 0.22 + rand() * 0.24), delay: hubDelay(x, z) });
    flat(roundRect(x - w / 2 - 0.06, z - d / 2 - 0.06, x + w / 2 + 0.06, z + d / 2 + 0.06, 0.05), padMat, LAWN_H + 0.001);
  }

  // Round trees across the lawns and along the outer strip.
  const trees: Tree[] = [];
  const plant = (x: number, z: number) => trees.push({ x, z, s: 0.85 + rand() * 0.4, delay: 0.5 + Math.hypot(x, z) * 0.2 + rand() * 0.2 });
  const treeFree = (x: number, z: number) =>
    !nodes.some((n) => Math.hypot(x - n.x, z - n.z) < 0.56) &&
    !low.some((b) => Math.abs(x - b.x) < b.w / 2 + 0.14 && Math.abs(z - b.z) < b.d / 2 + 0.14) &&
    !trees.some((t) => Math.hypot(x - t.x, z - t.z) < 0.24);
  const treeTarget = quality === "high" ? 70 : 46;
  for (let tries = 0; tries < 3000 && trees.length < treeTarget; tries++) {
    const x = (rand() * 2 - 1) * e;
    const z = (rand() * 2 - 1) * e;
    if (inLawn(x, z, 0.11) && treeFree(x, z)) plant(x, z);
  }
  const stripMid = (stripIn + stripOut) / 2;
  for (let k = -2.3; k <= 2.31; k += 0.5) {
    for (const [x, z] of [
      [k, stripMid],
      [k, -stripMid],
      [stripMid, k],
      [-stripMid, k],
    ] as Pt[]) {
      if (rand() < 0.75 && treeFree(x, z)) plant(x, z);
    }
  }

  // A pale skyline behind the platform, on the far sides from the camera.
  const ghosts: Box[] = [];
  for (let k = 0; k < 10; k++) {
    const along = -3.2 + k * 0.68 + rand() * 0.2;
    const out = 3.9 + rand() * 0.5;
    const [x, z] = k % 2 ? [-out, along] : [along, -out];
    ghosts.push({ x, z, w: 0.5 + rand() * 0.35, d: 0.5 + rand() * 0.35, h: 0.8 + rand() * 1.3, delay: hubDelay(x, z) });
  }

  /* ---------------------------------------------------------------- meshes */
  const m4 = new Matrix4();
  const q = new Quaternion();
  const pos = new Vector3();
  const scl = new Vector3();
  const color = new Color();

  const instanced = (geo: BufferGeometry, mat: Material, count: number, shadows = true) => {
    const mesh = new InstancedMesh(geo, mat, Math.max(1, count));
    mesh.count = count;
    mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    mesh.castShadow = shadows;
    mesh.receiveShadow = shadows;
    mesh.frustumCulled = false;
    group.add(mesh);
    return mesh;
  };
  const lowMesh = instanced(unitBox, keep(withFloors(new MeshStandardMaterial({ color: "#FFFFFF", roughness: 0.6 }), 0.06, 0.07)), low.length);
  low.forEach((_, i) => lowMesh.setColorAt(i, color.set(PALETTE.house[Math.floor(rand() * PALETTE.house.length)])));
  const roofMesh = instanced(unitBox, keep(new MeshStandardMaterial({ color: PALETTE.roof, roughness: 0.7 })), low.length);
  const ghostMesh = instanced(
    unitBox,
    keep(new MeshStandardMaterial({ color: PALETTE.ghost, roughness: 0.4, transparent: true, opacity: 0.3 })),
    ghosts.length,
    false,
  );

  // Trees: round faceted crowns on short trunks.
  const TRUNK = 0.075;
  const treeMesh = instanced(keep(new IcosahedronGeometry(0.1, 1)), keep(new MeshStandardMaterial({ color: "#FFFFFF", roughness: 0.75, flatShading: true })), trees.length);
  trees.forEach((_, i) => treeMesh.setColorAt(i, color.set(PALETTE.tree[i % PALETTE.tree.length])));
  const trunkMesh = instanced(
    keep(new CylinderGeometry(0.012, 0.016, 1, 6).translate(0, 0.5, 0)),
    keep(new MeshStandardMaterial({ color: PALETTE.trunk, roughness: 0.9 })),
    trees.length,
  );

  /* ---------------------------------------------------------------- traffic */
  // Cars loop along the straight runs of the ring roads and the avenues, clear of
  // the rounded corners and every distributor.
  const runs: { axis: "x" | "z"; line: number; from: number; to: number }[] = [];
  for (const [half, r] of [
    [INNER, INNER_R],
    [OUTER, OUTER_R],
  ]) {
    for (const s of [1, -1]) {
      runs.push({ axis: "x", line: s * half, from: -(half - r), to: half - r });
      runs.push({ axis: "z", line: s * half, from: -(half - r), to: half - r });
    }
  }
  for (const s of [1, -1]) {
    const [lo, hi] = s > 0 ? [spokeFrom + 0.06, spokeTo - 0.06] : [-(spokeTo - 0.06), -(spokeFrom + 0.06)];
    runs.push({ axis: "x", line: 0, from: lo, to: hi });
    runs.push({ axis: "z", line: 0, from: lo, to: hi });
  }
  const roads = runs.filter(
    (r) =>
      r.to - r.from > 0.6 &&
      !nodes.some((n) => {
        const across = r.axis === "x" ? n.x : n.z;
        const along = r.axis === "x" ? n.z : n.x;
        return Math.abs(across - r.line) < 0.22 && along > r.from - 0.2 && along < r.to + 0.2;
      }),
  );
  const cars: Car[] = [];
  const carCount = quality === "high" ? 18 : 10;
  for (let i = 0; i < carCount && roads.length; i++) {
    const r = roads[Math.floor(rand() * roads.length)];
    cars.push({ ...r, dir: rand() < 0.5 ? 1 : -1, speed: 0.16 + rand() * 0.16, phase: rand() });
  }
  const carMesh = instanced(unitBox, keep(new MeshStandardMaterial({ color: "#FFFFFF", roughness: 0.4, metalness: 0.2 })), cars.length);
  carMesh.receiveShadow = false;
  cars.forEach((_, i) => carMesh.setColorAt(i, color.set(PALETTE.car[Math.floor(rand() * PALETTE.car.length)])));
  const alongX = new Quaternion();
  const alongZ = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI / 2);

  /* ------------------------------------------------------------- animation */
  const DUR = 0.9;
  const introEnd = Math.max(0, ...low.map((b) => b.delay), ...ghosts.map((b) => b.delay), ...trees.map((t) => t.delay)) + DUR;
  let built = false;
  const grow = (t: number, delay: number) => easeOut(Math.min(1, Math.max(0, (t - delay) / DUR)));

  const update = (t: number) => {
    if (!built) {
      low.forEach((b, i) => {
        const g = grow(t, b.delay);
        const h = Math.max(0.0001, b.h * g);
        lowMesh.setMatrixAt(i, m4.compose(pos.set(b.x, LAWN_H, b.z), q.identity(), scl.set(b.w, h, b.d)));
        // A pale roof slab rides on top as the building rises.
        roofMesh.setMatrixAt(i, m4.compose(pos.set(b.x, LAWN_H + h, b.z), q.identity(), scl.set(b.w - 0.06, Math.max(0.0001, 0.018 * grow(t, b.delay + 0.15)), b.d - 0.06)));
      });
      lowMesh.instanceMatrix.needsUpdate = true;
      roofMesh.instanceMatrix.needsUpdate = true;
      ghosts.forEach((b, i) => {
        const g = grow(t, b.delay);
        ghostMesh.setMatrixAt(i, m4.compose(pos.set(b.x, -0.46, b.z), q.identity(), scl.set(b.w, Math.max(0.0001, b.h * g), b.d)));
      });
      ghostMesh.instanceMatrix.needsUpdate = true;
      trees.forEach((tr, i) => {
        const g = grow(t, tr.delay);
        const s = Math.max(0.0001, tr.s * g);
        treeMesh.setMatrixAt(i, m4.compose(pos.set(tr.x, LAWN_H + (TRUNK + 0.075) * tr.s * g, tr.z), q.identity(), scl.set(s, s, s)));
        trunkMesh.setMatrixAt(
          i,
          m4.compose(pos.set(tr.x, LAWN_H, tr.z), q.identity(), scl.set(Math.max(0.0001, tr.s), Math.max(0.0001, (TRUNK + 0.02) * tr.s * g), Math.max(0.0001, tr.s))),
        );
      });
      treeMesh.instanceMatrix.needsUpdate = true;
      trunkMesh.instanceMatrix.needsUpdate = true;
      if (t >= introEnd) built = true;
    }

    // Traffic joins once most of the town stands, and fades in and out at the ends of a run.
    const arrive = Math.min(1, Math.max(0, (t - introEnd * 0.6) / 0.8));
    cars.forEach((cr, i) => {
      const len = cr.to - cr.from;
      const s = (((cr.phase * len + t * cr.speed) % len) + len) % len;
      const along = cr.dir === 1 ? cr.from + s : cr.to - s;
      const lane = cr.dir * 0.04;
      const ends = Math.min(1, s / 0.08, (len - s) / 0.08);
      const k = Math.max(0.0001, ends * arrive);
      if (cr.axis === "x") m4.compose(pos.set(cr.line + lane, 0.003, along), alongZ, scl.set(0.09 * k, 0.034 * k, 0.044 * k));
      else m4.compose(pos.set(along, 0.003, cr.line - lane), alongX, scl.set(0.09 * k, 0.034 * k, 0.044 * k));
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
      for (const o of [lowMesh, roofMesh, ghostMesh, treeMesh, trunkMesh, carMesh]) o.dispose();
    },
  };
}
