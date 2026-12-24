"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { ArrowDown, ArrowLeft, ArrowUp, Copy, Eye, EyeOff, ExternalLink, FileText, Globe, MessageCircle, Package } from "lucide-react";
import { toast } from "sonner";
import { CatalogueGrid } from "@/components/domain/public-catalogue";
import { EmptyState, ErrorState, LoadingSkeleton, PageHeader } from "@/components/domain/states";
import { ConfirmDialog } from "@/components/domain/confirm-dialog";
import { openStoredFile } from "@/components/manufacturer/files";
import { useTrackScreen } from "@/components/manufacturer/hooks";
import { PhotoThumb } from "@/components/manufacturer/product-photos";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, Input, NativeSelect } from "@/components/ui/input";
import { Checkbox, Switch } from "@/components/ui/misc";
import { useRpc } from "@/hooks/use-rpc";
import type { PublicProduct } from "@/lib/catalogue";
import type { Json } from "@/lib/database.types";
import { unwrap } from "@/lib/errors";
import { formatINR, timeAgo, titleCase } from "@/lib/format";
import { getSupabaseBrowser } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

const KEY = ["catalogue"];

type Seller = {
  entity_name: string;
  entity_type: string;
  entity_type_custom?: string | null;
  is_registered: boolean;
  grievance: { name: string; email: string; mobile: string };
  care: { email: string; mobile: string };
};
type Item = {
  id: string;
  name: string;
  unit: string;
  category: string | null;
  mrp_paise: number | null;
  in_stock: boolean;
  hidden: boolean;
  photo: string | null;
  blocker: string | null;
  meta_state: "none" | "in_review" | "approved" | "rejected" | "error";
  meta_reason: string | null;
};
type Overview = {
  settings: {
    slug: string;
    approved_at: string | null;
    use_own_pdf: boolean;
    pdf_path: string | null;
    pdf_products: number | null;
    pdf_made_at: string | null;
    pdf_error: string | null;
    dirty_at: string | null;
    wanted: boolean;
    state: "off" | "waiting" | "connected" | "error";
    state_reason: string | null;
    sandbox: boolean;
    seller: Seller | null;
    synced_at: string | null;
  };
  is_owner: boolean;
  own_pdf: boolean;
  maker: { name: string; city: string | null; whatsapp: string | null; legal_name: string | null; email: string | null; phone: string | null };
  products: PublicProduct[];
  items: Item[];
};

const META: Record<Item["meta_state"], { tone: BadgeTone; label: string } | null> = {
  none: null,
  in_review: { tone: "warning", label: "WhatsApp is reviewing" },
  approved: { tone: "success", label: "In WhatsApp" },
  rejected: { tone: "danger", label: "Refused by WhatsApp" },
  error: { tone: "danger", label: "Not sent to WhatsApp" },
};

