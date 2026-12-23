"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ImageIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/input";
import { useRpc } from "@/hooks/use-rpc";
import { unwrap } from "@/lib/errors";
import { formatINR } from "@/lib/format";
import { qk } from "@/lib/query-keys";
import { getSupabaseBrowser } from "@/lib/supabase/client";

const USAGE = qk.system("creative-usage");
type Usage = { made_this_month: number; failed_this_month: number; cost_today_paise: number; cost_this_month_paise: number; monthly_limit: number; daily_cap_paise: number };

/** How many creatives a manufacturer may make, and what the platform may spend on them. */
export function CreativeLimits() {
  const supabase = getSupabaseBrowser();
  const q = useQuery({ queryKey: USAGE, queryFn: async () => ((unwrap(await supabase.rpc("sysadmin_creative_usage")) ?? [])[0] ?? null) as Usage | null });
  const [form, setForm] = useState<{ monthly: string; cap: string } | null>(null);
  const save = useRpc(async (v: { monthly: number; cap: number }) => unwrap(await supabase.rpc("sysadmin_set_creative_limits", { p_monthly: v.monthly, p_daily_cap_paise: v.cap })), {
    invalidate: [USAGE], success: "Saved", onSuccess: () => setForm(null),
  });
  const u = q.data;
  if (!u) return null;
  const now = { monthly: String(u.monthly_limit), cap: String(u.daily_cap_paise / 100) };
  const v = form ?? now;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><ImageIcon className="size-4" aria-hidden /> Images and video</CardTitle>
        <CardDescription>
          {u.made_this_month} made this month{u.failed_this_month ? `, ${u.failed_this_month} failed` : ""}. Image service cost: {formatINR(u.cost_today_paise)} today, {formatINR(u.cost_this_month_paise)} this month.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate({ monthly: Math.round(Number(v.monthly)), cap: Math.round(Number(v.cap) * 100) });
          }}
        >
          <Field label="Per manufacturer, a month" htmlFor="creative-month">
            <Input id="creative-month" type="number" min={0} max={5000} value={v.monthly} onChange={(e) => setForm({ ...v, monthly: e.target.value })} className="w-36" />
          </Field>
          <Field label="Platform cost cap, a day (₹)" htmlFor="creative-cap">
            <Input id="creative-cap" type="number" min={0} max={100000} value={v.cap} onChange={(e) => setForm({ ...v, cap: e.target.value })} className="w-40" />
          </Field>
          <Button type="submit" variant="outline" loading={save.isPending} disabled={v.monthly === now.monthly && v.cap === now.cap}>Save</Button>
        </form>
        <p className="mt-2 text-xs text-muted-foreground">Over the daily cap, plain layouts are made instead. They cost nothing.</p>
      </CardContent>
    </Card>
  );
}
