import {
  Color,
  DirectionalLight,
  Group,
  HemisphereLight,
  IcosahedronGeometry,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  NeutralToneMapping,
  PCFSoftShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  QuadraticBezierCurve3,
  RingGeometry,
  Scene,
  ShadowMaterial,
  SphereGeometry,
  SRGBColorSpace,
  TubeGeometry,
  Vector3,
  WebGLRenderer,
  type Material,
} from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { createCity, type CityArc } from "./city";

/*
 * The hero's 3D scene: Distrik's distribution network on a model of a city.
 *
 *   city          the market you name: blocks, a glass downtown, a river (city.ts)
 *   charcoal hub  your company, with a terracotta top
 *   faceted core  Distrik AI, floating above the hub
 *   buyer nodes   distributors, stockists and wholesalers; height is size
 *   arcs, pulses  outreach on WhatsApp travelling out to approved buyers
 *   green packets orders travelling back to you
 *   amber cap     a buyer whose ask needs your approval
 *   ping ring     a newly discovered distributor
 *
 * Plain three.js, loaded on demand. Renders only while visible, follows the
 * pointer a little, and disposes everything on teardown.
 */

export type LabelKey = "approval" | "order" | "found";

type NodeState = "neutral" | "contacted" | "approval" | "order" | "found";
type NodeSpec = { angle: number; r: number; h: number; state: NodeState; label?: LabelKey };

const NODES: NodeSpec[] = [
  { angle: 15, r: 2.4, h: 0.45, state: "contacted" },
  { angle: 48, r: 1.8, h: 0.3, state: "contacted" },
  { angle: 78, r: 2.55, h: 0.62, state: "neutral" },
  { angle: 108, r: 1.9, h: 0.4, state: "contacted" },
  { angle: 140, r: 2.45, h: 0.34, state: "approval", label: "approval" },
  { angle: 170, r: 1.75, h: 0.55, state: "neutral" },
  { angle: 200, r: 2.5, h: 0.38, state: "found", label: "found" },
  { angle: 232, r: 1.95, h: 0.66, state: "neutral" },
  { angle: 262, r: 2.15, h: 0.42, state: "contacted" },
  { angle: 296, r: 1.85, h: 0.5, state: "contacted" },
  { angle: 322, r: 2.5, h: 0.36, state: "order", label: "order" },
  { angle: 352, r: 1.8, h: 0.3, state: "order" },
];

