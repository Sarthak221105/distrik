// The centre of an ad's radius: set on the campaign, or the city's centre.

import { CITIES } from "../india_cities.ts";

export class UnknownCityError extends Error {
  constructor(city: string) {
    super(`No coordinates for ${city}; set the campaign's location in the console`);
    this.name = "UnknownCityError";
  }
}

export function locate(c: { city: string; latitude: number | string | null; longitude: number | string | null }): {
  latitude: number;
  longitude: number;
} {
  if (c.latitude !== null && c.longitude !== null) return { latitude: Number(c.latitude), longitude: Number(c.longitude) };
  const q = c.city.trim().toLowerCase();
  const city = CITIES.find((x) => x.name.toLowerCase() === q || (x.aliases ?? []).includes(q));
  if (!city) throw new UnknownCityError(c.city);
  return { latitude: city.lat, longitude: city.lng };
}

/** Distance over the ground, near enough for "the next city". */
export function distanceKm(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const rad = Math.PI / 180;
  const h = Math.sin((bLat - aLat) * rad / 2) ** 2 + Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin((bLng - aLng) * rad / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

/** The last n days in Asia/Kolkata, oldest first, today included. */
export function lastDaysIst(n: number, now = new Date()): string[] {
  const today = new Date(now.getTime() + 330 * 60_000);
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(today);
    d.setUTCDate(d.getUTCDate() - (n - 1 - i));
    return d.toISOString().slice(0, 10);
  });
}
