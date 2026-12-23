"use client";

import { useQuery } from "@tanstack/react-query";
import { signedUrl } from "@/lib/storage";

/** Studio uploads and template images live in ad-creatives; product photos in catalogues. */
export function adImageBucket(path: string): string {
  return /^(ads|templates)\//.test(path) ? "ad-creatives" : "catalogues";
}

/** A short lived link to an ad image or product photo; null when the viewer may not see it. */
export function useAdImage(path: string | null | undefined) {
  return useQuery({
    queryKey: ["ad-image", path],
    enabled: Boolean(path),
    staleTime: 4 * 60_000,
    queryFn: () => signedUrl(adImageBucket(path!), path!, 600),
  });
}