const COLORS = {
  plinth: "#EFE7DC",
  hub: "#23201C",
  accent: "#BF532C",
  node: "#FFFFFF",
  capNeutral: "#D9D0C4",
  approval: "#D97706",
  order: "#2E7D32",
  arc: "#CDBFAE",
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
  scene.environmentIntensity = 0.35;

  const CROP_FROM_TOP = 0.75;
  const BASE_AZ = (45 * Math.PI) / 180;
  const BASE_EL = (36 * Math.PI) / 180;
  const camera = new PerspectiveCamera(28, 1, 0.1, 100);
  const target = new Vector3(0, 0.55, 0);

  /* ------------------------------------------------------------ lights */
  scene.add(new HemisphereLight("#FFF9F2", "#D6C8B6", 0.9));
  const key = new DirectionalLight("#FFF3E6", 2.4);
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
  const plinthMat = track(new MeshStandardMaterial({ color: COLORS.plinth, roughness: 0.92 }));
  const hubMat = track(new MeshStandardMaterial({ color: COLORS.hub, roughness: 0.5, metalness: 0.15 }));
  const accentMat = track(new MeshPhysicalMaterial({ color: COLORS.accent, roughness: 0.35, clearcoat: 0.6 }));
  const coreMat = track(
    new MeshPhysicalMaterial({
      color: COLORS.accent,
      roughness: 0.22,
      clearcoat: 1,
      clearcoatRoughness: 0.15,
      emissive: new Color("#6A220C"),
      emissiveIntensity: 0.35,
      flatShading: true,
    }),
  );
  const nodeMat = track(new MeshPhysicalMaterial({ color: COLORS.node, roughness: 0.38, clearcoat: 0.5, clearcoatRoughness: 0.3 }));
  // Caps glow faintly so distributors stand out among the white city blocks.
  const glowCap = (c: string) =>
    track(new MeshPhysicalMaterial({ color: c, roughness: 0.35, clearcoat: 0.6, emissive: new Color(c), emissiveIntensity: 0.22 }));
  const capMats: Record<NodeState, Material> = {
    neutral: track(new MeshStandardMaterial({ color: COLORS.capNeutral, roughness: 0.6 })),
    contacted: glowCap(COLORS.accent),
    approval: glowCap(COLORS.approval),
    order: glowCap(COLORS.order),
    found: track(new MeshStandardMaterial({ color: "#FFFFFF", roughness: 0.4 })),
  };
  const arcMat = track(new MeshStandardMaterial({ color: COLORS.arc, roughness: 0.6, transparent: true, opacity: 0.9 }));
  const pulseMat = track(new MeshStandardMaterial({ color: COLORS.accent, emissive: new Color(COLORS.accent), emissiveIntensity: 0.8 }));
  const packetMat = track(new MeshStandardMaterial({ color: COLORS.order, emissive: new Color(COLORS.order), emissiveIntensity: 0.5 }));
  const pingMat = track(new MeshStandardMaterial({ color: COLORS.accent, transparent: true, opacity: 0.5, depthWrite: false }));
  const shadowMat = track(new ShadowMaterial({ opacity: 0.12 }));

  /* -------------------------------------------------------------- world */
  const world = new Group();
  scene.add(world);

  const plinth = new Mesh(new RoundedBoxGeometry(6.2, 0.36, 6.2, 4, 0.14), plinthMat);
  plinth.position.y = -0.18;
  plinth.receiveShadow = true;
  plinth.castShadow = true;
  world.add(plinth);

  // Where each distributor stands, worked out first so the city can build around them.
  const placed = NODES.map((n) => {
    const a = (n.angle * Math.PI) / 180;
    return { ...n, x: Math.cos(a) * n.r, z: Math.sin(a) * n.r };
  });
  const arcMid = (x: number, z: number, h: number) => CORE_Y + 0.2 + SOURCE.distanceTo(new Vector3(x, h + 0.06, z)) * 0.12;
  const city = createCity({
    nodes: placed.map((n) => ({ x: n.x, z: n.z, h: n.h, labelled: Boolean(n.label) })),
    arcs: placed
      .filter((n) => n.state !== "neutral" && n.state !== "found")
      .map((n): CityArc => ({ x: n.x, z: n.z, topY: n.h + 0.06, midY: arcMid(n.x, n.z, n.h) })),
    sourceY: CORE_Y,
    hub: { half: 0.56, top: 0.96 },
    view: { dirX: Math.cos(BASE_AZ), dirZ: Math.sin(BASE_AZ), tanEl: Math.tan(BASE_EL) },
    quality,
  });
  world.add(city.group);

  // Ground shadow so the tile sits on the page.
  const ground = new Mesh(new PlaneGeometry(30, 30), shadowMat);
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.42;
  ground.receiveShadow = true;
  world.add(ground);

  // Your company: charcoal hub with a terracotta top.
  const hub = new Mesh(new RoundedBoxGeometry(1.1, 0.9, 1.1, 4, 0.09), hubMat);
  hub.position.y = 0.45;
  hub.castShadow = true;
  hub.receiveShadow = true;
  world.add(hub);
  const hubTop = new Mesh(new RoundedBoxGeometry(1.12, 0.08, 1.12, 3, 0.03), accentMat);
  hubTop.position.y = 0.92;
  hubTop.castShadow = true;
  world.add(hubTop);

  // Distrik AI: faceted core above the hub.
  const core = new Mesh(new IcosahedronGeometry(0.34, 0), coreMat);
  core.position.y = CORE_Y;
  core.castShadow = true;
  world.add(core);
  // A thin beam ties the AI to your company.
  const beamGeo = new TubeGeometry(new QuadraticBezierCurve3(new Vector3(0, 0.96, 0), new Vector3(0, 1.3, 0), new Vector3(0, CORE_Y - 0.3, 0)), 8, 0.012, 6, false);
  world.add(new Mesh(beamGeo, arcMat));

  // Buyers.
  const nodeTopGeo = new RoundedBoxGeometry(0.4, 0.06, 0.4, 2, 0.02);
  const pulseGeo = new SphereGeometry(0.05, 16, 12);
  const packetGeo = new RoundedBoxGeometry(0.11, 0.11, 0.11, 2, 0.025);
  const pingGeo = new RingGeometry(0.3, 0.33, 48);
  const disposables: { dispose: () => void }[] = [nodeTopGeo, pulseGeo, packetGeo, pingGeo, city];

  type Flow = { curve: QuadraticBezierCurve3; mesh: Mesh; offset: number; back: boolean; stopAt: number };
  const flows: Flow[] = [];
  const labelAnchors: { key: LabelKey; pos: Vector3 }[] = [];
  let ping: Mesh | null = null;

  placed.forEach((n, i) => {
    const { x, z } = n;
    const bodyGeo = new RoundedBoxGeometry(0.4, n.h, 0.4, 3, 0.05);
    disposables.push(bodyGeo);
    const body = new Mesh(bodyGeo, nodeMat);
    body.position.set(x, n.h / 2, z);
    body.castShadow = true;
    body.receiveShadow = true;
    world.add(body);
    const cap = new Mesh(nodeTopGeo, capMats[n.state]);
    cap.position.set(x, n.h + 0.03, z);
    cap.castShadow = true;
    world.add(cap);

    const top = new Vector3(x, n.h + 0.06, z);
    if (n.label) labelAnchors.push({ key: n.label, pos: top.clone().add(new Vector3(0, 0.12, 0)) });

    if (n.state === "found") {
      ping = new Mesh(pingGeo, pingMat);
      ping.rotation.x = -Math.PI / 2;
      ping.position.set(x, 0.022, z);
      world.add(ping);
      return;
    }
    if (n.state === "neutral") return;

    // Arc from Distrik AI to the buyer.
    const mid = SOURCE.clone().add(top).multiplyScalar(0.5);
    mid.y = arcMid(x, z, n.h);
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
