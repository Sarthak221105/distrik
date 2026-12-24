import Link from "next/link";
import { MessageCircle } from "lucide-react";
import { formatINR } from "@/lib/format";
import { askLink, byCategory, cataloguePhoto, packLine, type PublicCatalogue, type PublicProduct } from "@/lib/catalogue";
import { cn } from "@/lib/utils";

/** The product grid buyers see: on the public page, and as the preview before it goes live. */
export function CatalogueGrid({ catalogue, preview = false }: { catalogue: PublicCatalogue; preview?: boolean }) {
  return (
    <div className="grid gap-8">
      {byCategory(catalogue.products).map((g) => (
        <section key={g.category} className="grid gap-3" aria-label={g.category}>
          <h2 className="font-display text-lg font-semibold tracking-tight">{g.category}</h2>
          <ul className={cn("grid grid-cols-2 gap-3", !preview && "sm:grid-cols-3 sm:gap-4 lg:grid-cols-4")}>
            {g.products.map((p) => (
              <li key={p.id} className="flex min-w-0 flex-col overflow-hidden rounded-2xl border border-border bg-surface shadow-warm">
                {preview ? (
                  <ProductSummary p={p} />
                ) : (
                  <Link href={`/c/${catalogue.slug}/${p.id}`} className="flex flex-1 flex-col focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
                    <ProductSummary p={p} />
                  </Link>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function ProductSummary({ p }: { p: PublicProduct }) {
  return (
    <>
      {/* eslint-disable-next-line @next/next/no-img-element -- public storage file, already sized */}
      <img src={cataloguePhoto(p.photo)} alt={p.name} loading="lazy" className="aspect-square w-full bg-white object-contain p-2" />
      <span className="grid flex-1 content-start gap-0.5 border-t border-border p-3">
        <span className="line-clamp-2 text-sm font-medium">{p.name}</span>
        <span className="text-xs text-muted-foreground">{packLine(p)}</span>
        <span className="mt-1 text-sm font-semibold tabular">
          MRP {formatINR(p.mrp_paise)}
          {!p.in_stock && <span className="ml-2 text-xs font-medium text-danger">Out of stock</span>}
        </span>
      </span>
    </>
  );
}

export function AskOnWhatsApp({ whatsapp, product }: { whatsapp: string | null; product?: string }) {
  const href = askLink(whatsapp, product);
  if (!href) return null;
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex h-12 items-center justify-center gap-2 rounded-xl bg-success px-6 text-base font-semibold text-white hover:bg-success/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      <MessageCircle className="size-5" aria-hidden /> Ask on WhatsApp
    </a>
  );
}
