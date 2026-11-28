import {
  BoxGeometry,
  CanvasTexture,
  Color,
  ConeGeometry,
  DirectionalLight,
  ExtrudeGeometry,
  Group,
  HemisphereLight,
  IcosahedronGeometry,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  NeutralToneMapping,
  PCFSoftShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  QuadraticBezierCurve3,
  RepeatWrapping,
  RingGeometry,
  Scene,
  ShadowMaterial,
  SphereGeometry,
  Shape,
  SRGBColorSpace,
  TubeGeometry,
  type Texture,
  Vector3,
  WebGLRenderer,
  type Material,
} from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { createCity, ROADS, type CityArc } from "./city";

/*
 * The hero's 3D scene: Distrik's distribution network on a model of a town.
 *
 *   platform      one thick glossy tile, orange light along its foot, a warm glow beneath
 *   town          lawns, round trees, ring roads lit orange, a pale skyline (city.ts)
 *   warehouse     your company: sand walls and the orange Distrik panel
 *   faceted core  Distrik AI, floating above the warehouse
 *   shops         distributors, stockists and wholesalers; height is size. Each has
 *                 an orange striped awning over a lit window
 *   map pins      above each shop Distrik works with, in its status colour
 *   arcs, pulses  outreach on WhatsApp travelling out to approved buyers' pins
 *   green packets orders travelling back to you
 *   amber pin     a buyer whose ask needs your approval
 *   ping ring     a newly discovered distributor
 *
 * Plain three.js, loaded on demand. Renders only while visible, follows the
 * pointer a little, and disposes everything on teardown.
 */

export type LabelKey = "approval" | "order" | "found";
type BufferGeometryLike = ConstructorParameters<typeof Mesh>[0];

type NodeState = "neutral" | "contacted" | "approval" | "order" | "found";
type NodeSpec = { angle: number; r: number; h: number; state: NodeState; label?: LabelKey };

// Shops stand on the lawns, clear of the ring roads and the four avenues.
const NODES: NodeSpec[] = [
  { angle: 15, r: 2.4, h: 0.45, state: "contacted" },
  { angle: 48, r: 1.8, h: 0.3, state: "contacted" },
  { angle: 78, r: 2.4, h: 0.62, state: "neutral" },
  { angle: 108, r: 1.9, h: 0.4, state: "contacted" },
  { angle: 140, r: 2.45, h: 0.34, state: "approval", label: "approval" },
  { angle: 163, r: 1.75, h: 0.55, state: "neutral" },
  { angle: 200, r: 2.5, h: 0.38, state: "found", label: "found" },
  { angle: 232, r: 1.95, h: 0.66, state: "neutral" },
  { angle: 255, r: 2.15, h: 0.42, state: "contacted" },
  { angle: 296, r: 1.85, h: 0.5, state: "contacted" },
  { angle: 322, r: 2.5, h: 0.36, state: "order", label: "order" },
  { angle: 342, r: 1.8, h: 0.3, state: "order" },
];

const COLORS = {
  plinth: "#FDFBF8",
  glow: "#FF6A1F",
  wall: "#EADFD0",
  hubRoof: "#F6F1EA",
  trim: "#9A8B7C",
  hub: "#2A2521",
  door: "#D8D0C5",
  accent: "#FF6A1F",
  shop: "#FFFFFF",
  roof: "#F2EEE9",
  approval: "#C2780A",
  order: "#2E9D4A",
  arc: "#E3B79A",
};

// Outreach leaves from Distrik AI, which floats above your company.
const CORE_Y = 1.95;
const SOURCE = new Vector3(0, CORE_Y, 0);
const CYCLE = 3.6; // seconds for a pulse to cross an arc and rest

export type NetworkSceneOptions = {
  host: HTMLElement;
  labels: Partial<Record<LabelKey, HTMLElement>>;
  quality: "high" | "low";
  onReady: () => void;
  onLost: () => void;
};

