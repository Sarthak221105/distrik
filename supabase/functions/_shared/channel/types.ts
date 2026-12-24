// One channel interface (PRD 8). Business logic never branches on channel or
// provider: it calls send / parseInbound / parseStatus / verifySignature.

export type ChannelName = "whatsapp" | "sms" | "email" | "voice";

export interface OutboundMessage {
  messageId: string;
  channel: ChannelName;
  /** E.164, e.g. +919827010001 */
  to: string;
  /** Provider sender id (WhatsApp phone_number_id). */
  from: string | null;
  body: string | null;
  template?: { name: string; language: string; params: string[] } | null;
  media?: { type: "document" | "image" | "audio" | "video"; url: string; filename?: string | null } | null;
  /** Product cards from the connected WhatsApp catalogue. */
  products?: { catalogueId: string; items: { id: string; section: string | null }[] } | null;
  /** The short form about the buyer's shop, a WhatsApp Flow. The token comes back with the answers. */
  form?: { flowId: string; button: string; token: string } | null;
}

export interface SendResult {
  providerMessageId: string;
  /** True for providers that never touch a network (sandbox). */
  simulated?: boolean;
}

export interface InboundMedia {
  id: string;
  type: "document" | "image" | "audio" | "video";
  mime: string | null;
  filename: string | null;
}

/** Click to WhatsApp ad (or boosted post) the buyer tapped before writing. */
export interface InboundReferral {
  source_id: string | null;
  source_type: string | null;
  source_url: string | null;
  headline: string | null;
  body: string | null;
  media_type: string | null;
  ctwa_clid: string | null;
}

/** What a buyer did in the WhatsApp catalogue or in our form. The prices WhatsApp puts in a cart are never read. */
export type InboundExtra =
  | { kind: "order"; items: { id: string; qty: number }[] }
  | { kind: "form"; token: string; fields: Record<string, string> }
  | { kind: "about_product"; id: string };

export interface InboundMessage {
  phoneNumberId: string;
  from: string;
  providerMessageId: string;
  body: string | null;
  sentAt: string;
  profileName: string | null;
  media: InboundMedia | null;
  type: string;
  referral?: InboundReferral | null;
  extra?: InboundExtra | null;
}

export interface StatusUpdate {
  providerMessageId: string;
  status: string;
  at: string;
  error: string | null;
  /** Meta counted this message inside the free window an ad opens. */
  free?: boolean;
}

/** A buyer turned marketing messages from this business off (or on again) inside WhatsApp. */
export interface MarketingPreference {
  phoneNumberId: string;
  from: string;
  stop: boolean;
  at: string;
}

export interface DownloadedMedia {
  bytes: Uint8Array;
  mime: string | null;
}

export interface ChannelAdapter {
  readonly channel: ChannelName;
  readonly provider: string;
  send(message: OutboundMessage): Promise<SendResult>;
  parseInbound(payload: unknown): InboundMessage[];
  parseStatus(payload: unknown): StatusUpdate[];
  parsePreferences(payload: unknown): MarketingPreference[];
  verifySignature(rawBody: string, headers: Headers): Promise<boolean>;
  downloadMedia(mediaId: string): Promise<DownloadedMedia | null>;
}

/** Thrown by adapters. retryable=false means retrying cannot help (bad number, disabled channel). */
export class ChannelError extends Error {
  constructor(public code: string, message: string, public retryable = true, public status: number | null = null) {
    super(message);
    this.name = "ChannelError";
  }
}
