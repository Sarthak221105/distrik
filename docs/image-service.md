# Choosing the image service

**Status: Bria is chosen and built, and not yet tested with a real account.** Set `BRIA_API_TOKEN` to switch it on; no deploy is needed. Prices, terms and docs were read on 24 December 2026. No images were run through any service, so quality is not yet proven.

The service is asked for two things only: a cut-out mask of the pack, and an empty background. It never draws the pack or the words, so label accuracy and Hindi text do not depend on it. Without a key, ads use plain layouts, which are free, and photos taken on a plain background are cut out by our own code.

| | Bria | Photoroom | fal.ai |
|---|---|---|---|
| One cut-out | $0.018 | $0.02 | $0.018 |
| One background, about 1 megapixel | $0.032 | $0.10 | $0.012 to $0.03 |
| **One cut-out and four backgrounds** | **about $0.15** | about $0.42 | $0.07 to $0.14 |
| Commercial use of the output | Yes, output is assigned to you | Yes for paid users, per a help article | Yes |
| Use inside a product for your own customers | Allowed in the terms | Licence says "own internal business purposes"; needs written confirmation | Not restricted in what we read |
| Trains on your images | No, by warranty | Their pages conflict | Not stated clearly |
| Keeps your images | Inputs only while processing; results 3 days | Sync images discarded after the response | Payloads 90 days; files 7 days or longer, configurable |
| 4:5 and 9:16 sizes | Yes | No 4:5 preset | Custom sizes |

**Recommendation: Bria.** It has the clearest rights for a platform like this, does not train on the images, keeps them for the shortest time and makes all three ad sizes.

**Main risk:** cut-outs of shiny pouches and clear bottles. The only tests found were made by the vendors and contradict each other.

**How it is used:**
- Only the product photo and one of four fixed scene descriptions are sent. No names, prices, headlines or buyer details.
- The cut-out is used as a mask; Bria's colours are thrown away, so it cannot change a label.
- If Bria refuses or its output fails our checks, a plain layout is made instead. If it is down, the job is tried again up to four times first.
- Every paid call counts towards the daily cap, also when it fails afterwards. Costs are counted at ₹1.80 a cut-out and ₹3.20 a background: list price at ₹100 a dollar, a little high on purpose.
- Photos that could only be framed are tried once more with Bria, and never paid for twice.
- Bria forbids removing its marks of origin. The finished ad is a new file, so its C2PA record is not carried over. We keep Bria's untouched background next to the ad and add the standard AI tag to the ad. **Ask Bria whether that is enough.**
- Bria's content rules must be passed on to manufacturers. **Add them to your terms before going live.**

**Before relying on it:**
1. Run 30 to 50 real packs through Bria and Photoroom and compare by eye.
2. Check that the kirana and diya scenes look Indian.
3. Ask Bria in writing which indemnity applies to pay-as-you-go. The pricing page advertises one; the terms we read limit it.

**Video:** no service is needed. Videos move across an approved image in the browser, so the pack is never redrawn and they cost nothing.

Sources: [Bria pricing](https://bria.ai/pricing), [Bria terms](https://bria.ai/legal-lobby/business-terms), [Bria retention](https://docs.bria.ai/getting-started/asset-retention.md), [Photoroom pricing](https://www.photoroom.com/api/pricing), [Photoroom terms](https://www.photoroom.com/legal/terms-and-conditions), [fal terms](https://fal.ai/legal/terms-of-service), [fal retention](https://fal.ai/docs/documentation/model-apis/media-expiration), [FLUX.2 on fal](https://fal.ai/models/fal-ai/flux-2/llms.txt).