export function createNetworkScene({ host, labels, quality, onReady, onLost }: NetworkSceneOptions) {
  const renderer = new WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, quality === "high" ? 2 : 1.5));
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = NeutralToneMapping;
  renderer.toneMappingExposure = 1;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFSoftShadowMap;
  renderer.setClearColor(0x000000, 0);
  const canvas = renderer.domElement;
  canvas.setAttribute("aria-hidden", "true");
  canvas.style.display = "block";
  canvas.style.width = "100%";
  canvas.style.height = "100%";
  host.appendChild(canvas);

  const scene = new Scene();
  const pmrem = new PMREMGenerator(renderer);
  const envMap = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = envMap;
  scene.environmentIntensity = 0.5;

  const CROP_FROM_TOP = 0.75;
  const BASE_AZ = (45 * Math.PI) / 180;
  const BASE_EL = (36 * Math.PI) / 180;
  const camera = new PerspectiveCamera(28, 1, 0.1, 100);
  const target = new Vector3(0, 0.55, 0);

  /* ------------------------------------------------------------ lights */
  scene.add(new HemisphereLight("#FFFFFF", "#E8D8C8", 1.05));
  const key = new DirectionalLight("#FFF4EA", 2.2);
  key.position.set(-3.2, 8.5, 2.4);
  key.castShadow = true;
  key.shadow.mapSize.set(quality === "high" ? 2048 : 1024, quality === "high" ? 2048 : 1024);
  key.shadow.camera.left = -5;
  key.shadow.camera.right = 5;
  key.shadow.camera.top = 5;
  key.shadow.camera.bottom = -5;
  key.shadow.camera.near = 1;
  key.shadow.camera.far = 20;
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.02;
  scene.add(key);
  const rim = new DirectionalLight("#E9F0FF", 0.6);
  rim.position.set(5, 3, -6);
  scene.add(rim);

  /* --------------------------------------------------------- materials */
  const mats: Material[] = [];
  const track = <T extends Material>(m: T): T => {
    mats.push(m);
    return m;
  };
  // Glossy white platform, like a moulded tile.
  const plinthMat = track(new MeshPhysicalMaterial({ color: COLORS.plinth, roughness: 0.3, clearcoat: 0.8, clearcoatRoughness: 0.2 }));
  const coreMat = track(
    new MeshPhysicalMaterial({
      color: COLORS.accent,
      roughness: 0.22,
      clearcoat: 1,
      clearcoatRoughness: 0.15,
      emissive: new Color("#7A2A08"),
      emissiveIntensity: 0.35,
      flatShading: true,
    }),
  );
  const shopMat = track(new MeshPhysicalMaterial({ color: COLORS.shop, roughness: 0.38, clearcoat: 0.5, clearcoatRoughness: 0.3 }));
  const roofMat = track(new MeshStandardMaterial({ color: COLORS.roof, roughness: 0.5 }));
  // Map pins in each distributor's status colour, with a white dot facing the camera.
  const pinMat = (c: string) => track(new MeshPhysicalMaterial({ color: c, roughness: 0.28, clearcoat: 0.8, emissive: new Color(c), emissiveIntensity: 0.18 }));
  const pinMats: Partial<Record<NodeState, Material>> = {
    contacted: pinMat(COLORS.accent),
    found: pinMat(COLORS.accent),
    approval: pinMat(COLORS.approval),
    order: pinMat(COLORS.order),
  };
  const pinDotMat = track(new MeshStandardMaterial({ color: "#FFFFFF", roughness: 0.4 }));
  const arcMat = track(new MeshStandardMaterial({ color: COLORS.arc, roughness: 0.6, transparent: true, opacity: 0.9 }));
  const pulseMat = track(new MeshStandardMaterial({ color: COLORS.accent, emissive: new Color(COLORS.accent), emissiveIntensity: 0.8 }));
  const packetMat = track(new MeshStandardMaterial({ color: COLORS.order, emissive: new Color(COLORS.order), emissiveIntensity: 0.5 }));
  const pingMat = track(new MeshStandardMaterial({ color: COLORS.accent, transparent: true, opacity: 0.5, depthWrite: false }));
  const shadowMat = track(new ShadowMaterial({ opacity: 0.12 }));
  // Orange light along the platform's foot; it skips tone mapping so it stays a clean orange.
  const glowMat = track(new MeshStandardMaterial({ color: COLORS.glow, emissive: new Color(COLORS.glow), emissiveIntensity: 1.5, toneMapped: false }));
  // Shop windows: dark glass with a warm light inside.
  const windowMat = track(
    new MeshPhysicalMaterial({ color: "#3A3F4B", roughness: 0.15, clearcoat: 1, emissive: new Color("#FFB27A"), emissiveIntensity: 0.32 }),
  );
  // Warehouse: sand walls, a pale roof, a charcoal entrance and loading doors.
  const wallMat = track(new MeshStandardMaterial({ color: COLORS.wall, roughness: 0.65 }));
  const hubRoofMat = track(new MeshStandardMaterial({ color: COLORS.hubRoof, roughness: 0.55 }));
  const trimMat = track(new MeshStandardMaterial({ color: COLORS.trim, roughness: 0.6 }));
  const entranceMat = track(new MeshStandardMaterial({ color: COLORS.hub, roughness: 0.45, metalness: 0.1 }));

  /* ---------------------------------------------------------- textures */
  const textures: Texture[] = [];
  const canvasTexture = (w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void) => {
    const cv = document.createElement("canvas");
    cv.width = w;
    cv.height = h;
    const ctx = cv.getContext("2d");
    if (ctx) draw(ctx);
    const tex = new CanvasTexture(cv);
    tex.colorSpace = SRGBColorSpace;
    textures.push(tex);
    return tex;
  };
  // Awning cloth: orange and white in vertical stripes.
  const awningMap = canvasTexture(64, 8, (ctx) => {
    for (let i = 0; i < 8; i++) {
      ctx.fillStyle = i % 2 ? "#FFFFFF" : COLORS.accent;
      ctx.fillRect(i * 8, 0, 8, 8);
    }
  });
  awningMap.wrapS = RepeatWrapping;
  const awningMat = track(new MeshStandardMaterial({ map: awningMap, roughness: 0.7 }));
  // The warehouse panel: an orange tile with a white parcel, lit from within.
  const panelMap = canvasTexture(128, 128, (ctx) => {
    const g = ctx.createLinearGradient(0, 128, 128, 0);
    g.addColorStop(0, "#FF3A0A");
    g.addColorStop(0.55, "#FF6A1F");
    g.addColorStop(1, "#FF9A3C");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    ctx.strokeStyle = "#FFFFFF";
    ctx.lineWidth = 7;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(64, 30);
    ctx.lineTo(94, 46);
    ctx.lineTo(94, 82);
    ctx.lineTo(64, 98);
    ctx.lineTo(34, 82);
    ctx.lineTo(34, 46);
    ctx.closePath();
    ctx.moveTo(34, 46);
    ctx.lineTo(64, 62);
    ctx.lineTo(94, 46);
    ctx.moveTo(64, 62);
    ctx.lineTo(64, 98);
    ctx.moveTo(49, 38);
    ctx.lineTo(79, 54);
    ctx.stroke();
  });
  const panelMat = track(new MeshStandardMaterial({ map: panelMap, emissive: new Color("#FFFFFF"), emissiveMap: panelMap, emissiveIntensity: 0.85, toneMapped: false }));
  // Roll up loading doors: pale panels with fine horizontal grooves.
  const doorMap = canvasTexture(32, 64, (ctx) => {
    ctx.fillStyle = COLORS.door;
    ctx.fillRect(0, 0, 32, 64);
    ctx.fillStyle = "#BFB5A8";
    for (let y = 4; y < 64; y += 6) ctx.fillRect(0, y, 32, 1.5);
  });
  const doorMat = track(new MeshStandardMaterial({ map: doorMap, roughness: 0.6 }));
  // A soft round glow on the floor, transparent at its edge.
  const underglowMat = track(
    new MeshBasicMaterial({
      map: canvasTexture(256, 256, (ctx) => {
        const g = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
        g.addColorStop(0, "rgba(255, 106, 31, 0.42)");
        g.addColorStop(0.55, "rgba(255, 120, 50, 0.2)");
        g.addColorStop(1, "rgba(255, 140, 70, 0)");
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, 256, 256);
      }),
      transparent: true,
      depthWrite: false,
      toneMapped: false,
    }),
  );

  /* -------------------------------------------------------------- world */
  const world = new Group();
  scene.add(world);
  const add = (geo: BufferGeometryLike, mat: Material, x: number, y: number, z: number, shadows = true) => {
    const m = new Mesh(geo, mat);
    m.position.set(x, y, z);
    m.castShadow = shadows;
    m.receiveShadow = shadows;
    world.add(m);
    return m;
  };
  const roundedSquare = (half: number, r: number) => {
    const sh = new Shape();
    sh.moveTo(-half + r, -half);
    sh.lineTo(half - r, -half);
    sh.quadraticCurveTo(half, -half, half, -half + r);
    sh.lineTo(half, half - r);
    sh.quadraticCurveTo(half, half, half - r, half);
    sh.lineTo(-half + r, half);
    sh.quadraticCurveTo(-half, half, -half, half - r);
    sh.lineTo(-half, -half + r);
    sh.quadraticCurveTo(-half, -half, -half + r, -half);
    return sh;
  };

  // The platform: one thick tile with softly rounded corners and edges, a line of
  // orange light along its foot, and a warm glow spilling out beneath it.
  const plinth = add(
    new ExtrudeGeometry(roundedSquare(3.26, 0.5), { depth: 0.22, bevelEnabled: true, bevelThickness: 0.07, bevelSize: 0.07, bevelSegments: 5, curveSegments: 24 }),
    plinthMat,
    0,
    -0.29,
    0,
  );
  plinth.rotation.x = -Math.PI / 2;
  const foot = add(new ExtrudeGeometry(roundedSquare(3.3, 0.54), { depth: 0.035, bevelEnabled: false, curveSegments: 24 }), glowMat, 0, -0.395, 0, false);
  foot.rotation.x = -Math.PI / 2;

  // Each shop's size, the top of its map pin, and the side its front faces. The front
  // faces the camera, on whichever of the two near sides has more room before a road.
  const roadClearance = (x: number, z: number) => {
    const ax = Math.abs(x);
    const az = Math.abs(z);
    const ring = Math.max(ax, az);
    return Math.min(ax, az, Math.abs(ring - ROADS.inner), Math.abs(ring - ROADS.outer));
  };
  const placed = NODES.map((n) => {
    const a = (n.angle * Math.PI) / 180;
    const x = Math.cos(a) * n.r;
    const z = Math.sin(a) * n.r;
    const h = 0.36 + (n.h - 0.3) * 0.4;
    const pinBase = h + 0.16;
    const face = roadClearance(x, z + 0.45) >= roadClearance(x + 0.45, z) ? 0 : Math.PI / 2;
    return { ...n, x, z, h, pinBase, pinHead: pinBase + 0.27, hasPin: n.state !== "neutral", face };
  });
  const arcMid = (end: Vector3) => CORE_Y + 0.2 + SOURCE.distanceTo(end) * 0.12;
  const HUB_TOP = 0.8;
  const city = createCity({
    // For sight lines a shop counts up to its pin.
    nodes: placed.map((n) => ({ x: n.x, z: n.z, h: n.hasPin ? n.pinHead + 0.02 : n.h, labelled: Boolean(n.label) })),
    arcs: placed
      .filter((n) => n.state !== "neutral" && n.state !== "found")
      .map((n): CityArc => {
        const end = new Vector3(n.x, n.pinHead, n.z);
        return { x: n.x, z: n.z, topY: n.pinHead, midY: arcMid(end) };
      }),
    sourceY: CORE_Y,
    hub: { half: 0.74, top: HUB_TOP },
    view: { dirX: Math.cos(BASE_AZ), dirZ: Math.sin(BASE_AZ), tanEl: Math.tan(BASE_EL) },
    quality,
  });
  world.add(city.group);

  // Ground shadow so the tile sits on the page, over a warm glow that spills out from under it.
  const underglow = new Mesh(new PlaneGeometry(11, 11), underglowMat);
  underglow.rotation.x = -Math.PI / 2;
  underglow.position.y = -0.412;
  underglow.renderOrder = -1;
  world.add(underglow);
  const ground = new Mesh(new PlaneGeometry(30, 30), shadowMat);
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.41;
  ground.receiveShadow = true;
  world.add(ground);

  // Your company: a warehouse with the orange Distrik panel over its entrance and
  // two loading doors on the side facing the camera.
  add(new RoundedBoxGeometry(1.42, 0.7, 1.2, 4, 0.05), wallMat, 0, 0.35, 0);
  add(new RoundedBoxGeometry(1.44, 0.05, 1.22, 2, 0.02), trimMat, 0, 0.7, 0);
  add(new RoundedBoxGeometry(1.48, 0.07, 1.26, 3, 0.03), hubRoofMat, 0, 0.765, 0);
  add(new RoundedBoxGeometry(0.3, 0.11, 0.22, 2, 0.04), roofMat, -0.34, 0.85, -0.24);
  add(new RoundedBoxGeometry(0.2, 0.09, 0.2, 2, 0.03), roofMat, 0.24, 0.84, -0.32);
  add(new RoundedBoxGeometry(0.12, 0.56, 0.7, 3, 0.04), entranceMat, 0.75, 0.28, 0.1);
  add(new BoxGeometry(0.012, 0.36, 0.36), panelMat, 0.812, 0.34, 0.1, false);
  add(new BoxGeometry(0.42, 0.34, 0.012), doorMat, -0.27, 0.17, 0.606, false);
  add(new BoxGeometry(0.36, 0.34, 0.012), doorMat, 0.29, 0.17, 0.606, false);

  // Distrik AI: faceted core above the warehouse.
  const core = new Mesh(new IcosahedronGeometry(0.34, 0), coreMat);
  core.position.y = CORE_Y;
  core.castShadow = true;
  world.add(core);
  // A thin beam ties the AI to your company.
  const beamGeo = new TubeGeometry(
    new QuadraticBezierCurve3(new Vector3(0, HUB_TOP, 0), new Vector3(0, (HUB_TOP + CORE_Y) / 2, 0), new Vector3(0, CORE_Y - 0.3, 0)),
    8,
    0.012,
    6,
    false,
  );
  world.add(new Mesh(beamGeo, arcMat));

  // Buyers.
  const pulseGeo = new SphereGeometry(0.05, 16, 12);
  const packetGeo = new RoundedBoxGeometry(0.11, 0.11, 0.11, 2, 0.025);
  const pingGeo = new RingGeometry(0.42, 0.46, 56);
  // Shopfront: an awning hinged at its back edge, and a window under it.
  const awningGeo = new BoxGeometry(0.52, 0.016, 0.17).translate(0, 0, 0.085);
  const windowGeo = new BoxGeometry(0.46, 0.15, 0.01);
  const roofGeo = new RoundedBoxGeometry(0.66, 0.05, 0.66, 2, 0.02);
  // Map pin: a round head over a cone, its tip just above the roof.
  const pinHeadGeo = new SphereGeometry(0.13, 28, 20);
  const pinTipGeo = new ConeGeometry(0.105, 0.27, 28).rotateX(Math.PI).translate(0, 0.135, 0);
  const pinDotGeo = new SphereGeometry(0.055, 16, 12);
  const disposables: { dispose: () => void }[] = [pulseGeo, packetGeo, pingGeo, awningGeo, windowGeo, roofGeo, pinHeadGeo, pinTipGeo, pinDotGeo, city, ...textures];

  type Flow = { curve: QuadraticBezierCurve3; mesh: Mesh; offset: number; back: boolean; stopAt: number };
  const flows: Flow[] = [];
  const labelAnchors: { key: LabelKey; pos: Vector3 }[] = [];
  let ping: Mesh | null = null;
  const toCamera = new Vector3(Math.cos(BASE_AZ), 0, Math.sin(BASE_AZ));

  placed.forEach((n, i) => {
    const { x, z } = n;
    const bodyGeo = new RoundedBoxGeometry(0.6, n.h, 0.6, 3, 0.05);
    disposables.push(bodyGeo);
    add(bodyGeo, shopMat, x, n.h / 2, z);
    add(roofGeo, roofMat, x, n.h + 0.025, z);

    // Shopfront.
    const fx = Math.sin(n.face);
    const fz = Math.cos(n.face);
    const awningY = Math.min(0.28, n.h - 0.08);
    const awning = add(awningGeo, awningMat, x + fx * 0.3, awningY, z + fz * 0.3);
    awning.rotation.set(0.5, n.face, 0, "YXZ");
    const shopWindow = add(windowGeo, windowMat, x + fx * 0.302, awningY - 0.11, z + fz * 0.302, false);
    shopWindow.rotation.y = n.face;

    if (n.hasPin) {
      const pm = pinMats[n.state] ?? pinDotMat;
      add(pinTipGeo, pm, x, n.pinBase, z);
      add(pinHeadGeo, pm, x, n.pinHead, z);
      add(pinDotGeo, pinDotMat, x + toCamera.x * 0.094, n.pinHead + 0.015, z + toCamera.z * 0.094, false);
    }

    const top = new Vector3(x, n.pinHead, z);
    if (n.label) labelAnchors.push({ key: n.label, pos: new Vector3(x, n.pinHead + 0.2, z) });

    if (n.state === "found") {
      ping = new Mesh(pingGeo, pingMat);
      ping.rotation.x = -Math.PI / 2;
      ping.position.set(x, 0.035, z);
      world.add(ping);
      return;
    }
    if (n.state === "neutral") return;

    // Arc from Distrik AI to the buyer's pin.
    const mid = SOURCE.clone().add(top).multiplyScalar(0.5);
    mid.y = arcMid(top);
    const curve = new QuadraticBezierCurve3(SOURCE.clone(), mid, top);
    const tubeGeo = new TubeGeometry(curve, 48, 0.009, 6, false);
    disposables.push(tubeGeo);
    world.add(new Mesh(tubeGeo, arcMat));

    const pulse = new Mesh(pulseGeo, pulseMat);
    world.add(pulse);
    // An approval stops short: the AI waits for your decision.
    flows.push({ curve, mesh: pulse, offset: (i * 0.37) % 1, back: false, stopAt: n.state === "approval" ? 0.62 : 1 });
    if (n.state === "order") {
      const packet = new Mesh(packetGeo, packetMat);
      packet.castShadow = true;
      world.add(packet);
      flows.push({ curve, mesh: packet, offset: ((i * 0.37) % 1) + 0.5, back: true, stopAt: 1 });
    }
  });

  /* ------------------------------------------------------------- camera */
  // The tile's diagonal runs across the screen; this distance keeps it inside the frame with a margin.
  const FRAME = 19.5;
  let radius = FRAME;
  let pointerX = 0;
  let pointerY = 0;
  let lookX = 0;
  let lookY = 0;

  const placeCamera = (t: number) => {
    lookX += (pointerX - lookX) * 0.05;
    lookY += (pointerY - lookY) * 0.05;
    const az = BASE_AZ + Math.sin(t * 0.12) * 0.07 + lookX * 0.1;
    const el = BASE_EL + lookY * 0.05;
    camera.position.set(Math.cos(el) * Math.cos(az) * radius, Math.sin(el) * radius + target.y, Math.cos(el) * Math.sin(az) * radius);
    camera.lookAt(target);
  };

  const size = { w: 1, h: 1 };
  const resize = () => {
    const w = Math.max(1, host.clientWidth);
    const h = Math.max(1, host.clientHeight);
    size.w = w;
    size.h = h;
    renderer.setSize(w, h, false);
    // The scene is composed for a square. Wider boxes show a window of that square,
    // trimming three quarters of the spare height from the empty sky above (the
    // poster uses the same object-position); taller boxes step back.
    if (w >= h) {
      radius = FRAME;
      camera.aspect = 1;
      camera.setViewOffset(w, w, 0, (w - h) * CROP_FROM_TOP, w, h);
    } else {
      camera.clearViewOffset();
      camera.aspect = w / h;
      radius = FRAME / Math.max(0.6, camera.aspect);
    }
    camera.updateProjectionMatrix();
    measureLabels();
  };

  /* ------------------------------------------------------------- labels */
  // Each label rests where the poster shows it (CSS left/top); the scene moves
  // it by the difference to its projected anchor. Resting offsets are read on
  // resize only, so frames never read layout.
  const v = new Vector3();
  const rest = new Map<LabelKey, { x: number; y: number }>();
  const measureLabels = () => {
    for (const { key: k } of labelAnchors) {
      const el = labels[k];
      if (!el) continue;
      el.style.transform = "";
      rest.set(k, { x: el.offsetLeft, y: el.offsetTop });
    }
  };
  const placeLabels = () => {
    for (const { key: k, pos } of labelAnchors) {
      const el = labels[k];
      const r = rest.get(k);
      if (!el || !r) continue;
      v.copy(pos).project(camera);
      const x = (v.x * 0.5 + 0.5) * size.w - r.x;
      const y = (-v.y * 0.5 + 0.5) * size.h - r.y;
      el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
    }
  };

  /* --------------------------------------------------------------- loop */
  const start = performance.now();
  const easeInOut = (x: number) => (x < 0.5 ? 2 * x * x : 1 - (-2 * x + 2) ** 2 / 2);

  const frame = (now: number) => {
    const t = (now - start) / 1000;
    core.rotation.y = t * 0.35;
    core.rotation.x = Math.sin(t * 0.4) * 0.15;
    core.position.y = CORE_Y + Math.sin(t * 1.1) * 0.04;
    city.update(t);

    for (const f of flows) {
      // Travel for the first 70% of the cycle, then rest out of sight.
      const phase = (t / CYCLE + f.offset) % 1;
      const travel = Math.min(1, phase / 0.7);
      const p = easeInOut(travel) * f.stopAt;
      f.curve.getPoint(f.back ? 1 - p : p, f.mesh.position);
      // Grow in and out at the ends. A pulse waiting on an approval holds its place.
      let s = phase < 0.7 ? Math.min(1, Math.sin(Math.PI * travel) * 3) : 0;
      if (f.stopAt < 1) s = phase < 0.95 ? Math.min(1, travel * 6) : 0;
      f.mesh.scale.setScalar(Math.max(0.001, s));
    }

    if (ping) {
      const pp = (t / 2.4) % 1;
      ping.scale.setScalar(1 + pp * 1.6);
      (ping.material as MeshStandardMaterial).opacity = 0.55 * (1 - pp);
    }

    placeCamera(t);
    renderer.render(scene, camera);
    placeLabels();
  };

  let raf = 0;
  let running = false;
  const loop = (now: number) => {
    frame(now);
    raf = requestAnimationFrame(loop);
  };
  const play = () => {
    if (running) return;
    running = true;
    raf = requestAnimationFrame(loop);
  };
  const pause = () => {
    running = false;
    cancelAnimationFrame(raf);
  };

  /* ------------------------------------------------------------- events */
  const onPointer = (e: PointerEvent) => {
    if (e.pointerType !== "mouse") return;
    pointerX = (e.clientX / window.innerWidth) * 2 - 1;
    pointerY = (e.clientY / window.innerHeight) * 2 - 1;
  };
  const ro = new ResizeObserver(() => {
    resize();
    if (!running) frame(performance.now());
  });
  ro.observe(host);
  let inView = true;
  const io = new IntersectionObserver(([entry]) => {
    inView = entry.isIntersecting;
    if (inView && document.visibilityState === "visible") play();
    else pause();
  });
  io.observe(host);
  const onVisibility = () => {
    if (document.visibilityState === "visible" && inView) play();
    else pause();
  };
  const onLostContext = (e: Event) => {
    e.preventDefault();
    pause();
    onLost();
  };
  window.addEventListener("pointermove", onPointer, { passive: true });
  document.addEventListener("visibilitychange", onVisibility);
  canvas.addEventListener("webglcontextlost", onLostContext);

  resize();
  placeCamera(0);
  frame(start);
  onReady();
  play();

  return {
    dispose() {
      pause();
      ro.disconnect();
      io.disconnect();
      window.removeEventListener("pointermove", onPointer);
      document.removeEventListener("visibilitychange", onVisibility);
      canvas.removeEventListener("webglcontextlost", onLostContext);
      world.traverse((o) => {
        if (o instanceof Mesh) o.geometry.dispose();
      });
      for (const d of disposables) d.dispose();
      for (const m of mats) m.dispose();
      envMap.dispose();
      pmrem.dispose();
      renderer.dispose();
      canvas.remove();
    },
  };
}
