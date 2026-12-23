"use client";

// Makes a short silent video from one finished tall image, in the browser.
// The image is only moved and enlarged: nothing is redrawn, so the pack and
// the words stay exactly as they were checked. Costs nothing.
//
//   push_in  slow zoom; all the words stay in view
//   pan      starts close on the pack, moves up it, then opens to the full ad

import { BufferTarget, canEncodeVideo, CanvasSource, Mp4OutputFormat, Output } from "mediabunny";

export type Move = "push_in" | "pan";
const W = 1080, H = 1920, FPS = 30;
export const VIDEO_SECONDS = 8;

const ease = (t: number) => t * t * (3 - 2 * t);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** The part of the picture shown at time t (0 to 1), in picture pixels. */
export function frameAt(move: Move, t: number): { x: number; y: number; w: number; h: number } {
  let zoom: number, cy: number;
  if (move === "push_in") {
    // 1.1 keeps text that is 64 px from the edge inside the frame.
    zoom = mix(1, 1.1, ease(t));
    cy = H / 2;
  } else {
    const open = ease(Math.min(1, Math.max(0, (t - 0.35) / 0.2)));
    zoom = mix(1.9, 1, open);
    cy = mix(mix(H * 0.7, H * 0.6, ease(Math.min(1, t / 0.35))), H / 2, open);
  }
  const w = W / zoom, h = H / zoom;
  return { w, h, x: (W - w) / 2, y: Math.min(H - h, Math.max(0, cy - h / 2)) };
}

export async function canMakeVideo(): Promise<boolean> {
  return typeof VideoEncoder !== "undefined" && (await canEncodeVideo("avc", { width: W, height: H, bitrate: 4_000_000 }).catch(() => false));
}

export async function makeVideo(image: Blob, move: Move, onProgress: (done: number) => void): Promise<Blob> {
  const bmp = await createImageBitmap(image);
  if (bmp.width !== W || bmp.height !== H) throw new Error("Pick a tall image to make a video from");
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const x = canvas.getContext("2d", { alpha: false })!;
  x.imageSmoothingQuality = "high";
  const target = new BufferTarget();
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target });
  const source = new CanvasSource(canvas, { codec: "avc", bitrate: 4_000_000, keyFrameInterval: 2 });
  output.addVideoTrack(source, { frameRate: FPS });
  await output.start();
  const frames = VIDEO_SECONDS * FPS;
  for (let i = 0; i < frames; i++) {
    const f = frameAt(move, i / (frames - 1));
    x.drawImage(bmp, f.x, f.y, f.w, f.h, 0, 0, W, H);
    await source.add(i / FPS, 1 / FPS);
    if (i % 15 === 0) onProgress(i / frames);
  }
  await output.finalize();
  bmp.close();
  return new Blob([target.buffer!], { type: "video/mp4" });
}
