export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  public: {
    Tables: {
      ad_arrivals: {
        Row: {
          arrived_at: string
          campaign_id: string | null
          conversation_id: string
          created_at: string
          first_reply_at: string | null
          followups_off: string | null
          form_arm: string | null
          form_filled_at: string | null
          form_sent_at: string | null
          free_confirmed_at: string | null
          free_until: string | null
          id: string
          manufacturer_id: string
          message_id: string
          prospect_id: string
          slow_alert_at: string | null
        }
        Insert: {
          arrived_at: string
          campaign_id?: string | null
          conversation_id: string
          created_at?: string
          first_reply_at?: string | null
          followups_off?: string | null
          form_arm?: string | null
          form_filled_at?: string | null
          form_sent_at?: string | null
          free_confirmed_at?: string | null
          free_until?: string | null
          id?: string
          manufacturer_id: string
          message_id: string
          prospect_id: string
          slow_alert_at?: string | null
        }
        Update: {
          arrived_at?: string
          campaign_id?: string | null
          conversation_id?: string
          created_at?: string
          first_reply_at?: string | null
          followups_off?: string | null
          form_arm?: string | null
          form_filled_at?: string | null
          form_sent_at?: string | null
          free_confirmed_at?: string | null
          free_until?: string | null
          id?: string
          manufacturer_id?: string
          message_id?: string
          prospect_id?: string
          slow_alert_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "ad_arrivals_campaign_id_fkey"
            columns: ["campaign_id"]
            isOneToOne: false
            referencedRelation: "campaigns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ad_arrivals_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ad_arrivals_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ad_arrivals_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
          {
            foreignKeyName: "ad_arrivals_message_id_fkey"
            columns: ["message_id"]
            isOneToOne: true
            referencedRelation: "messages"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ad_arrivals_prospect_id_fkey"
            columns: ["prospect_id"]
            isOneToOne: false
            referencedRelation: "prospects"
            referencedColumns: ["id"]
          },
        ]
      }
      ad_autopilot_actions: {
        Row: {
          ad_campaign_id: string | null
          after: Json
          ask: string | null
          before: Json
          created_at: string
          creative_id: string | null
          day: string
          decided_at: string | null
          decided_by: string | null
          error: string | null
          id: string
          kind: string
          manufacturer_id: string
          meta_ad_id: string | null
          new_meta_ad_id: string | null
          numbers: Json
          other_campaign_id: string | null
          status: string
          summary: string
          undone_at: string | null
          undone_by: string | null
        }
        Insert: {
          ad_campaign_id?: string | null
          after?: Json
          ask?: string | null
          before?: Json
          created_at?: string
          creative_id?: string | null
          day: string
          decided_at?: string | null
          decided_by?: string | null
          error?: string | null
          id?: string
          kind: string
          manufacturer_id: string
          meta_ad_id?: string | null
          new_meta_ad_id?: string | null
          numbers?: Json
          other_campaign_id?: string | null
          status: string
          summary: string
          undone_at?: string | null
          undone_by?: string | null
        }
        Update: {
          ad_campaign_id?: string | null
          after?: Json
          ask?: string | null
          before?: Json
          created_at?: string
          creative_id?: string | null
          day?: string
          decided_at?: string | null
          decided_by?: string | null
          error?: string | null
          id?: string
          kind?: string
          manufacturer_id?: string
          meta_ad_id?: string | null
          new_meta_ad_id?: string | null
          numbers?: Json
          other_campaign_id?: string | null
          status?: string
          summary?: string
          undone_at?: string | null
          undone_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "ad_autopilot_actions_ad_campaign_id_fkey"
            columns: ["ad_campaign_id"]
            isOneToOne: false
            referencedRelation: "ad_campaigns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ad_autopilot_actions_creative_id_fkey"
            columns: ["creative_id"]
            isOneToOne: false
            referencedRelation: "ad_creatives"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ad_autopilot_actions_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ad_autopilot_actions_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
          {
            foreignKeyName: "ad_autopilot_actions_other_campaign_id_fkey"
            columns: ["other_campaign_id"]
            isOneToOne: false
            referencedRelation: "ad_campaigns"
            referencedColumns: ["id"]
          },
        ]
      }
      ad_autopilot_plans: {
        Row: {
          allowed_actions: string[]
          approved_at: string | null
          approved_by: string | null
          cities: string[]
          created_at: string
          creative_ids: string[]
          manufacturer_id: string
          monthly_budget_paise: number
          product_ids: string[]
          status: string
          stop_reason: string | null
          switched_off_at: string | null
          switched_on_at: string | null
          updated_at: string
        }
        Insert: {
          allowed_actions?: string[]
          approved_at?: string | null
          approved_by?: string | null
          cities: string[]
          created_at?: string
          creative_ids?: string[]
          manufacturer_id: string
          monthly_budget_paise: number
          product_ids: string[]
          status?: string
          stop_reason?: string | null
          switched_off_at?: string | null
          switched_on_at?: string | null
          updated_at?: string
        }
        Update: {
          allowed_actions?: string[]
          approved_at?: string | null
          approved_by?: string | null
          cities?: string[]
          created_at?: string
          creative_ids?: string[]
          manufacturer_id?: string
          monthly_budget_paise?: number
          product_ids?: string[]
          status?: string
          stop_reason?: string | null
          switched_off_at?: string | null
          switched_on_at?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "ad_autopilot_plans_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: true
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ad_autopilot_plans_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: true
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
        ]
      }
      ad_autopilot_runs: {
        Row: {
          created_at: string
          day: string
          manufacturer_id: string
          result: Json
        }
        Insert: {
          created_at?: string
          day: string
          manufacturer_id: string
          result?: Json
        }
        Update: {
          created_at?: string
          day?: string
          manufacturer_id?: string
          result?: Json
        }
        Relationships: [
          {
            foreignKeyName: "ad_autopilot_runs_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ad_autopilot_runs_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
        ]
      }
      ad_campaigns: {
        Row: {
          approved_at: string | null
          approved_by: string | null
          autopilot_left_on: string | null
          campaign_id: string
          category: string | null
          check_result: Json | null
          city: string
          created_at: string
          creative_overrides: Json
          daily_budget_paise: number
          ends_on: string | null
          goal: string | null
          id: string
          language: string
          latitude: number | null
          launch_notes: string | null
          launch_requested_at: string | null
          launched_copy: Json | null
          longitude: number | null
          manufacturer_id: string
          meta_adset_id: string | null
          meta_campaign_id: string | null
          meta_daily_budget_paise: number | null
          meta_launched_at: string | null
          meta_review_status: string | null
          meta_stopped_at: string | null
          meta_sync_error: string | null
          meta_sync_pending: boolean
          meta_synced_at: string | null
          name: string
          optimize_for: string
          origin: string
          product_id: string | null
          proposed_by: string | null
          radius_km: number
          rejection_reason: string | null
          review_changed_at: string | null
          review_note: string | null
          reviewed_at: string | null
          reviewed_by: string | null
          source_campaign_id: string | null
          starts_on: string
          status: string
          template_id: string
          updated_at: string
          waiting_reason: string | null
          waiting_since: string | null
        }
        Insert: {
          approved_at?: string | null
          approved_by?: string | null
          autopilot_left_on?: string | null
          campaign_id: string
          category?: string | null
          check_result?: Json | null
          city: string
          created_at?: string
          creative_overrides?: Json
          daily_budget_paise: number
          ends_on?: string | null
          goal?: string | null
          id?: string
          language?: string
          latitude?: number | null
          launch_notes?: string | null
          launch_requested_at?: string | null
          launched_copy?: Json | null
          longitude?: number | null
          manufacturer_id: string
          meta_adset_id?: string | null
          meta_campaign_id?: string | null
          meta_daily_budget_paise?: number | null
          meta_launched_at?: string | null
          meta_review_status?: string | null
          meta_stopped_at?: string | null
          meta_sync_error?: string | null
          meta_sync_pending?: boolean
          meta_synced_at?: string | null
          name: string
          optimize_for?: string
          origin?: string
          product_id?: string | null
          proposed_by?: string | null
          radius_km?: number
          rejection_reason?: string | null
          review_changed_at?: string | null
          review_note?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          source_campaign_id?: string | null
          starts_on?: string
          status?: string
          template_id: string
          updated_at?: string
          waiting_reason?: string | null
          waiting_since?: string | null
        }
        Update: {
          approved_at?: string | null
          approved_by?: string | null
          autopilot_left_on?: string | null
          campaign_id?: string
          category?: string | null
          check_result?: Json | null
          city?: string
          created_at?: string
          creative_overrides?: Json
          daily_budget_paise?: number
          ends_on?: string | null
          goal?: string | null
          id?: string
          language?: string
          latitude?: number | null
          launch_notes?: string | null
          launch_requested_at?: string | null
          launched_copy?: Json | null
          longitude?: number | null
          manufacturer_id?: string
          meta_adset_id?: string | null
          meta_campaign_id?: string | null
          meta_daily_budget_paise?: number | null
          meta_launched_at?: string | null
          meta_review_status?: string | null
          meta_stopped_at?: string | null
          meta_sync_error?: string | null
          meta_sync_pending?: boolean
          meta_synced_at?: string | null
          name?: string
          optimize_for?: string
          origin?: string
          product_id?: string | null
          proposed_by?: string | null
          radius_km?: number
          rejection_reason?: string | null
          review_changed_at?: string | null
          review_note?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          source_campaign_id?: string | null
          starts_on?: string
          status?: string
          template_id?: string
          updated_at?: string
          waiting_reason?: string | null
          waiting_since?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "ad_campaigns_campaign_id_fkey"
            columns: ["campaign_id"]
            isOneToOne: false
            referencedRelation: "campaigns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ad_campaigns_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ad_campaigns_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
          {
            foreignKeyName: "ad_campaigns_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ad_campaigns_source_campaign_id_fkey"
            columns: ["source_campaign_id"]
            isOneToOne: false
            referencedRelation: "ad_campaigns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ad_campaigns_template_id_fkey"
            columns: ["template_id"]
            isOneToOne: false
            referencedRelation: "ad_templates"
            referencedColumns: ["id"]
          },
        ]
      }
      ad_change_requests: {
        Row: {
          ad_campaign_id: string
          changes: Json
          created_at: string
          decided_at: string | null
          decided_by: string | null
          decision_note: string | null
          id: string
          manufacturer_id: string
          proposed_by: string | null
          reason: string | null
          status: string
        }
        Insert: {
          ad_campaign_id: string
          changes: Json
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          decision_note?: string | null
          id?: string
          manufacturer_id: string
          proposed_by?: string | null
          reason?: string | null
          status?: string
        }
        Update: {
          ad_campaign_id?: string
          changes?: Json
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          decision_note?: string | null
          id?: string
          manufacturer_id?: string
          proposed_by?: string | null
          reason?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "ad_change_requests_ad_campaign_id_fkey"
            columns: ["ad_campaign_id"]
            isOneToOne: false
            referencedRelation: "ad_campaigns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ad_change_requests_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ad_change_requests_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
        ]
      }
      ad_creatives: {
        Row: {
          ai_background: boolean
          batch_id: string
          cards: Json
          checks: Json
          cost_paise: number
          created_at: string
          created_by: string | null
          error: string | null
          format: string
          id: string
          kind: string
          manufacturer_id: string
          meta: Json
          path: string | null
          product_id: string | null
          provider: string | null
          scene: string
          seed: number
          source_photo: string | null
          status: string
          template_id: string | null
          thumb_path: string | null
          updated_at: string
          words: Json
        }
        Insert: {
          ai_background?: boolean
          batch_id: string
          cards?: Json
          checks?: Json
          cost_paise?: number
          created_at?: string
          created_by?: string | null
          error?: string | null
          format: string
          id?: string
          kind: string
          manufacturer_id: string
          meta?: Json
          path?: string | null
          product_id?: string | null
          provider?: string | null
          scene: string
          seed?: number
          source_photo?: string | null
          status?: string
          template_id?: string | null
          thumb_path?: string | null
          updated_at?: string
          words?: Json
        }
        Update: {
          ai_background?: boolean
          batch_id?: string
          cards?: Json
          checks?: Json
          cost_paise?: number
          created_at?: string
          created_by?: string | null
          error?: string | null
          format?: string
          id?: string
          kind?: string
          manufacturer_id?: string
          meta?: Json
          path?: string | null
          product_id?: string | null
          provider?: string | null
          scene?: string
          seed?: number
          source_photo?: string | null
          status?: string
          template_id?: string | null
          thumb_path?: string | null
          updated_at?: string
          words?: Json
        }
        Relationships: [
          {
            foreignKeyName: "ad_creatives_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ad_creatives_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
          {
            foreignKeyName: "ad_creatives_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ad_creatives_template_id_fkey"
            columns: ["template_id"]
            isOneToOne: false
            referencedRelation: "ad_templates"
            referencedColumns: ["id"]
          },
        ]
      }
      ad_mappings: {
        Row: {
          ad_campaign_id: string
          created_at: string
          creative_id: string | null
          image_path: string | null
          label: string | null
          manufacturer_id: string
          meta_ad_id: string
          meta_adset_id: string | null
          paused: boolean
          review: string | null
          review_changed_at: string | null
          sync_error: string | null
          sync_pending: boolean
        }
        Insert: {
          ad_campaign_id: string
          created_at?: string
          creative_id?: string | null
          image_path?: string | null
          label?: string | null
          manufacturer_id: string
          meta_ad_id: string
          meta_adset_id?: string | null
          paused?: boolean
          review?: string | null
          review_changed_at?: string | null
          sync_error?: string | null
          sync_pending?: boolean
        }
        Update: {
          ad_campaign_id?: string
          created_at?: string
          creative_id?: string | null
          image_path?: string | null
          label?: string | null
          manufacturer_id?: string
          meta_ad_id?: string
          meta_adset_id?: string | null
          paused?: boolean
          review?: string | null
          review_changed_at?: string | null
          sync_error?: string | null
          sync_pending?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "ad_mappings_ad_campaign_id_fkey"
            columns: ["ad_campaign_id"]
            isOneToOne: false
            referencedRelation: "ad_campaigns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ad_mappings_creative_id_fkey"
            columns: ["creative_id"]
            isOneToOne: false
            referencedRelation: "ad_creatives"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ad_mappings_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ad_mappings_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
        ]
      }
      ad_settings: {
        Row: {
          autopilot_enabled: boolean
          creative_daily_cap_paise: number
          creative_monthly_limit: number
          id: boolean
          purchase_enabled: boolean
          purchase_min_events: number
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          autopilot_enabled?: boolean
          creative_daily_cap_paise?: number
          creative_monthly_limit?: number
          id?: boolean
          purchase_enabled?: boolean
          purchase_min_events?: number
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          autopilot_enabled?: boolean
          creative_daily_cap_paise?: number
          creative_monthly_limit?: number
          id?: boolean
          purchase_enabled?: boolean
          purchase_min_events?: number
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      ad_spend_daily: {
        Row: {
          ad_campaign_id: string
          clicks: number
          conversations_started: number
          day: string
          debited_paise: number
          id: string
          impressions: number
          manufacturer_id: string
          per_ad: Json
          spend_paise: number
          synced_at: string
        }
        Insert: {
          ad_campaign_id: string
          clicks?: number
          conversations_started?: number
          day: string
          debited_paise?: number
          id?: string
          impressions?: number
          manufacturer_id: string
          per_ad?: Json
          spend_paise?: number
          synced_at?: string
        }
        Update: {
          ad_campaign_id?: string
          clicks?: number
          conversations_started?: number
          day?: string
          debited_paise?: number
          id?: string
          impressions?: number
          manufacturer_id?: string
          per_ad?: Json
          spend_paise?: number
          synced_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "ad_spend_daily_ad_campaign_id_fkey"
            columns: ["ad_campaign_id"]
            isOneToOne: false
            referencedRelation: "ad_campaigns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ad_spend_daily_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ad_spend_daily_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
        ]
      }
      ad_templates: {
        Row: {
          audience: string[]
          body: string
          catalogue_button: boolean
          categories: string[]
          consent_phrase: string
          created_at: string
          created_by: string | null
          default_targeting: Json
          editable_fields: Json
          goal: string
          greeting: string
          headline: string
          id: string
          image_paths: string[]
          image_slot: string
          languages: string[]
          name: string
          objective: string
          placements: string[]
          prefilled_text: string
          quick_replies: string[]
          season_end: string | null
          season_start: string | null
          status: string
          updated_at: string
          variants: Json
        }
        Insert: {
          audience?: string[]
          body: string
          catalogue_button?: boolean
          categories?: string[]
          consent_phrase: string
          created_at?: string
          created_by?: string | null
          default_targeting?: Json
          editable_fields?: Json
          goal?: string
          greeting?: string
          headline: string
          id?: string
          image_paths?: string[]
          image_slot?: string
          languages?: string[]
          name: string
          objective?: string
          placements?: string[]
          prefilled_text: string
          quick_replies?: string[]
          season_end?: string | null
          season_start?: string | null
          status?: string
          updated_at?: string
          variants?: Json
        }
        Update: {
          audience?: string[]
          body?: string
          catalogue_button?: boolean
          categories?: string[]
          consent_phrase?: string
          created_at?: string
          created_by?: string | null
          default_targeting?: Json
          editable_fields?: Json
          goal?: string
          greeting?: string
          headline?: string
          id?: string
          image_paths?: string[]
          image_slot?: string
          languages?: string[]
          name?: string
          objective?: string
          placements?: string[]
          prefilled_text?: string
          quick_replies?: string[]
          season_end?: string | null
          season_start?: string | null
          status?: string
          updated_at?: string
          variants?: Json
        }
        Relationships: []
      }
      ad_wallet_ledger: {
        Row: {
          ad_campaign_id: string | null
          amount_paise: number
          arrears_after: number
          arrears_delta_paise: number
          balance_after: number
          created_at: string
          created_by: string | null
          day: string | null
          id: string
          kind: string
          manufacturer_id: string
          reason: string | null
          receipt_no: string | null
          reference: string | null
          refund_of: string | null
          revision: number | null
          seq: number
          source_account_ref: string | null
        }
        Insert: {
          ad_campaign_id?: string | null
          amount_paise: number
          arrears_after: number
          arrears_delta_paise?: number
          balance_after: number
          created_at?: string
          created_by?: string | null
          day?: string | null
          id?: string
          kind: string
          manufacturer_id: string
          reason?: string | null
          receipt_no?: string | null
          reference?: string | null
          refund_of?: string | null
          revision?: number | null
          seq?: never
          source_account_ref?: string | null
        }
        Update: {
          ad_campaign_id?: string | null
          amount_paise?: number
          arrears_after?: number
          arrears_delta_paise?: number
          balance_after?: number
          created_at?: string
          created_by?: string | null
          day?: string | null
          id?: string
          kind?: string
          manufacturer_id?: string
          reason?: string | null
          receipt_no?: string | null
          reference?: string | null
          refund_of?: string | null
          revision?: number | null
          seq?: never
          source_account_ref?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "ad_wallet_ledger_ad_campaign_id_fkey"
            columns: ["ad_campaign_id"]
            isOneToOne: false
            referencedRelation: "ad_campaigns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ad_wallet_ledger_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ad_wallet_ledger_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
          {
            foreignKeyName: "ad_wallet_ledger_refund_of_fkey"
            columns: ["refund_of"]
            isOneToOne: false
            referencedRelation: "ad_wallet_ledger"
            referencedColumns: ["id"]
          },
        ]
      }
      ad_wallets: {
        Row: {
          arrears_paise: number
          balance_paise: number
          fee_bps: number
          gst_on_fee_bps: number
          low_balance_threshold_paise: number
          manufacturer_id: string
          status: string
          updated_at: string
        }
        Insert: {
          arrears_paise?: number
          balance_paise?: number
          fee_bps?: number
          gst_on_fee_bps?: number
          low_balance_threshold_paise?: number
          manufacturer_id: string
          status?: string
          updated_at?: string
        }
        Update: {
          arrears_paise?: number
          balance_paise?: number
          fee_bps?: number
          gst_on_fee_bps?: number
          low_balance_threshold_paise?: number
          manufacturer_id?: string
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "ad_wallets_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: true
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ad_wallets_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: true
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
        ]
      }
      ai_actions: {
        Row: {
          action_type: string
          agent: string
          conversation_id: string | null
          created_at: string
          flag_reason: string | null
          flagged: boolean
          flagged_by: string | null
          id: string
          input: Json | null
          latency_ms: number | null
          manufacturer_id: string | null
          model: string | null
          outcome: string | null
          output: Json | null
          prompt_version: number | null
          prospect_id: string | null
          rule_checked: string | null
          turn_id: string | null
        }
        Insert: {
          action_type: string
          agent: string
          conversation_id?: string | null
          created_at?: string
          flag_reason?: string | null
          flagged?: boolean
          flagged_by?: string | null
          id?: string
          input?: Json | null
          latency_ms?: number | null
          manufacturer_id?: string | null
          model?: string | null
          outcome?: string | null
          output?: Json | null
          prompt_version?: number | null
          prospect_id?: string | null
          rule_checked?: string | null
          turn_id?: string | null
        }
        Update: {
          action_type?: string
          agent?: string
          conversation_id?: string | null
          created_at?: string
          flag_reason?: string | null
          flagged?: boolean
          flagged_by?: string | null
          id?: string
          input?: Json | null
          latency_ms?: number | null
          manufacturer_id?: string | null
          model?: string | null
          outcome?: string | null
          output?: Json | null
          prompt_version?: number | null
          prospect_id?: string | null
          rule_checked?: string | null
          turn_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "ai_actions_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ai_actions_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ai_actions_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
          {
            foreignKeyName: "ai_actions_prospect_id_fkey"
            columns: ["prospect_id"]
            isOneToOne: false
            referencedRelation: "prospects"
            referencedColumns: ["id"]
          },
        ]
      }
      ai_turns: {
        Row: {
          attempts: number
          completed_at: string | null
          context: Json
          conversation_id: string
          created_at: string
          error: string | null
          id: string
          manufacturer_id: string
          reason: string
          status: string
          trigger_message_id: string | null
        }
        Insert: {
          attempts?: number
          completed_at?: string | null
          context?: Json
          conversation_id: string
          created_at?: string
          error?: string | null
          id?: string
          manufacturer_id: string
          reason?: string
          status?: string
          trigger_message_id?: string | null
        }
        Update: {
          attempts?: number
          completed_at?: string | null
          context?: Json
          conversation_id?: string
          created_at?: string
          error?: string | null
          id?: string
          manufacturer_id?: string
          reason?: string
          status?: string
          trigger_message_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "ai_turns_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ai_turns_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ai_turns_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
          {
            foreignKeyName: "ai_turns_trigger_message_id_fkey"
            columns: ["trigger_message_id"]
            isOneToOne: true
            referencedRelation: "messages"
            referencedColumns: ["id"]
          },
        ]
      }
      audit_log: {
        Row: {
          action: string
          actor_id: string | null
          actor_role: string | null
          created_at: string
          details: Json
          entity: string | null
          entity_id: string | null
          id: number
          manufacturer_id: string | null
        }
        Insert: {
          action: string
          actor_id?: string | null
          actor_role?: string | null
          created_at?: string
          details?: Json
          entity?: string | null
          entity_id?: string | null
          id?: never
          manufacturer_id?: string | null
        }
        Update: {
          action?: string
          actor_id?: string | null
          actor_role?: string | null
          created_at?: string
          details?: Json
          entity?: string | null
          entity_id?: string | null
          id?: never
          manufacturer_id?: string | null
        }
        Relationships: []
      }
      autonomy_policies: {
        Row: {
          action_type: string
          description: string | null
          id: string
          manufacturer_id: string
          threshold_paise: number | null
          tier: Database["public"]["Enums"]["autonomy_tier"]
          updated_at: string
        }
        Insert: {
          action_type: string
          description?: string | null
          id?: string
          manufacturer_id: string
          threshold_paise?: number | null
          tier: Database["public"]["Enums"]["autonomy_tier"]
          updated_at?: string
        }
        Update: {
          action_type?: string
          description?: string | null
          id?: string
          manufacturer_id?: string
          threshold_paise?: number | null
          tier?: Database["public"]["Enums"]["autonomy_tier"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "autonomy_policies_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "autonomy_policies_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
        ]
      }
      buyer_carts: {
        Row: {
          approval_id: string | null
          conversation_id: string
          created_at: string
          id: string
          lines: Json
          manufacturer_id: string
          message_id: string
          note: string | null
          prospect_id: string
          quotation_id: string | null
          status: string
          updated_at: string
        }
        Insert: {
          approval_id?: string | null
          conversation_id: string
          created_at?: string
          id?: string
          lines: Json
          manufacturer_id: string
          message_id: string
          note?: string | null
          prospect_id: string
          quotation_id?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          approval_id?: string | null
          conversation_id?: string
          created_at?: string
          id?: string
          lines?: Json
          manufacturer_id?: string
          message_id?: string
          note?: string | null
          prospect_id?: string
          quotation_id?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "buyer_carts_approval_id_fkey"
            columns: ["approval_id"]
            isOneToOne: false
            referencedRelation: "human_approvals"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "buyer_carts_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "buyer_carts_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "buyer_carts_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
          {
            foreignKeyName: "buyer_carts_message_id_fkey"
            columns: ["message_id"]
            isOneToOne: true
            referencedRelation: "messages"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "buyer_carts_prospect_id_fkey"
            columns: ["prospect_id"]
            isOneToOne: false
            referencedRelation: "prospects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "buyer_carts_quotation_id_fkey"
            columns: ["quotation_id"]
            isOneToOne: false
            referencedRelation: "quotations"
            referencedColumns: ["id"]
          },
        ]
      }
      calls: {
        Row: {
          created_at: string
          direction: string
          extracted_fields: Json | null
          id: string
          manufacturer_id: string
          prospect_id: string
          recording_path: string | null
          transcript: string | null
        }
        Insert: {
          created_at?: string
          direction: string
          extracted_fields?: Json | null
          id?: string
          manufacturer_id: string
          prospect_id: string
          recording_path?: string | null
          transcript?: string | null
        }
        Update: {
          created_at?: string
          direction?: string
          extracted_fields?: Json | null
          id?: string
          manufacturer_id?: string
          prospect_id?: string
          recording_path?: string | null
          transcript?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "calls_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "calls_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
          {
            foreignKeyName: "calls_prospect_id_fkey"
            columns: ["prospect_id"]
            isOneToOne: false
            referencedRelation: "prospects"
            referencedColumns: ["id"]
          },
        ]
      }
      campaign_jobs: {
        Row: {
          attempts: number
          campaign_id: string
          created_at: string
          error: string | null
          finished_at: string | null
          id: string
          manufacturer_id: string
          records: number
          source_id: string | null
          started_at: string | null
          status: string
          step: string
        }
        Insert: {
          attempts?: number
          campaign_id: string
          created_at?: string
          error?: string | null
          finished_at?: string | null
          id?: string
          manufacturer_id: string
          records?: number
          source_id?: string | null
          started_at?: string | null
          status?: string
          step: string
        }
        Update: {
          attempts?: number
          campaign_id?: string
          created_at?: string
          error?: string | null
          finished_at?: string | null
          id?: string
          manufacturer_id?: string
          records?: number
          source_id?: string | null
          started_at?: string | null
          status?: string
          step?: string
        }
        Relationships: [
          {
            foreignKeyName: "campaign_jobs_campaign_id_fkey"
            columns: ["campaign_id"]
            isOneToOne: false
            referencedRelation: "campaigns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "campaign_jobs_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "campaign_jobs_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
          {
            foreignKeyName: "campaign_jobs_source_id_fkey"
            columns: ["source_id"]
            isOneToOne: false
            referencedRelation: "sources"
            referencedColumns: ["id"]
          },
        ]
      }
      campaigns: {
        Row: {
          created_at: string
          created_by: string | null
          discovery_completed_at: string | null
          id: string
          kind: string
          launched_at: string | null
          manufacturer_id: string
          name: string
          objective_text: string
          parsed_intent: Json
          product_ids: string[]
          ready_at: string | null
          stalled_step: string | null
          status: Database["public"]["Enums"]["campaign_status"]
          status_detail: string | null
          target_category: string | null
          target_city: string | null
          target_count: number
          target_geo: Json
          target_state: string | null
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          discovery_completed_at?: string | null
          id?: string
          kind?: string
          launched_at?: string | null
          manufacturer_id: string
          name: string
          objective_text: string
          parsed_intent?: Json
          product_ids?: string[]
          ready_at?: string | null
          stalled_step?: string | null
          status?: Database["public"]["Enums"]["campaign_status"]
          status_detail?: string | null
          target_category?: string | null
          target_city?: string | null
          target_count?: number
          target_geo?: Json
          target_state?: string | null
        }
        Update: {
          created_at?: string
          created_by?: string | null
          discovery_completed_at?: string | null
          id?: string
          kind?: string
          launched_at?: string | null
          manufacturer_id?: string
          name?: string
          objective_text?: string
          parsed_intent?: Json
          product_ids?: string[]
          ready_at?: string | null
          stalled_step?: string | null
          status?: Database["public"]["Enums"]["campaign_status"]
          status_detail?: string | null
          target_category?: string | null
          target_city?: string | null
          target_count?: number
          target_geo?: Json
          target_state?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "campaigns_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "campaigns_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
        ]
      }
      catalogue_items: {
        Row: {
          hidden: boolean
          manufacturer_id: string
          meta_reason: string | null
          meta_state: string
          photo_error: string | null
          photo_path: string | null
          photo_source: string | null
          position: number | null
          product_id: string
          pushed_hash: string | null
          updated_at: string
        }
        Insert: {
          hidden?: boolean
          manufacturer_id: string
          meta_reason?: string | null
          meta_state?: string
          photo_error?: string | null
          photo_path?: string | null
          photo_source?: string | null
          position?: number | null
          product_id: string
          pushed_hash?: string | null
          updated_at?: string
        }
        Update: {
          hidden?: boolean
          manufacturer_id?: string
          meta_reason?: string | null
          meta_state?: string
          photo_error?: string | null
          photo_path?: string | null
          photo_source?: string | null
          position?: number | null
          product_id?: string
          pushed_hash?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "catalogue_items_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "catalogue_items_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
          {
            foreignKeyName: "catalogue_items_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: true
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      catalogue_settings: {
        Row: {
          approved_at: string | null
          approved_by: string | null
          dirty_at: string | null
          manufacturer_id: string
          meta_catalogue_id: string | null
          pdf_error: string | null
          pdf_hash: string | null
          pdf_made_at: string | null
          pdf_path: string | null
          pdf_products: number | null
          queued_at: string | null
          sandbox: boolean
          seller: Json | null
          seller_sent_at: string | null
          slug: string
          state: string
          state_reason: string | null
          synced_at: string | null
          updated_at: string
          use_own_pdf: boolean
          wanted: boolean
        }
        Insert: {
          approved_at?: string | null
          approved_by?: string | null
          dirty_at?: string | null
          manufacturer_id: string
          meta_catalogue_id?: string | null
          pdf_error?: string | null
          pdf_hash?: string | null
          pdf_made_at?: string | null
          pdf_path?: string | null
          pdf_products?: number | null
          queued_at?: string | null
          sandbox?: boolean
          seller?: Json | null
          seller_sent_at?: string | null
          slug: string
          state?: string
          state_reason?: string | null
          synced_at?: string | null
          updated_at?: string
          use_own_pdf?: boolean
          wanted?: boolean
        }
        Update: {
          approved_at?: string | null
          approved_by?: string | null
          dirty_at?: string | null
          manufacturer_id?: string
          meta_catalogue_id?: string | null
          pdf_error?: string | null
          pdf_hash?: string | null
          pdf_made_at?: string | null
          pdf_path?: string | null
          pdf_products?: number | null
          queued_at?: string | null
          sandbox?: boolean
          seller?: Json | null
          seller_sent_at?: string | null
          slug?: string
          state?: string
          state_reason?: string | null
          synced_at?: string | null
          updated_at?: string
          use_own_pdf?: boolean
          wanted?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "catalogue_settings_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: true
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "catalogue_settings_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: true
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
        ]
      }
      connection_checks: {
        Row: {
          checked_at: string
          details: Json
          id: string
          manufacturer_id: string | null
          reason: string
          sandbox: boolean
          service: string
          state: string
        }
        Insert: {
          checked_at?: string
          details?: Json
          id?: string
          manufacturer_id?: string | null
          reason: string
          sandbox?: boolean
          service: string
          state: string
        }
        Update: {
          checked_at?: string
          details?: Json
          id?: string
          manufacturer_id?: string | null
          reason?: string
          sandbox?: boolean
          service?: string
          state?: string
        }
        Relationships: [
          {
            foreignKeyName: "connection_checks_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "connection_checks_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
        ]
      }
      consent_events: {
        Row: {
          channel: Database["public"]["Enums"]["channel"]
          contact_id: string
          created_at: string
          evidence: Json | null
          from_status: Database["public"]["Enums"]["consent_status"] | null
          id: number
          manufacturer_id: string
          source: string | null
          to_status: Database["public"]["Enums"]["consent_status"]
        }
        Insert: {
          channel: Database["public"]["Enums"]["channel"]
          contact_id: string
          created_at?: string
          evidence?: Json | null
          from_status?: Database["public"]["Enums"]["consent_status"] | null
          id?: never
          manufacturer_id: string
          source?: string | null
          to_status: Database["public"]["Enums"]["consent_status"]
        }
        Update: {
          channel?: Database["public"]["Enums"]["channel"]
          contact_id?: string
          created_at?: string
          evidence?: Json | null
          from_status?: Database["public"]["Enums"]["consent_status"] | null
          id?: never
          manufacturer_id?: string
          source?: string | null
          to_status?: Database["public"]["Enums"]["consent_status"]
        }
        Relationships: [
          {
            foreignKeyName: "consent_events_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
        ]
      }
      consents: {
        Row: {
          changed_at: string
          changed_by: string | null
          channel: Database["public"]["Enums"]["channel"]
          contact_id: string
          evidence: Json
          id: string
          manufacturer_id: string
          source: string | null
          status: Database["public"]["Enums"]["consent_status"]
        }
        Insert: {
          changed_at?: string
          changed_by?: string | null
          channel?: Database["public"]["Enums"]["channel"]
          contact_id: string
          evidence?: Json
          id?: string
          manufacturer_id: string
          source?: string | null
          status?: Database["public"]["Enums"]["consent_status"]
        }
        Update: {
          changed_at?: string
          changed_by?: string | null
          channel?: Database["public"]["Enums"]["channel"]
          contact_id?: string
          evidence?: Json
          id?: string
          manufacturer_id?: string
          source?: string | null
          status?: Database["public"]["Enums"]["consent_status"]
        }
        Relationships: [
          {
            foreignKeyName: "consents_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "consents_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "consents_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
        ]
      }
      contacts: {
        Row: {
          created_at: string
          email: string | null
          erased_at: string | null
          id: string
          is_primary: boolean
          manufacturer_id: string
          name: string | null
          phone_e164: string | null
          prospect_id: string
          role: string | null
        }
        Insert: {
          created_at?: string
          email?: string | null
          erased_at?: string | null
          id?: string
          is_primary?: boolean
          manufacturer_id: string
          name?: string | null
          phone_e164?: string | null
          prospect_id: string
          role?: string | null
        }
        Update: {
          created_at?: string
          email?: string | null
          erased_at?: string | null
          id?: string
          is_primary?: boolean
          manufacturer_id?: string
          name?: string | null
          phone_e164?: string | null
          prospect_id?: string
          role?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "contacts_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "contacts_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
          {
            foreignKeyName: "contacts_prospect_id_fkey"
            columns: ["prospect_id"]
            isOneToOne: false
            referencedRelation: "prospects"
            referencedColumns: ["id"]
          },
        ]
      }
      conversations: {
        Row: {
          ai_paused: boolean
          channel: Database["public"]["Enums"]["channel"]
          contact_id: string
          created_at: string
          id: string
          last_inbound_at: string | null
          last_message_preview: string | null
          last_outbound_at: string | null
          manufacturer_id: string
          paused_at: string | null
          paused_by: string | null
          paused_reason: string | null
          prospect_id: string
          unread_count: number
          window_expires_at: string | null
        }
        Insert: {
          ai_paused?: boolean
          channel?: Database["public"]["Enums"]["channel"]
          contact_id: string
          created_at?: string
          id?: string
          last_inbound_at?: string | null
          last_message_preview?: string | null
          last_outbound_at?: string | null
          manufacturer_id: string
          paused_at?: string | null
          paused_by?: string | null
          paused_reason?: string | null
          prospect_id: string
          unread_count?: number
          window_expires_at?: string | null
        }
        Update: {
          ai_paused?: boolean
          channel?: Database["public"]["Enums"]["channel"]
          contact_id?: string
          created_at?: string
          id?: string
          last_inbound_at?: string | null
          last_message_preview?: string | null
          last_outbound_at?: string | null
          manufacturer_id?: string
          paused_at?: string | null
          paused_by?: string | null
          paused_reason?: string | null
          prospect_id?: string
          unread_count?: number
          window_expires_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "conversations_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "conversations_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "conversations_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
          {
            foreignKeyName: "conversations_prospect_id_fkey"
            columns: ["prospect_id"]
            isOneToOne: false
            referencedRelation: "prospects"
            referencedColumns: ["id"]
          },
        ]
      }
      creative_jobs: {
        Row: {
          cost_paise: number
          created_at: string
          creative_id: string | null
          error: string | null
          id: string
          kind: string
          manufacturer_id: string
          product_id: string | null
          provider: string
          status: string
        }
        Insert: {
          cost_paise?: number
          created_at?: string
          creative_id?: string | null
          error?: string | null
          id?: string
          kind: string
          manufacturer_id: string
          product_id?: string | null
          provider: string
          status: string
        }
        Update: {
          cost_paise?: number
          created_at?: string
          creative_id?: string | null
          error?: string | null
          id?: string
          kind?: string
          manufacturer_id?: string
          product_id?: string | null
          provider?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "creative_jobs_creative_id_fkey"
            columns: ["creative_id"]
            isOneToOne: false
            referencedRelation: "ad_creatives"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "creative_jobs_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "creative_jobs_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
          {
            foreignKeyName: "creative_jobs_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      discount_rules: {
        Row: {
          created_at: string
          floor_price_paise: number
          hard_minimum_paise: number
          id: string
          manufacturer_id: string
          max_credit_paise: number | null
          max_discount_pct: number | null
          payment_terms: string | null
          product_id: string
          qty_from: number
        }
        Insert: {
          created_at?: string
          floor_price_paise: number
          hard_minimum_paise: number
          id?: string
          manufacturer_id: string
          max_credit_paise?: number | null
          max_discount_pct?: number | null
          payment_terms?: string | null
          product_id: string
          qty_from: number
        }
        Update: {
          created_at?: string
          floor_price_paise?: number
          hard_minimum_paise?: number
          id?: string
          manufacturer_id?: string
          max_credit_paise?: number | null
          max_discount_pct?: number | null
          payment_terms?: string | null
          product_id?: string
          qty_from?: number
        }
        Relationships: [
          {
            foreignKeyName: "discount_rules_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "discount_rules_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
          {
            foreignKeyName: "discount_rules_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      documents: {
        Row: {
          approved_for_sharing: boolean
          created_at: string
          created_by: string | null
          error: string | null
          extracted: Json | null
          id: string
          kind: string
          manufacturer_id: string
          mime_type: string | null
          product_id: string | null
          status: string
          storage_path: string
          title: string | null
        }
        Insert: {
          approved_for_sharing?: boolean
          created_at?: string
          created_by?: string | null
          error?: string | null
          extracted?: Json | null
          id?: string
          kind?: string
          manufacturer_id: string
          mime_type?: string | null
          product_id?: string | null
          status?: string
          storage_path: string
          title?: string | null
        }
        Update: {
          approved_for_sharing?: boolean
          created_at?: string
          created_by?: string | null
          error?: string | null
          extracted?: Json | null
          id?: string
          kind?: string
          manufacturer_id?: string
          mime_type?: string | null
          product_id?: string | null
          status?: string
          storage_path?: string
          title?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "documents_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "documents_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
          {
            foreignKeyName: "documents_product_fk"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      followups: {
        Row: {
          arrival_id: string | null
          attempt: number
          conversation_id: string
          created_at: string
          created_by: string
          due_at: string
          id: string
          manufacturer_id: string
          outcome: string | null
          reason: string
          status: Database["public"]["Enums"]["followup_status"]
          step: string | null
        }
        Insert: {
          arrival_id?: string | null
          attempt?: number
          conversation_id: string
          created_at?: string
          created_by?: string
          due_at: string
          id?: string
          manufacturer_id: string
          outcome?: string | null
          reason: string
          status?: Database["public"]["Enums"]["followup_status"]
          step?: string | null
        }
        Update: {
          arrival_id?: string | null
          attempt?: number
          conversation_id?: string
          created_at?: string
          created_by?: string
          due_at?: string
          id?: string
          manufacturer_id?: string
          outcome?: string | null
          reason?: string
          status?: Database["public"]["Enums"]["followup_status"]
          step?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "followups_arrival_id_fkey"
            columns: ["arrival_id"]
            isOneToOne: false
            referencedRelation: "ad_arrivals"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "followups_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "followups_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "followups_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
        ]
      }
      human_approvals: {
        Row: {
          ai_recommendation: string | null
          approved_price_paise: number | null
          context: Json
          conversation_id: string | null
          counter_paise: number | null
          created_at: string
          deal_value_paise: number | null
          decided_at: string | null
          decided_by: string | null
          decision_note: string | null
          expires_at: string
          hard_minimum_paise: number | null
          id: string
          kind: Database["public"]["Enums"]["approval_kind"]
          manufacturer_id: string
          negotiation_id: string | null
          permitted_paise: number | null
          prospect_id: string | null
          qty: number | null
          quotation_id: string | null
          reminder_sent_at: string | null
          requested_paise: number | null
          status: Database["public"]["Enums"]["approval_status"]
          summary: string | null
        }
        Insert: {
          ai_recommendation?: string | null
          approved_price_paise?: number | null
          context?: Json
          conversation_id?: string | null
          counter_paise?: number | null
          created_at?: string
          deal_value_paise?: number | null
          decided_at?: string | null
          decided_by?: string | null
          decision_note?: string | null
          expires_at: string
          hard_minimum_paise?: number | null
          id?: string
          kind: Database["public"]["Enums"]["approval_kind"]
          manufacturer_id: string
          negotiation_id?: string | null
          permitted_paise?: number | null
          prospect_id?: string | null
          qty?: number | null
          quotation_id?: string | null
          reminder_sent_at?: string | null
          requested_paise?: number | null
          status?: Database["public"]["Enums"]["approval_status"]
          summary?: string | null
        }
        Update: {
          ai_recommendation?: string | null
          approved_price_paise?: number | null
          context?: Json
          conversation_id?: string | null
          counter_paise?: number | null
          created_at?: string
          deal_value_paise?: number | null
          decided_at?: string | null
          decided_by?: string | null
          decision_note?: string | null
          expires_at?: string
          hard_minimum_paise?: number | null
          id?: string
          kind?: Database["public"]["Enums"]["approval_kind"]
          manufacturer_id?: string
          negotiation_id?: string | null
          permitted_paise?: number | null
          prospect_id?: string | null
          qty?: number | null
          quotation_id?: string | null
          reminder_sent_at?: string | null
          requested_paise?: number | null
          status?: Database["public"]["Enums"]["approval_status"]
          summary?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "human_approvals_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "human_approvals_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "human_approvals_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
          {
            foreignKeyName: "human_approvals_negotiation_id_fkey"
            columns: ["negotiation_id"]
            isOneToOne: false
            referencedRelation: "negotiations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "human_approvals_prospect_id_fkey"
            columns: ["prospect_id"]
            isOneToOne: false
            referencedRelation: "prospects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "human_approvals_quotation_id_fkey"
            columns: ["quotation_id"]
            isOneToOne: false
            referencedRelation: "quotations"
            referencedColumns: ["id"]
          },
        ]
      }
      idempotency_keys: {
        Row: {
          created_at: string
          key: string
          result: Json | null
          rpc: string
          user_id: string | null
        }
        Insert: {
          created_at?: string
          key: string
          result?: Json | null
          rpc: string
          user_id?: string | null
        }
        Update: {
          created_at?: string
          key?: string
          result?: Json | null
          rpc?: string
          user_id?: string | null
        }
        Relationships: []
      }
      india_states: {
        Row: {
          alt_names: string[]
          code: string
          name: string
        }
        Insert: {
          alt_names?: string[]
          code: string
          name: string
        }
        Update: {
          alt_names?: string[]
          code?: string
          name?: string
        }
        Relationships: []
      }
      indiamart_connections: {
        Row: {
          campaign_id: string | null
          connected_at: string
          connected_by: string | null
          consecutive_errors: number
          key_hint: string | null
          key_ref: string | null
          last_attempt_at: string | null
          last_error: string | null
          last_error_at: string | null
          last_lead_at: string | null
          last_pulled_at: string | null
          last_success_at: string | null
          lead_source_id: string | null
          leads_total: number
          manufacturer_id: string
          mode: string
          push_token_hash: string | null
          status: string
          updated_at: string
        }
        Insert: {
          campaign_id?: string | null
          connected_at?: string
          connected_by?: string | null
          consecutive_errors?: number
          key_hint?: string | null
          key_ref?: string | null
          last_attempt_at?: string | null
          last_error?: string | null
          last_error_at?: string | null
          last_lead_at?: string | null
          last_pulled_at?: string | null
          last_success_at?: string | null
          lead_source_id?: string | null
          leads_total?: number
          manufacturer_id: string
          mode: string
          push_token_hash?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          campaign_id?: string | null
          connected_at?: string
          connected_by?: string | null
          consecutive_errors?: number
          key_hint?: string | null
          key_ref?: string | null
          last_attempt_at?: string | null
          last_error?: string | null
          last_error_at?: string | null
          last_lead_at?: string | null
          last_pulled_at?: string | null
          last_success_at?: string | null
          lead_source_id?: string | null
          leads_total?: number
          manufacturer_id?: string
          mode?: string
          push_token_hash?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "indiamart_connections_campaign_id_fkey"
            columns: ["campaign_id"]
            isOneToOne: false
            referencedRelation: "campaigns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "indiamart_connections_lead_source_id_fkey"
            columns: ["lead_source_id"]
            isOneToOne: false
            referencedRelation: "lead_sources"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "indiamart_connections_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: true
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "indiamart_connections_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: true
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
        ]
      }
      integration_events: {
        Row: {
          created_at: string
          error: string | null
          external_id: string | null
          id: number
          manufacturer_id: string | null
          payload: Json
          provider: string
          status: string
          via: string
        }
        Insert: {
          created_at?: string
          error?: string | null
          external_id?: string | null
          id?: never
          manufacturer_id?: string | null
          payload?: Json
          provider: string
          status: string
          via: string
        }
        Update: {
          created_at?: string
          error?: string | null
          external_id?: string | null
          id?: never
          manufacturer_id?: string | null
          payload?: Json
          provider?: string
          status?: string
          via?: string
        }
        Relationships: [
          {
            foreignKeyName: "integration_events_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "integration_events_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
        ]
      }
      knowledge_chunks: {
        Row: {
          content: string
          created_at: string
          document_id: string | null
          embedding: string | null
          id: string
          manufacturer_id: string
          metadata: Json
          product_id: string | null
        }
        Insert: {
          content: string
          created_at?: string
          document_id?: string | null
          embedding?: string | null
          id?: string
          manufacturer_id: string
          metadata?: Json
          product_id?: string | null
        }
        Update: {
          content?: string
          created_at?: string
          document_id?: string | null
          embedding?: string | null
          id?: string
          manufacturer_id?: string
          metadata?: Json
          product_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "knowledge_chunks_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: false
            referencedRelation: "documents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "knowledge_chunks_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "knowledge_chunks_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
          {
            foreignKeyName: "knowledge_chunks_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      lead_forms: {
        Row: {
          flow_id: string | null
          manufacturer_id: string
          mode: string
          mode_since: string | null
          reason: string | null
          sandbox: boolean
          state: string
          updated_at: string
        }
        Insert: {
          flow_id?: string | null
          manufacturer_id: string
          mode?: string
          mode_since?: string | null
          reason?: string | null
          sandbox?: boolean
          state?: string
          updated_at?: string
        }
        Update: {
          flow_id?: string | null
          manufacturer_id?: string
          mode?: string
          mode_since?: string | null
          reason?: string | null
          sandbox?: boolean
          state?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "lead_forms_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: true
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lead_forms_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: true
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
        ]
      }
      lead_sources: {
        Row: {
          active: boolean
          campaign_id: string | null
          config: Json
          created_at: string
          created_by: string | null
          id: string
          kind: string
          label: string
          manufacturer_id: string
          short_code: string | null
        }
        Insert: {
          active?: boolean
          campaign_id?: string | null
          config?: Json
          created_at?: string
          created_by?: string | null
          id?: string
          kind: string
          label: string
          manufacturer_id: string
          short_code?: string | null
        }
        Update: {
          active?: boolean
          campaign_id?: string | null
          config?: Json
          created_at?: string
          created_by?: string | null
          id?: string
          kind?: string
          label?: string
          manufacturer_id?: string
          short_code?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "lead_sources_campaign_id_fkey"
            columns: ["campaign_id"]
            isOneToOne: false
            referencedRelation: "campaigns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lead_sources_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lead_sources_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
        ]
      }
      manufacturers: {
        Row: {
          address: string | null
          city: string | null
          created_at: string
          email: string | null
          fit_config_version: number
          fit_weights: Json
          gstin: string | null
          id: string
          legal_name: string | null
          logo_path: string | null
          name: string
          order_seq: number
          phone: string | null
          quote_prefix: string
          quote_seq: number
          settings: Json
          state: string
          state_code: string | null
          whatsapp_display_number: string | null
          whatsapp_phone_number_id: string | null
        }
        Insert: {
          address?: string | null
          city?: string | null
          created_at?: string
          email?: string | null
          fit_config_version?: number
          fit_weights?: Json
          gstin?: string | null
          id?: string
          legal_name?: string | null
          logo_path?: string | null
          name: string
          order_seq?: number
          phone?: string | null
          quote_prefix?: string
          quote_seq?: number
          settings?: Json
          state: string
          state_code?: string | null
          whatsapp_display_number?: string | null
          whatsapp_phone_number_id?: string | null
        }
        Update: {
          address?: string | null
          city?: string | null
          created_at?: string
          email?: string | null
          fit_config_version?: number
          fit_weights?: Json
          gstin?: string | null
          id?: string
          legal_name?: string | null
          logo_path?: string | null
          name?: string
          order_seq?: number
          phone?: string | null
          quote_prefix?: string
          quote_seq?: number
          settings?: Json
          state?: string
          state_code?: string | null
          whatsapp_display_number?: string | null
          whatsapp_phone_number_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "manufacturers_state_code_fkey"
            columns: ["state_code"]
            isOneToOne: false
            referencedRelation: "india_states"
            referencedColumns: ["code"]
          },
        ]
      }
      merge_candidates: {
        Row: {
          campaign_id: string | null
          candidate_prospect_id: string | null
          created_at: string
          decision_note: string | null
          id: string
          manufacturer_id: string
          prospect_id: string
          raw_record_id: string
          resolved_at: string | null
          resolved_by: string | null
          similarity: number
          status: string
        }
        Insert: {
          campaign_id?: string | null
          candidate_prospect_id?: string | null
          created_at?: string
          decision_note?: string | null
          id?: string
          manufacturer_id: string
          prospect_id: string
          raw_record_id: string
          resolved_at?: string | null
          resolved_by?: string | null
          similarity: number
          status?: string
        }
        Update: {
          campaign_id?: string | null
          candidate_prospect_id?: string | null
          created_at?: string
          decision_note?: string | null
          id?: string
          manufacturer_id?: string
          prospect_id?: string
          raw_record_id?: string
          resolved_at?: string | null
          resolved_by?: string | null
          similarity?: number
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "merge_candidates_campaign_id_fkey"
            columns: ["campaign_id"]
            isOneToOne: false
            referencedRelation: "campaigns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "merge_candidates_candidate_prospect_id_fkey"
            columns: ["candidate_prospect_id"]
            isOneToOne: false
            referencedRelation: "prospects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "merge_candidates_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "merge_candidates_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
          {
            foreignKeyName: "merge_candidates_prospect_id_fkey"
            columns: ["prospect_id"]
            isOneToOne: false
            referencedRelation: "prospects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "merge_candidates_raw_record_id_fkey"
            columns: ["raw_record_id"]
            isOneToOne: false
            referencedRelation: "raw_records"
            referencedColumns: ["id"]
          },
        ]
      }
      message_templates: {
        Row: {
          body: string
          category: string
          created_at: string
          id: string
          language: string
          manufacturer_id: string | null
          meta_status: Database["public"]["Enums"]["template_status"]
          meta_template_id: string | null
          name: string
          purpose: string | null
          rejection_reason: string | null
          usage_count: number
          variables: string[]
        }
        Insert: {
          body: string
          category?: string
          created_at?: string
          id?: string
          language?: string
          manufacturer_id?: string | null
          meta_status?: Database["public"]["Enums"]["template_status"]
          meta_template_id?: string | null
          name: string
          purpose?: string | null
          rejection_reason?: string | null
          usage_count?: number
          variables?: string[]
        }
        Update: {
          body?: string
          category?: string
          created_at?: string
          id?: string
          language?: string
          manufacturer_id?: string | null
          meta_status?: Database["public"]["Enums"]["template_status"]
          meta_template_id?: string | null
          name?: string
          purpose?: string | null
          rejection_reason?: string | null
          usage_count?: number
          variables?: string[]
        }
        Relationships: [
          {
            foreignKeyName: "message_templates_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "message_templates_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
        ]
      }
      messages: {
        Row: {
          actor: Database["public"]["Enums"]["message_actor"]
          actor_user_id: string | null
          ai_action_id: string | null
          attempts: number
          body: string | null
          conversation_id: string
          created_at: string
          delivered_at: string | null
          direction: Database["public"]["Enums"]["message_direction"]
          error: string | null
          failed_at: string | null
          id: string
          idempotency_key: string | null
          interactive: Json | null
          manufacturer_id: string
          media_filename: string | null
          media_mime: string | null
          media_path: string | null
          media_type: string | null
          provider_message_id: string | null
          read_at: string | null
          sent_at: string | null
          status: Database["public"]["Enums"]["message_status"]
          template_id: string | null
          template_params: Json | null
          turn_id: string | null
        }
        Insert: {
          actor: Database["public"]["Enums"]["message_actor"]
          actor_user_id?: string | null
          ai_action_id?: string | null
          attempts?: number
          body?: string | null
          conversation_id: string
          created_at?: string
          delivered_at?: string | null
          direction: Database["public"]["Enums"]["message_direction"]
          error?: string | null
          failed_at?: string | null
          id?: string
          idempotency_key?: string | null
          interactive?: Json | null
          manufacturer_id: string
          media_filename?: string | null
          media_mime?: string | null
          media_path?: string | null
          media_type?: string | null
          provider_message_id?: string | null
          read_at?: string | null
          sent_at?: string | null
          status: Database["public"]["Enums"]["message_status"]
          template_id?: string | null
          template_params?: Json | null
          turn_id?: string | null
        }
        Update: {
          actor?: Database["public"]["Enums"]["message_actor"]
          actor_user_id?: string | null
          ai_action_id?: string | null
          attempts?: number
          body?: string | null
          conversation_id?: string
          created_at?: string
          delivered_at?: string | null
          direction?: Database["public"]["Enums"]["message_direction"]
          error?: string | null
          failed_at?: string | null
          id?: string
          idempotency_key?: string | null
          interactive?: Json | null
          manufacturer_id?: string
          media_filename?: string | null
          media_mime?: string | null
          media_path?: string | null
          media_type?: string | null
          provider_message_id?: string | null
          read_at?: string | null
          sent_at?: string | null
          status?: Database["public"]["Enums"]["message_status"]
          template_id?: string | null
          template_params?: Json | null
          turn_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "messages_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "messages_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "messages_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
          {
            foreignKeyName: "messages_template_id_fkey"
            columns: ["template_id"]
            isOneToOne: false
            referencedRelation: "message_templates"
            referencedColumns: ["id"]
          },
        ]
      }
      meta_assets: {
        Row: {
          ad_account_id: string | null
          amount_spent_paise: number | null
          business_id: string | null
          business_verification: string
          dataset_id: string | null
          go_live: Json | null
          go_live_passed_at: string | null
          health: Json
          insights_synced_at: string | null
          last_checked_at: string | null
          manufacturer_id: string
          page_id: string | null
          purchase_check: Json | null
          purchase_override: boolean
          purchase_override_reason: string | null
          spend_cap_paise: number | null
          spend_cap_synced_at: string | null
          status: string
          sync_error: string | null
          token_ref: string
          updated_at: string
          waba_id: string | null
        }
        Insert: {
          ad_account_id?: string | null
          amount_spent_paise?: number | null
          business_id?: string | null
          business_verification?: string
          dataset_id?: string | null
          go_live?: Json | null
          go_live_passed_at?: string | null
          health?: Json
          insights_synced_at?: string | null
          last_checked_at?: string | null
          manufacturer_id: string
          page_id?: string | null
          purchase_check?: Json | null
          purchase_override?: boolean
          purchase_override_reason?: string | null
          spend_cap_paise?: number | null
          spend_cap_synced_at?: string | null
          status?: string
          sync_error?: string | null
          token_ref?: string
          updated_at?: string
          waba_id?: string | null
        }
        Update: {
          ad_account_id?: string | null
          amount_spent_paise?: number | null
          business_id?: string | null
          business_verification?: string
          dataset_id?: string | null
          go_live?: Json | null
          go_live_passed_at?: string | null
          health?: Json
          insights_synced_at?: string | null
          last_checked_at?: string | null
          manufacturer_id?: string
          page_id?: string | null
          purchase_check?: Json | null
          purchase_override?: boolean
          purchase_override_reason?: string | null
          spend_cap_paise?: number | null
          spend_cap_synced_at?: string | null
          status?: string
          sync_error?: string | null
          token_ref?: string
          updated_at?: string
          waba_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "meta_assets_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: true
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "meta_assets_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: true
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
        ]
      }
      meta_conversion_events: {
        Row: {
          attempts: number
          created_at: string
          ctwa_clid: string
          error: string | null
          event_key: string
          event_name: string
          event_time: string
          id: string
          manufacturer_id: string
          order_id: string | null
          prospect_id: string
          response: Json | null
          sent_at: string | null
          status: string
          value_paise: number | null
        }
        Insert: {
          attempts?: number
          created_at?: string
          ctwa_clid: string
          error?: string | null
          event_key: string
          event_name: string
          event_time?: string
          id?: string
          manufacturer_id: string
          order_id?: string | null
          prospect_id: string
          response?: Json | null
          sent_at?: string | null
          status?: string
          value_paise?: number | null
        }
        Update: {
          attempts?: number
          created_at?: string
          ctwa_clid?: string
          error?: string | null
          event_key?: string
          event_name?: string
          event_time?: string
          id?: string
          manufacturer_id?: string
          order_id?: string | null
          prospect_id?: string
          response?: Json | null
          sent_at?: string | null
          status?: string
          value_paise?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "meta_conversion_events_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "meta_conversion_events_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
          {
            foreignKeyName: "meta_conversion_events_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "meta_conversion_events_prospect_id_fkey"
            columns: ["prospect_id"]
            isOneToOne: false
            referencedRelation: "prospects"
            referencedColumns: ["id"]
          },
        ]
      }
      negotiation_offers: {
        Row: {
          by_party: string
          counter_paise: number | null
          created_at: string
          decision: Database["public"]["Enums"]["offer_decision"]
          id: string
          manufacturer_id: string
          negotiation_id: string
          price_paise: number
          qty: number
          rule_snapshot: Json
          turn_id: string | null
        }
        Insert: {
          by_party: string
          counter_paise?: number | null
          created_at?: string
          decision: Database["public"]["Enums"]["offer_decision"]
          id?: string
          manufacturer_id: string
          negotiation_id: string
          price_paise: number
          qty: number
          rule_snapshot?: Json
          turn_id?: string | null
        }
        Update: {
          by_party?: string
          counter_paise?: number | null
          created_at?: string
          decision?: Database["public"]["Enums"]["offer_decision"]
          id?: string
          manufacturer_id?: string
          negotiation_id?: string
          price_paise?: number
          qty?: number
          rule_snapshot?: Json
          turn_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "negotiation_offers_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "negotiation_offers_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
          {
            foreignKeyName: "negotiation_offers_negotiation_id_fkey"
            columns: ["negotiation_id"]
            isOneToOne: false
            referencedRelation: "negotiations"
            referencedColumns: ["id"]
          },
        ]
      }
      negotiations: {
        Row: {
          agreed_price_paise: number | null
          conversation_id: string | null
          created_at: string
          id: string
          last_floor_paise: number | null
          manufacturer_id: string
          payment_terms: string | null
          product_id: string
          prospect_id: string
          qty: number
          status: Database["public"]["Enums"]["negotiation_status"]
          updated_at: string
        }
        Insert: {
          agreed_price_paise?: number | null
          conversation_id?: string | null
          created_at?: string
          id?: string
          last_floor_paise?: number | null
          manufacturer_id: string
          payment_terms?: string | null
          product_id: string
          prospect_id: string
          qty: number
          status?: Database["public"]["Enums"]["negotiation_status"]
          updated_at?: string
        }
        Update: {
          agreed_price_paise?: number | null
          conversation_id?: string | null
          created_at?: string
          id?: string
          last_floor_paise?: number | null
          manufacturer_id?: string
          payment_terms?: string | null
          product_id?: string
          prospect_id?: string
          qty?: number
          status?: Database["public"]["Enums"]["negotiation_status"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "negotiations_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "negotiations_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "negotiations_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
          {
            foreignKeyName: "negotiations_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "negotiations_prospect_id_fkey"
            columns: ["prospect_id"]
            isOneToOne: false
            referencedRelation: "prospects"
            referencedColumns: ["id"]
          },
        ]
      }
      notifications: {
        Row: {
          body: string | null
          channels: string[]
          created_at: string
          data: Json
          dedupe_key: string | null
          emailed_at: string | null
          id: string
          kind: string
          link: string | null
          manufacturer_id: string | null
          pushed_at: string | null
          read_at: string | null
          title: string
          user_id: string
        }
        Insert: {
          body?: string | null
          channels?: string[]
          created_at?: string
          data?: Json
          dedupe_key?: string | null
          emailed_at?: string | null
          id?: string
          kind: string
          link?: string | null
          manufacturer_id?: string | null
          pushed_at?: string | null
          read_at?: string | null
          title: string
          user_id: string
        }
        Update: {
          body?: string | null
          channels?: string[]
          created_at?: string
          data?: Json
          dedupe_key?: string | null
          emailed_at?: string | null
          id?: string
          kind?: string
          link?: string | null
          manufacturer_id?: string | null
          pushed_at?: string | null
          read_at?: string | null
          title?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "notifications_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notifications_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
        ]
      }
      order_items: {
        Row: {
          id: string
          line_total_paise: number
          manufacturer_id: string
          order_id: string
          product_id: string
          qty: number
          tax_paise: number
          unit_price_paise: number
        }
        Insert: {
          id?: string
          line_total_paise: number
          manufacturer_id: string
          order_id: string
          product_id: string
          qty: number
          tax_paise?: number
          unit_price_paise: number
        }
        Update: {
          id?: string
          line_total_paise?: number
          manufacturer_id?: string
          order_id?: string
          product_id?: string
          qty?: number
          tax_paise?: number
          unit_price_paise?: number
        }
        Relationships: [
          {
            foreignKeyName: "order_items_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_items_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
          {
            foreignKeyName: "order_items_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_items_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      orders: {
        Row: {
          confirmed_at: string
          confirmed_by: string | null
          created_at: string
          id: string
          manufacturer_id: string
          number: string
          ordered_on: string
          override_reason: string | null
          po_id: string | null
          prospect_id: string
          quotation_id: string | null
          status: Database["public"]["Enums"]["order_status"]
          total_paise: number
        }
        Insert: {
          confirmed_at?: string
          confirmed_by?: string | null
          created_at?: string
          id?: string
          manufacturer_id: string
          number: string
          ordered_on?: string
          override_reason?: string | null
          po_id?: string | null
          prospect_id: string
          quotation_id?: string | null
          status?: Database["public"]["Enums"]["order_status"]
          total_paise: number
        }
        Update: {
          confirmed_at?: string
          confirmed_by?: string | null
          created_at?: string
          id?: string
          manufacturer_id?: string
          number?: string
          ordered_on?: string
          override_reason?: string | null
          po_id?: string | null
          prospect_id?: string
          quotation_id?: string | null
          status?: Database["public"]["Enums"]["order_status"]
          total_paise?: number
        }
        Relationships: [
          {
            foreignKeyName: "orders_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
          {
            foreignKeyName: "orders_po_id_fkey"
            columns: ["po_id"]
            isOneToOne: true
            referencedRelation: "purchase_orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_prospect_id_fkey"
            columns: ["prospect_id"]
            isOneToOne: false
            referencedRelation: "prospects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_quotation_id_fkey"
            columns: ["quotation_id"]
            isOneToOne: false
            referencedRelation: "quotations"
            referencedColumns: ["id"]
          },
        ]
      }
      payments: {
        Row: {
          amount_paise: number
          due_date: string | null
          id: string
          manufacturer_id: string
          order_id: string
          paid_at: string | null
          reference: string | null
          status: Database["public"]["Enums"]["payment_status"]
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          amount_paise: number
          due_date?: string | null
          id?: string
          manufacturer_id: string
          order_id: string
          paid_at?: string | null
          reference?: string | null
          status?: Database["public"]["Enums"]["payment_status"]
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          amount_paise?: number
          due_date?: string | null
          id?: string
          manufacturer_id?: string
          order_id?: string
          paid_at?: string | null
          reference?: string | null
          status?: Database["public"]["Enums"]["payment_status"]
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "payments_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
          {
            foreignKeyName: "payments_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      plans: {
        Row: {
          active: boolean
          code: string
          created_at: string
          features: string[]
          is_featured: boolean
          limits: Json
          monthly_price_paise: number
          name: string
          sort_order: number
          tagline: string | null
          yearly_price_paise: number
        }
        Insert: {
          active?: boolean
          code: string
          created_at?: string
          features?: string[]
          is_featured?: boolean
          limits?: Json
          monthly_price_paise: number
          name: string
          sort_order?: number
          tagline?: string | null
          yearly_price_paise: number
        }
        Update: {
          active?: boolean
          code?: string
          created_at?: string
          features?: string[]
          is_featured?: boolean
          limits?: Json
          monthly_price_paise?: number
          name?: string
          sort_order?: number
          tagline?: string | null
          yearly_price_paise?: number
        }
        Relationships: []
      }
      product_events: {
        Row: {
          created_at: string
          id: number
          manufacturer_id: string | null
          name: string
          properties: Json
          user_id: string | null
        }
        Insert: {
          created_at?: string
          id?: never
          manufacturer_id?: string | null
          name: string
          properties?: Json
          user_id?: string | null
        }
        Update: {
          created_at?: string
          id?: never
          manufacturer_id?: string | null
          name?: string
          properties?: Json
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "product_events_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "product_events_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
        ]
      }
      products: {
        Row: {
          category: string | null
          certifications: string[]
          cost_paise: number | null
          created_at: string
          description: string | null
          distributor_price_paise: number | null
          enhanced: Json | null
          gst_rate: number
          hsn_code: string | null
          id: string
          image_paths: string[]
          in_stock: boolean
          manufacturer_id: string
          moq: number
          mrp_paise: number | null
          name: string
          photo_read: Json | null
          sku: string
          source_document_id: string | null
          specs: Json
          status: string
          unit: string
          updated_at: string
        }
        Insert: {
          category?: string | null
          certifications?: string[]
          cost_paise?: number | null
          created_at?: string
          description?: string | null
          distributor_price_paise?: number | null
          enhanced?: Json | null
          gst_rate?: number
          hsn_code?: string | null
          id?: string
          image_paths?: string[]
          in_stock?: boolean
          manufacturer_id: string
          moq?: number
          mrp_paise?: number | null
          name: string
          photo_read?: Json | null
          sku: string
          source_document_id?: string | null
          specs?: Json
          status?: string
          unit?: string
          updated_at?: string
        }
        Update: {
          category?: string | null
          certifications?: string[]
          cost_paise?: number | null
          created_at?: string
          description?: string | null
          distributor_price_paise?: number | null
          enhanced?: Json | null
          gst_rate?: number
          hsn_code?: string | null
          id?: string
          image_paths?: string[]
          in_stock?: boolean
          manufacturer_id?: string
          moq?: number
          mrp_paise?: number | null
          name?: string
          photo_read?: Json | null
          sku?: string
          source_document_id?: string | null
          specs?: Json
          status?: string
          unit?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "products_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "products_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
          {
            foreignKeyName: "products_source_document_id_fkey"
            columns: ["source_document_id"]
            isOneToOne: false
            referencedRelation: "documents"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          active: boolean
          approval_limit_paise: number | null
          created_at: string
          email: string | null
          full_name: string | null
          manufacturer_id: string | null
          permissions: string[]
          phone: string | null
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Insert: {
          active?: boolean
          approval_limit_paise?: number | null
          created_at?: string
          email?: string | null
          full_name?: string | null
          manufacturer_id?: string | null
          permissions?: string[]
          phone?: string | null
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          active?: boolean
          approval_limit_paise?: number | null
          created_at?: string
          email?: string | null
          full_name?: string | null
          manufacturer_id?: string | null
          permissions?: string[]
          phone?: string | null
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "profiles_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "profiles_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
        ]
      }
      prompt_versions: {
        Row: {
          active: boolean
          agent: string
          created_at: string
          id: string
          model: string | null
          notes: string | null
          system_prompt: string
          version: number
        }
        Insert: {
          active?: boolean
          agent: string
          created_at?: string
          id?: string
          model?: string | null
          notes?: string | null
          system_prompt: string
          version: number
        }
        Update: {
          active?: boolean
          agent?: string
          created_at?: string
          id?: string
          model?: string | null
          notes?: string | null
          system_prompt?: string
          version?: number
        }
        Relationships: []
      }
      prospect_attributions: {
        Row: {
          ad_id: string | null
          adset_id: string | null
          campaign_id: string | null
          created_at: string
          ctwa_clid: string | null
          external_id: string
          headline: string | null
          id: string
          is_first_touch: boolean
          kind: string
          lead_source_id: string | null
          manufacturer_id: string
          payload: Json
          prospect_id: string
          source_type: string | null
        }
        Insert: {
          ad_id?: string | null
          adset_id?: string | null
          campaign_id?: string | null
          created_at?: string
          ctwa_clid?: string | null
          external_id: string
          headline?: string | null
          id?: string
          is_first_touch?: boolean
          kind: string
          lead_source_id?: string | null
          manufacturer_id: string
          payload?: Json
          prospect_id: string
          source_type?: string | null
        }
        Update: {
          ad_id?: string | null
          adset_id?: string | null
          campaign_id?: string | null
          created_at?: string
          ctwa_clid?: string | null
          external_id?: string
          headline?: string | null
          id?: string
          is_first_touch?: boolean
          kind?: string
          lead_source_id?: string | null
          manufacturer_id?: string
          payload?: Json
          prospect_id?: string
          source_type?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "prospect_attributions_campaign_id_fkey"
            columns: ["campaign_id"]
            isOneToOne: false
            referencedRelation: "campaigns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "prospect_attributions_lead_source_id_fkey"
            columns: ["lead_source_id"]
            isOneToOne: false
            referencedRelation: "lead_sources"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "prospect_attributions_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "prospect_attributions_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
          {
            foreignKeyName: "prospect_attributions_prospect_id_fkey"
            columns: ["prospect_id"]
            isOneToOne: false
            referencedRelation: "prospects"
            referencedColumns: ["id"]
          },
        ]
      }
      prospect_events: {
        Row: {
          actor_id: string | null
          body: string | null
          client_ts: string | null
          created_at: string
          data: Json
          from_stage: Database["public"]["Enums"]["prospect_stage"] | null
          id: string
          kind: string
          manufacturer_id: string
          prospect_id: string
          to_stage: Database["public"]["Enums"]["prospect_stage"] | null
        }
        Insert: {
          actor_id?: string | null
          body?: string | null
          client_ts?: string | null
          created_at?: string
          data?: Json
          from_stage?: Database["public"]["Enums"]["prospect_stage"] | null
          id?: string
          kind: string
          manufacturer_id: string
          prospect_id: string
          to_stage?: Database["public"]["Enums"]["prospect_stage"] | null
        }
        Update: {
          actor_id?: string | null
          body?: string | null
          client_ts?: string | null
          created_at?: string
          data?: Json
          from_stage?: Database["public"]["Enums"]["prospect_stage"] | null
          id?: string
          kind?: string
          manufacturer_id?: string
          prospect_id?: string
          to_stage?: Database["public"]["Enums"]["prospect_stage"] | null
        }
        Relationships: [
          {
            foreignKeyName: "prospect_events_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "prospect_events_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
          {
            foreignKeyName: "prospect_events_prospect_id_fkey"
            columns: ["prospect_id"]
            isOneToOne: false
            referencedRelation: "prospects"
            referencedColumns: ["id"]
          },
        ]
      }
      prospect_reviews: {
        Row: {
          action: string
          actor_id: string | null
          created_at: string
          data: Json
          from_status: Database["public"]["Enums"]["review_status"] | null
          id: number
          manufacturer_id: string
          prospect_id: string
          reason: string | null
          to_status: Database["public"]["Enums"]["review_status"] | null
        }
        Insert: {
          action: string
          actor_id?: string | null
          created_at?: string
          data?: Json
          from_status?: Database["public"]["Enums"]["review_status"] | null
          id?: never
          manufacturer_id: string
          prospect_id: string
          reason?: string | null
          to_status?: Database["public"]["Enums"]["review_status"] | null
        }
        Update: {
          action?: string
          actor_id?: string | null
          created_at?: string
          data?: Json
          from_status?: Database["public"]["Enums"]["review_status"] | null
          id?: never
          manufacturer_id?: string
          prospect_id?: string
          reason?: string | null
          to_status?: Database["public"]["Enums"]["review_status"] | null
        }
        Relationships: [
          {
            foreignKeyName: "prospect_reviews_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "prospect_reviews_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
          {
            foreignKeyName: "prospect_reviews_prospect_id_fkey"
            columns: ["prospect_id"]
            isOneToOne: false
            referencedRelation: "prospects"
            referencedColumns: ["id"]
          },
        ]
      }
      prospects: {
        Row: {
          address: string | null
          assigned_rep_id: string | null
          attention_reason: string | null
          campaign_id: string | null
          category: string | null
          category_confidence: number | null
          city: string | null
          confidence: string
          created_at: string
          first_lead_source_id: string | null
          first_source: string | null
          fit_breakdown: Json
          fit_config_version: number | null
          fit_score: number | null
          geo: unknown
          gstin: string | null
          id: string
          is_customer: boolean
          is_stale: boolean
          last_checked_at: string | null
          lat: number | null
          lng: number | null
          lost_reason: string | null
          lost_reason_at: string | null
          lost_reason_by: string | null
          manufacturer_id: string
          merged_into: string | null
          name: string
          normalized_name: string | null
          outreach_approved: boolean
          outreach_approved_at: string | null
          pincode: string | null
          pipeline_step: string
          qualification: Json
          ref_code: string | null
          research: Json
          review_flags: string[]
          review_note: string | null
          review_status: Database["public"]["Enums"]["review_status"]
          reviewed_at: string | null
          reviewed_by: string | null
          signals: Json
          source_id: string | null
          source_url: string | null
          stage: Database["public"]["Enums"]["prospect_stage"]
          stage_changed_at: string
          state: string | null
          type: string
          updated_at: string
          website: string | null
        }
        Insert: {
          address?: string | null
          assigned_rep_id?: string | null
          attention_reason?: string | null
          campaign_id?: string | null
          category?: string | null
          category_confidence?: number | null
          city?: string | null
          confidence?: string
          created_at?: string
          first_lead_source_id?: string | null
          first_source?: string | null
          fit_breakdown?: Json
          fit_config_version?: number | null
          fit_score?: number | null
          geo?: unknown
          gstin?: string | null
          id?: string
          is_customer?: boolean
          is_stale?: boolean
          last_checked_at?: string | null
          lat?: number | null
          lng?: number | null
          lost_reason?: string | null
          lost_reason_at?: string | null
          lost_reason_by?: string | null
          manufacturer_id: string
          merged_into?: string | null
          name: string
          normalized_name?: string | null
          outreach_approved?: boolean
          outreach_approved_at?: string | null
          pincode?: string | null
          pipeline_step?: string
          qualification?: Json
          ref_code?: string | null
          research?: Json
          review_flags?: string[]
          review_note?: string | null
          review_status?: Database["public"]["Enums"]["review_status"]
          reviewed_at?: string | null
          reviewed_by?: string | null
          signals?: Json
          source_id?: string | null
          source_url?: string | null
          stage?: Database["public"]["Enums"]["prospect_stage"]
          stage_changed_at?: string
          state?: string | null
          type?: string
          updated_at?: string
          website?: string | null
        }
        Update: {
          address?: string | null
          assigned_rep_id?: string | null
          attention_reason?: string | null
          campaign_id?: string | null
          category?: string | null
          category_confidence?: number | null
          city?: string | null
          confidence?: string
          created_at?: string
          first_lead_source_id?: string | null
          first_source?: string | null
          fit_breakdown?: Json
          fit_config_version?: number | null
          fit_score?: number | null
          geo?: unknown
          gstin?: string | null
          id?: string
          is_customer?: boolean
          is_stale?: boolean
          last_checked_at?: string | null
          lat?: number | null
          lng?: number | null
          lost_reason?: string | null
          lost_reason_at?: string | null
          lost_reason_by?: string | null
          manufacturer_id?: string
          merged_into?: string | null
          name?: string
          normalized_name?: string | null
          outreach_approved?: boolean
          outreach_approved_at?: string | null
          pincode?: string | null
          pipeline_step?: string
          qualification?: Json
          ref_code?: string | null
          research?: Json
          review_flags?: string[]
          review_note?: string | null
          review_status?: Database["public"]["Enums"]["review_status"]
          reviewed_at?: string | null
          reviewed_by?: string | null
          signals?: Json
          source_id?: string | null
          source_url?: string | null
          stage?: Database["public"]["Enums"]["prospect_stage"]
          stage_changed_at?: string
          state?: string | null
          type?: string
          updated_at?: string
          website?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "prospects_campaign_id_fkey"
            columns: ["campaign_id"]
            isOneToOne: false
            referencedRelation: "campaigns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "prospects_first_lead_source_id_fkey"
            columns: ["first_lead_source_id"]
            isOneToOne: false
            referencedRelation: "lead_sources"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "prospects_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "prospects_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
          {
            foreignKeyName: "prospects_merged_into_fkey"
            columns: ["merged_into"]
            isOneToOne: false
            referencedRelation: "prospects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "prospects_source_id_fkey"
            columns: ["source_id"]
            isOneToOne: false
            referencedRelation: "sources"
            referencedColumns: ["id"]
          },
        ]
      }
      purchase_orders: {
        Row: {
          confidence: number | null
          created_at: string
          diffs: Json
          error: string | null
          field_confidence: Json | null
          file_path: string
          id: string
          manufacturer_id: string
          match_status: Database["public"]["Enums"]["po_match_status"]
          message_id: string | null
          mime_type: string | null
          parsed: Json | null
          prospect_id: string
          quotation_id: string | null
          status: string
          uploaded_by: string | null
        }
        Insert: {
          confidence?: number | null
          created_at?: string
          diffs?: Json
          error?: string | null
          field_confidence?: Json | null
          file_path: string
          id?: string
          manufacturer_id: string
          match_status?: Database["public"]["Enums"]["po_match_status"]
          message_id?: string | null
          mime_type?: string | null
          parsed?: Json | null
          prospect_id: string
          quotation_id?: string | null
          status?: string
          uploaded_by?: string | null
        }
        Update: {
          confidence?: number | null
          created_at?: string
          diffs?: Json
          error?: string | null
          field_confidence?: Json | null
          file_path?: string
          id?: string
          manufacturer_id?: string
          match_status?: Database["public"]["Enums"]["po_match_status"]
          message_id?: string | null
          mime_type?: string | null
          parsed?: Json | null
          prospect_id?: string
          quotation_id?: string | null
          status?: string
          uploaded_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "purchase_orders_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_orders_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
          {
            foreignKeyName: "purchase_orders_message_id_fkey"
            columns: ["message_id"]
            isOneToOne: true
            referencedRelation: "messages"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_orders_prospect_id_fkey"
            columns: ["prospect_id"]
            isOneToOne: false
            referencedRelation: "prospects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_orders_quotation_id_fkey"
            columns: ["quotation_id"]
            isOneToOne: false
            referencedRelation: "quotations"
            referencedColumns: ["id"]
          },
        ]
      }
      push_subscriptions: {
        Row: {
          auth: string
          created_at: string
          endpoint: string
          id: string
          p256dh: string
          user_agent: string | null
          user_id: string
        }
        Insert: {
          auth: string
          created_at?: string
          endpoint: string
          id?: string
          p256dh: string
          user_agent?: string | null
          user_id: string
        }
        Update: {
          auth?: string
          created_at?: string
          endpoint?: string
          id?: string
          p256dh?: string
          user_agent?: string | null
          user_id?: string
        }
        Relationships: []
      }
      quotations: {
        Row: {
          contact_id: string | null
          created_at: string
          created_by: string | null
          id: string
          lines: Json
          manufacturer_id: string
          negotiation_id: string | null
          notes: string | null
          number: string
          payment_terms: string | null
          pdf_path: string | null
          prospect_id: string
          sent_at: string | null
          shipping_paise: number
          status: Database["public"]["Enums"]["quotation_status"]
          subtotal_paise: number
          tax_mode: string
          tax_paise: number
          total_paise: number
          valid_until: string
          version: number
        }
        Insert: {
          contact_id?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          lines: Json
          manufacturer_id: string
          negotiation_id?: string | null
          notes?: string | null
          number: string
          payment_terms?: string | null
          pdf_path?: string | null
          prospect_id: string
          sent_at?: string | null
          shipping_paise?: number
          status?: Database["public"]["Enums"]["quotation_status"]
          subtotal_paise: number
          tax_mode: string
          tax_paise: number
          total_paise: number
          valid_until: string
          version?: number
        }
        Update: {
          contact_id?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          lines?: Json
          manufacturer_id?: string
          negotiation_id?: string | null
          notes?: string | null
          number?: string
          payment_terms?: string | null
          pdf_path?: string | null
          prospect_id?: string
          sent_at?: string | null
          shipping_paise?: number
          status?: Database["public"]["Enums"]["quotation_status"]
          subtotal_paise?: number
          tax_mode?: string
          tax_paise?: number
          total_paise?: number
          valid_until?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "quotations_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quotations_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quotations_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
          {
            foreignKeyName: "quotations_negotiation_id_fkey"
            columns: ["negotiation_id"]
            isOneToOne: false
            referencedRelation: "negotiations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quotations_prospect_id_fkey"
            columns: ["prospect_id"]
            isOneToOne: false
            referencedRelation: "prospects"
            referencedColumns: ["id"]
          },
        ]
      }
      raw_records: {
        Row: {
          campaign_id: string
          created_at: string
          error: string | null
          external_id: string
          id: string
          manufacturer_id: string
          payload: Json
          prospect_id: string | null
          source_id: string
          status: string
        }
        Insert: {
          campaign_id: string
          created_at?: string
          error?: string | null
          external_id: string
          id?: string
          manufacturer_id: string
          payload: Json
          prospect_id?: string | null
          source_id: string
          status?: string
        }
        Update: {
          campaign_id?: string
          created_at?: string
          error?: string | null
          external_id?: string
          id?: string
          manufacturer_id?: string
          payload?: Json
          prospect_id?: string | null
          source_id?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "raw_records_campaign_id_fkey"
            columns: ["campaign_id"]
            isOneToOne: false
            referencedRelation: "campaigns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "raw_records_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "raw_records_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
          {
            foreignKeyName: "raw_records_prospect_fk"
            columns: ["prospect_id"]
            isOneToOne: false
            referencedRelation: "prospects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "raw_records_source_id_fkey"
            columns: ["source_id"]
            isOneToOne: false
            referencedRelation: "sources"
            referencedColumns: ["id"]
          },
        ]
      }
      reorder_predictions: {
        Row: {
          avg_gap_days: number
          confidence: number
          id: string
          last_order_date: string
          manufacturer_id: string
          notified_for: string | null
          order_count: number
          predicted_date: string
          product_id: string
          prospect_id: string
          status: Database["public"]["Enums"]["reorder_status"]
          updated_at: string
        }
        Insert: {
          avg_gap_days: number
          confidence: number
          id?: string
          last_order_date: string
          manufacturer_id: string
          notified_for?: string | null
          order_count: number
          predicted_date: string
          product_id: string
          prospect_id: string
          status?: Database["public"]["Enums"]["reorder_status"]
          updated_at?: string
        }
        Update: {
          avg_gap_days?: number
          confidence?: number
          id?: string
          last_order_date?: string
          manufacturer_id?: string
          notified_for?: string | null
          order_count?: number
          predicted_date?: string
          product_id?: string
          prospect_id?: string
          status?: Database["public"]["Enums"]["reorder_status"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "reorder_predictions_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reorder_predictions_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
          {
            foreignKeyName: "reorder_predictions_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reorder_predictions_prospect_id_fkey"
            columns: ["prospect_id"]
            isOneToOne: false
            referencedRelation: "prospects"
            referencedColumns: ["id"]
          },
        ]
      }
      rep_tasks: {
        Row: {
          assigned_to: string | null
          closed_at: string | null
          closed_by: string | null
          closed_reason: string | null
          created_at: string
          detail: string | null
          due_at: string
          escalated_at: string | null
          id: string
          kind: string
          manufacturer_id: string
          prospect_id: string
          source: string
          status: string
          title: string
        }
        Insert: {
          assigned_to?: string | null
          closed_at?: string | null
          closed_by?: string | null
          closed_reason?: string | null
          created_at?: string
          detail?: string | null
          due_at: string
          escalated_at?: string | null
          id?: string
          kind?: string
          manufacturer_id: string
          prospect_id: string
          source?: string
          status?: string
          title: string
        }
        Update: {
          assigned_to?: string | null
          closed_at?: string | null
          closed_by?: string | null
          closed_reason?: string | null
          created_at?: string
          detail?: string | null
          due_at?: string
          escalated_at?: string | null
          id?: string
          kind?: string
          manufacturer_id?: string
          prospect_id?: string
          source?: string
          status?: string
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "rep_tasks_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "rep_tasks_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
          {
            foreignKeyName: "rep_tasks_prospect_id_fkey"
            columns: ["prospect_id"]
            isOneToOne: false
            referencedRelation: "prospects"
            referencedColumns: ["id"]
          },
        ]
      }
      shipments: {
        Row: {
          carrier: string | null
          delivered_at: string | null
          dispatched_at: string | null
          id: string
          manufacturer_id: string
          order_id: string
          status: Database["public"]["Enums"]["shipment_status"]
          tracking_ref: string | null
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          carrier?: string | null
          delivered_at?: string | null
          dispatched_at?: string | null
          id?: string
          manufacturer_id: string
          order_id: string
          status?: Database["public"]["Enums"]["shipment_status"]
          tracking_ref?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          carrier?: string | null
          delivered_at?: string | null
          dispatched_at?: string | null
          id?: string
          manufacturer_id?: string
          order_id?: string
          status?: Database["public"]["Enums"]["shipment_status"]
          tracking_ref?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "shipments_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shipments_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
          {
            foreignKeyName: "shipments_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      sources: {
        Row: {
          adapter: string
          config: Json
          created_at: string
          enabled: boolean
          id: string
          kind: string
          last_run_at: string | null
          lawful_basis: string | null
          name: string
          terms_note: string | null
        }
        Insert: {
          adapter: string
          config?: Json
          created_at?: string
          enabled?: boolean
          id?: string
          kind?: string
          last_run_at?: string | null
          lawful_basis?: string | null
          name: string
          terms_note?: string | null
        }
        Update: {
          adapter?: string
          config?: Json
          created_at?: string
          enabled?: boolean
          id?: string
          kind?: string
          last_run_at?: string | null
          lawful_basis?: string | null
          name?: string
          terms_note?: string | null
        }
        Relationships: []
      }
      stage_transitions: {
        Row: {
          from_stage: Database["public"]["Enums"]["prospect_stage"]
          to_stage: Database["public"]["Enums"]["prospect_stage"]
        }
        Insert: {
          from_stage: Database["public"]["Enums"]["prospect_stage"]
          to_stage: Database["public"]["Enums"]["prospect_stage"]
        }
        Update: {
          from_stage?: Database["public"]["Enums"]["prospect_stage"]
          to_stage?: Database["public"]["Enums"]["prospect_stage"]
        }
        Relationships: []
      }
      subscription_payments: {
        Row: {
          amount_paise: number
          application_id: string | null
          created_at: string
          currency: string
          id: string
          manufacturer_id: string | null
          paid_at: string | null
          provider: string
          provider_ref: string | null
          raw: Json
          status: string
        }
        Insert: {
          amount_paise: number
          application_id?: string | null
          created_at?: string
          currency?: string
          id?: string
          manufacturer_id?: string | null
          paid_at?: string | null
          provider?: string
          provider_ref?: string | null
          raw?: Json
          status?: string
        }
        Update: {
          amount_paise?: number
          application_id?: string | null
          created_at?: string
          currency?: string
          id?: string
          manufacturer_id?: string | null
          paid_at?: string | null
          provider?: string
          provider_ref?: string | null
          raw?: Json
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "subscription_payments_application_id_fkey"
            columns: ["application_id"]
            isOneToOne: false
            referencedRelation: "tenant_applications"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subscription_payments_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subscription_payments_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
        ]
      }
      subscriptions: {
        Row: {
          amount_paise: number
          application_id: string | null
          billing_cycle: string
          created_at: string
          current_period_end: string
          current_period_start: string
          id: string
          manufacturer_id: string
          plan_code: string
          status: string
          updated_at: string
        }
        Insert: {
          amount_paise: number
          application_id?: string | null
          billing_cycle: string
          created_at?: string
          current_period_end: string
          current_period_start: string
          id?: string
          manufacturer_id: string
          plan_code: string
          status?: string
          updated_at?: string
        }
        Update: {
          amount_paise?: number
          application_id?: string | null
          billing_cycle?: string
          created_at?: string
          current_period_end?: string
          current_period_start?: string
          id?: string
          manufacturer_id?: string
          plan_code?: string
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "subscriptions_application_id_fkey"
            columns: ["application_id"]
            isOneToOne: false
            referencedRelation: "tenant_applications"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subscriptions_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: true
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subscriptions_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: true
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
          {
            foreignKeyName: "subscriptions_plan_code_fkey"
            columns: ["plan_code"]
            isOneToOne: false
            referencedRelation: "plans"
            referencedColumns: ["code"]
          },
        ]
      }
      tenant_applications: {
        Row: {
          accepted_terms_at: string
          activated_at: string | null
          activated_by: string | null
          address: string | null
          amount_paise: number
          billing_cycle: string
          city: string | null
          company_email: string | null
          company_name: string
          company_phone: string | null
          created_at: string
          gstin: string | null
          id: string
          ip_hash: string | null
          legal_name: string | null
          manufacturer_id: string | null
          owner_email: string
          owner_name: string
          owner_phone: string
          owner_user_id: string | null
          plan_code: string
          rejected_at: string | null
          rejected_by: string | null
          rejection_reason: string | null
          state: string
          state_code: string | null
          status: string
          status_token_hash: string
          terms_version: string
          updated_at: string
          user_agent: string | null
          whatsapp_display_number: string | null
        }
        Insert: {
          accepted_terms_at: string
          activated_at?: string | null
          activated_by?: string | null
          address?: string | null
          amount_paise: number
          billing_cycle: string
          city?: string | null
          company_email?: string | null
          company_name: string
          company_phone?: string | null
          created_at?: string
          gstin?: string | null
          id?: string
          ip_hash?: string | null
          legal_name?: string | null
          manufacturer_id?: string | null
          owner_email: string
          owner_name: string
          owner_phone: string
          owner_user_id?: string | null
          plan_code: string
          rejected_at?: string | null
          rejected_by?: string | null
          rejection_reason?: string | null
          state: string
          state_code?: string | null
          status?: string
          status_token_hash: string
          terms_version: string
          updated_at?: string
          user_agent?: string | null
          whatsapp_display_number?: string | null
        }
        Update: {
          accepted_terms_at?: string
          activated_at?: string | null
          activated_by?: string | null
          address?: string | null
          amount_paise?: number
          billing_cycle?: string
          city?: string | null
          company_email?: string | null
          company_name?: string
          company_phone?: string | null
          created_at?: string
          gstin?: string | null
          id?: string
          ip_hash?: string | null
          legal_name?: string | null
          manufacturer_id?: string | null
          owner_email?: string
          owner_name?: string
          owner_phone?: string
          owner_user_id?: string | null
          plan_code?: string
          rejected_at?: string | null
          rejected_by?: string | null
          rejection_reason?: string | null
          state?: string
          state_code?: string | null
          status?: string
          status_token_hash?: string
          terms_version?: string
          updated_at?: string
          user_agent?: string | null
          whatsapp_display_number?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "tenant_applications_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tenant_applications_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
          {
            foreignKeyName: "tenant_applications_plan_code_fkey"
            columns: ["plan_code"]
            isOneToOne: false
            referencedRelation: "plans"
            referencedColumns: ["code"]
          },
          {
            foreignKeyName: "tenant_applications_state_code_fkey"
            columns: ["state_code"]
            isOneToOne: false
            referencedRelation: "india_states"
            referencedColumns: ["code"]
          },
        ]
      }
      territories: {
        Row: {
          cities: string[]
          created_at: string
          distributor_prospect_id: string | null
          id: string
          manufacturer_id: string
          name: string
          state: string | null
          status: string
        }
        Insert: {
          cities?: string[]
          created_at?: string
          distributor_prospect_id?: string | null
          id?: string
          manufacturer_id: string
          name: string
          state?: string | null
          status?: string
        }
        Update: {
          cities?: string[]
          created_at?: string
          distributor_prospect_id?: string | null
          id?: string
          manufacturer_id?: string
          name?: string
          state?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "territories_distributor_fk"
            columns: ["distributor_prospect_id"]
            isOneToOne: false
            referencedRelation: "prospects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "territories_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "territories_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
        ]
      }
      waitlist_entries: {
        Row: {
          application_id: string | null
          company: string | null
          created_at: string
          email: string
          id: number
          name: string | null
          phone: string | null
          source: string
        }
        Insert: {
          application_id?: string | null
          company?: string | null
          created_at?: string
          email: string
          id?: never
          name?: string | null
          phone?: string | null
          source?: string
        }
        Update: {
          application_id?: string | null
          company?: string | null
          created_at?: string
          email?: string
          id?: never
          name?: string | null
          phone?: string | null
          source?: string
        }
        Relationships: [
          {
            foreignKeyName: "waitlist_entries_application_fk"
            columns: ["application_id"]
            isOneToOne: false
            referencedRelation: "tenant_applications"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      v_ai_health: {
        Row: {
          approval_rate_pct: number | null
          approvals: number | null
          autonomy_rate_pct: number | null
          escalation_rate_pct: number | null
          manufacturer_id: string | null
          median_approval_turnaround_min: number | null
          turns: number | null
          validator_blocks: number | null
        }
        Relationships: []
      }
      v_city_conversion: {
        Row: {
          city: string | null
          contacted: number | null
          customers: number | null
          manufacturer_id: string | null
          prospects: number | null
          qualified: number | null
          revenue_paise: number | null
        }
        Relationships: [
          {
            foreignKeyName: "prospects_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "prospects_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
        ]
      }
      v_duplicate_stats: {
        Row: {
          campaign_id: string | null
          kept_separate: number | null
          manufacturer_id: string | null
          merged: number | null
          pending: number | null
        }
        Relationships: [
          {
            foreignKeyName: "merge_candidates_campaign_id_fkey"
            columns: ["campaign_id"]
            isOneToOne: false
            referencedRelation: "campaigns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "merge_candidates_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "merge_candidates_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
        ]
      }
      v_funnel: {
        Row: {
          campaign_id: string | null
          contacted: number | null
          conversations: number | null
          identified: number | null
          manufacturer_id: string | null
          ordered: number | null
          qualified: number | null
          quoted: number | null
        }
        Relationships: [
          {
            foreignKeyName: "prospects_campaign_id_fkey"
            columns: ["campaign_id"]
            isOneToOne: false
            referencedRelation: "campaigns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "prospects_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "prospects_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
        ]
      }
      v_reorder_rate: {
        Row: {
          customers: number | null
          manufacturer_id: string | null
          reorder_rate_pct: number | null
          repeat_customers: number | null
        }
        Relationships: [
          {
            foreignKeyName: "orders_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
        ]
      }
      v_revenue_monthly: {
        Row: {
          accounts: number | null
          manufacturer_id: string | null
          month: string | null
          orders: number | null
          revenue_paise: number | null
        }
        Relationships: [
          {
            foreignKeyName: "orders_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
        ]
      }
      v_review_stats: {
        Row: {
          approved: number | null
          campaign_id: string | null
          discovered: number | null
          manufacturer_id: string | null
          median_review_hours: number | null
          merged: number | null
          needs_review: number | null
          outreach_started: number | null
          pending_review: number | null
          rejected: number | null
        }
        Relationships: [
          {
            foreignKeyName: "prospects_campaign_id_fkey"
            columns: ["campaign_id"]
            isOneToOne: false
            referencedRelation: "campaigns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "prospects_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "manufacturers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "prospects_manufacturer_id_fkey"
            columns: ["manufacturer_id"]
            isOneToOne: false
            referencedRelation: "v_ai_health"
            referencedColumns: ["manufacturer_id"]
          },
        ]
      }
    }
    Functions: {
      accept_all_enhanced_photos: { Args: never; Returns: number }
      ad_ads_reviewed: {
        Args: { p_ad_campaign: string; p_ads: Json }
        Returns: undefined
      }
      ad_budget_changed_on: { Args: { p_ad_campaign: string }; Returns: string }
      ad_budget_guard: {
        Args: { p_extra_daily_paise: number; p_manufacturer: string }
        Returns: undefined
      }
      ad_budget_waits: { Args: { p_ad_campaign: string }; Returns: boolean }
      ad_campaign_images: { Args: { p_id: string }; Returns: string[] }
      ad_campaign_product: {
        Args: {
          p_campaign: Database["public"]["Tables"]["ad_campaigns"]["Row"]
        }
        Returns: string
      }
      ad_chats_overview: { Args: { p_days?: number }; Returns: Json }
      ad_check_copy: {
        Args: {
          p_body: string
          p_headline: string
          p_lang: string
          p_phrase: string
          p_prefilled: string
        }
        Returns: undefined
      }
      ad_check_questions: {
        Args: { p_lang: string; p_phrase: string; p_questions: string[] }
        Returns: undefined
      }
      ad_creative_context: { Args: never; Returns: Json }
      ad_creative_results: {
        Args: never
        Returns: {
          ad_campaign_id: string
          conversations: number
          image_path: string
          label: string
          leads: number
          meta_ad_id: string
          orders: number
          paused: boolean
          qualified: number
          spend_paise: number
        }[]
      }
      ad_creative_totals: {
        Args: { p_manufacturer: string }
        Returns: {
          ad_campaign_id: string
          conversations: number
          image_path: string
          label: string
          leads: number
          meta_ad_id: string
          orders: number
          paused: boolean
          qualified: number
          spend_paise: number
        }[]
      }
      ad_launch_issues: { Args: { p_ad_campaign: string }; Returns: Json }
      ad_lost_reasons: {
        Args: { p_manufacturer: string; p_since: string }
        Returns: {
          area: number
          bought: number
          campaign_id: string
          leads: number
          moq: number
          no_reply: number
          other: number
          price: number
          product: number
          talking: number
          unanswered: number
        }[]
      }
      ad_mapping_running: {
        Args: { p_ad: Database["public"]["Tables"]["ad_mappings"]["Row"] }
        Returns: boolean
      }
      ad_min_price: { Args: { p_product: string }; Returns: number }
      ad_op_ads_synced: { Args: { p_ads: Json }; Returns: undefined }
      ad_op_created: {
        Args: {
          p_ad_campaign: string
          p_ads: Json
          p_copy?: Json
          p_meta_adset_id: string
          p_meta_campaign_id: string
          p_notes?: string
        }
        Returns: undefined
      }
      ad_op_done: {
        Args: {
          p_ad_campaign: string
          p_applied: string
          p_budget_paise?: number
          p_seen_updated_at: string
        }
        Returns: string
      }
      ad_op_failed: {
        Args: { p_ad_campaign: string; p_error: string; p_final?: boolean }
        Returns: undefined
      }
      ad_op_load: { Args: { p_ad_campaign: string }; Returns: Json }
      ad_op_review: {
        Args: { p_ad_campaign: string; p_reason?: string; p_review: string }
        Returns: undefined
      }
      ad_op_waiting: {
        Args: { p_ad_campaign: string; p_reason: string }
        Returns: undefined
      }
      ad_pick_creatives: {
        Args: {
          p_ids: Json
          p_language: string
          p_manufacturer: string
          p_offer: string
          p_product: string
        }
        Returns: Json
      }
      ad_placeholders: { Args: never; Returns: string[] }
      ad_purchase_eligibility: {
        Args: { p_manufacturer: string }
        Returns: Json
      }
      ad_questions: {
        Args: {
          p_lang: string
          p_template: Database["public"]["Tables"]["ad_templates"]["Row"]
        }
        Returns: string[]
      }
      ad_record_account_sync: {
        Args: {
          p_amount_spent_paise?: number
          p_error?: string
          p_health?: Json
          p_manufacturer: string
          p_spend_cap_paise?: number
        }
        Returns: undefined
      }
      ad_reply_speed: {
        Args: { p_manufacturer: string; p_since: string }
        Returns: Json
      }
      ad_set_ad_paused: {
        Args: { p_meta_ad: string; p_paused: boolean }
        Returns: undefined
      }
      ad_set_waiting: {
        Args: { p_ad_campaign: string; p_reason: string }
        Returns: undefined
      }
      ad_signal_stopped: { Args: { p_manufacturer: string }; Returns: boolean }
      ad_spend_cap_target: {
        Args: { p_amount_spent_paise: number; p_manufacturer: string }
        Returns: number
      }
      ad_sync_targets: { Args: { p_manufacturer: string }; Returns: Json }
      ad_template_scores: { Args: { p_category: string }; Returns: Json }
      ad_template_totals: {
        Args: { p_category?: string }
        Returns: {
          campaigns: number
          conversations: number
          manufacturers: number
          orders: number
          qualified: number
          spend_paise: number
          template_id: string
        }[]
      }
      ad_text_amounts: { Args: { p_text: string }; Returns: number[] }
      ad_unknown_placeholders: { Args: { p_text: string }; Returns: string[] }
      ads_overview: {
        Args: never
        Returns: {
          ad_campaign_id: string
          body: string
          campaign_id: string
          city: string
          conversations: number
          created_at: string
          creatives: Json
          daily_budget_paise: number
          ends_on: string
          goal: string
          headline: string
          image_paths: string[]
          language: string
          launch_notes: string
          leads: number
          meta_review_status: string
          name: string
          optimize_for: string
          orders: number
          origin: string
          prefilled_text: string
          product_id: string
          qualified: number
          questions: string[]
          quoted: number
          radius_km: number
          rejection_reason: string
          revenue_paise: number
          review_note: string
          spend_30d_paise: number
          spend_7d_paise: number
          spend_today_paise: number
          spend_total_paise: number
          starts_on: string
          status: string
          template_id: string
          template_name: string
          waiting_since: string
        }[]
      }
      ads_spend_by_day: {
        Args: { p_days?: number }
        Returns: {
          conversations: number
          day: string
          spend_paise: number
        }[]
      }
      advance_campaign: {
        Args: { p_campaign: string }
        Returns: Database["public"]["Enums"]["campaign_status"]
      }
      advance_discovery_campaign: {
        Args: { p_campaign: string }
        Returns: Database["public"]["Enums"]["campaign_status"]
      }
      alert_stopped_signals: { Args: never; Returns: number }
      app_error: {
        Args: { p_code: string; p_field?: string; p_message: string }
        Returns: undefined
      }
      application_status: {
        Args: { p_status_token_hash: string }
        Returns: Json
      }
      approve_catalogue: { Args: { p_yes: boolean }; Returns: undefined }
      approve_outreach: {
        Args: { p_prospect_ids: string[]; p_rep?: string }
        Returns: Json
      }
      asks_for_message: { Args: { v: string }; Returns: boolean }
      asks_to_go_on: { Args: { v: string }; Returns: boolean }
      assign_prospects: {
        Args: { p_ids: string[]; p_rep: string }
        Returns: Json
      }
      auth_mid: { Args: never; Returns: string }
      auth_role: { Args: never; Returns: string }
      autopilot_ad_failed: {
        Args: { p_action: string; p_error: string }
        Returns: undefined
      }
      autopilot_ad_load: { Args: { p_action: string }; Returns: Json }
      autopilot_ad_made: {
        Args: { p_action: string; p_label: string; p_meta_ad: string }
        Returns: boolean
      }
      autopilot_ad_reviewed: {
        Args: { p_action: string; p_reason?: string; p_review: string }
        Returns: undefined
      }
      autopilot_ads_in_review: {
        Args: { p_manufacturer: string }
        Returns: Json
      }
      autopilot_campaigns: {
        Args: { p_manufacturer: string }
        Returns: {
          approved_at: string | null
          approved_by: string | null
          autopilot_left_on: string | null
          campaign_id: string
          category: string | null
          check_result: Json | null
          city: string
          created_at: string
          creative_overrides: Json
          daily_budget_paise: number
          ends_on: string | null
          goal: string | null
          id: string
          language: string
          latitude: number | null
          launch_notes: string | null
          launch_requested_at: string | null
          launched_copy: Json | null
          longitude: number | null
          manufacturer_id: string
          meta_adset_id: string | null
          meta_campaign_id: string | null
          meta_daily_budget_paise: number | null
          meta_launched_at: string | null
          meta_review_status: string | null
          meta_stopped_at: string | null
          meta_sync_error: string | null
          meta_sync_pending: boolean
          meta_synced_at: string | null
          name: string
          optimize_for: string
          origin: string
          product_id: string | null
          proposed_by: string | null
          radius_km: number
          rejection_reason: string | null
          review_changed_at: string | null
          review_note: string | null
          reviewed_at: string | null
          reviewed_by: string | null
          source_campaign_id: string | null
          starts_on: string
          status: string
          template_id: string
          updated_at: string
          waiting_reason: string | null
          waiting_since: string | null
        }[]
        SetofOptions: {
          from: "*"
          to: "ad_campaigns"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      autopilot_cancel_open: {
        Args: { p_manufacturer: string }
        Returns: undefined
      }
      autopilot_creative_fits: {
        Args: {
          p_campaign: Database["public"]["Tables"]["ad_campaigns"]["Row"]
          p_creative: string
        }
        Returns: boolean
      }
      autopilot_execute: { Args: { p_action: string }; Returns: undefined }
      autopilot_hold: {
        Args: { p_manufacturer: string; p_today: string }
        Returns: number
      }
      autopilot_hold_month: {
        Args: { p_manufacturer: string; p_today?: string }
        Returns: number
      }
      autopilot_leads: {
        Args: { p_ad_campaign: string; p_from: string; p_to: string }
        Returns: {
          ad_id: string
          ordered: boolean
          prospect_id: string
          qualified: boolean
        }[]
      }
      autopilot_load: {
        Args: { p_manufacturer: string; p_today?: string }
        Returns: Json
      }
      autopilot_lock: { Args: { p_manufacturer: string }; Returns: undefined }
      autopilot_month: {
        Args: { p_manufacturer: string; p_today?: string }
        Returns: Json
      }
      autopilot_overview: { Args: never; Returns: Json }
      autopilot_problem: { Args: { p_manufacturer: string }; Returns: string }
      autopilot_record: {
        Args: {
          p_actions: Json
          p_day: string
          p_manufacturer: string
          p_notes?: Json
        }
        Returns: Json
      }
      autopilot_stop: {
        Args: { p_manufacturer: string; p_reason: string }
        Returns: undefined
      }
      autopilot_week: {
        Args: { p_manufacturer: string; p_to: string }
        Returns: Json
      }
      buyer_wrote: { Args: { p_conversation: string }; Returns: undefined }
      cart_check: { Args: { p_cart: string }; Returns: Json }
      catalogue_blocker: {
        Args: {
          i: Database["public"]["Tables"]["catalogue_items"]["Row"]
          p: Database["public"]["Tables"]["products"]["Row"]
        }
        Returns: string
      }
      catalogue_category: { Args: { p_category: string }; Returns: string }
      catalogue_drop_photos: {
        Args: { p_manufacturer: string; p_product?: string }
        Returns: undefined
      }
      catalogue_ensure: { Args: { p_manufacturer: string }; Returns: undefined }
      catalogue_load: { Args: { p_manufacturer: string }; Returns: Json }
      catalogue_overview: { Args: never; Returns: Json }
      catalogue_pdf_done: {
        Args: {
          p_error: string
          p_hash: string
          p_manufacturer: string
          p_path: string
          p_products: number
        }
        Returns: string
      }
      catalogue_photo_done: {
        Args: {
          p_error: string
          p_path: string
          p_product: string
          p_source: string
        }
        Returns: Json
      }
      catalogue_products: { Args: { p_manufacturer: string }; Returns: Json }
      catalogue_queue: {
        Args: { p_manufacturer: string; p_op: string }
        Returns: undefined
      }
      catalogue_ready: { Args: { p_manufacturer: string }; Returns: Json }
      catalogue_synced: {
        Args: {
          p_catalogue: string
          p_items: Json
          p_manufacturer: string
          p_reason: string
          p_sandbox: boolean
          p_seller_sent: boolean
          p_state: string
        }
        Returns: undefined
      }
      catalogue_touch: { Args: { p_manufacturer: string }; Returns: undefined }
      check_ad_replies: { Args: never; Returns: number }
      check_autopilots: { Args: never; Returns: number }
      claim_ai_turn: {
        Args: { p_max_attempts?: number; p_turn: string }
        Returns: {
          attempts: number
          completed_at: string | null
          context: Json
          conversation_id: string
          created_at: string
          error: string | null
          id: string
          manufacturer_id: string
          reason: string
          status: string
          trigger_message_id: string | null
        }
        SetofOptions: {
          from: "*"
          to: "ai_turns"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      claim_outbound_message: { Args: { p_message: string }; Returns: Json }
      close_cart: { Args: { p_cart: string }; Returns: undefined }
      close_quiet_ad_chats: { Args: never; Returns: number }
      complete_rep_task: { Args: { p_task: string }; Returns: undefined }
      complete_tenant_activation: {
        Args: { p_actor?: string; p_application: string; p_owner_user: string }
        Returns: Json
      }
      compute_reorders: { Args: never; Returns: number }
      confirm_document: {
        Args: { p_approved_for_sharing?: boolean; p_document: string }
        Returns: undefined
      }
      confirm_free_window: {
        Args: { p_provider_message_id: string }
        Returns: undefined
      }
      confirm_order: {
        Args: { p_override_reason?: string; p_po: string }
        Returns: string
      }
      connection_targets: { Args: never; Returns: Json }
      consent_status_for: {
        Args: {
          p_channel?: Database["public"]["Enums"]["channel"]
          p_contact: string
        }
        Returns: Database["public"]["Enums"]["consent_status"]
      }
      conversion_event_load: { Args: { p_id: string }; Returns: Json }
      conversion_event_result: {
        Args: {
          p_error?: string
          p_id: string
          p_response?: Json
          p_status: string
        }
        Returns: undefined
      }
      create_campaign: {
        Args: {
          p_category?: string
          p_city: string
          p_name?: string
          p_objective: string
          p_parsed?: Json
          p_product_ids: string[]
          p_state: string
          p_target_count?: number
        }
        Returns: string
      }
      create_inbound_campaign: {
        Args: {
          p_city?: string
          p_name: string
          p_product_ids: string[]
          p_state?: string
        }
        Returns: string
      }
      create_inbound_campaign_for: {
        Args: {
          p_city: string
          p_manufacturer: string
          p_name: string
          p_product_ids: string[]
          p_state?: string
        }
        Returns: string
      }
      create_lead_source: {
        Args: {
          p_campaign?: string
          p_kind: string
          p_label: string
          p_short_code?: string
        }
        Returns: string
      }
      create_product_from_photo: { Args: { p_path: string }; Returns: string }
      create_prospect_from_raw: { Args: { p_raw: string }; Returns: string }
      create_quotation: {
        Args: {
          p_lines?: Json
          p_negotiation: string
          p_notes?: string
          p_payment_terms?: string
          p_shipping_paise?: number
        }
        Returns: string
      }
      creative_allowance: { Args: never; Returns: Json }
      creative_done: {
        Args: {
          p_ai_background: boolean
          p_card: number
          p_checks: Json
          p_cost_paise: number
          p_creative: string
          p_path: string
          p_provider: string
          p_scene: string
          p_source_photo: string
        }
        Returns: undefined
      }
      creative_enhanced: {
        Args: { p_cost_paise: number; p_product: string; p_result: Json }
        Returns: undefined
      }
      creative_failed: {
        Args: {
          p_cost_paise?: number
          p_creative: string
          p_error: string
          p_product: string
        }
        Returns: undefined
      }
      creative_load: {
        Args: { p_creative: string; p_product: string }
        Returns: Json
      }
      creative_spent: {
        Args: {
          p_cost_paise: number
          p_creative: string
          p_error: string
          p_manufacturer: string
          p_product: string
          p_provider: string
        }
        Returns: undefined
      }
      creative_video_uploaded: {
        Args: { p_creative: string; p_meta: Json }
        Returns: undefined
      }
      creatives_left: { Args: { p_manufacturer: string }; Returns: number }
      custom_access_token_hook: { Args: { event: Json }; Returns: Json }
      decide_ad_campaign: {
        Args: { p_decision: string; p_id: string; p_note?: string }
        Returns: string
      }
      decide_ad_change: {
        Args: { p_decision: string; p_id: string; p_note?: string }
        Returns: string
      }
      decide_approval: {
        Args: {
          p_counter_paise?: number
          p_decision: string
          p_id: string
          p_note?: string
        }
        Returns: Json
      }
      decide_autopilot_action: {
        Args: { p_decision: string; p_id: string }
        Returns: string
      }
      decide_enhanced_photo: {
        Args: { p_product: string; p_use: boolean }
        Returns: undefined
      }
      dismiss_reorder: { Args: { p_id: string }; Returns: undefined }
      drop_followup_messages: {
        Args: { p_conversation: string; p_why: string }
        Returns: undefined
      }
      end_finished_ad_campaigns: { Args: never; Returns: number }
      enqueue_ad_sync: { Args: { p_days?: number }; Returns: number }
      enqueue_ai_turn: {
        Args: {
          p_context?: Json
          p_conversation: string
          p_reason: string
          p_trigger_message?: string
        }
        Returns: string
      }
      enqueue_autopilots: { Args: { p_manufacturer?: string }; Returns: number }
      enqueue_catalogue_syncs: { Args: never; Returns: number }
      enqueue_catalogues: { Args: never; Returns: number }
      enqueue_indiamart_pulls: { Args: never; Returns: number }
      enqueue_lead_form: {
        Args: {
          p_arrival: string
          p_body: string
          p_button: string
          p_turn?: string
        }
        Returns: string
      }
      enqueue_outbound_message: {
        Args: {
          p_actor?: Database["public"]["Enums"]["message_actor"]
          p_ai_action?: string
          p_body: string
          p_conversation: string
          p_idempotency_key?: string
          p_media_filename?: string
          p_media_path?: string
          p_media_type?: string
          p_template?: string
          p_template_params?: Json
          p_turn?: string
        }
        Returns: string
      }
      enqueue_products_message: {
        Args: {
          p_ai_action: string
          p_body: string
          p_conversation: string
          p_idempotency_key: string
          p_items: Json
          p_turn: string
        }
        Returns: string
      }
      erase_contact: {
        Args: { p_contact: string; p_reason: string }
        Returns: Json
      }
      escalate_overdue_rep_tasks: { Args: never; Returns: number }
      escalate_to_human: {
        Args: { p_conversation: string; p_reason: string }
        Returns: string
      }
      evaluate_offer: {
        Args: { p_product: string; p_qty: number; p_requested_paise: number }
        Returns: {
          decision: string
          floor_paise: number
          hard_minimum_paise: number
          reason: string
          rule_snapshot: Json
          tier_qty_from: number
        }[]
      }
      expire_waiting_conversions: { Args: never; Returns: number }
      finish_ai_turn: {
        Args: { p_error?: string; p_status: string; p_turn: string }
        Returns: undefined
      }
      finish_followup: {
        Args: { p_followup: string; p_outcome?: string; p_sent: boolean }
        Returns: undefined
      }
      flag_prospect: {
        Args: { p_id: string; p_reason: string }
        Returns: undefined
      }
      followup_block: { Args: { p_arrival: string }; Returns: string }
      followup_time: {
        Args: { p_last_inbound: string; p_not_before?: string; p_step: string }
        Returns: string
      }
      followup_went_out: { Args: { p_followup: string }; Returns: boolean }
      gst_state_code: { Args: { p_state: string }; Returns: string }
      has_permission: { Args: { p_permission: string }; Returns: boolean }
      import_prospect_records: {
        Args: { p_campaign: string; p_origin_note?: string; p_rows: Json }
        Returns: number
      }
      indiamart_connect_pull: { Args: { p_key: string }; Returns: Json }
      indiamart_connect_push: { Args: never; Returns: Json }
      indiamart_disconnect: { Args: never; Returns: undefined }
      indiamart_ensure_source: {
        Args: { p_manufacturer: string }
        Returns: {
          campaign_id: string | null
          connected_at: string
          connected_by: string | null
          consecutive_errors: number
          key_hint: string | null
          key_ref: string | null
          last_attempt_at: string | null
          last_error: string | null
          last_error_at: string | null
          last_lead_at: string | null
          last_pulled_at: string | null
          last_success_at: string | null
          lead_source_id: string | null
          leads_total: number
          manufacturer_id: string
          mode: string
          push_token_hash: string | null
          status: string
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "indiamart_connections"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      indiamart_pull_load: { Args: { p_manufacturer: string }; Returns: Json }
      indiamart_record_pull: {
        Args: {
          p_error?: string
          p_manufacturer: string
          p_outcome: string
          p_window_end?: string
        }
        Returns: string
      }
      indiamart_resolve_push: {
        Args: { p_token_hash: string }
        Returns: string
      }
      indiamart_vault_name: {
        Args: { p_manufacturer: string }
        Returns: string
      }
      ingest_form_reply: {
        Args: {
          p_fields: Json
          p_from: string
          p_phone_number_id: string
          p_profile_name?: string
          p_provider_message_id: string
          p_sent_at?: string
          p_token: string
        }
        Returns: Json
      }
      ingest_inbound_message: {
        Args: {
          p_body: string
          p_channel?: Database["public"]["Enums"]["channel"]
          p_from: string
          p_media_filename?: string
          p_media_mime?: string
          p_media_path?: string
          p_media_type?: string
          p_phone_number_id: string
          p_profile_name?: string
          p_provider_message_id: string
          p_referral?: Json
          p_sent_at?: string
        }
        Returns: Json
      }
      ingest_inbound_rich: {
        Args: {
          p_body: string
          p_extra: Json
          p_from: string
          p_media_filename?: string
          p_media_mime?: string
          p_media_path?: string
          p_media_type?: string
          p_phone_number_id: string
          p_profile_name?: string
          p_provider_message_id: string
          p_referral?: Json
          p_sent_at?: string
        }
        Returns: Json
      }
      ingest_indiamart_enquiry: {
        Args: {
          p_lead: Json
          p_manufacturer: string
          p_raw?: Json
          p_via?: string
        }
        Returns: Json
      }
      invoke_edge_function: {
        Args: { p_body?: Json; p_name: string }
        Returns: number
      }
      is_enhanced_photo: { Args: { p_path: string }; Returns: boolean }
      is_manager: { Args: never; Returns: boolean }
      is_stop_hint: { Args: { p_body: string }; Returns: boolean }
      is_stop_message: { Args: { p_body: string }; Returns: boolean }
      is_system_admin: { Args: never; Returns: boolean }
      is_trusted: { Args: never; Returns: boolean }
      join_waitlist: {
        Args: {
          p_application?: string
          p_company?: string
          p_email: string
          p_name?: string
          p_phone?: string
          p_source?: string
        }
        Returns: Json
      }
      jwt_claims: { Args: never; Returns: Json }
      launch_campaign: {
        Args: { p_campaign: string; p_min_fit?: number }
        Returns: Json
      }
      lead_form_made: {
        Args: {
          p_error?: string
          p_flow: string
          p_manufacturer: string
          p_sandbox: boolean
        }
        Returns: undefined
      }
      lead_form_minimum: { Args: never; Returns: number }
      lead_form_results: { Args: { p_manufacturer: string }; Returns: Json }
      lead_source_performance: {
        Args: { p_from: string; p_to: string }
        Returns: {
          channel: string
          conversations: number
          cost_paise: number
          customers: number
          leads: number
          median_first_response_minutes: number
          orders: number
          qualified: number
          revenue_paise: number
        }[]
      }
      lock_chat: { Args: { p_conversation: string }; Returns: undefined }
      log_prospect_event: {
        Args: {
          p_body: string
          p_client_ts?: string
          p_data?: Json
          p_idempotency_key?: string
          p_kind: string
          p_prospect: string
        }
        Returns: Json
      }
      log_qualification_field: {
        Args: { p_field: string; p_prospect: string; p_value: string }
        Returns: Json
      }
      log_review: {
        Args: {
          p_action: string
          p_data?: Json
          p_from: Database["public"]["Enums"]["review_status"]
          p_prospect: string
          p_reason?: string
          p_to: Database["public"]["Enums"]["review_status"]
        }
        Returns: undefined
      }
      mark_conversation_read: {
        Args: { p_conversation: string }
        Returns: undefined
      }
      mark_message_failed: {
        Args: { p_error: string; p_final: boolean; p_message: string }
        Returns: undefined
      }
      mark_message_sent: {
        Args: { p_message: string; p_provider_message_id: string }
        Returns: undefined
      }
      marketing_preference: {
        Args: {
          p_at?: string
          p_from: string
          p_phone_number_id: string
          p_stop: boolean
        }
        Returns: boolean
      }
      match_knowledge: {
        Args: {
          p_count?: number
          p_manufacturer: string
          p_product?: string
          p_query_embedding: string
        }
        Returns: {
          content: string
          document_id: string
          id: string
          metadata: Json
          product_id: string
          similarity: number
        }[]
      }
      match_purchase_order: {
        Args: { p_po: string }
        Returns: Database["public"]["Enums"]["po_match_status"]
      }
      merge_prospect_records: {
        Args: { p_drop: string; p_keep: string; p_note?: string }
        Returns: string
      }
      merge_prospects: {
        Args: { p_drop: string; p_keep: string; p_note?: string }
        Returns: string
      }
      meta_assets_missing: {
        Args: { p_manufacturer: string }
        Returns: string[]
      }
      my_catalogue_ready: { Args: never; Returns: boolean }
      negotiate_offer: {
        Args: {
          p_by_party?: string
          p_negotiation: string
          p_qty?: number
          p_requested_paise: number
          p_turn?: string
        }
        Returns: {
          allowed_price_paise: number
          approval_id: string
          decision: string
          floor_paise: number
          hard_minimum_paise: number
          offer_id: string
          reason: string
        }[]
      }
      normalize_business_name: { Args: { p_raw: string }; Returns: string }
      normalize_campaign_records: {
        Args: { p_campaign: string }
        Returns: Json
      }
      normalize_phone_e164: { Args: { p_raw: string }; Returns: string }
      note_lost_reason: {
        Args: { p_prospect: string; p_reason: string; p_said_no?: boolean }
        Returns: undefined
      }
      notify_users: {
        Args: {
          p_body: string
          p_channels?: string[]
          p_data?: Json
          p_dedupe_key?: string
          p_kind: string
          p_link: string
          p_manufacturer: string
          p_title: string
          p_user_ids: string[]
        }
        Returns: number
      }
      notify_waiting_ads_ready: { Args: never; Returns: undefined }
      open_negotiation: {
        Args: { p_conversation: string; p_product: string; p_qty: number }
        Returns: string
      }
      order_catalogue: { Args: { p_products: string[] }; Returns: undefined }
      pause_ai: {
        Args: { p_conversation: string; p_reason?: string }
        Returns: undefined
      }
      pause_all_ads: {
        Args: { p_manufacturer?: string; p_reason?: string }
        Returns: number
      }
      permitted_users: {
        Args: { p_manufacturer: string; p_permission: string }
        Returns: string[]
      }
      photo_under_review: { Args: { p_name: string }; Returns: boolean }
      pick_rep: { Args: { p_manufacturer: string }; Returns: string }
      plan_ad_followup: { Args: { p_conversation: string }; Returns: string }
      process_approval_timers: { Args: never; Returns: number }
      process_due_followups: { Args: never; Returns: number }
      product_source_photo: {
        Args: { p: Database["public"]["Tables"]["products"]["Row"] }
        Returns: string
      }
      provision_tenant_from_application: {
        Args: {
          p_application: string
          p_payment_ref?: string
          p_provider?: string
        }
        Returns: Json
      }
      public_catalogue: { Args: { p_slug: string }; Returns: Json }
      public_stats: { Args: never; Returns: Json }
      purchase_suggestions: { Args: never; Returns: Json }
      purge_integration_events: { Args: never; Returns: number }
      queue_delete: {
        Args: { p_msg_id: number; p_queue: string }
        Returns: boolean
      }
      queue_read: {
        Args: { p_qty?: number; p_queue: string; p_vt?: number }
        Returns: {
          enqueued_at: string
          message: Json
          msg_id: number
          read_ct: number
        }[]
      }
      queue_retry: {
        Args: {
          p_error?: string
          p_max_attempts?: number
          p_msg_id: number
          p_queue: string
          p_read_ct: number
        }
        Returns: string
      }
      queue_send: {
        Args: { p_delay?: number; p_msg: Json; p_queue: string }
        Returns: number
      }
      quote_cart: {
        Args: { p_accept_changes?: boolean; p_cart: string; p_turn?: string }
        Returns: Json
      }
      record_ad_spend: {
        Args: {
          p_ad_campaign: string
          p_clicks?: number
          p_conversations?: number
          p_day: string
          p_impressions?: number
          p_per_ad?: Json
          p_spend_paise: number
        }
        Returns: Json
      }
      record_connection_check: {
        Args: {
          p_details?: Json
          p_manufacturer: string
          p_reason: string
          p_sandbox?: boolean
          p_service: string
          p_state: string
        }
        Returns: string
      }
      record_conversion_event: {
        Args: {
          p_event: string
          p_in_thread?: boolean
          p_order?: string
          p_prospect: string
          p_value_paise?: number
        }
        Returns: string
      }
      record_go_live: {
        Args: { p_manufacturer: string; p_result: Json }
        Returns: undefined
      }
      record_purchase_check: {
        Args: { p_manufacturer: string; p_result: Json }
        Returns: undefined
      }
      refresh_review_status: {
        Args: { p_prospect: string }
        Returns: Database["public"]["Enums"]["review_status"]
      }
      register_purchase_order: {
        Args: {
          p_file_path: string
          p_message?: string
          p_mime?: string
          p_prospect: string
          p_quotation?: string
        }
        Returns: string
      }
      reject_tenant_application: {
        Args: { p_application: string; p_reason: string }
        Returns: Json
      }
      rep_can_see: { Args: { p_prospect: string }; Returns: boolean }
      rep_can_see_conversation: {
        Args: { p_conversation: string }
        Returns: boolean
      }
      request_ad_change: {
        Args: { p_ad_campaign: string; p_changes: Json; p_reason?: string }
        Returns: string
      }
      request_approval: {
        Args: {
          p_context?: Json
          p_conversation: string
          p_kind: Database["public"]["Enums"]["approval_kind"]
          p_negotiation?: string
          p_recommendation?: string
          p_requested_paise?: number
          p_summary: string
        }
        Returns: string
      }
      request_cart_approval: {
        Args: { p_accept_changes: boolean; p_cart: string; p_turn?: string }
        Returns: string
      }
      request_creatives: {
        Args: {
          p_manufacturer: string
          p_plan: Json
          p_product: string
          p_template: string
          p_user: string
          p_words: Json
        }
        Returns: string
      }
      request_enhance: { Args: { p_product: string }; Returns: undefined }
      request_price_approval: {
        Args: {
          p_floor_paise: number
          p_hard_minimum_paise: number
          p_negotiation: string
          p_qty: number
          p_recommendation: string
          p_requested_paise: number
        }
        Returns: string
      }
      request_wallet_top_up: {
        Args: { p_amount_paise: number; p_note?: string }
        Returns: Json
      }
      require_owner: { Args: never; Returns: string }
      require_system_admin: { Args: never; Returns: undefined }
      resolve_duplicate: {
        Args: { p_candidate: string; p_merge: boolean; p_note?: string }
        Returns: Json
      }
      resume_ai: { Args: { p_conversation: string }; Returns: undefined }
      resume_failed_ad_ops: {
        Args: { p_manufacturer: string }
        Returns: number
      }
      resume_service: {
        Args: {
          p_channel: Database["public"]["Enums"]["channel"]
          p_contact: string
          p_evidence: Json
        }
        Returns: Database["public"]["Enums"]["consent_status"]
      }
      resume_waiting_conversions: {
        Args: { p_manufacturer: string }
        Returns: number
      }
      retry_framed_photos: { Args: { p_provider: string }; Returns: number }
      review_prospects: {
        Args: { p_decision: string; p_ids: string[]; p_reason?: string }
        Returns: Json
      }
      save_autopilot_plan: { Args: { p_plan: Json }; Returns: undefined }
      save_creative_video: {
        Args: {
          p_move: string
          p_path: string
          p_seconds: number
          p_still: string
        }
        Returns: string
      }
      save_lead_form: {
        Args: { p_fields: Json; p_message: string; p_token: string }
        Returns: boolean
      }
      schedule_followup: {
        Args: {
          p_conversation: string
          p_created_by?: string
          p_due_at: string
          p_reason: string
        }
        Returns: string
      }
      score_prospect: { Args: { p_prospect: string }; Returns: number }
      search_knowledge: {
        Args: {
          p_count?: number
          p_manufacturer: string
          p_product?: string
          p_query: string
        }
        Returns: {
          content: string
          document_id: string
          id: string
          metadata: Json
          product_id: string
          similarity: number
        }[]
      }
      send_autopilot_weekly: { Args: never; Returns: number }
      send_human_message: {
        Args: {
          p_body: string
          p_conversation: string
          p_idempotency_key?: string
          p_template?: string
        }
        Returns: string
      }
      set_ad_campaign_paused: {
        Args: { p_id: string; p_paused: boolean }
        Returns: string
      }
      set_autopilot: { Args: { p_on: boolean }; Returns: string }
      set_catalogue_item: {
        Args: { p_changes: Json; p_product: string }
        Returns: undefined
      }
      set_catalogue_pdf_choice: {
        Args: { p_use_own: boolean }
        Returns: undefined
      }
      set_consent: {
        Args: {
          p_channel?: Database["public"]["Enums"]["channel"]
          p_contact: string
          p_evidence?: Json
          p_source: string
          p_status: Database["public"]["Enums"]["consent_status"]
        }
        Returns: Database["public"]["Enums"]["consent_status"]
      }
      set_lead_form: { Args: { p_mode: string }; Returns: string }
      set_member_permissions: {
        Args: { p_permissions: string[]; p_user: string }
        Returns: string[]
      }
      set_prospect_classification: {
        Args: {
          p_category: string
          p_confidence: number
          p_prospect: string
          p_reason?: string
          p_type: string
        }
        Returns: undefined
      }
      set_prospect_research: {
        Args: { p_prospect: string; p_research: Json; p_signals: Json }
        Returns: number
      }
      set_stage: {
        Args: {
          p_client_ts?: string
          p_idempotency_key?: string
          p_note?: string
          p_prospect: string
          p_reason?: string
          p_to: Database["public"]["Enums"]["prospect_stage"]
        }
        Returns: Json
      }
      set_stage_internal: {
        Args: {
          p_actor: string
          p_note: string
          p_prospect: string
          p_to: Database["public"]["Enums"]["prospect_stage"]
        }
        Returns: boolean
      }
      settle_negotiation: {
        Args: {
          p_negotiation: string
          p_price_paise: number
          p_qty?: number
          p_turn?: string
        }
        Returns: Json
      }
      start_purchase_campaign: {
        Args: { p_daily_budget_paise: number; p_source: string }
        Returns: string
      }
      stop_ad_followups: {
        Args: { p_conversation: string; p_why: string }
        Returns: undefined
      }
      stop_marketing: {
        Args: { p_contact: string; p_evidence: Json; p_source: string }
        Returns: boolean
      }
      stop_text: { Args: { p_body: string }; Returns: string }
      submit_ad_campaign: {
        Args: {
          p_check: Json
          p_city: string
          p_creative: Json
          p_daily_budget_paise: number
          p_ends_on?: string
          p_goal?: string
          p_manufacturer: string
          p_name?: string
          p_radius_km?: number
          p_starts_on?: string
          p_state?: string
          p_user: string
        }
        Returns: string
      }
      submit_tenant_application: {
        Args: {
          p: Json
          p_ip_hash?: string
          p_status_token_hash: string
          p_user_agent?: string
        }
        Returns: Json
      }
      switch_whatsapp_catalogue: {
        Args: { p_on: boolean; p_seller?: Json }
        Returns: undefined
      }
      sysadmin_ad_campaign_ops: {
        Args: never
        Returns: {
          ad_campaign_id: string
          ads: number
          launch_requested_at: string
          meta_campaign_id: string
          meta_review_status: string
          meta_sync_error: string
          meta_sync_pending: boolean
          meta_synced_at: string
          optimize_for: string
          waiting_reason: string
          waiting_since: string
        }[]
      }
      sysadmin_ad_chats: {
        Args: { p_days?: number }
        Returns: {
          followups_sent: number
          form_mode: string
          form_state: string
          manufacturer_id: string
          manufacturer_name: string
          reasons: Json
          speed: Json
        }[]
      }
      sysadmin_ad_creative_results: {
        Args: never
        Returns: {
          ad_campaign_id: string
          conversations: number
          image_path: string
          label: string
          leads: number
          meta_ad_id: string
          orders: number
          paused: boolean
          qualified: number
          spend_paise: number
        }[]
      }
      sysadmin_ad_review_queue: {
        Args: never
        Returns: {
          ad_campaign_id: string
          assets_ready: boolean
          check_result: Json
          city: string
          created_at: string
          creative: Json
          daily_budget_paise: number
          ends_on: string
          goal: string
          language: string
          manufacturer_id: string
          manufacturer_name: string
          name: string
          product_name: string
          radius_km: number
          starts_on: string
          template_name: string
          wallet: Json
        }[]
      }
      sysadmin_ad_settings: {
        Args: never
        Returns: {
          autopilot_enabled: boolean
          creative_daily_cap_paise: number
          creative_monthly_limit: number
          id: boolean
          purchase_enabled: boolean
          purchase_min_events: number
          updated_at: string
          updated_by: string | null
        }
        SetofOptions: {
          from: "*"
          to: "ad_settings"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      sysadmin_ad_templates: {
        Args: never
        Returns: {
          audience: string[]
          body: string
          catalogue_button: boolean
          categories: string[]
          consent_phrase: string
          created_at: string
          created_by: string | null
          default_targeting: Json
          editable_fields: Json
          goal: string
          greeting: string
          headline: string
          id: string
          image_paths: string[]
          image_slot: string
          languages: string[]
          name: string
          objective: string
          placements: string[]
          prefilled_text: string
          quick_replies: string[]
          season_end: string | null
          season_start: string | null
          status: string
          updated_at: string
          variants: Json
        }[]
        SetofOptions: {
          from: "*"
          to: "ad_templates"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      sysadmin_ads_overview: {
        Args: never
        Returns: {
          ad_campaign_id: string
          city: string
          conversations_30d: number
          daily_budget_paise: number
          ends_on: string
          leads: number
          manufacturer_id: string
          manufacturer_name: string
          name: string
          orders: number
          qualified: number
          revenue_paise: number
          spend_30d_paise: number
          spend_7d_paise: number
          spend_today_paise: number
          starts_on: string
          status: string
        }[]
      }
      sysadmin_autopilot_available: { Args: never; Returns: boolean }
      sysadmin_autopilots: {
        Args: never
        Returns: {
          allowed_actions: string[]
          changes_30d: number
          last_run: string
          manufacturer_id: string
          manufacturer_name: string
          monthly_budget_paise: number
          spent_paise: number
          status: string
          stop_reason: string
          undone_30d: number
        }[]
      }
      sysadmin_catalogues: {
        Args: never
        Returns: {
          accepted: number
          approved: boolean
          business_id: string
          in_catalogue: number
          manufacturer_id: string
          meta_catalogue_id: string
          refused: number
          sandbox: boolean
          state: string
          state_reason: string
          synced_at: string
          wanted: boolean
        }[]
      }
      sysadmin_check_meta_assets: {
        Args: { p_manufacturer: string }
        Returns: Json
      }
      sysadmin_confirm_waiting_ad: { Args: { p_id: string }; Returns: Json }
      sysadmin_connect_whatsapp: {
        Args: {
          p_display_number?: string
          p_manufacturer: string
          p_phone_number_id: string
        }
        Returns: Json
      }
      sysadmin_conversion_stats: {
        Args: never
        Returns: {
          dataset_id: string
          failed: number
          last_error: string
          last_sent_at: string
          manufacturer_id: string
          manufacturer_name: string
          pending: number
          sent_30d: number
          skipped_30d: number
          waiting: number
        }[]
      }
      sysadmin_creative_usage: {
        Args: never
        Returns: {
          cost_this_month_paise: number
          cost_today_paise: number
          daily_cap_paise: number
          failed_this_month: number
          made_this_month: number
          monthly_limit: number
        }[]
      }
      sysadmin_dead_letters: {
        Args: { p_limit?: number }
        Returns: {
          archived_at: string
          enqueued_at: string
          message: Json
          msg_id: number
          queue_name: string
          read_ct: number
        }[]
      }
      sysadmin_integrations: {
        Args: never
        Returns: {
          calls_30d: number
          calls_on_time_30d: number
          connected_at: string
          consecutive_errors: number
          events_failed_7d: number
          last_error: string
          last_error_at: string
          last_lead_at: string
          last_success_at: string
          leads_7d: number
          leads_total: number
          manufacturer_id: string
          manufacturer_name: string
          mode: string
          status: string
        }[]
      }
      sysadmin_launch_ad_campaign: { Args: { p_id: string }; Returns: Json }
      sysadmin_map_ad: {
        Args: {
          p_ad_campaign: string
          p_label?: string
          p_meta_ad_id: string
          p_meta_adset_id?: string
        }
        Returns: Json
      }
      sysadmin_meta_assets: {
        Args: never
        Returns: {
          ad_account_id: string
          amount_spent_paise: number
          business_verification: string
          dataset_id: string
          health: Json
          insights_synced_at: string
          last_checked_at: string
          manufacturer_id: string
          manufacturer_name: string
          page_id: string
          spend_cap_paise: number
          spend_cap_synced_at: string
          status: string
          sync_error: string
          waba_id: string
          whatsapp_display_number: string
          whatsapp_phone_number_id: string
        }[]
      }
      sysadmin_platform_health: { Args: never; Returns: Json }
      sysadmin_propose_ad_campaign: {
        Args: {
          p_city: string
          p_daily_budget_paise: number
          p_ends_on?: string
          p_language?: string
          p_manufacturer: string
          p_name?: string
          p_product_ids: string[]
          p_radius_km?: number
          p_starts_on?: string
          p_state?: string
          p_template: string
        }
        Returns: string
      }
      sysadmin_queue_metrics: {
        Args: never
        Returns: {
          dead_letters: number
          oldest_msg_age_sec: number
          queue_length: number
          queue_name: string
          total_messages: number
        }[]
      }
      sysadmin_retry_dead_letter: {
        Args: { p_msg_id: number; p_queue: string }
        Returns: number
      }
      sysadmin_review_ad_campaign: {
        Args: { p_decision: string; p_id: string; p_note?: string }
        Returns: string
      }
      sysadmin_set_ad_location: {
        Args: { p_id: string; p_latitude: number; p_longitude: number }
        Returns: undefined
      }
      sysadmin_set_ad_settings: {
        Args: { p_purchase_enabled: boolean; p_purchase_min_events: number }
        Returns: undefined
      }
      sysadmin_set_autopilot_available: {
        Args: { p_on: boolean }
        Returns: undefined
      }
      sysadmin_set_business: {
        Args: { p_business_id: string; p_manufacturer: string }
        Returns: undefined
      }
      sysadmin_set_catalogue_button: {
        Args: { p_on: boolean; p_template: string }
        Returns: undefined
      }
      sysadmin_set_creative_limits: {
        Args: { p_daily_cap_paise: number; p_monthly: number }
        Returns: undefined
      }
      sysadmin_set_meta_assets: {
        Args: { p_assets: Json; p_manufacturer: string }
        Returns: Json
      }
      sysadmin_set_purchase_override: {
        Args: { p_manufacturer: string; p_on: boolean; p_reason?: string }
        Returns: undefined
      }
      sysadmin_set_wallet_terms: {
        Args: {
          p_fee_bps?: number
          p_gst_on_fee_bps?: number
          p_manufacturer: string
          p_status?: string
          p_threshold_paise?: number
        }
        Returns: Json
      }
      sysadmin_signal_health: {
        Args: never
        Returns: {
          ad_orders: number
          ad_orders_sent: number
          expired: number
          failed: number
          last_error: string
          last_sent_at: string
          manufacturer_id: string
          manufacturer_name: string
          median_delay_seconds: number
          outside_whatsapp: number
          override_reason: string
          purchase: Json
          purchase_check: Json
          sent: number
          stopped: boolean
          waiting: number
        }[]
      }
      sysadmin_source_health: {
        Args: never
        Returns: {
          adapter: string
          enabled: boolean
          failed_jobs_30d: number
          id: string
          jobs_30d: number
          last_run_at: string
          lawful_basis: string
          name: string
          records_30d: number
          terms_note: string
          yield_pct: number
        }[]
      }
      sysadmin_stop_autopilot: {
        Args: { p_manufacturer: string; p_reason: string }
        Returns: undefined
      }
      sysadmin_sync_catalogue: {
        Args: { p_manufacturer: string }
        Returns: undefined
      }
      sysadmin_tenant_products: {
        Args: { p_manufacturer: string }
        Returns: {
          category: string
          id: string
          name: string
          sku: string
        }[]
      }
      sysadmin_tenants: {
        Args: never
        Returns: {
          billing_cycle: string
          campaigns: number
          city: string
          created_at: string
          gstin: string
          id: string
          legal_name: string
          name: string
          plan_code: string
          products: number
          state: string
          subscription_status: string
          users: number
          whatsapp_display_number: string
          whatsapp_phone_number_id: string
        }[]
      }
      sysadmin_upsert_ad_template: {
        Args: { p_id: string; p_template: Json }
        Returns: string
      }
      sysadmin_users: { Args: never; Returns: string[] }
      sysadmin_waiting_ads: {
        Args: never
        Returns: {
          ad_campaign_id: string
          city: string
          daily_budget_paise: number
          ends_on: string
          issues: Json
          manufacturer_name: string
          name: string
          starts_on: string
          waiting_reason: string
          waiting_since: string
        }[]
      }
      sysadmin_wallet_ledger: {
        Args: { p_limit?: number; p_manufacturer: string }
        Returns: {
          ad_campaign_id: string | null
          amount_paise: number
          arrears_after: number
          arrears_delta_paise: number
          balance_after: number
          created_at: string
          created_by: string | null
          day: string | null
          id: string
          kind: string
          manufacturer_id: string
          reason: string | null
          receipt_no: string | null
          reference: string | null
          refund_of: string | null
          revision: number | null
          seq: number
          source_account_ref: string | null
        }[]
        SetofOptions: {
          from: "*"
          to: "ad_wallet_ledger"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      sysadmin_wallets: {
        Args: never
        Returns: {
          arrears_paise: number
          balance_paise: number
          daily_budget_paise: number
          fee_bps: number
          gst_on_fee_bps: number
          is_low: boolean
          last_top_up_at: string
          low_balance_threshold_paise: number
          manufacturer_id: string
          manufacturer_name: string
          spend_30d_paise: number
          status: string
        }[]
      }
      template_performance: {
        Args: { p_category?: string }
        Returns: {
          campaigns: number
          conversations: number
          cost_per_conversation_paise: number
          cost_per_order_paise: number
          cost_per_qualified_paise: number
          enough_data: boolean
          goal: string
          manufacturers: number
          orders: number
          qualified: number
          spend_paise: number
          status: string
          template_id: string
          template_name: string
        }[]
      }
      tenant_users: {
        Args: {
          p_manufacturer: string
          p_roles: Database["public"]["Enums"]["app_role"][]
        }
        Returns: string[]
      }
      today_ist: { Args: never; Returns: string }
      undo_autopilot_action: { Args: { p_id: string }; Returns: undefined }
      undo_tenant_provision: {
        Args: { p_application: string }
        Returns: undefined
      }
      update_fit_weights: { Args: { p_weights: Json }; Returns: number }
      update_message_status: {
        Args: {
          p_at?: string
          p_error?: string
          p_provider_message_id: string
          p_status: string
        }
        Returns: boolean
      }
      update_order_status: {
        Args: {
          p_carrier?: string
          p_order: string
          p_payment?: Database["public"]["Enums"]["payment_status"]
          p_payment_ref?: string
          p_shipment?: Database["public"]["Enums"]["shipment_status"]
          p_tracking_ref?: string
        }
        Returns: undefined
      }
      update_prospect_details: {
        Args: { p_fields: Json; p_id: string; p_reason?: string }
        Returns: Json
      }
      waitlist_position: { Args: { p_email: string }; Returns: number }
      wake_connections: { Args: never; Returns: boolean }
      wake_worker: {
        Args: { p_function: string; p_queue: string }
        Returns: boolean
      }
      wallet_adjust: {
        Args: {
          p_amount_paise: number
          p_manufacturer: string
          p_reason: string
        }
        Returns: Json
      }
      wallet_apply_charge: {
        Args: {
          p_ad_campaign: string
          p_charge: number
          p_day: string
          p_kind: string
          p_manufacturer: string
          p_reason?: string
          p_revision: number
        }
        Returns: undefined
      }
      wallet_debit_spend: {
        Args: { p_ad_campaign: string; p_day: string }
        Returns: Json
      }
      wallet_enforce_threshold: {
        Args: { p_manufacturer: string }
        Returns: string
      }
      wallet_lock: {
        Args: { p_manufacturer: string }
        Returns: {
          arrears_paise: number
          balance_paise: number
          fee_bps: number
          gst_on_fee_bps: number
          low_balance_threshold_paise: number
          manufacturer_id: string
          status: string
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "ad_wallets"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      wallet_projection: { Args: { p_manufacturer?: string }; Returns: Json }
      wallet_refund: {
        Args: {
          p_amount_paise: number
          p_manufacturer: string
          p_reason: string
          p_top_up: string
        }
        Returns: Json
      }
      wallet_settle_arrears: {
        Args: { p_manufacturer: string }
        Returns: number
      }
      wallet_top_up: {
        Args: {
          p_amount_paise: number
          p_manufacturer: string
          p_note?: string
          p_reference: string
          p_source_account_ref: string
        }
        Returns: Json
      }
      write_audit: {
        Args: {
          p_action: string
          p_details?: Json
          p_entity: string
          p_entity_id: string
          p_manufacturer: string
        }
        Returns: undefined
      }
    }
    Enums: {
      app_role: "owner" | "sales_head" | "rep" | "system_admin"
      approval_kind:
        | "price_below_floor"
        | "payment_terms"
        | "credit"
        | "sample"
        | "custom_quotation"
        | "other"
      approval_status:
        | "pending"
        | "approved"
        | "rejected"
        | "countered"
        | "expired"
      autonomy_tier: "autonomous" | "approval" | "human_only"
      campaign_status:
        | "draft"
        | "discovering"
        | "scoring"
        | "lead_review"
        | "ready"
        | "live"
        | "paused"
        | "completed"
        | "failed"
      channel: "whatsapp" | "sms" | "email" | "voice"
      consent_status: "none" | "engaged" | "opted_in" | "opted_out"
      followup_status: "pending" | "processing" | "done" | "cancelled"
      message_actor: "buyer" | "ai" | "rep" | "owner" | "system"
      message_direction: "inbound" | "outbound"
      message_status:
        | "queued"
        | "sent"
        | "delivered"
        | "read"
        | "failed"
        | "received"
        | "blocked"
        | "cancelled"
      negotiation_status:
        | "open"
        | "awaiting_approval"
        | "agreed"
        | "quoted"
        | "rejected"
        | "closed"
      offer_decision:
        | "accept"
        | "needs_approval"
        | "reject"
        | "approved"
        | "countered"
        | "declined"
      order_status:
        | "confirmed"
        | "dispatched"
        | "in_transit"
        | "delivered"
        | "cancelled"
      payment_status: "due" | "paid" | "overdue"
      po_match_status: "pending" | "matched" | "mismatch" | "needs_review"
      prospect_stage:
        | "new"
        | "contacted"
        | "engaged"
        | "qualified"
        | "negotiating"
        | "quoted"
        | "first_order"
        | "repeat_order"
        | "lost"
      quotation_status:
        | "draft"
        | "generating"
        | "sent"
        | "superseded"
        | "accepted"
        | "expired"
      reorder_status: "upcoming" | "due" | "overdue" | "ordered" | "dismissed"
      review_status:
        | "pending"
        | "needs_review"
        | "approved"
        | "rejected"
        | "merged"
      shipment_status: "pending" | "dispatched" | "in_transit" | "delivered"
      template_status:
        | "draft"
        | "submitted"
        | "approved"
        | "rejected"
        | "paused"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      app_role: ["owner", "sales_head", "rep", "system_admin"],
      approval_kind: [
        "price_below_floor",
        "payment_terms",
        "credit",
        "sample",
        "custom_quotation",
        "other",
      ],
      approval_status: [
        "pending",
        "approved",
        "rejected",
        "countered",
        "expired",
      ],
      autonomy_tier: ["autonomous", "approval", "human_only"],
      campaign_status: [
        "draft",
        "discovering",
        "scoring",
        "lead_review",
        "ready",
        "live",
        "paused",
        "completed",
        "failed",
      ],
      channel: ["whatsapp", "sms", "email", "voice"],
      consent_status: ["none", "engaged", "opted_in", "opted_out"],
      followup_status: ["pending", "processing", "done", "cancelled"],
      message_actor: ["buyer", "ai", "rep", "owner", "system"],
      message_direction: ["inbound", "outbound"],
      message_status: [
        "queued",
        "sent",
        "delivered",
        "read",
        "failed",
        "received",
        "blocked",
        "cancelled",
      ],
      negotiation_status: [
        "open",
        "awaiting_approval",
        "agreed",
        "quoted",
        "rejected",
        "closed",
      ],
      offer_decision: [
        "accept",
        "needs_approval",
        "reject",
        "approved",
        "countered",
        "declined",
      ],
      order_status: [
        "confirmed",
        "dispatched",
        "in_transit",
        "delivered",
        "cancelled",
      ],
      payment_status: ["due", "paid", "overdue"],
      po_match_status: ["pending", "matched", "mismatch", "needs_review"],
      prospect_stage: [
        "new",
        "contacted",
        "engaged",
        "qualified",
        "negotiating",
        "quoted",
        "first_order",
        "repeat_order",
        "lost",
      ],
      quotation_status: [
        "draft",
        "generating",
        "sent",
        "superseded",
        "accepted",
        "expired",
      ],
      reorder_status: ["upcoming", "due", "overdue", "ordered", "dismissed"],
      review_status: [
        "pending",
        "needs_review",
        "approved",
        "rejected",
        "merged",
      ],
      shipment_status: ["pending", "dispatched", "in_transit", "delivered"],
      template_status: ["draft", "submitted", "approved", "rejected", "paused"],
    },
  },
} as const

