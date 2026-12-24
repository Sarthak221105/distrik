# Going live on Meta and Claude

Everything is built and waits for keys. Adding them needs **no code change and no deploy**, and **the order doesn't matter**: whatever is still missing shows as "Not connected" on **System → Meta setup**, and work waits until it is there.

Until the go-live test passes for a manufacturer, its live path is **not yet tested with a real account**. Our tests use made-up answers shaped like Meta's documentation.

## Before you start: how to enter a secret safely
- Easiest: **Supabase dashboard → Edge Functions → Secrets**. Add the name and value and save.
- With the CLI, **run it from an empty folder, never from inside this repo**. Inside the repo, `supabase secrets set` also pushes every secret listed in `supabase/config.toml` and overwrites the ones already live.

```powershell
supabase secrets set --project-ref YOUR_PROJECT_REF NAME=value
```

- Check that the number of secrets it reports matches what you set.
- Leave a secret out if you don't have it yet. Text such as `PASTE_HERE` counts as not set.

## 1. Secrets (once for the whole platform)

| Secret | Where to find it | Needed for |
|---|---|---|
| `META_ADS_PROVIDER` | Set it to `meta` | Live ads. On a hosted project this is also the default |
| `META_SYSTEM_USER_TOKEN` | Meta Business Settings → Users → System users → your system user → Generate token | Ads, spend, conversions |
| `WHATSAPP_PROVIDER` | Set it to `meta_cloud` | Live messages |
| `WHATSAPP_ACCESS_TOKEN` | A system user token with WhatsApp messaging permission; it can be the same token | Sending messages |
| `WHATSAPP_APP_SECRET` | Meta for Developers → your app → App settings → Basic | Proving incoming messages are from Meta |
| `WHATSAPP_VERIFY_TOKEN` | Make one up; enter the same text in the app's webhook settings | Webhook setup |
| `BRIA_API_TOKEN` | Bria Platform → Organization management → API keys | Photographic ad backgrounds and better cut-outs. Plain layouts are used without it |
| `ANTHROPIC_API_KEY` | Claude Console → API keys | Ad picks, copy, WhatsApp replies. Rules are used without it |

`META_CAPI_TEST_EVENT_CODE` is optional. The go-live test uses it when you don't type a code on the page. Real conversions never carry it.

### Permissions for the Meta token
- **Ads:** `ads_management`, `pages_manage_ads`, `pages_read_engagement`, `pages_show_list`
- **Conversions:** `whatsapp_business_management`, `whatsapp_business_manage_events`
- **Messages, if you use one token for everything:** `whatsapp_business_messaging`
- **WhatsApp catalogue:** `catalog_management` and `business_management` on `META_SYSTEM_USER_TOKEN`; `whatsapp_business_management` on `WHATSAPP_ACCESS_TOKEN`
- Meta says reading a Page with a business system user may also need `business_management`.

The conversion permissions need Meta's app review (its higher access level). Ask for them early.

## 2. Ids (for each manufacturer)
Enter these with **Edit** on System → Meta setup. They are not secret.

| Id | Where to find it |
|---|---|
| Facebook Page id | Page → About → Page transparency, or Business Settings → Pages |
| Ad account id | Business Settings → Ad accounts, in the form `act_1234567890`. Currency INR, time zone Asia/Kolkata; neither can be changed later |
| WhatsApp Business Account id | Business Settings → WhatsApp accounts |
| Dataset id | Events Manager → the dataset linked to the WhatsApp account |
| Meta business id | Business Settings → Business info. Digits only. The business that will own the WhatsApp catalogue |

Also:
- Give the system user access to the Page, ad account and WhatsApp account in Business Settings.
- Connect the WhatsApp number under **System → Tenants**.
- **Link that same number to the Page** in the Page's settings. The check compares the two.
- Fund the manufacturer's ad wallet.
- Add a product photo, or an image for each ad.

## 3. Check it
1. Open **System → Meta setup** and choose **Test connections**. Each service shows Connected, Not connected or Needs fixing, with the reason.
2. Choose **Send a test message** on the Claude card. It makes one small paid call and shows which model answered.
3. For one manufacturer, open **Go-live test**. Copy the code from Events Manager → your dataset → Test events, then run it. It:
   - checks the token, ad account, currency, time zone, Page and WhatsApp link;
   - creates a campaign, ad set, creative and ad, **all paused, with a start date a month away**, and deletes them;
   - sends one test conversion.

   If the delete step fails, it names the campaign to delete by hand in Ads Manager.

## 4. What happens by itself, and what doesn't
- **Conversion events** that waited are sent once the check passes, if they are less than 7 days old. Meta refuses older ones, so they expire.
- **Pauses and edits** to ads already on Meta that failed during an outage are sent again.
- **Waiting ads never launch by themselves.** They are listed under Waiting ads. Dates, prices, wallet and template are checked again, and you confirm each one.
- New secrets are noticed within 15 minutes while something is waiting, or at once with Test connections.

## 5. First live campaign
1. One manufacturer, one ad, a small daily budget.
2. After a day, compare the wallet charge with Ads Manager's spend, and the account spend limit with the wallet.
3. Tap the ad on your own phone, send the message, and check the lead arrives and a `LeadSubmitted` event shows in Events Manager.

## 6. Later: ads that look for buyers
Off until you switch it on under **System → Integrations → Signal to Meta**.
1. Let WhatsApp orders build up. The minimum, 10 in 30 days, is our assumption; Meta's documentation gives no number.
2. Choose **Ask Meta** for the manufacturer. It makes an empty paused campaign, asks Meta to validate the ad set, and deletes the campaign. It creates no ad and spends nothing.
3. When everything is in place, the manufacturer sees a suggestion on their Ads page and decides.

