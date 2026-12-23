"use client";

import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { getSupabaseBrowser } from "@/lib/supabase/client";
import { unwrap } from "@/lib/errors";
import { qk } from "@/lib/query-keys";
import { rupeesToPaise } from "@/lib/format";
import { useRpc } from "@/hooks/use-rpc";
import { useViewer } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { Field, Input, NativeSelect, Textarea } from "@/components/ui/input";
import { photoDraft } from "@/components/manufacturer/product-photos";
import type { Json, Tables, TablesInsert } from "@/lib/database.types";

export const GST_RATES = ["0", "0.25", "3", "5", "12", "18", "28", "40"] as const;

const money = z
  .string()
  .trim()
  .refine((v) => v === "" || (Number.isFinite(Number(v.replace(/[₹,\s]/g, ""))) && Number(v.replace(/[₹,\s]/g, "")) >= 0), "Enter an amount in rupees");

export const productSchema = z.object({
  name: z.string().trim().min(2, "Name is required"),
  sku: z.string().trim().min(1, "SKU is required").max(40, "Keep the SKU under 40 characters"),
  brand: z.string().trim(),
  packSize: z.string().trim(),
  category: z.string().trim(),
  description: z.string().trim(),
  unit: z.string().trim().min(1, "Unit is required, for example jar or carton"),
  mrp: money,
  distributor: money.refine((v) => v !== "", "Distributor price is required"),
  cost: money,
  moq: z.string().trim().regex(/^[1-9][0-9]*$/, "MOQ must be a whole number of at least 1"),
  hsn: z.string().trim().regex(/^$|^[0-9]{4,8}$/, "HSN is 4 to 8 digits"),
  gst: z.enum(GST_RATES),
  certifications: z.string().trim(),
  status: z.enum(["draft", "active", "archived"]),
});

export type ProductFormValues = z.infer<typeof productSchema>;

const toRupees = (p: number | null | undefined) => (p === null || p === undefined ? "" : String(p / 100));

export function productToForm(p?: Tables<"products"> | null): ProductFormValues {
  // A draft from a photo shows only what was read; the trade price and minimum
  // order can't be read from a pack, so they start empty and must be typed.
  const draft = photoDraft(p);
  const specs = (p?.specs ?? {}) as Record<string, unknown>;
  const spec = (k: string) => (typeof specs[k] === "string" ? (specs[k] as string) : "");
  return {
    name: draft && p?.name === "New product" ? "" : (p?.name ?? ""),
    sku: p?.sku ?? "",
    brand: spec("brand"),
    packSize: spec("pack_size"),
    category: p?.category ?? "",
    description: p?.description ?? "",
    unit: draft ? "" : (p?.unit ?? "unit"),
    mrp: toRupees(p?.mrp_paise),
    distributor: toRupees(p?.distributor_price_paise),
    cost: toRupees(p?.cost_paise),
    moq: draft ? "" : String(p?.moq ?? 1),
    hsn: p?.hsn_code ?? "",
    gst: (GST_RATES.find((g) => Number(g) === Number(p?.gst_rate ?? 18)) ?? "18") as ProductFormValues["gst"],
    certifications: (p?.certifications ?? []).join(", "),
    status: draft ? "active" : (p?.status as ProductFormValues["status"]) ?? "active",
  };
}

function withSpecs(current: unknown, next: Record<string, string>): Record<string, Json> {
  const out = { ...((current ?? {}) as Record<string, Json>) };
  for (const [k, v] of Object.entries(next)) {
    if (v) out[k] = v;
    else delete out[k];
  }
  return out;
}

