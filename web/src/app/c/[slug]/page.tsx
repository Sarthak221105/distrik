import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AskOnWhatsApp, CatalogueGrid } from "@/components/domain/public-catalogue";
import { cataloguePhoto } from "@/lib/catalogue";
import { loadCatalogue } from "./load";

export const dynamic = "force-dynamic";
type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const c = await loadCatalogue((await params).slug);
  if (!c) return { title: "Catalogue not found", robots: { index: false } };
  const description = `Products from ${c.name}${c.city ? `, ${c.city}` : ""}. Ask for details on WhatsApp.`;
  return {
    title: { absolute: `${c.name} · Products` },
    description,
    openGraph: { title: c.name, description, images: c.products[0] ? [cataloguePhoto(c.products[0].photo)] : [] },
  };
}

export default async function CataloguePage({ params }: Props) {
  const c = await loadCatalogue((await params).slug);
  if (!c) notFound();
  return (
    <main className="mx-auto grid w-full max-w-5xl gap-8 px-4 py-8 sm:py-12">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="grid gap-1">
          <h1 className="font-display text-3xl font-semibold tracking-tight">{c.name}</h1>
          {c.city && <p className="text-muted-foreground">{c.city}</p>}
        </div>
        <AskOnWhatsApp whatsapp={c.whatsapp} />
      </header>
      {c.products.length ? <CatalogueGrid catalogue={c} /> : <p className="text-muted-foreground">No products to show right now. Please ask on WhatsApp.</p>}
      <footer className="border-t border-border pt-4 text-xs text-muted-foreground">Prices shown are MRP. Ask on WhatsApp for trade rates.</footer>
    </main>
  );
}