## 7. Images, carousels and video
Works without any secret. Ads are made as plain layouts from the product's own photo.
- **Image service:** Bria, for better cut-outs and photographic backgrounds. Get a key from Bria Platform → Organization management → API keys and set it as `BRIA_API_TOKEN`. Leave `CREATIVE_PROVIDER` unset; set it to `none` to switch the service off. Not yet tested with a real account: check the first few images by eye. What is sent and what to settle with Bria first: [image-service.md](image-service.md).
- **Limits:** Integrations, Images and video. 60 a month per manufacturer and ₹500 a day for the platform to start with. Both numbers are our assumption.
- **When deploying `creative-worker`:** its renderer, text shaper and fonts are listed under `static_files` in `config.toml`. We have not tested that they are uploaded to the hosted project. After deploying, add one product photo and check that a clean version appears.
- **CPU limit:** one image takes 0.5 to 1.4 seconds on a developer's computer, and the local runtime warned about CPU time. Hosted functions stop at a CPU limit, so watch the first few. A job that is cut off is tried again, then shown as failed.
- **Video needs Chrome or Edge.** Other browsers may not offer the video format; the page says so.

## 8. WhatsApp catalogue
1. The manufacturer approves the catalogue under **Products → Your catalogue**. The PDF and web page work from then on, without Meta.
2. The admin adds the **Meta business id**. The owner chooses **Switch on** and enters the business details Meta asks sellers in India for.
3. Distrik then makes the catalogue, connects it to the WhatsApp account, sends the details and products, and shows it to buyers. Meta setup shows the state and how many products Meta accepted.
4. Check on your own phone: open the business profile, send a cart, and compare the quotation with your trade prices.
- If the WhatsApp account already has another catalogue connected, nothing is changed. Disconnect it in WhatsApp Manager first.
- Set `APP_URL` to the live site: each product's link in the catalogue uses it.
- **When deploying `catalogue-worker`:** it uses the same `static_files` as `creative-worker`.

## 9. Autopilot
1. Leave it off until a few campaigns have run for two weeks on real money and their figures match Meta's.
2. Deploy `ads-autopilot` together with `meta-ads-manage` and `meta-insights-sync`: they work as one.
3. **Ads → Autopilot → Open to companies** in the system console. Nothing changes until an owner saves a plan and switches it on.
4. For the first company, leave every "may do without asking" box unticked for two weeks. It then only suggests, and you can compare its suggestions with your own judgement.
5. It runs once a day after the nightly spend sync (2:30 am in India). The Ads page shows what it did; the console shows changes, undone changes and why it stopped.

## 10. Follow-ups and the short form
1. In the Meta app, subscribe the WhatsApp webhook to **user_preferences** next to **messages**. Without it, a buyer who stops marketing messages inside WhatsApp is noticed only when Meta refuses the next one.
2. Each company has two new templates in English and Hindi, **ad_reminder** and **ad_last_message**. They are drafts: submit them to Meta for that company's number and mark them approved under **Templates**. Until then the plan ends after the second follow-up.
3. Deploy `ai-reply`, `outbound-sender`, `whatsapp-webhook`, `simulate-inbound` and `catalogue-worker` together.
4. The owner starts the form test under **Ads → After the tap → Short form**. Distrik makes the form on the company's WhatsApp account; if Meta refuses, the page shows the reason and the agent asks in the chat.
5. Before the test, tap an ad on your own phone, fill in the form, and check the answers appear on the lead. Then say STOP and check that nothing more is planned.

## Not confirmed in Meta's documentation (checked 24 December 2026, Graph v27.0)
The go-live test settles the first three; the first real ad settles the rest:
- Whether a system user token may list its own permissions. If not, the page says so and the go-live test proves them instead.
- Whether test event codes work for WhatsApp conversions. Meta documents them for the Conversions API in general.
- Whether Meta accepts the made-up click id in the test conversion. If it refuses, tap a real ad and check the event there.
- Whether tapping a question sends that question's text. We decide opt-in only from the message that arrives, so a surprise here means fewer opt-ins, never a wrong one.
- The limits on how many questions an ad may have and how long they may be. We allow three, up to 80 characters each.
- Meta's smallest ad image. We ask for at least 800 × 800.
- Carousel in a Click to WhatsApp ad. The guide says it is supported but shows no example. The go-live test tries one, and a refusal does not fail the test.
- Video in a Click to WhatsApp ad, and the field that says a video is processed. If Meta refuses a video or carousel, it is left out, the reason is shown on the campaign, and the images still run.
- Safe margins for stories and reels. We keep text 270 px from the top and 380 px from the bottom of a tall image.
- How to declare an AI background. Meta says it finds AI images itself and adds "AI info". No field to declare it was found, so those images carry the standard IPTC tag inside the file.
- The "View catalogue" button next to a filled-in message in an ad. The fields are documented; an example with both is not. A refusal launches the ad without the button.
- Whether India needs more product fields, such as origin or importer. If a product is refused, Meta's reason is shown next to it.
- When exactly WhatsApp demands the Indian seller details. We always send them first.
- The WhatsApp form follows Meta's documented format, but no real account has accepted it yet.
- Buyers who hide their phone number behind a WhatsApp username: a "stop marketing" from them can't be matched to a lead. Their STOP in the chat still works.
- What a budget change does to Meta's learning phase, and any daily limit on budget changes for a campaign. The documented limits are four changes an hour and one edit every 30 seconds. We change a budget at most once in three days, by a fifth at most.
- The exact ad set for ads that look for buyers. Meta's Click to WhatsApp guide allows the sales objective, another page leaves WhatsApp off it, and none shows the full request. Ask Meta settles it per account.