/** Create or edit a product; prices are typed in rupees and stored as paise. */
export function ProductForm({ product, onDone }: { product?: Tables<"products"> | null; onDone: () => void }) {
  const supabase = getSupabaseBrowser();
  const viewer = useViewer();
  const form = useForm<ProductFormValues>({ resolver: zodResolver(productSchema), defaultValues: productToForm(product) });
  const { register, handleSubmit, formState, setError, setValue } = form;
  const [unit, mrp] = useWatch({ control: form.control, name: ["unit", "mrp"] });
  const e = formState.errors;
  const draft = photoDraft(product);
  const check = (key: string) => (draft?.unsure?.includes(key) ? "Not sure about this one. Please check it against the pack." : undefined);

  // A pack shows the MRP of one piece; here MRP is for the unit of sale. When
  // that is a carton of 40, offer the carton's MRP instead of letting it slip.
  const pieces = Number(unit?.match(/\bof\s+(\d{1,4})\b/i)?.[1] ?? 1);
  const typed = Number((mrp ?? "").replace(/[₹,\s]/g, "")) || 0;
  const packMrp = draft?.pack_mrp_paise ? draft.pack_mrp_paise / 100 : typed;
  const cartonMrp = draft && pieces > 1 && typed > 0 && typed === packMrp ? Math.round(packMrp * pieces * 100) / 100 : null;

  function submit(v: ProductFormValues) {
    const num = (s: string) => Number(s.replace(/[₹,\s]/g, ""));
    if (draft && v.mrp && num(v.distributor) > num(v.mrp)) {
      return setError("mrp", { message: `This is less than your trade price. Enter the MRP for one ${v.unit}, not one piece.` });
    }
    save.mutate(v);
  }

  const save = useRpc(
    async (v: ProductFormValues) => {
      const paise = (s: string) => (s === "" ? null : rupeesToPaise(s));
      const row: TablesInsert<"products"> = {
        manufacturer_id: viewer.manufacturerId!,
        name: v.name,
        sku: v.sku.toUpperCase(),
        category: v.category || null,
        description: v.description || null,
        unit: v.unit,
        mrp_paise: paise(v.mrp),
        distributor_price_paise: paise(v.distributor),
        cost_paise: paise(v.cost),
        moq: Number(v.moq),
        hsn_code: v.hsn || null,
        gst_rate: Number(v.gst),
        certifications: v.certifications ? v.certifications.split(",").map((c) => c.trim()).filter(Boolean) : [],
        status: v.status,
        // Other specs, such as those from a catalogue, are kept.
        specs: withSpecs(product?.specs, { brand: v.brand, pack_size: v.packSize }),
        ...(draft ? { photo_read: { ...draft, state: "confirmed" } } : {}),
      };
      if (product) return unwrap(await supabase.from("products").update(row).eq("id", product.id).select("id").single());
      return unwrap(await supabase.from("products").insert(row).select("id").single());
    },
    {
      invalidate: [qk.products()],
      success: draft ? "Product confirmed. It is ready to sell and advertise." : product ? "Product saved" : "Product added. Set its price tiers in Commercial rules.",
      onSuccess: onDone,
      onError: (err) => {
        if (err.code === "23505") setError("sku", { message: "Another product already uses this SKU" });
      },
    },
  );

  return (
    <form className="grid gap-4" onSubmit={handleSubmit(submit)} noValidate>
      {draft && (
        <div className="grid gap-1 rounded-xl bg-accent-soft/60 p-3 text-sm">
          <p>
            {draft.state === "read"
              ? "Read from your photo. Check each detail, then add your trade price and minimum order."
              : draft.state === "empty"
                ? "Fill in the details from the pack. Reading them from the photo starts once Claude is connected."
                : "The pack could not be read, so please fill in the details."}
          </p>
          {draft.retake && <p className="text-warning">{draft.retake}</p>}
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Product name" htmlFor="pf-name" error={e.name?.message} hint={check("name")} className="sm:col-span-2">
          <Input id="pf-name" {...register("name")} aria-invalid={!!e.name} />
        </Field>
        <Field label="SKU" htmlFor="pf-sku" error={e.sku?.message}>
          <Input id="pf-sku" {...register("sku")} aria-invalid={!!e.sku} className="uppercase" />
        </Field>
        <Field label="Brand" htmlFor="pf-brand" hint={check("brand")}>
          <Input id="pf-brand" {...register("brand")} />
        </Field>
        <Field label="Pack size" htmlFor="pf-pack" hint={check("pack_size")}>
          <Input id="pf-pack" {...register("packSize")} placeholder="100 g" />
        </Field>
        <Field label="Category" htmlFor="pf-cat" hint={check("category")}>
          <Input id="pf-cat" {...register("category")} placeholder="edible oils" />
        </Field>
        <Field label="Description" htmlFor="pf-desc" className="sm:col-span-2">
          <Textarea id="pf-desc" rows={2} {...register("description")} />
        </Field>
        <Field label="Unit of sale" htmlFor="pf-unit" error={e.unit?.message}>
          <Input id="pf-unit" {...register("unit")} aria-invalid={!!e.unit} placeholder="jar, carton of 60" />
        </Field>
        <Field label="MOQ (units)" htmlFor="pf-moq" error={e.moq?.message}>
          <Input id="pf-moq" inputMode="numeric" {...register("moq")} aria-invalid={!!e.moq} />
        </Field>
        <Field
          label="MRP (₹)"
          htmlFor="pf-mrp"
          error={e.mrp?.message}
          hint={draft?.state === "read" && product?.mrp_paise == null ? "Not clearly readable on the pack. Please type it." : undefined}
        >
          <Input id="pf-mrp" inputMode="decimal" {...register("mrp")} aria-invalid={!!e.mrp} />
          {cartonMrp !== null && (
            <button
              type="button"
              className="text-left text-xs font-medium text-accent hover:underline"
              onClick={() => setValue("mrp", String(cartonMrp), { shouldValidate: true })}
            >
              That is one piece. Use ₹{cartonMrp.toLocaleString("en-IN")} for the {unit.trim()}?
            </button>
          )}
        </Field>
        <Field label="Distributor price (₹)" htmlFor="pf-dp" error={e.distributor?.message} hint="List price to trade, before GST">
          <Input id="pf-dp" inputMode="decimal" {...register("distributor")} aria-invalid={!!e.distributor} />
        </Field>
        <Field label="Cost (₹, private)" htmlFor="pf-cost" error={e.cost?.message} hint="Used only to show margin on approvals">
          <Input id="pf-cost" inputMode="decimal" {...register("cost")} aria-invalid={!!e.cost} />
        </Field>
        <Field label="HSN code" htmlFor="pf-hsn" error={e.hsn?.message}>
          <Input id="pf-hsn" inputMode="numeric" {...register("hsn")} aria-invalid={!!e.hsn} />
        </Field>
        <Field label="GST rate" htmlFor="pf-gst">
          <NativeSelect id="pf-gst" {...register("gst")}>
            {GST_RATES.map((g) => <option key={g} value={g}>{g}%</option>)}
          </NativeSelect>
        </Field>
        {!draft && (
          <Field label="Status" htmlFor="pf-status">
            <NativeSelect id="pf-status" {...register("status")}>
              <option value="active">Active (AI may sell it)</option>
              <option value="draft">Draft</option>
              <option value="archived">Archived</option>
            </NativeSelect>
          </Field>
        )}
        <Field label="Certifications" htmlFor="pf-cert" hint="Comma separated, e.g. FSSAI, AGMARK" className="sm:col-span-2">
          <Input id="pf-cert" {...register("certifications")} />
        </Field>
      </div>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onDone}>Cancel</Button>
        <Button type="submit" loading={save.isPending}>{draft ? "Confirm product" : product ? "Save product" : "Add product"}</Button>
      </div>
    </form>
  );
}
