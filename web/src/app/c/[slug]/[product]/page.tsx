import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { AskOnWhatsApp } from "@/components/domain/public-catalogue";
import { cataloguePhoto, packLine } from "@/lib/catalogue";
import { formatINR } from "@/lib/format";
import { loadCatalogue } from "../load";

export const dynamic = "force-dynamic";
type Props = { params: Promise<{ slug: string; product: string }> };

async function load(params: Props["params"]) {
  const { slug, product } = await params;
  const catalogue = await loadCatalogue(slug);
  const p = catalogue?.products.find((x) => x.id === product);
  return catalogue && p ? { catalogue, p } : null;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const found = await load(params);
  if (!found) return { title: "Product not found", robots: { index: false } };
  const { catalogue, p } = found;
  const description = p.description ?? `${packLine(p)}. MRP ${formatINR(p.mrp_paise)}. From ${catalogue.name}.`;
  return { title: { absolute: `${p.name} · ${catalogue.name}` }, description, openGraph: { title: p.name, description, images: [cataloguePhoto(p.photo)] } };
}

export default async function ProductPage({ params }: Props) {
  const found = await load(params);
  if (!found) notFound();
  const { catalogue, p } = found;
  const facts: [string, string | null][] = [
    ["Brand", p.brand],
    ["Pack size", p.pack_size],
    ["Sold as", p.unit],
    ["Minimum order", p.moq ? `${p.moq} × ${p.unit}` : null],
    ["Availability", p.in_stock ? "In stock" : "Out of stock"],
  ];
  return (
    <main className="mx-auto grid w-full max-w-4xl gap-6 px-4 py-6 sm:py-10">
      <Link href={`/c/${catalogue.slug}`} className="inline-flex w-fit items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" aria-hidden /> All products from {catalogue.name}
      </Link>
      <div className="grid gap-6 md:grid-cols-2 md:gap-10">
        {/* eslint-disable-next-line @next/next/no-img-element -- public storage file, already sized */}
        <img src={cataloguePhoto(p.photo)} alt={p.name} className="aspect-square w-full rounded-2xl border border-border bg-white object-contain p-4" />
        <div className="grid content-start gap-4">
          <h1 className="font-display text-2xl font-semibold tracking-tight sm:text-3xl">{p.name}</h1>
          <p className="text-xl font-semibold tabular">
            MRP {formatINR(p.mrp_paise)} <span className="text-sm font-normal text-muted-foreground">per {p.unit}</span>
          </p>
          {p.description && <p className="whitespace-pre-line text-[15px] leading-6">{p.description}</p>}
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-2 text-sm">
            {facts.map(([k, v]) => v && (
              <div key={k} className="contents">
                <dt className="text-muted-foreground">{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
          <AskOnWhatsApp whatsapp={catalogue.whatsapp} product={p.name} />
          <p className="text-xs text-muted-foreground">The price shown is the MRP. Ask on WhatsApp for trade rates.</p>
        </div>
      </div>
    </main>
  );
}