export function CatalogueClient() {
  const supabase = getSupabaseBrowser();
  useTrackScreen("catalogue");
  const q = useQuery({
    queryKey: KEY,
    queryFn: async () => unwrap(await supabase.rpc("catalogue_overview")) as unknown as Overview,
    // The worker publishes in the background; keep looking while something is on its way.
    refetchInterval: (s) => {
      const d = s.state.data;
      const s0 = d?.settings;
      return s0 && (s0.dirty_at || s0.state === "waiting" || (s0.approved_at && !s0.pdf_path && !s0.pdf_error)) ? 5_000 : 60_000;
    },
  });
  const d = q.data;
  const approve = useRpc(async (yes: boolean) => unwrap(await supabase.rpc("approve_catalogue", { p_yes: yes })), {
    invalidate: [KEY],
    success: (_, yes) => (yes ? "Catalogue approved. It goes live in a few minutes." : "Catalogue withdrawn"),
  });

  return (
    <div className="grid gap-6">
      <PageHeader
        back={
          <Link href="/products" className="inline-flex w-fit items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
            <ArrowLeft className="size-4" aria-hidden /> Products
          </Link>
        }
        title="Catalogue"
        description="Made for you from your product photos and details: inside WhatsApp, as a PDF and as a web page. Only the MRP is shown. Trade prices never appear."
      />
      {q.isLoading ? (
        <LoadingSkeleton variant="detail" />
      ) : q.error || !d ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : d.items.length === 0 ? (
        <EmptyState
          icon={<Package aria-hidden />}
          title="No products yet"
          description="Take a photo of each pack and confirm the details. The catalogue makes itself."
          action={<Button asChild><Link href="/products">Add products</Link></Button>}
        />
      ) : (
        <>
          <Card className={cn("flex flex-wrap items-center justify-between gap-4 p-5", !d.settings.approved_at && "border-accent/30 bg-accent-soft")}>
            <div className="grid max-w-2xl gap-1">
              <p className="font-display font-semibold">
                {d.settings.approved_at ? `Live with ${d.products.length} product${d.products.length === 1 ? "" : "s"}` : "Not live yet"}
              </p>
              <p className="text-sm text-muted-foreground">
                {d.settings.approved_at
                  ? "Changes publish by themselves in a few minutes. A new product appears once you confirm its details."
                  : "Check the products and the preview below, then approve once. After that, changes publish by themselves."}
              </p>
            </div>
            {d.settings.approved_at ? (
              <ConfirmDialog
                trigger={<Button variant="outline">Take it down</Button>}
                title="Take the catalogue down?"
                description="The web page closes, the agent stops sending this PDF and the WhatsApp catalogue is hidden. Your products stay as they are."
                confirmLabel="Take it down"
                variant="danger"
                onConfirm={() => approve.mutateAsync(false)}
              />
            ) : (
              <ConfirmDialog
                trigger={<Button variant="brand" disabled={d.products.length === 0}>Approve the catalogue</Button>}
                title="Approve the catalogue?"
                description={`${d.products.length} product${d.products.length === 1 ? "" : "s"} with the MRP go on a public web page and into the PDF the agent sends. Later changes publish by themselves; you can hide a product or take the catalogue down at any time.`}
                confirmLabel="Approve"
                onConfirm={() => approve.mutateAsync(true)}
              />
            )}
          </Card>

          <Outputs d={d} />

          <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,28rem)]">
            <Products d={d} />
            <Card>
              <CardHeader>
                <CardTitle>What buyers see</CardTitle>
                <CardDescription>{d.maker.name}{d.maker.city ? `, ${d.maker.city}` : ""}</CardDescription>
              </CardHeader>
              <CardContent>
                {d.products.length ? (
                  <CatalogueGrid preview catalogue={{ slug: d.settings.slug, name: d.maker.name, city: d.maker.city, whatsapp: d.maker.whatsapp, products: d.products }} />
                ) : (
                  <p className="text-sm text-muted-foreground">Nothing yet. The list on this page says what each product still needs.</p>
                )}
              </CardContent>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}

function Outputs({ d }: { d: Overview }) {
  const supabase = getSupabaseBrowser();
  const s = d.settings;
  const live = !!s.approved_at;
  const [seller, setSeller] = useState(false);
  const pdfChoice = useRpc(async (own: boolean) => unwrap(await supabase.rpc("set_catalogue_pdf_choice", { p_use_own: own })), { invalidate: [KEY], success: "Saved" });
  const off = useRpc(async () => unwrap(await supabase.rpc("switch_whatsapp_catalogue", { p_on: false })), { invalidate: [KEY], success: "WhatsApp catalogue switched off" });
  const url = typeof window === "undefined" ? "" : `${window.location.origin}/c/${s.slug}`;
  return (
    <div className="grid gap-4 md:grid-cols-3">
      <OutputCard icon={<MessageCircle aria-hidden />} title="Inside WhatsApp" tone={!s.wanted ? "neutral" : s.state === "connected" ? "success" : s.state === "error" ? "danger" : "warning"}
        status={!s.wanted ? "Off" : s.state === "connected" ? (s.sandbox ? "On (test mode)" : "On") : s.state === "error" ? "Needs attention" : "Waiting"}>
        <p>
          {!s.wanted
            ? "Buyers browse your products in the chat and send a cart. The agent answers with a quotation at your trade price."
            : (s.state_reason ?? (s.state === "connected" ? `Checked ${s.synced_at ? timeAgo(s.synced_at) : "just now"}. The agent sends products as cards, and ads show a “View catalogue” button.` : "Connecting…"))}
        </p>
        {d.is_owner ? (
          <div className="flex flex-wrap gap-2">
            {s.wanted ? (
              <>
                <Button size="sm" variant="outline" onClick={() => setSeller(true)}>Business details</Button>
                <Button size="sm" variant="ghost" loading={off.isPending} onClick={() => off.mutate(undefined)}>Switch off</Button>
              </>
            ) : (
              <Button size="sm" disabled={!live} onClick={() => setSeller(true)}>Switch on</Button>
            )}
          </div>
        ) : (
          !s.wanted && <p className="text-xs">Only the owner can switch it on.</p>
        )}
        {!live && !s.wanted && d.is_owner && <p className="text-xs">Approve the catalogue first.</p>}
      </OutputCard>

      <OutputCard icon={<FileText aria-hidden />} title="PDF" tone={s.pdf_error ? "danger" : s.pdf_path ? "success" : "neutral"}
        status={s.pdf_error ? "Not made" : s.pdf_path ? "Ready" : live ? "Being made" : "After approval"}>
        <p>
          {s.pdf_error
            ? `The last version could not be made: ${s.pdf_error}`
            : s.pdf_path
              ? `${s.pdf_products ?? 0} products, made ${s.pdf_made_at ? timeAgo(s.pdf_made_at) : "just now"}.`
              : "Cover, categories, photos, pack sizes, MRP and your WhatsApp number, designed for you."}
        </p>
        {s.pdf_path && <Button size="sm" variant="outline" className="w-fit" onClick={() => openStoredFile(s.pdf_path!, "catalogues")}>Open the PDF</Button>}
        {d.own_pdf && (
          <label className="flex items-center gap-2 text-xs text-foreground">
            <Switch checked={s.use_own_pdf} disabled={pdfChoice.isPending} onCheckedChange={(c) => pdfChoice.mutate(c)} aria-label="Send my own PDF instead" />
            Send the PDF I uploaded instead
          </label>
        )}
      </OutputCard>

      <OutputCard icon={<Globe aria-hidden />} title="Web page" tone={live ? "success" : "neutral"} status={live ? "Live" : "After approval"}>
        <p className="break-all">{url.replace(/^https?:\/\//, "")}</p>
        {live && (
          <div className="flex flex-wrap gap-2">
            <Button asChild size="sm" variant="outline"><a href={`/c/${s.slug}`} target="_blank" rel="noopener noreferrer"><ExternalLink aria-hidden /> Open</a></Button>
            <Button size="sm" variant="ghost" onClick={() => navigator.clipboard.writeText(url).then(() => toast.success("Link copied"), () => toast.error("Could not copy the link"))}>
              <Copy aria-hidden /> Copy link
            </Button>
          </div>
        )}
      </OutputCard>
      <SellerDialog key={String(seller)} open={seller} onClose={() => setSeller(false)} d={d} />
    </div>
  );
}

function OutputCard({ icon, title, tone, status, children }: { icon: React.ReactNode; title: string; tone: BadgeTone; status: string; children: React.ReactNode }) {
  return (
    <Card className="grid content-start gap-3 p-5 text-sm text-muted-foreground">
      <div className="flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-display font-semibold text-foreground [&_svg]:size-4">{icon} {title}</h2>
        <Badge tone={tone}>{status}</Badge>
      </div>
      {children}
    </Card>
  );
}

function Products({ d }: { d: Overview }) {
  const supabase = getSupabaseBrowser();
  const change = useRpc(
    async (v: { id: string; changes: Record<string, boolean> }) => unwrap(await supabase.rpc("set_catalogue_item", { p_product: v.id, p_changes: v.changes })),
    { invalidate: [KEY] },
  );
  const order = useRpc(async (ids: string[]) => unwrap(await supabase.rpc("order_catalogue", { p_products: ids })), { invalidate: [KEY] });
  const busy = change.isPending || order.isPending;
  function move(i: number, by: number) {
    const ids = d.items.map((x) => x.id);
    [ids[i], ids[i + by]] = [ids[i + by], ids[i]];
    order.mutate(ids);
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle>Products</CardTitle>
        <CardDescription>Move, hide or mark out of stock. Categories follow the order of their first product.</CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="grid gap-2">
          {d.items.map((p, i) => {
            const meta = d.settings.wanted && !p.blocker && !p.hidden ? META[p.meta_state] : null;
            return (
              <li key={p.id} className={cn("flex flex-wrap items-center gap-3 rounded-xl border border-border p-3", (p.hidden || p.blocker) && "bg-surface-muted/60")}>
                <PhotoThumb path={p.photo ?? undefined} alt="" />
                <div className="grid min-w-40 flex-1 gap-0.5">
                  <span className="text-sm font-medium">{p.name}</span>
                  <span className="text-xs text-muted-foreground">
                    {[titleCase(p.category), p.unit, p.mrp_paise ? `MRP ${formatINR(p.mrp_paise)}` : null].filter(Boolean).join(" · ")}
                  </span>
                  {p.hidden ? (
                    <span className="text-xs font-medium text-muted-foreground">Hidden</span>
                  ) : p.blocker ? (
                    <span className="text-xs text-warning">{p.blocker}</span>
                  ) : (
                    meta && (
                      <span className="flex flex-wrap items-center gap-2 text-xs">
                        <Badge tone={meta.tone}>{meta.label}</Badge>
                        {p.meta_reason && <span className="text-danger">{p.meta_reason}</span>}
                      </span>
                    )
                  )}
                </div>
                <label className="flex items-center gap-2 text-xs">
                  <Switch checked={p.in_stock} disabled={busy} onCheckedChange={(c) => change.mutate({ id: p.id, changes: { in_stock: c } })} aria-label={`${p.name} in stock`} />
                  In stock
                </label>
                <div className="flex gap-1">
                  <Button size="icon" variant="ghost" className="size-8" disabled={busy || i === 0} aria-label={`Move ${p.name} up`} onClick={() => move(i, -1)}><ArrowUp aria-hidden /></Button>
                  <Button size="icon" variant="ghost" className="size-8" disabled={busy || i === d.items.length - 1} aria-label={`Move ${p.name} down`} onClick={() => move(i, 1)}><ArrowDown aria-hidden /></Button>
                  <Button size="icon" variant="ghost" className="size-8" disabled={busy} aria-label={`${p.hidden ? "Show" : "Hide"} ${p.name}`} onClick={() => change.mutate({ id: p.id, changes: { hidden: !p.hidden } })}>
                    {p.hidden ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}

const ENTITY: [string, string][] = [
  ["SOLE_PROPRIETORSHIP", "Sole proprietorship"],
  ["PARTNERSHIP", "Partnership"],
  ["LIMITED_LIABILITY_PARTNERSHIP", "Limited liability partnership (LLP)"],
  ["PRIVATE_COMPANY", "Private limited company"],
  ["PUBLIC_COMPANY", "Public limited company"],
  ["OTHER", "Something else"],
];

/** The seller details Meta shows to buyers in India. */
function SellerDialog({ open, onClose, d }: { open: boolean; onClose: () => void; d: Overview }) {
  const supabase = getSupabaseBrowser();
  const s = d.settings.seller;
  const [v, setV] = useState({
    entity_name: s?.entity_name ?? d.maker.legal_name ?? d.maker.name,
    entity_type: s?.entity_type ?? "",
    entity_type_custom: s?.entity_type_custom ?? "",
    is_registered: s?.is_registered ?? true,
    "grievance.name": s?.grievance.name ?? "",
    "grievance.email": s?.grievance.email ?? d.maker.email ?? "",
    "grievance.mobile": s?.grievance.mobile ?? "",
    "care.email": s?.care.email ?? d.maker.email ?? "",
    "care.mobile": s?.care.mobile ?? d.maker.phone ?? "",
  });
  const [error, setError] = useState<{ field?: string; message: string } | null>(null);
  const save = useRpc(
    async () => {
      const p_seller: Seller = {
        entity_name: v.entity_name,
        entity_type: v.entity_type,
        entity_type_custom: v.entity_type === "OTHER" ? v.entity_type_custom : null,
        is_registered: v.is_registered,
        grievance: { name: v["grievance.name"], email: v["grievance.email"], mobile: v["grievance.mobile"] },
        care: { email: v["care.email"], mobile: v["care.mobile"] },
      };
      return unwrap(await supabase.rpc("switch_whatsapp_catalogue", { p_on: true, p_seller: p_seller as unknown as Json }));
    },
    { invalidate: [KEY], success: d.settings.wanted ? "Details saved" : "Switched on. Connecting takes a few minutes.", onSuccess: onClose, onError: setError },
  );
  const field = (key: Exclude<keyof typeof v, "is_registered">, label: string, type = "text", hint?: string) => (
    <Field label={label} htmlFor={`seller-${key}`} error={error?.field === key ? error.message : undefined} hint={hint}>
      <Input id={`seller-${key}`} type={type} value={v[key]} onChange={(e) => setV((x) => ({ ...x, [key]: e.target.value }))} aria-invalid={error?.field === key} />
    </Field>
  );
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent title="Business details for WhatsApp" description="Meta asks sellers in India for these before a catalogue can be shown. Buyers may be able to see them.">
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            setError(null);
            save.mutate(undefined);
          }}
        >
          {field("entity_name", "Registered business name")}
          <Field label="Type of business" htmlFor="seller-type" error={error?.field === "entity_type" ? error.message : undefined}>
            <NativeSelect id="seller-type" value={v.entity_type} onChange={(e) => setV((x) => ({ ...x, entity_type: e.target.value }))}>
              <option value="">Choose…</option>
              {ENTITY.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </NativeSelect>
          </Field>
          {v.entity_type === "OTHER" && field("entity_type_custom", "What type is it?")}
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={v.is_registered} onCheckedChange={(c) => setV((x) => ({ ...x, is_registered: c === true }))} /> The business is registered
          </label>
          <fieldset className="grid gap-3 rounded-xl border border-border p-4">
            <legend className="px-1 text-sm font-semibold">Grievance officer</legend>
            {field("grievance.name", "Name")}
            <div className="grid gap-3 sm:grid-cols-2">{field("grievance.email", "Email", "email")}{field("grievance.mobile", "Mobile", "tel")}</div>
          </fieldset>
          <fieldset className="grid gap-3 rounded-xl border border-border p-4">
            <legend className="px-1 text-sm font-semibold">Customer care</legend>
            <div className="grid gap-3 sm:grid-cols-2">{field("care.email", "Email", "email")}{field("care.mobile", "Mobile", "tel")}</div>
          </fieldset>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
            <Button type="submit" loading={save.isPending}>{d.settings.wanted ? "Save" : "Save and switch on"}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
