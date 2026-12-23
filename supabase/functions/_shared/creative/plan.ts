// Which images to make for an ad. Pure: used by ad-creative, tested alone.

import type { Goal } from "../ads/creative.ts";
import type { Format } from "./layout.ts";

export type Scene = "studio" | "colour" | "kirana" | "bulk" | "festive" | "kitchen";
export interface PlanItem {
  kind: "still" | "carousel";
  scene: Scene | "cards";
  format: Format;
  seed: number;
  cards?: { product_id: string; title: string }[];
}

/** Festive scenes run from mid August to mid November. */
export function festiveSeason(today: string): boolean {
  const d = today.slice(5);
  return d >= "08-15" && d <= "11-15";
}

const FOR_GOAL: Record<Goal, Scene[]> = {
  new_retailers: ["kirana", "bulk"],
  distributors: ["bulk", "kirana"],
  festive: ["festive", "kirana"],
  launch: ["kirana", "kitchen"],
  horeca_bulk: ["kitchen", "bulk"],
  first_order: ["kirana", "kitchen"],
  reorder: ["bulk", "kirana"],
};
export const CAROUSEL_GOALS: Goal[] = ["new_retailers", "launch"];

export interface PlanInput {
  goal: Goal | null;
  today: string;
  /** Is there a service that can make backgrounds? */
  scenes: boolean;
  /** Active products with a photo, the advertised one first. */
  products: { id: string; name: string }[];
  /** "More like this": the scene and format to vary. */
  like?: { scene: Scene; format: Format; seed: number } | null;
}

/** Four to six images, always with a tall one (for a video), and a carousel when the goal and catalogue suit. */
export function planCreatives(p: PlanInput): PlanItem[] {
  const still = (scene: Scene, format: Format, seed: number): PlanItem => ({ kind: "still", scene, format, seed });
  if (p.like) {
    const other: Format[] = (["1:1", "4:5", "9:16"] as Format[]).filter((f) => f !== p.like!.format);
    return [still(p.like.scene, p.like.format, p.like.seed + 1), still(p.like.scene, other[0], p.like.seed + 2), still(p.like.scene, other[1], p.like.seed + 3)];
  }
  const goal = p.goal ?? "new_retailers";
  let scenes = FOR_GOAL[goal];
  if (festiveSeason(p.today) && !scenes.includes("festive")) scenes = [scenes[0], "festive"];
  // Diyas in May look careless, whatever the goal says.
  if (!festiveSeason(p.today)) scenes = scenes.filter((s) => s !== "festive").concat(scenes.includes("festive") ? ["bulk"] : []);
  const out = p.scenes
    ? [still(scenes[0], "1:1", 1), still("colour", "1:1", 1), still(scenes[1], "4:5", 2), still("studio", "1:1", 1), still(scenes[0], "9:16", 3)]
    : [still("colour", "1:1", 1), still("studio", "1:1", 1), still("studio", "4:5", 1), still("colour", "9:16", 1)];
  if (CAROUSEL_GOALS.includes(goal) && p.products.length >= 3) {
    out.push({ kind: "carousel", scene: "cards", format: "1:1", seed: 1, cards: p.products.slice(0, 5).map((x) => ({ product_id: x.id, title: x.name })) });
  }
  return out;
}
