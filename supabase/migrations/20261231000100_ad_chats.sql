-- Phase 6: better chat after the tap.
--   1 ad_arrivals: when a buyer arrives from an ad, when we first answer, and the free window
--   2 a follow-up plan by stage, that stops by itself
--   3 a short form inside WhatsApp, tested against normal chat before it can be the default
--   4 an alert when a first reply takes longer than a minute
--   5 why ad leads do not buy
--
-- Meta facts (docs read 2026-12-24, Graph v27.0). Not yet tested with a real account:
--   - Replying within 24 hours to a buyer from a Click to WhatsApp ad opens a free entry window of up to
--     7 days, on the Android and iOS apps only. Templates sent inside it are free. The status webhook says
--     so itself (pricing.type = free_entry_point), so our own dates are an estimate until that arrives.
--   - Free or not, only approved templates may be sent more than 24 hours after the buyer's last message.
--   - A buyer can stop marketing messages inside WhatsApp (user_preferences webhook, error 131050).

-- ---------------------------------------------------------------- arrivals
create table public.ad_arrivals (
  id uuid primary key default gen_random_uuid(),
  manufacturer_id uuid not null references public.manufacturers (id) on delete cascade,
  prospect_id uuid not null references public.prospects (id) on delete cascade,
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  campaign_id uuid references public.campaigns (id) on delete set null,
  message_id uuid not null unique references public.messages (id) on delete cascade,
  arrived_at timestamptz not null,
  first_reply_at timestamptz,
  free_until timestamptz,
  free_confirmed_at timestamptz,
  slow_alert_at timestamptz,
  -- Why the follow-up plan is over for this arrival. Null: it may still run.
  followups_off text check (followups_off in ('bought', 'stopped', 'person', 'declined', 'lost', 'finished')),
  -- Which half of the form test, or how the buyer is asked when the form is the default.
  form_arm text check (form_arm in ('form', 'chat')),
  form_sent_at timestamptz,
  form_filled_at timestamptz,
  created_at timestamptz not null default now()
);
create index ad_arrivals_conversation on public.ad_arrivals (conversation_id, arrived_at desc);
create index ad_arrivals_tenant on public.ad_arrivals (manufacturer_id, arrived_at desc);
create index ad_arrivals_prospect on public.ad_arrivals (prospect_id);
create index ad_arrivals_unanswered on public.ad_arrivals (arrived_at) where slow_alert_at is null;

create table public.lead_forms (
  manufacturer_id uuid primary key references public.manufacturers (id) on delete cascade,
  mode text not null default 'off' check (mode in ('off', 'test', 'on')),
  state text not null default 'none' check (state in ('none', 'making', 'ready', 'error')),
  reason text,
  flow_id text,
  sandbox boolean not null default false,
  mode_since timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.ad_arrivals enable row level security;
alter table public.lead_forms enable row level security;
revoke all on public.ad_arrivals, public.lead_forms from anon, authenticated;
grant select on public.ad_arrivals, public.lead_forms to authenticated;
grant select, insert, update, delete on public.ad_arrivals, public.lead_forms to service_role;
create policy tenant_read on public.ad_arrivals for select to authenticated using (manufacturer_id = public.auth_mid() and public.rep_can_see(prospect_id));
create policy tenant_read on public.lead_forms for select to authenticated using (manufacturer_id = public.auth_mid() and public.is_manager());

alter table public.followups add column step text check (step in ('rate_list', 'first_order', 'reminder', 'last_message')),
  add column arrival_id uuid references public.ad_arrivals (id) on delete cascade,
  add column outcome text;
-- Each step once per arrival, whatever runs at the same time. A cancelled one may be planned again.
create unique index followups_step_once on public.followups (arrival_id, step) where step is not null and status <> 'cancelled';

alter table public.prospects add column lost_reason text check (lost_reason in ('price', 'area', 'moq', 'product', 'no_reply', 'other')),
  add column lost_reason_by text check (lost_reason_by in ('buyer', 'team')),
  add column lost_reason_at timestamptz;

/** An attribution from an ad is an arrival. Written in the same transaction as the buyer's message. */
create or replace function public.note_ad_arrival() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_msg record;
  v_form public.lead_forms%rowtype;
  v_arm text;
begin
  select m.id, m.conversation_id, m.created_at, c.ai_paused into v_msg
  from public.messages m join public.conversations c on c.id = m.conversation_id
  where m.provider_message_id = new.external_id and m.manufacturer_id = new.manufacturer_id;
  if v_msg.id is null then
    return null;
  end if;
  -- The form is for new buyers the agent answers. Half of them while it is being tested.
  if new.is_first_touch and not v_msg.ai_paused then
    select * into v_form from public.lead_forms where manufacturer_id = new.manufacturer_id and state = 'ready';
    v_arm := case v_form.mode when 'on' then 'form'
      when 'test' then case when get_byte(decode(md5(v_msg.conversation_id::text), 'hex'), 0) % 2 = 0 then 'form' else 'chat' end end;
  end if;
  insert into public.ad_arrivals (manufacturer_id, prospect_id, conversation_id, campaign_id, message_id, arrived_at, form_arm)
  values (new.manufacturer_id, new.prospect_id, v_msg.conversation_id, new.campaign_id, v_msg.id, v_msg.created_at, v_arm)
  on conflict (message_id) do nothing;
  return null;
end $$;
create trigger note_ad_arrival after insert on public.prospect_attributions
  for each row when (new.kind = 'ctwa_ad') execute function public.note_ad_arrival();

-- ---------------------------------------------------------------- follow-up plan
/**
 * When a step is due, counted from the buyer's last message. Nobody is written to between 9 pm and 9 am in
 * India. The first two are free text, so they must also leave before the 24 hours are over: null if they can't.
 */
create or replace function public.followup_time(p_last_inbound timestamptz, p_step text, p_not_before timestamptz default now())
returns timestamptz language plpgsql immutable set search_path = public as $$
declare
  v_inside boolean := p_step in ('rate_list', 'first_order');
  v_at timestamptz := greatest(p_last_inbound + case p_step when 'rate_list' then interval '3 hours' when 'first_order' then interval '20 hours'
    when 'reminder' then interval '3 days' else interval '6 days' end, p_not_before);
  v_local timestamp := v_at at time zone 'Asia/Kolkata';
  v_morning timestamptz;
  v_evening timestamptz;
  v_end timestamptz := p_last_inbound + interval '23 hours 30 minutes';
begin
  if v_local::time < time '09:00' or v_local::time >= time '21:00' then
    v_morning := (date_trunc('day', v_local) + case when v_local::time >= time '21:00' then interval '1 day' else interval '0' end + interval '9 hours') at time zone 'Asia/Kolkata';
    v_evening := v_morning - interval '12 hours 15 minutes';
    v_at := case when not v_inside or v_morning <= v_end then v_morning
                 when v_evening >= p_not_before and v_evening >= p_last_inbound + interval '2 hours' then v_evening end;
  end if;
  return case when v_inside and v_at > v_end then null else v_at end;
end $$;

/** Is a plan step still right for this buyer? Null when it is, else why not. */
create or replace function public.followup_block(p_arrival uuid) returns text
language sql stable security definer set search_path = public as $$
  select case
    when a.followups_off is not null then a.followups_off
    when a.arrived_at < now() - interval '14 days' then 'old'
    when c.ai_paused then 'person'
    when p.review_status <> 'approved' then 'not_approved'
    when p.stage = 'lost' then 'lost'
    when p.stage in ('first_order', 'repeat_order')
      or exists (select 1 from public.orders o where o.prospect_id = p.id and o.status <> 'cancelled') then 'bought'
    when public.consent_status_for(c.contact_id, c.channel) not in ('engaged', 'opted_in') then 'stopped'
    when exists (select 1 from public.human_approvals h where h.prospect_id = p.id and h.status = 'pending') then 'waiting_for_us'
    when coalesce((select tier from public.autonomy_policies where manufacturer_id = a.manufacturer_id and action_type = 'followup'), 'autonomous') <> 'autonomous' then 'switched_off'
  end
  from public.ad_arrivals a
  join public.conversations c on c.id = a.conversation_id
  join public.prospects p on p.id = a.prospect_id
  where a.id = p_arrival
$$;

/**
 * Plans the next step after we have written to a buyer from an ad. A reply cancels what was waiting; if the
 * buyer goes quiet again, only the steps not sent yet follow, counted from their last message.
 */
create or replace function public.plan_ad_followup(p_conversation uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_conv public.conversations%rowtype;
  v_arrival public.ad_arrivals%rowtype;
  v_step text;
  v_at timestamptz;
  v_quoted boolean;
  v_id uuid;
begin
  select * into v_conv from public.conversations where id = p_conversation for update;
  select * into v_arrival from public.ad_arrivals where conversation_id = p_conversation order by arrived_at desc limit 1;
  if v_arrival.id is null or v_conv.last_inbound_at is null or public.followup_block(v_arrival.id) is not null
     or exists (select 1 from public.followups where conversation_id = p_conversation and status in ('pending', 'processing')) then
    return null;
  end if;
  v_quoted := exists (select 1 from public.quotations where prospect_id = v_arrival.prospect_id and status = 'sent' and created_at >= v_arrival.arrived_at);
  foreach v_step in array array['rate_list', 'first_order', 'reminder', 'last_message'] loop
    continue when exists (select 1 from public.followups where arrival_id = v_arrival.id and step = v_step and status <> 'cancelled')
      or (v_step = 'rate_list' and v_quoted);
    -- The last two are offers: Meta's marketing templates, for opted in buyers only.
    exit when v_step in ('reminder', 'last_message') and public.consent_status_for(v_conv.contact_id, v_conv.channel) <> 'opted_in';
    v_at := public.followup_time(v_conv.last_inbound_at, v_step, now() + interval '2 hours');
    continue when v_at is null;
    insert into public.followups (manufacturer_id, conversation_id, due_at, reason, attempt, created_by, step, arrival_id)
    values (v_conv.manufacturer_id, p_conversation, v_at,
      case v_step when 'rate_list' then 'Send the rate list' when 'first_order' then 'Suggest a small first order or a sample'
        when 'reminder' then 'Remind them' else 'Last message' end,
      1 + (select count(*) from public.followups where arrival_id = v_arrival.id and status = 'done'), 'system', v_step, v_arrival.id)
    on conflict do nothing
    returning id into v_id;
    return v_id;
  end loop;
  return null;
end $$;

/** The lead first, then its chat: the order in which everything here takes them. */
create or replace function public.lock_chat(p_conversation uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform 1 from public.prospects where id = (select prospect_id from public.conversations where id = p_conversation) for no key update;
  perform 1 from public.conversations where id = p_conversation for update;
end $$;

/** Ends the plan for a conversation and cancels what is waiting, also what is already in the sending queue. */
create or replace function public.stop_ad_followups(p_conversation uuid, p_why text) returns void
language plpgsql security definer set search_path = public as $$
begin
  -- Only chats from an ad have a plan; follow-ups in other chats go on as they always did.
  if not exists (select 1 from public.ad_arrivals where conversation_id = p_conversation) then
    return;
  end if;
  perform 1 from public.conversations where id = p_conversation for update;
  -- A person taking over can hand the chat back; a no, an order or STOP that comes later is for good.
  update public.ad_arrivals set followups_off = p_why
  where conversation_id = p_conversation and (followups_off is null or (followups_off = 'person' and p_why <> 'person'));
  -- What a person planned themselves is not ended by their own message.
  update public.followups set status = case when status = 'processing' and public.followup_went_out(id) then 'done' else 'cancelled' end::public.followup_status,
    outcome = case when status = 'processing' and public.followup_went_out(id) then 'cut_short' else p_why end
  where conversation_id = p_conversation and ((status = 'pending' and (step is not null or p_why <> 'person')) or (status = 'processing' and step is not null));
  perform public.drop_followup_messages(p_conversation, p_why);
end $$;

/** Has the buyer already got a part of this follow-up, such as the product cards before the text? Then its step is not repeated. */
create or replace function public.followup_went_out(p_followup uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.followups f join public.ai_turns t on t.conversation_id = f.conversation_id and t.context ->> 'followup_id' = f.id::text
    join public.messages m on m.turn_id = t.id and m.conversation_id = f.conversation_id where f.id = p_followup and m.sent_at is not null)
$$;

/** Follow-ups still in the sending queue are not sent, and so don't count as sent. */
create or replace function public.drop_followup_messages(p_conversation uuid, p_why text) returns void
language sql security definer set search_path = public as $$
  with gone as (
    update public.messages m set status = 'cancelled', error = 'followup_' || p_why
    from public.ai_turns t
    where m.conversation_id = p_conversation and m.status = 'queued' and t.id = m.turn_id and t.reason = 'followup'
    returning t.context ->> 'followup_id' as id)
  update public.followups f set status = 'cancelled', outcome = p_why from gone where f.id::text = gone.id and f.status = 'done' and not public.followup_went_out(f.id)
$$;

/** The buyer wrote: whatever we were about to send by ourselves would talk past them. */
create or replace function public.buyer_wrote(p_conversation uuid) returns void
language sql security definer set search_path = public as $$
  update public.followups set status = case when status = 'processing' and public.followup_went_out(id) then 'done' else 'cancelled' end::public.followup_status,
    outcome = case when status = 'processing' and public.followup_went_out(id) then 'cut_short' else coalesce(outcome, 'buyer_replied') end
  where conversation_id = p_conversation and status in ('pending', 'processing');
  select public.drop_followup_messages(p_conversation, 'buyer_replied');
$$;

/** A message in plain lower case words, with the many spellings of "please", "don't" and "stop doing" brought together. */
create or replace function public.stop_text(p_body text) returns text
language plpgsql immutable set search_path = public as $$
declare
  v text := lower(left(coalesce(p_body, ''), 400));
begin
  v := regexp_replace(v, '[''’]', '', 'g');
  v := btrim(regexp_replace(v, '[\U0001F000-\U0001FAFF\u2600-\u27BF\uFE0F\u200D[:punct:]।[:space:]]+', ' ', 'g'));
  v := regexp_replace(v, '\m(pls|plz|kripya|kindly)\M', 'please', 'g');
  v := regexp_replace(regexp_replace(v, '\mstopp+\M', 'stop', 'g'), '\m(unsub|unsubscribed|unsubscibe|unsubcribe)\M', 'unsubscribe', 'g');
  v := regexp_replace(regexp_replace(regexp_replace(regexp_replace(v, '\mkro\M', 'karo', 'g'), '\mkr\M', 'kar', 'g'), '\mmt\M', 'mat', 'g'), '\mbandh\M', 'band', 'g');
  v := replace(regexp_replace(v, '\m(do not|should not|shouldnt)\M', 'dont', 'g'), 'मैसेजेस', 'मैसेज');
  v := regexp_replace(v, '\mnever (?=message|msg|text|contact|send|whatsapp|disturb|call)', 'dont ', 'g');
  v := regexp_replace(v, '\mopt (me )?out\M', 'optout', 'g');
  v := regexp_replace(v, '\mno more\M', 'nomore', 'g');
  v := regexp_replace(v, '\mthank you\M', 'thanks', 'g');
  v := regexp_replace(v, '\m(is|mere) (number|no) (pe|par)\M|इस नंबर पर|व्हाट्सएप पर', '', 'g');
  v := regexp_replace(v, '^no (?=(message|messages|msg|msgs)( (please|sir|bhai))*$)', 'nomore ', 'g');
  v := regexp_replace(v, '\m(nahi|nahin|nhi) chahiye\M', 'nahichahiye', 'g');
  v := replace(replace(v, 'नहीं चाहिए', 'नहींचाहिए'), 'बन्द', 'बंद');
  v := regexp_replace(v, '(मैसेज|मेसेज|संदेश) नहीं (?=भेज|कर)', '\1 मत ', 'g');
  -- "Wrong number" is a reason, not a request. "Mera no" is their number.
  v := btrim(regexp_replace(v, '\m(wrong|galat) number\M( hai\M)?(?! mat bhej)', '', 'g'));
  v := regexp_replace(v, '\m(mera|mere) no\M', '\1 number', 'g');
  v := regexp_replace(v, '\m(no longer|dont|not) (want|wish) to (receive|get)\M|\mno longer want\M|\mdont wish\M', 'dont want', 'g');
  v := regexp_replace(v, '\mno need to (?=message|msg|text|contact|send|call)', 'dont ', 'g');
  v := regexp_replace(v, '\s+', ' ', 'g');
  -- "Message na karo" is a no; "message karo na" asks for one. "Band karo" is stop doing; "band hai" is closed.
  v := regexp_replace(v, '\mna (?=bhej|kar|kij)', 'mat ', 'g');
  v := regexp_replace(v, '\m(message|messages|msg|msgs) (nahi|nahin|nhi) (?=bhej|kar|kij)', '\1 mat ', 'g');
  v := regexp_replace(v, '(^| )न (?=भेज|कर)', '\1मत ', 'g');
  return regexp_replace(v, '\mband (?=kar|krd|kij)|\m(chhod|chod) (?=do|dijiye)', 'bandkaro ', 'g');
end $$;

/** "Don't stop", "message band mat karo": go on, please. Expects stop_text. */
create or replace function public.asks_to_go_on(v text) returns boolean
language sql immutable set search_path = public as $$
  select v ~ '\m(dont|never|mat)( (want|need))?( to)? stop\M|\mno need( to)? stop\M' or v ~ '\mstop (mat|na|nahi) (kar|kij)' or v ~ '\m(bandkaro|band) mat\M|\mmat band|मत बंद|बंद मत'
$$;

/** "Don't call, message me": they choose how, and want to be written to. Expects stop_text. */
create or replace function public.asks_for_message(v text) returns boolean
language sql immutable set search_path = public as $$
  select v ~ '\m(contact|message) on my\M|\msms (me|karo|kar do|kijiye)\M' or v ~ '(?<!dont |stop |mat |ever |or )\m(message|msg|text|whatsapp|call|contact) (me|my number)\M|\mnumber (do|bhejo|bhej do)$' or v ~ '(?<!dont |stop |or )\msend (me )?(a |whatsapp )?(message|msg|text)\M'
    or v ~ '(?<!mat |dont |stop |ever )\m(message|msg|text|whatsapp) (bhejo|bhejna|karo|karna|kar do|kar dena|kijiye|karein|karen|again|on my)\M(?! (bandkaro|band|mat))'
    or v ~ '(?<!dont )\mneed (message|whatsapp)\M' or v ~ '\m(dont|stop) (call|calling)( me)?( (?!or )\S+)? (message|text|msg)( |$)' or v ~ '(?<!dont |stop |or |mat )\m(message|msg|contact) this number\M' or v ~ '(मैसेज|मेसेज|संदेश) (करो|कर दो|भेजो|कीजिए|करना)(?! (बंद|मत))'
$$;

/**
 * Does this message ask us to stop? Word by word: every word must belong to such a request, so anything about goods,
 * rates or dates is never one. It then needs a word like STOP, or "don't" together with "message". "Don't call" is
 * about calls, "don't send now" may be about an order: neither silences the chat.
 */
create or replace function public.is_stop_message(p_body text) returns boolean
language plpgsql immutable set search_path = public as $$
declare
  v text := public.stop_text(p_body);
  c_polite constant text[] := '{please,ok,okay,bhai,sir,ji,madam,yaar,just,hi,hello,no,thanks,aap,log,mujhe,mujhko,hume,hamein,humein,कृपया,प्लीज,भाई,जी,सर,मुझे,हमें,आप}';
  c_stop constant text[] := '{stop,unsubscribe,optout,स्टॉप,स्टाप}';
  c_not constant text[] := '{dont,mat,bandkaro,nomore,nahichahiye,मत,बंद,नहींचाहिए}';
  c_message constant text[] := '{message,messages,messaging,msg,msgs,msging,sms,text,texts,texting,spam,spamming,contact,contacting,disturb,whatsapp,मैसेज,मेसेज,संदेश}';
  c_offer constant text[] := '{ad,ads,offer,offers,promotion,promotions,promotional,marketing,updates}';
  c_other constant text[] := '{me,my,us,you,i,am,im,na,not,want,interested,in,on,to,from,the,your,this,these,such,any,all,and,over,more,now,again,anymore,immediately,at,ever,every,day,daily,number,hai,ye,yeh,sab,ab,abhi,aur,se,koi,aapke,apke,baar,bar,roz,aage,phir,dobara,faltu,send,sending,bhej,bheja,bhejo,bhejna,bhejiye,bhejiyega,bheje,bhejein,bhejen,karo,karna,kar,do,kardo,krdo,krna,kare,karein,karen,kariye,kariyega,kijiye,kijiyega,kiya,dijiye,अब,अभी,बार,भेजो,भेजना,भेजिए,भेजिये,भेजें,करो,करना,कर,दो,करें,कीजिए,कीजिये,दीजिए,पर}';
  c_left constant text[] := '{ye,yeh,again,anymore,ever,immediately,me,i,am,im,not,interested,in,and,ads,aage,se,phir,dobara,dubara,baar,bar,बार,koi,faltu,ab,अब,aapke,apke,further}';
  c_where constant text := '( (on|to|from|at) (whatsapp|this number|my number|you))?';
  -- The request to stop messages, with its verb: "don't send me any more messages on this number", "message mat karo".
  rest text := regexp_replace(regexp_replace(regexp_replace(regexp_replace(v,
    '\m(dont|nomore)( (want|to|send|me|us|any|more|your|the|these|such|ever)){0,6} (messages?|msgs?|sms|texts?|contact|disturb|spam|whatsapp)( messages?)?( me| us| to me)?' || c_where || '\M', '', 'g'),
    '\m(whatsapp )?(messages?|msgs?|texts?|whatsapp|disturb|contact)( (me|mujhe|bhej|bhejna|karna|hai|to|ab|se|aap|baar|bar|dobara|dubara|phir|koi)){0,4} (mat|bandkaro|nahichahiye)( (bhej|bheja|bhejo|bhejna|bhejiye|bhejiyega|bheje|bhejein|bhejen|kar|karo|karna|kardo|krdo|krna|kare|karein|karen|kariye|kariyega|kijiye|kijiyega|kiya|do|dijiye|karo)){0,3}\M', '', 'g'),
    '\m(mat|bandkaro) (karo|bhejo|kar do)( ye| yeh| sab| mujhe)? (messages?|msgs?)\M', '', 'g'),
    '(मैसेज|मेसेज|संदेश)( (भेजना|करना|मुझे|अब|बार))* (मत|बंद|नहींचाहिए)( (भेजो|भेजना|भेजिए|भेजिये|भेजें|करो|करना|कर|दो|करें|कीजिए|कीजिये|दीजिए))*|मत (करो|भेजो) (मैसेज|मेसेज|संदेश)', '', 'g');
  w text[] := string_to_array(v, ' ');
begin
  rest := regexp_replace(rest, '\s+', ' ', 'g');
  if v = '' or length(p_body) > 200 or public.asks_to_go_on(v) or public.asks_for_message(v)
     -- About goods or a phone number after all.
     or v ~ '\mdont (\S+ ){0,3}(send|your) (\S+ )?contact\M|\m(want|sending) more$|\mnot this$' then
    return false;
  end if;
  if w <@ (c_polite || c_stop || c_not || c_message || c_offer || c_other) and (
     (w && c_stop and not w && '{send,disturb}' and (w && (c_message || c_offer) or v !~ '\mstop (this|these|all)\M|\mabhi\M|अभी'))
     -- With the request itself taken out nothing may be left but politeness: "message mat karo, number do" asks for
     -- something else, and "don't message now" is about now.
     or (rest <> v and string_to_array(btrim(rest), ' ') <@ (c_polite || c_left))) then
    return true;
  end if;
  -- Whole requests of their own, apart from please and thanks.
  select coalesce(string_agg(x, ' ' order by n), '') into v from unnest(w) with ordinality u(x, n) where x <> all (c_polite);
  return v ~ ('^(stop all|stop (calling|bothering|harassing)( me)?( (again|anymore|now|immediately))*|leave me alone|(remove|delete) (me|my number|this number)( from (the |your |this )?(list|database|group|records))?|'
    || '(mera |mere )?number (hatao|hata do|hatado|hata dijiye|nikal do|(delete|remove) (karo|kar do|kardo|kijiye|kar dijiye))|(pareshan|tang) mat (karo|karna|kijiye|karein)|'
    || '(bhejna )?bandkaro (karo|kardo|krdo|kar do|kare|karein|kariye|kijiye|kar dijiye)|mat (bhejo|bhejna|bhejiye|bhejiyega)|(भेजना )?बंद (करो|करें|कर दो|कीजिए|कीजिये|कर दीजिए)|मत (भेजो|भेजना|भेजिए|भेजिये)|परेशान मत (करो|करें|कीजिए))$');
end $$;

/**
 * Not a clear STOP, but it sounds like one: "no more offers", "please stop, I have a supplier", "don't message now".
 * The buyer still gets answers; what we send by ourselves ends, and so does an opt in to offers. A wrong guess costs
 * no more than that, so any "stop" counts here unless it is about goods, a question or a place.
 */
create or replace function public.is_stop_hint(p_body text) returns boolean
language sql immutable set search_path = public as $$
  select not public.asks_to_go_on(v) and (
    v ~ '\munsubscribe\M|\moptout\M|\mleave me( alone)?$|^this is spam$|\mreport you( now| all)?$|\mblock me( please| now)?$|\m(pareshan|tang) mat (karo|karna|kijiye|karein)( mujhe| please| bhai)?$|(परेशान|तंग) मत|^(please )?dnd$|\mtake (me|my number) off\M|\mdont (bother|pester)\M|^why dont you stop$|\mdont want to be (contacted|messaged|disturbed)\M'
    or v ~ '\m(remove|delete) (me|(my |this )?(number|contact)( details| no| number)?)( please| from (the |your |this )?(list|database|group|phone|records))?$|\m(remove|delete) (me|my number)\M(?! from (invoice|bill|order))|\mnumber (hatao|hata do|hata dijiye|nikal do|(remove|delete) (karo|kar do|kijiye|kar dijiye))$|नंबर (हटा|डिलीट)|^(please )?remove from (the |your )?list$|\mlist se hatao\M'
    or (v ~ '\m(dont|nomore)\M( (want|need|send|receive|get|to|me|us|any|more|your|the|these|such|on|or|ever)){0,6} (ads|offers?|promotions?|stuff|anything( again| more| please)?$)' and p_body !~ '\?')
    or v ~ '\m(offer|offers|ads)( \S+)? (mat|bandkaro|nahichahiye)\M'
    -- A few words may stand between: "don't keep messaging me", "don't ever message this number".
    or v ~ '\mdont( (?!get|receive|have|see|know|understand|forget|worry|miss|mind|delay|remember|need|stop|call|calling|text|contact|whatsapp|now)\S+){0,4} (message|messages|messaging|msg|msgs|texting|spamming)\M'
    or v ~ '\mmat( (bhej|bheja|bhejo|karo|aap|log)){0,4} (message|messages|msg|msgs)( (karo|kijiye))?( mujhe| please)?$' and v !~ '\mcall\M' or v ~ '\m(message|msg) \S+ ki (zaroorat|zarurat|jarurat) (nahi|nhi)\M'
    or v ~ 'मत (भेजो|करो) मुझे (मैसेज|मेसेज|संदेश)$'
    or not public.asks_for_message(v) and (
      -- It opens with stop, or says please stop: anything but "stop the order".
      v ~ '(^((ok|okay|hi|hello|bhai|sir|ji|no) )*|\mplease )(stop|स्टॉप|स्टाप)\M(?! (the |my |our |this |that |all )?(orders?|delivery|deliveries|supply|dispatch|production|maal|truck|payment|price|rate badhana|at|par|pe|ke|ka|karo order|likh|message aaya)\M)'
      or (v ~ '\m(stop|स्टॉप|स्टाप)\M' and v !~ '\m(bus|non|one|next|full|last|truck|short) stop\M|\mstop (at|par|pe|ke|ka|likh|message aaya)\M|\m(supply|order|orders|delivery|dispatch|production|maal|item|items|product|products|carton|cartons|truck|bill|payment|why|kyu|kyun|kya|did|didnt|will|when)\M')
      or (v ~ '\m(message|messages|msg|msgs|messaging)\M' and v ~ '\m(stop|bandkaro)\M' and v !~ '\m(bus|non|one|next|full|last|truck|short) stop\M|\mstop message aaya|\m(supply|order|orders|delivery|dispatch|production|maal)\M')
      -- A few words may stand between: "message baar baar mat karo", "don't keep messaging me".
      or v ~ '\m(message|messages|msg|msgs)( (?!karo|bhejo|maal|bill|rate|order|carton)\S+){0,4} (mat|bandkaro)\M|\mmat (karo|bhejo)( \S+)? (message|messages|msg|msgs)\M|(मैसेज|मेसेज|संदेश)( \S+){0,4} (मत|बंद)'
      or (v ~ '\m(kuch|sab|mujhe) mat bhej(o|na|iye)( mujhe| please| bhai)?$' and v !~ '\m(abhi|kal)\M') or v ~ '^(ye|yeh|sab|ye sab|yeh sab) bandkaro\M'
      or v ~ '\m(dont|nomore)\M( (want|need|send|to|me|us|any|more|your|the|these|such|on|or|ever|call|whatsapp)){0,6} (message|messages|msg|msgs|text|contact|disturb|spam)\M(?! you\M)'
      or (v ~ '\mdont( (want|need))?( any| your)? (call|calls)\M' and v !~ '\m(now|abhi)\M')
      or v ~ '\m(message|messages|msg|msgs|text|whatsapp)( (me|mujhe|bhej|bhejna|karna|to|ab|abhi|please|sir|ji|bhai|hai)){0,2} (mat|bandkaro|nahichahiye)\M' or v ~ '\mmat (karo|bhejo) (message|messages|msg)\M'
      or v ~ '(मैसेज|मेसेज|संदेश|ऑफर)( \S+){0,2} (मत|बंद|नहींचाहिए)'))
  from (select public.stop_text(p_body) as v) x
$$;

/** "Yes" after a STOP: we may answer again. It says nothing about offers, so it is not an opt in. */
create or replace function public.resume_service(p_contact uuid, p_channel public.channel, p_evidence jsonb) returns public.consent_status
language plpgsql security definer set search_path = public as $$
begin
  update public.consents set status = 'engaged', source = 'inbound_yes', evidence = p_evidence, changed_at = now(), changed_by = null
  where contact_id = p_contact and channel = p_channel and status = 'opted_out';
  return public.consent_status_for(p_contact, p_channel);
end $$;

/**
 * As before, but STOP is understood in more words, only START or SUBSCRIBE opts in again, STOP does not reopen a lost
 * lead, and a reply also ends a follow-up the agent already works on. Rows are locked in one order everywhere (lead,
 * chat, follow-ups, messages), so that two jobs on one chat don't block each other.
 */
do $$
declare
  v text := pg_get_functiondef('public.ingest_inbound_message'::regproc);
  v_stop constant text := $x$v_lower ~ '^\s*(stop|unsubscribe|band karo|बंद करो|मत भेजो|opt out|optout)\s*[.!]*\s*$'$x$;
  v_yes constant text := $x$elsif v_lower ~ '^\s*(start|subscribe|yes|haan|हाँ)\s*[.!]*\s*$'$x$;
  v_lost constant text := $x$if v_prospect.stage in ('new', 'contacted', 'lost') then$x$;
  v_first constant text := '-- Consent: STOP applies immediately;';
  v_followups constant text := $x$update public.followups set status = 'cancelled' where conversation_id = v_conv.id and status = 'pending';$x$;
begin
  if position(v_stop in v) = 0 or position(v_followups in v) = 0 or position(v_yes in v) = 0 or position(v_lost in v) = 0 or position(v_first in v) = 0 then
    raise exception 'ingest_inbound_message is not the version this migration changes';
  end if;
  v := replace(replace(v, v_stop, 'public.is_stop_message(p_body)'), v_followups, $x$perform public.buyer_wrote(v_conv.id);
  if v_consent <> 'opted_out' and v_scope is distinct from 'marketing' and public.is_stop_hint(p_body) then
    perform public.stop_marketing(v_contact.id, 'inbound_stop_hint', jsonb_build_object('provider_message_id', p_provider_message_id, 'text', left(p_body, 100)));
    perform public.stop_ad_followups(v_conv.id, 'declined');
    v_consent := public.consent_status_for(v_contact.id, p_channel);
  end if;$x$);
  v := replace(v, v_lost, $x$if v_prospect.stage in ('new', 'contacted') or (v_prospect.stage = 'lost' and v_consent <> 'opted_out') then$x$);
  v := replace(v, v_yes, $x$elsif v_lower ~ '^\s*(yes|haan|हाँ)\s*[.!]*\s*$' and public.consent_status_for(v_contact.id, p_channel) = 'opted_out' then
    v_consent := public.resume_service(v_contact.id, p_channel, jsonb_build_object('provider_message_id', p_provider_message_id, 'text', left(p_body, 100)));
  elsif v_lower ~ '^\s*(start|subscribe)\s*[.!]*\s*$'$x$);
  execute replace(v, v_first, $x$perform 1 from public.prospects where id = v_prospect.id for no key update;
  perform 1 from public.conversations where contact_id = v_contact.id and channel = p_channel for update;
  $x$ || v_first);
end $$;

/** The same order for a consent set by hand: the chat first. */
do $$
declare
  v text := pg_get_functiondef('public.set_consent'::regproc);
  v_at constant text := 'v_current := public.consent_status_for(p_contact, p_channel);';
begin
  if position(v_at in v) = 0 then
    raise exception 'set_consent is not the version this migration changes';
  end if;
  if position('for update' in v) = 0 then
    execute replace(v, v_at, 'perform 1 from public.conversations where contact_id = p_contact and channel = p_channel for update;' || E'\n  ' || v_at);
  end if;
end $$;

/** As before, and what did leave while the buyer was writing counts as sent, so its step is not planned again. */
create or replace function public.mark_message_sent(p_message uuid, p_provider_message_id text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_trusted() then
    return;
  end if;
  perform public.lock_chat((select conversation_id from public.messages where id = p_message));
  update public.followups f set status = 'done', outcome = 'cut_short'
  from public.messages m join public.ai_turns t on t.id = m.turn_id
  where m.id = p_message and f.id::text = t.context ->> 'followup_id' and f.status = 'cancelled' and f.step is not null
    and not exists (select 1 from public.followups g where g.arrival_id = f.arrival_id and g.step = f.step and g.status <> 'cancelled');
  update public.messages set status = 'sent', provider_message_id = p_provider_message_id, sent_at = now(), error = null where id = p_message;
end $$;

create or replace function public.ad_chat_on_message() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    -- A person wrote: the chat is theirs now.
    perform public.stop_ad_followups(new.conversation_id, 'person');
    return null;
  end if;
  update public.ad_arrivals
  set first_reply_at = new.sent_at,
      free_until = case when new.sent_at <= arrived_at + interval '24 hours' then new.sent_at + interval '7 days' end
  where conversation_id = new.conversation_id and first_reply_at is null and arrived_at <= new.sent_at;
  if new.actor in ('ai', 'system') then
    perform public.plan_ad_followup(new.conversation_id);
  end if;
  return null;
end $$;
create trigger ad_chat_person_wrote after insert on public.messages
  for each row when (new.direction = 'outbound' and new.actor in ('rep', 'owner')) execute function public.ad_chat_on_message();
create trigger ad_chat_message_sent after update of sent_at on public.messages
  for each row when (new.direction = 'outbound' and old.sent_at is null and new.sent_at is not null) execute function public.ad_chat_on_message();

create or replace function public.ad_chat_on_change() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_table_name = 'orders' then
    perform public.stop_ad_followups(c.id, 'bought') from public.conversations c where c.prospect_id = new.prospect_id;
  elsif tg_table_name = 'prospects' then
    perform public.stop_ad_followups(c.id, 'lost') from public.conversations c where c.prospect_id = new.id;
  elsif tg_table_name = 'consents' then
    perform public.stop_ad_followups(c.id, 'stopped') from public.conversations c where c.contact_id = new.contact_id and c.channel = new.channel;
  elsif new.ai_paused then
    perform public.stop_ad_followups(new.id, 'person');
  else
    -- Handed back to the agent: the plan may go on.
    update public.ad_arrivals set followups_off = null where conversation_id = new.id and followups_off = 'person';
  end if;
  return null;
end $$;
create trigger ad_chat_bought after insert on public.orders for each row when (new.status <> 'cancelled') execute function public.ad_chat_on_change();
create trigger ad_chat_lost after update of stage on public.prospects
  for each row when (new.stage = 'lost' and old.stage is distinct from new.stage) execute function public.ad_chat_on_change();
create trigger ad_chat_stopped after insert or update of status on public.consents
  for each row when (new.status = 'opted_out') execute function public.ad_chat_on_change();
create trigger ad_chat_paused after update of ai_paused on public.conversations
  for each row when (new.ai_paused is distinct from old.ai_paused) execute function public.ad_chat_on_change();

create or replace function public.process_due_followups() returns integer
language plpgsql security definer set search_path = public as $$
declare
  r record;
  v_count integer := 0;
  v_max integer;
  v_block text;
  v_hour integer := extract(hour from now() at time zone 'Asia/Kolkata');
  v_prospect public.prospects%rowtype;
begin
  -- One whose worker died for good would hold up the plan for ever.
  update public.followups f set status = 'cancelled', outcome = 'failed'
  where f.status = 'processing' and f.due_at < now() - interval '1 hour' and not exists (
    select 1 from public.ai_turns t where t.conversation_id = f.conversation_id and t.context ->> 'followup_id' = f.id::text
      and (t.status in ('queued', 'running') or (t.status = 'failed' and t.attempts < 5)) and t.created_at > now() - interval '6 hours');
  for r in
    select f.*, c.prospect_id, c.ai_paused, c.contact_id, c.channel
    from public.followups f join public.conversations c on c.id = f.conversation_id join public.prospects p on p.id = c.prospect_id
    where f.status = 'pending' and f.due_at <= now()
    order by f.due_at
    limit 200
    for no key update of p skip locked for update of c, f skip locked
  loop
    if r.step is not null then
      -- A plan step: everything is checked again, because days may have passed.
      v_block := public.followup_block(r.arrival_id);
      if v_block is null and r.step in ('reminder', 'last_message') and public.consent_status_for(r.contact_id, r.channel) <> 'opted_in' then
        v_block := 'not_opted_in';
      end if;
      if v_block = 'waiting_for_us' then
        -- They are waiting for our answer; that answer starts the plan again.
        update public.followups set status = 'cancelled', outcome = v_block where id = r.id;
      elsif v_block is not null then
        update public.followups set status = 'cancelled', outcome = v_block where id = r.id;
      elsif v_hour < 9 or v_hour >= 21 then
        -- Late because a worker was down: not at night.
        update public.followups set due_at = (date_trunc('day', now() at time zone 'Asia/Kolkata')
          + case when v_hour >= 21 then interval '1 day' else interval '0' end + interval '9 hours') at time zone 'Asia/Kolkata' where id = r.id;
      else
        update public.followups set status = 'processing' where id = r.id;
        perform public.enqueue_ai_turn(r.conversation_id, 'followup', null,
          jsonb_build_object('followup_id', r.id, 'attempt', r.attempt, 'reason', r.reason, 'step', r.step));
      end if;
      v_count := v_count + 1;
      continue;
    end if;

    select coalesce(jsonb_array_length(settings -> 'followup_cadence_days'), 3) into v_max
    from public.manufacturers where id = r.manufacturer_id;

    if r.attempt > v_max then
      update public.followups set status = 'done' where id = r.id;
      select * into v_prospect from public.prospects where id = r.prospect_id;
      update public.prospects set is_stale = true where id = r.prospect_id;
      perform public.notify_users(r.manufacturer_id,
        coalesce(array_remove(array[v_prospect.assigned_rep_id], null), '{}') ||
          case when v_prospect.assigned_rep_id is null then public.tenant_users(r.manufacturer_id, '{sales_head}') else '{}' end,
        'stale_lead', 'No reply: ' || v_prospect.name, 'Follow ups exhausted; try a call',
        '/rep/leads/' || r.prospect_id, 'stale:' || r.conversation_id || ':' || r.attempt, '{in_app,push}');
    elsif r.ai_paused or public.consent_status_for(r.contact_id) not in ('engaged', 'opted_in') then
      update public.followups set status = 'cancelled' where id = r.id;
    else
      update public.followups set status = 'processing' where id = r.id;
      perform public.enqueue_ai_turn(r.conversation_id, 'followup', null,
        jsonb_build_object('followup_id', r.id, 'attempt', r.attempt, 'reason', r.reason));
    end if;
    v_count := v_count + 1;
  end loop;
  return v_count;
end $$;

/**
 * The worker reports how a follow-up went. A skipped step is over for this silence and may be planned again after
 * the next reply. A free text step that ran out of its 24 hours makes room for the approved templates after it.
 */
create or replace function public.finish_followup(p_followup uuid, p_sent boolean, p_outcome text default null) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_conversation uuid;
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Workers only', null);
  end if;
  perform public.lock_chat((select conversation_id from public.followups where id = p_followup));
  -- The cards went out and the text was refused: the step has been sent, in part.
  if not p_sent and public.followup_went_out(p_followup) then
    p_sent := true;
    p_outcome := 'cut_short';
  end if;
  update public.followups set status = case when p_sent then 'done' else 'cancelled' end::public.followup_status,
    outcome = coalesce(p_outcome, case when p_sent then 'sent' end)
  where id = p_followup and status in ('pending', 'processing')
  returning conversation_id into v_conversation;
  -- Or the message left before this report came: that moment could not plan the next step yet.
  if v_conversation is not null and ((not p_sent and p_outcome = 'window_closed') or (p_sent and exists (
       select 1 from public.messages m join public.ai_turns t on t.id = m.turn_id
       where m.conversation_id = v_conversation and t.context ->> 'followup_id' = p_followup::text and m.sent_at is not null))) then
    perform public.plan_ad_followup(v_conversation);
  end if;
end $$;

/** Quiet for good: the plan is over and nobody answered. A person may want to call. */
create or replace function public.close_quiet_ad_chats() returns integer
language plpgsql security definer set search_path = public as $$
declare
  r record;
  v_count integer := 0;
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Scheduler only', null);
  end if;
  for r in
    select a.id, a.manufacturer_id, a.prospect_id, p.name, p.assigned_rep_id
    from public.ad_arrivals a
    join public.conversations c on c.id = a.conversation_id
    join public.prospects p on p.id = a.prospect_id
    where a.followups_off is null and a.first_reply_at is not null and a.arrived_at > now() - interval '30 days'
      and c.last_inbound_at < now() - interval '3 days' and not c.ai_paused and p.stage not in ('lost', 'first_order', 'repeat_order')
      and not exists (select 1 from public.followups f where f.conversation_id = c.id and f.status in ('pending', 'processing'))
      and not exists (select 1 from public.messages m where m.conversation_id = c.id and m.direction = 'outbound' and m.created_at > now() - interval '2 days')
      and not exists (select 1 from public.ad_arrivals b where b.conversation_id = a.conversation_id and b.arrived_at > a.arrived_at)
      and not exists (select 1 from public.human_approvals h where h.prospect_id = p.id and h.status = 'pending')
    limit 200 for no key update of p skip locked for update of a skip locked
  loop
    update public.ad_arrivals set followups_off = 'finished' where id = r.id;
    update public.prospects set is_stale = true where id = r.prospect_id;
    perform public.notify_users(r.manufacturer_id, case when r.assigned_rep_id is not null then array[r.assigned_rep_id]
        else public.tenant_users(r.manufacturer_id, '{owner,sales_head}') end,
      'stale_lead', 'No reply: ' || r.name, 'This buyer came from an ad and has gone quiet. Try a call.',
      case when r.assigned_rep_id is not null then '/rep/leads/' else '/prospects/' end || r.prospect_id, 'quiet_ad_lead:' || r.id, '{in_app}');
    v_count := v_count + 1;
  end loop;
  return v_count;
end $$;

-- ---------------------------------------------------------------- offers only to opted in buyers
/** As before, and an offer needs an opt in. */
CREATE OR REPLACE FUNCTION public.enqueue_outbound_message(p_conversation uuid, p_body text, p_template uuid DEFAULT NULL::uuid, p_actor message_actor DEFAULT NULL::message_actor, p_media_path text DEFAULT NULL::text, p_media_type text DEFAULT NULL::text, p_media_filename text DEFAULT NULL::text, p_template_params jsonb DEFAULT NULL::jsonb, p_idempotency_key text DEFAULT NULL::text, p_turn uuid DEFAULT NULL::uuid, p_ai_action uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_conv public.conversations%rowtype;
  v_mfr public.manufacturers%rowtype;
  v_template public.message_templates%rowtype;
  v_consent public.consent_status;
  v_actor public.message_actor;
  v_cap integer;
  v_sent_today integer;
  v_id uuid;
  v_body text := p_body;
begin
  if p_idempotency_key is not null then
    select id into v_id from public.messages where idempotency_key = p_idempotency_key;
    if v_id is not null then
      return v_id;
    end if;
  end if;

  perform public.lock_chat(p_conversation);
  select * into v_conv from public.conversations where id = p_conversation for update;
  if not found then
    perform public.app_error('not_found', 'Conversation not found', 'conversation_id');
  end if;

  -- Caller identity and actor
  if public.is_trusted() then
    v_actor := coalesce(p_actor, 'ai');
  else
    if v_conv.manufacturer_id is distinct from public.auth_mid() then
      perform public.app_error('forbidden', 'Conversation belongs to another manufacturer', 'conversation_id');
    end if;
    if not public.rep_can_see_conversation(p_conversation) then
      perform public.app_error('forbidden', 'This lead is not assigned to you', 'conversation_id');
    end if;
    v_actor := case when public.auth_role() = 'rep' then 'rep'::public.message_actor else 'owner'::public.message_actor end;
  end if;

  select * into v_mfr from public.manufacturers where id = v_conv.manufacturer_id;

  if v_actor = 'ai' and v_conv.ai_paused then
    perform public.app_error('ai_paused', 'The AI is paused on this thread until a human resumes it', 'conversation_id');
  end if;
  if p_turn is not null and exists (select 1 from public.ai_turns t join public.followups f on f.id::text = t.context ->> 'followup_id'
      where t.id = p_turn and t.reason = 'followup' and (f.status = 'cancelled' or f.outcome = 'cut_short')) then
    perform public.app_error('followup_over', 'This follow-up was cancelled while it was being written', null);
  end if;

  -- Consent gate
  v_consent := public.consent_status_for(v_conv.contact_id, v_conv.channel);
  if v_consent not in ('engaged', 'opted_in') then
    perform public.app_error('consent_required',
      format('Contact consent is %s; WhatsApp needs engaged or opted_in', v_consent), 'consent');
  end if;

  -- Lead review gate: a discovered prospect is contacted only after the
  -- manufacturer approved it. A buyer who wrote first may always be answered.
  if v_conv.last_inbound_at is null
     and coalesce((select review_status::text from public.prospects where id = v_conv.prospect_id), '') <> 'approved' then
    perform public.app_error('prospect_not_approved',
      'This prospect has not been approved in Lead Review; outreach is blocked until it is', 'prospect');
  end if;

  -- Session window or approved template
  if p_template is not null then
    select * into v_template from public.message_templates
    where id = p_template and (manufacturer_id is null or manufacturer_id = v_conv.manufacturer_id);
    if not found or v_template.meta_status <> 'approved' then
      perform public.app_error('template_not_approved', 'Template is not Meta approved', 'template_id');
    end if;
    -- An offer goes only to a buyer who said yes to offers. A person can't send one either.
    if v_template.category = 'marketing' and v_consent <> 'opted_in' then
      perform public.app_error('opt_in_required', 'This buyer has not agreed to offers. Reply once they write again.', 'consent');
    end if;
    if v_body is null then
      v_body := v_template.body;
    end if;
  elsif v_conv.window_expires_at is null or now() >= v_conv.window_expires_at then
    perform public.app_error('window_closed',
      'The 24 hour session window is closed; use an approved template', 'template_id');
  end if;

  if coalesce(trim(v_body), '') = '' and p_media_path is null then
    perform public.app_error('empty_message', 'Message needs a body or an attachment', 'body');
  end if;

  -- Daily outbound cap per manufacturer
  v_cap := coalesce((v_mfr.settings ->> 'daily_outbound_cap')::integer, 500);
  select count(*) into v_sent_today from public.messages
  where manufacturer_id = v_conv.manufacturer_id and direction = 'outbound'
    and status not in ('blocked', 'cancelled', 'failed')
    and created_at >= date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata';
  if v_sent_today >= v_cap then
    perform public.app_error('daily_cap_reached', format('Daily outbound cap of %s reached', v_cap), null);
  end if;

  insert into public.messages (manufacturer_id, conversation_id, direction, body, media_path, media_type,
    media_filename, template_id, template_params, status, actor, actor_user_id, idempotency_key, turn_id, ai_action_id)
  values (v_conv.manufacturer_id, p_conversation, 'outbound', v_body, p_media_path, p_media_type,
    p_media_filename, p_template, p_template_params, 'queued', v_actor,
    case when v_actor in ('rep', 'owner') then auth.uid() end, p_idempotency_key, p_turn, p_ai_action)
  returning id into v_id;

  if p_template is not null then
    update public.message_templates set usage_count = usage_count + 1 where id = p_template;
  end if;

  update public.conversations
  set last_outbound_at = now(), last_message_preview = left(coalesce(v_body, '[attachment]'), 140)
  where id = p_conversation;

  perform pgmq.send('outbound_messages', jsonb_build_object('message_id', v_id));
  return v_id;
end
$function$;

/** As before, checked again at the moment of sending. */
CREATE OR REPLACE FUNCTION public.claim_outbound_message(p_message uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_msg public.messages%rowtype;
  v_conv public.conversations%rowtype;
  v_contact public.contacts%rowtype;
  v_mfr public.manufacturers%rowtype;
  v_tpl public.message_templates%rowtype;
  v_consent public.consent_status;
  v_followup uuid;
  v_over text;
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Workers only', null);
  end if;
  perform 1 from public.conversations where id = (select conversation_id from public.messages where id = p_message) for update;
  select * into v_msg from public.messages where id = p_message for update;
  if not found or v_msg.status <> 'queued' then
    return null;
  end if;
  select * into v_conv from public.conversations where id = v_msg.conversation_id;
  select * into v_contact from public.contacts where id = v_conv.contact_id;
  select * into v_mfr from public.manufacturers where id = v_msg.manufacturer_id;
  v_consent := public.consent_status_for(v_contact.id, v_conv.channel);

  if v_consent not in ('engaged', 'opted_in') or v_contact.phone_e164 is null then
    update public.messages set status = 'blocked', error = 'consent_' || v_consent where id = p_message;
    return null;
  end if;
  if v_msg.template_id is null and (v_conv.window_expires_at is null or now() >= v_conv.window_expires_at) then
    update public.messages set status = 'blocked', error = 'window_closed_before_send' where id = p_message;
    return null;
  end if;
  if v_msg.template_id is not null then
    select * into v_tpl from public.message_templates where id = v_msg.template_id;
    if v_tpl.category = 'marketing' and v_consent <> 'opted_in' then
      update public.messages set status = 'blocked', error = 'not_opted_in' where id = p_message;
      return null;
    end if;
  end if;
  -- While this follow-up waited to be sent the buyer wrote or ordered, or a person took over: it would talk past them.
  select f.id, case when v_conv.last_inbound_at > v_msg.created_at then 'buyer_replied' when f.status = 'cancelled' then coalesce(f.outcome, 'cancelled') when f.outcome = 'cut_short' then 'buyer_replied'
      when f.step is not null then public.followup_block(f.arrival_id) end
  into v_followup, v_over
  from public.ai_turns t left join public.followups f on f.id::text = t.context ->> 'followup_id'
  where t.id = v_msg.turn_id and t.reason = 'followup';
  if v_over is not null then
    update public.messages set status = 'cancelled', error = 'followup_' || v_over where id = p_message;
    update public.followups set status = 'cancelled', outcome = v_over where id = v_followup and status <> 'cancelled' and not public.followup_went_out(id);
    return null;
  end if;

  update public.messages set attempts = attempts + 1 where id = p_message;
  return jsonb_build_object(
    'message_id', v_msg.id,
    'manufacturer_id', v_msg.manufacturer_id,
    'channel', v_conv.channel,
    'to', v_contact.phone_e164,
    'phone_number_id', v_mfr.whatsapp_phone_number_id,
    'body', v_msg.body,
    'media_path', v_msg.media_path,
    'media_type', v_msg.media_type,
    'media_filename', v_msg.media_filename,
    'template', case when v_tpl.id is not null then jsonb_build_object(
      'name', v_tpl.name, 'language', v_tpl.language, 'params', coalesce(v_msg.template_params, '[]'::jsonb)) end,
    'interactive', case when v_msg.interactive ->> 'kind' = 'form' then v_msg.interactive || (
      select jsonb_build_object('flow_id', f.flow_id) from public.lead_forms f where f.manufacturer_id = v_msg.manufacturer_id)
      when v_msg.interactive ->> 'kind' = 'products' then v_msg.interactive || (
      select jsonb_build_object('catalogue_id', case when s.state = 'connected' then s.meta_catalogue_id end,
        'slug', case when s.approved_at is not null then s.slug end)
      from public.catalogue_settings s where s.manufacturer_id = v_msg.manufacturer_id) end,
    'attempts', v_msg.attempts + 1
  );
end
$function$;

/** The buyer used WhatsApp's own "stop marketing messages". Service replies go on; offers end. */
create or replace function public.stop_marketing(p_contact uuid, p_source text, p_evidence jsonb) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_done boolean;
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Webhook only', null);
  end if;
  perform 1 from public.conversations where contact_id = p_contact and channel = 'whatsapp' for update;
  -- set_consent never takes an opt in back, on purpose. This is the buyer taking it back.
  update public.consents set status = 'engaged', source = p_source, evidence = p_evidence, changed_at = now(), changed_by = null
  where contact_id = p_contact and channel = 'whatsapp' and status = 'opted_in';
  v_done := found;
  if v_done then
    update public.followups f set status = 'cancelled', outcome = 'not_opted_in' from public.conversations c
    where f.conversation_id = c.id and c.contact_id = p_contact and f.status = 'pending' and f.step in ('reminder', 'last_message');
  end if;
  return v_done;
end $$;

create or replace function public.marketing_preference(p_phone_number_id text, p_from text, p_stop boolean, p_at timestamptz default now()) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_contact uuid;
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Webhook only', null);
  end if;
  -- "Resume" is not an opt in to our offers; only the ad's own line or the word START is.
  if not p_stop then
    return false;
  end if;
  select c.id into v_contact from public.contacts c join public.manufacturers m on m.id = c.manufacturer_id
  where m.whatsapp_phone_number_id = p_phone_number_id and c.phone_e164 = '+' || ltrim(p_from, '+');
  return v_contact is not null and public.stop_marketing(v_contact, 'whatsapp_marketing_stop', jsonb_build_object('at', p_at));
end $$;

/** Meta refused an offer because the buyer has stopped them (131050). */
create or replace function public.marketing_refused() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.stop_marketing(c.contact_id, 'whatsapp_marketing_stop', jsonb_build_object('error', left(new.error, 200)))
  from public.conversations c where c.id = new.conversation_id;
  return null;
end $$;
create trigger marketing_refused after update of status on public.messages
  for each row when (new.status = 'failed' and old.status <> 'failed' and new.error ~ '131050') execute function public.marketing_refused();

/** Meta says this message was free because of the ad. */
create or replace function public.confirm_free_window(p_provider_message_id text) returns void
language sql security definer set search_path = public as $$
  update public.ad_arrivals a set free_confirmed_at = now()
  from public.messages m
  where public.is_trusted() and m.provider_message_id = p_provider_message_id and a.free_confirmed_at is null
    and a.id = (select b.id from public.ad_arrivals b where b.conversation_id = m.conversation_id and b.arrived_at <= m.created_at order by b.arrived_at desc limit 1)
$$;

-- ---------------------------------------------------------------- short form
/** As before, with the four fields about the shop. */
CREATE OR REPLACE FUNCTION public.log_qualification_field(p_prospect uuid, p_field text, p_value text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_prospect public.prospects%rowtype;
  v_q jsonb;
  v_value text := btrim(coalesce(p_value, ''));
begin
  if p_field not in ('current_suppliers', 'monthly_volume', 'decision_maker', 'timeline', 'objections',
                     'brands_carried', 'retail_reach', 'credit_expectation', 'notes',
                     'shop_name', 'business_type', 'area', 'gstin') then
    perform public.app_error('invalid_field', 'Unknown qualification field', 'field');
  end if;
  select * into v_prospect from public.prospects where id = p_prospect for update;
  if not found then
    perform public.app_error('not_found', 'Prospect not found', 'prospect_id');
  end if;
  if not public.is_trusted() and (v_prospect.manufacturer_id is distinct from public.auth_mid()
     or not public.rep_can_see(p_prospect)) then
    perform public.app_error('forbidden', 'Not allowed', 'prospect_id');
  end if;
  -- Nothing worth keeping, and it must not hide what an earlier answer left on the lead's card.
  if p_field in ('shop_name', 'area') and length(v_value) < 2 then
    return v_prospect.qualification;
  end if;
  if p_field = 'gstin' then
    v_value := upper(regexp_replace(v_value, '\s', '', 'g'));
    if v_value !~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$' then
      perform public.app_error('invalid_gstin', 'That is not a GSTIN: it has 15 letters and numbers', 'value');
    end if;
  end if;
  -- What the buyer tells us about their shop also fills the lead's own card, where nothing better is known. A
  -- correction changes both, so that erasing the buyer finds every copy.
  if p_field = 'shop_name' and v_prospect.research ->> 'origin' in ('inbound_whatsapp', 'ctwa_ad', 'qr', 'referral', 'expo', 'google_ads', 'whatsapp_inbound')
     and length(v_value) >= 2 and (not v_prospect.qualification ? 'shop_name' or v_prospect.name = left(v_prospect.qualification #>> '{shop_name,value}', 200)) then
    update public.prospects set name = left(v_value, 200), normalized_name = public.normalize_business_name(left(v_value, 200)) where id = p_prospect;
  elsif p_field = 'business_type' then
    update public.prospects set type = lower(replace(v_value, ' ', '_')) where id = p_prospect and type = 'other'
      and lower(replace(v_value, ' ', '_')) in ('distributor', 'super_stockist', 'wholesaler', 'dealer', 'retailer', 'modern_trade');
  elsif p_field = 'area' and length(v_value) >= 2 then
    update public.prospects set address = left(v_value, 300) where id = p_prospect
      and (address is null or address = left(v_prospect.qualification #>> '{area,value}', 300));
  elsif p_field = 'gstin' then
    update public.prospects set gstin = v_value where id = p_prospect and (gstin is null or gstin = v_prospect.qualification #>> '{gstin,value}');
  end if;
  v_q := v_prospect.qualification || jsonb_build_object(p_field, jsonb_build_object('value', left(v_value, 500), 'at', now()));
  update public.prospects set qualification = v_q where id = p_prospect;
  -- Enough signal to call the lead qualified
  if v_prospect.stage = 'engaged' and (
      -- Who they are counts once, however many of its four parts we have: it says nothing about wanting to buy.
      select count(distinct case when k in ('shop_name', 'business_type', 'area', 'gstin') then 'shop' else k end) from jsonb_each(v_q) e(k, answer)
      where answer ->> 'value' !~* '^\s*(not sure|don.?t know|unknown|pata nahi|$)') >= 3 then
    perform public.set_stage_internal(p_prospect, 'qualified', 'Qualification captured', null);
    perform public.notify_users(v_prospect.manufacturer_id, array_remove(array[v_prospect.assigned_rep_id], null),
      'qualified_lead', 'Qualified lead: ' || v_prospect.name, 'The AI captured enough qualification to hand over',
      '/rep/leads/' || p_prospect, 'qualified:' || p_prospect, '{in_app,push}');
  end if;
  return v_q;
end
$function$;

/** Sends the form as a WhatsApp Flow. The arrival's id is the token that comes back with the answers. */
create or replace function public.enqueue_lead_form(p_arrival uuid, p_body text, p_button text, p_turn uuid default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_a public.ad_arrivals%rowtype;
  v_id uuid;
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Workers only', null);
  end if;
  perform public.lock_chat((select conversation_id from public.ad_arrivals where id = p_arrival));
  select * into v_a from public.ad_arrivals where id = p_arrival for update;
  if v_a.id is null or v_a.form_arm is distinct from 'form' or v_a.form_sent_at is not null
     or not exists (select 1 from public.lead_forms where manufacturer_id = v_a.manufacturer_id and state = 'ready' and mode <> 'off') then
    return null;
  end if;
  v_id := public.enqueue_outbound_message(p_conversation => v_a.conversation_id, p_body => p_body, p_actor => 'ai',
    p_idempotency_key => 'form:' || p_arrival, p_turn => p_turn);
  update public.messages set interactive = jsonb_build_object('kind', 'form', 'token', p_arrival, 'button', left(p_button, 30)) where id = v_id and interactive is null;
  update public.ad_arrivals set form_sent_at = now() where id = p_arrival;
  return v_id;
end $$;

/** Saves the answers through the same fields the chat uses. Only an answer to our own form for this buyer counts. */
create or replace function public.save_lead_form(p_message uuid, p_token text, p_fields jsonb) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_a public.ad_arrivals%rowtype;
  v_key text;
  v_value text;
  v_seen jsonb := '[]'::jsonb;
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Webhook only', null);
  end if;
  perform public.lock_chat((select conversation_id from public.messages where id = p_message));
  select a.* into v_a from public.ad_arrivals a join public.messages m on m.conversation_id = a.conversation_id
  where m.id = p_message and a.id::text = p_token and a.form_sent_at is not null for update of a;
  if v_a.id is null then
    return false;
  end if;
  foreach v_key in array array['shop_name', 'business_type', 'area', 'gstin', 'monthly_volume'] loop
    v_value := nullif(btrim(regexp_replace(coalesce(p_fields ->> v_key, ''), '\s+', ' ', 'g')), '');
    if v_key = 'gstin' then
      v_value := nullif(upper(replace(v_value, ' ', '')), '');
    end if;
    continue when v_value is null;
    -- A wrong GSTIN is not worth losing the rest for.
    continue when v_key = 'gstin' and v_value !~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$';
    -- "Not sure yet" is shown, but it tells us nothing about their need.
    if lower(v_value) <> 'not sure yet' then
      perform public.log_qualification_field(v_a.prospect_id, v_key, left(v_value, 200));
    end if;
    v_seen := v_seen || jsonb_build_object('field', v_key, 'value', left(v_value, 200));
  end loop;
  update public.messages set interactive = jsonb_build_object('kind', 'form_reply', 'answers', v_seen) where id = p_message and interactive is null;
  update public.conversations set last_message_preview = 'Filled in the form' where id = v_a.conversation_id;
  update public.ad_arrivals set form_filled_at = coalesce(form_filled_at, now()) where id = v_a.id;
  return true;
end $$;

/** ingest_inbound_rich, for a form. The answers never pass through the message text, so they can't look like an opt in. */
create or replace function public.ingest_form_reply(p_token text, p_fields jsonb, p_phone_number_id text, p_from text, p_provider_message_id text,
  p_sent_at timestamptz default now(), p_profile_name text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_r jsonb := public.ingest_inbound_message(p_phone_number_id => p_phone_number_id, p_from => p_from, p_provider_message_id => p_provider_message_id,
    p_body => null, p_sent_at => p_sent_at, p_profile_name => p_profile_name);
begin
  if (v_r ->> 'duplicate')::boolean then
    return v_r;
  end if;
  return v_r || jsonb_build_object('form', public.save_lead_form((v_r ->> 'message_id')::uuid, p_token, coalesce(p_fields, '{}'::jsonb)));
end $$;

/** How the two halves of the test did. Orders first; a filled form alone is not a success. */
create or replace function public.lead_form_results(p_manufacturer uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_object_agg(arm, to_jsonb(x) - 'arm'), '{}'::jsonb) from (
    select a.form_arm as arm, count(*) as leads, count(*) filter (where a.form_filled_at is not null) as filled,
      count(*) filter (where p.qualification ? 'shop_name' or p.qualification ? 'area') as told_us,
      count(*) filter (where p.stage in ('qualified', 'negotiating', 'quoted', 'first_order', 'repeat_order')) as qualified,
      count(*) filter (where exists (select 1 from public.orders o where o.prospect_id = p.id and o.status <> 'cancelled' and o.created_at >= a.arrived_at)) as buyers
    from public.ad_arrivals a join public.prospects p on p.id = a.prospect_id
    where a.manufacturer_id = p_manufacturer and a.form_arm is not null group by a.form_arm) x
$$;

/** Buyers needed on each side before the form can be the default. Our choice, not Meta's. */
create or replace function public.lead_form_minimum() returns integer language sql immutable as $$ select 30 $$;

create or replace function public.set_lead_form(p_mode text) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_mid uuid := public.auth_mid();
  v_r jsonb;
  v_state text;
begin
  if v_mid is null or not public.is_manager() then
    perform public.app_error('forbidden', 'Owners and sales heads only', null);
  end if;
  if p_mode is null or p_mode not in ('off', 'test', 'on') then
    perform public.app_error('invalid_mode', 'Choose off, test or on', 'mode');
  end if;
  if p_mode = 'on' then
    v_r := public.lead_form_results(v_mid);
    if least(coalesce((v_r #>> '{form,leads}')::integer, 0), coalesce((v_r #>> '{chat,leads}')::integer, 0)) < public.lead_form_minimum() then
      perform public.app_error('test_first', format('Test the form first: %s buyers each way are needed', public.lead_form_minimum()), 'mode');
    end if;
  end if;
  insert into public.lead_forms (manufacturer_id, mode, mode_since) values (v_mid, p_mode, now())
  on conflict (manufacturer_id) do update set mode = excluded.mode, mode_since = now(), updated_at = now();
  select state into v_state from public.lead_forms where manufacturer_id = v_mid;
  if p_mode <> 'off' and v_state <> 'ready' then
    update public.lead_forms set state = 'making', reason = null where manufacturer_id = v_mid;
    perform public.queue_send('catalogue_jobs', jsonb_build_object('op', 'lead_form', 'manufacturer_id', v_mid), 0);
    v_state := 'making';
  end if;
  perform public.write_audit(v_mid, 'set_lead_form', 'lead_form', v_mid, jsonb_build_object('mode', p_mode));
  return v_state;
end $$;

create or replace function public.lead_form_made(p_manufacturer uuid, p_flow text, p_sandbox boolean, p_error text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Workers only', null);
  end if;
  update public.lead_forms set state = case when p_flow is null then 'error' else 'ready' end, flow_id = coalesce(p_flow, flow_id),
    sandbox = p_sandbox, reason = left(p_error, 300), updated_at = now() where manufacturer_id = p_manufacturer;
end $$;

-- ---------------------------------------------------------------- speed
/** A buyer from an ad waited more than a minute. The team hears about it, and Distrik when the agent should have answered. */
create or replace function public.check_ad_replies() returns integer
language plpgsql security definer set search_path = public as $$
declare
  r record;
  v_count integer := 0;
  v_name text;
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Scheduler only', null);
  end if;
  for r in
    with slow as (
      select a.id, a.manufacturer_id, a.first_reply_at, c.ai_paused, p.assigned_rep_id, a.prospect_id, p.name
      from public.ad_arrivals a
      join public.conversations c on c.id = a.conversation_id
      join public.prospects p on p.id = a.prospect_id
      where a.slow_alert_at is null and a.arrived_at between now() - interval '1 day' and now() - interval '60 seconds'
        and (a.first_reply_at is null or a.first_reply_at > a.arrived_at + interval '60 seconds')
        and public.consent_status_for(c.contact_id, c.channel) <> 'opted_out' and p.review_status <> 'rejected'
        -- At most one message every quarter of an hour. Who comes in between stays unmarked and is in the next one.
        and not exists (select 1 from public.ad_arrivals b where b.manufacturer_id = a.manufacturer_id and b.slow_alert_at > now() - interval '15 minutes')
      for update of a skip locked
    ), marked as (
      update public.ad_arrivals a set slow_alert_at = now() from slow where a.id = slow.id returning a.id
    )
    select s.manufacturer_id, count(*) as n, count(*) filter (where first_reply_at is null) as waiting,
      count(*) filter (where not ai_paused) as agent, (array_agg(name))[1] as name, (array_agg(prospect_id))[1] as prospect_id,
      array_agg(distinct assigned_rep_id) filter (where assigned_rep_id is not null) as reps
    from slow s join marked m on m.id = s.id group by s.manufacturer_id
  loop
    -- One message for a burst.
    perform public.notify_users(r.manufacturer_id, public.tenant_users(r.manufacturer_id, '{owner,sales_head}') || coalesce(r.reps, '{}'),
      'slow_first_reply', case when r.n = 1 then r.name || ' waited more than a minute' else r.n || ' buyers waited more than a minute' end,
      case when r.waiting > 0 then 'They came from an ad and have no answer yet. Open the chat and reply.' else 'They came from an ad and have an answer now, but it was late.' end,
      case when r.n = 1 then '/prospects/' || r.prospect_id else '/ads#chats' end,
      'slow_reply:' || r.manufacturer_id || ':' || floor(extract(epoch from now()) / 60), '{in_app,push}');
    if r.agent > 0 then
      select name into v_name from public.manufacturers where id = r.manufacturer_id;
      perform public.notify_users(null, public.sysadmin_users(), 'slow_first_reply', 'The agent is slow to answer for ' || v_name,
        r.agent || ' buyer' || case when r.agent = 1 then '' else 's' end || ' from ads waited more than a minute. Check the workers.', '/system/ads#chats',
        'slow_reply_admin:' || r.manufacturer_id || ':' || floor(extract(epoch from now()) / 3600), '{in_app}');
    end if;
    v_count := v_count + r.n;
  end loop;
  return v_count;
end $$;

-- ---------------------------------------------------------------- lost reasons
/** What the buyer said is in the way. It counts as the reason only if they do not buy. */
create or replace function public.note_lost_reason(p_prospect uuid, p_reason text, p_said_no boolean default false) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Workers only', null);
  end if;
  if p_reason is null or p_reason not in ('price', 'area', 'moq', 'product', 'other') then
    perform public.app_error('invalid_reason', 'Unknown reason', 'reason');
  end if;
  update public.prospects set lost_reason = p_reason, lost_reason_by = 'buyer', lost_reason_at = now()
  where id = p_prospect and lost_reason_by is distinct from 'team'
    -- "Not interested" never hides a reason they gave before.
    and (p_reason <> 'other' or lost_reason is null);
  if p_said_no then
    perform public.stop_ad_followups(c.id, 'declined') from public.conversations c where c.prospect_id = p_prospect;
    -- Who says no, or asks in words of their own not to be written to, gets no offers either.
    -- Not a customer, whose "nahi chahiye" is about today's order.
    perform public.stop_marketing(c.contact_id, 'said_no', '{}'::jsonb) from public.conversations c
    where c.prospect_id = p_prospect and c.channel = 'whatsapp' and not exists (select 1 from public.orders o where o.prospect_id = p_prospect and o.status <> 'cancelled');
  end if;
end $$;

/** As before, with the reason a lead was lost. */
drop function public.set_stage(uuid, public.prospect_stage, text, timestamptz, text);
CREATE OR REPLACE FUNCTION public.set_stage(p_prospect uuid, p_to prospect_stage, p_note text DEFAULT NULL::text, p_client_ts timestamp with time zone DEFAULT NULL::timestamp with time zone, p_idempotency_key text DEFAULT NULL::text, p_reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_prospect public.prospects%rowtype;
  v_result jsonb;
begin
  if p_idempotency_key is not null then
    select result into v_result from public.idempotency_keys where key = p_idempotency_key;
    if found then
      return v_result;
    end if;
  end if;

  if p_reason is not null and p_reason not in ('price', 'area', 'moq', 'product', 'no_reply', 'other') then
    perform public.app_error('invalid_reason', 'Unknown reason', 'reason');
  end if;

  select * into v_prospect from public.prospects where id = p_prospect for update;
  if not found then
    perform public.app_error('not_found', 'Prospect not found', 'prospect_id');
  end if;
  if not public.is_trusted() then
    if v_prospect.manufacturer_id is distinct from public.auth_mid() then
      perform public.app_error('forbidden', 'Prospect belongs to another manufacturer', 'prospect_id');
    end if;
    if public.auth_role() = 'rep' and v_prospect.assigned_rep_id is distinct from auth.uid() then
      perform public.app_error('forbidden', 'This lead is not assigned to you', 'prospect_id');
    end if;
    if public.auth_role() = 'system_admin' then
      perform public.app_error('forbidden', 'System administrators cannot move pipeline stages', 'prospect_id');
    end if;
  end if;

  if v_prospect.stage = p_to then
    -- Already lost, for example by a change made offline: the reason still counts.
    if p_to = 'lost' and p_reason is not null then
      update public.prospects set lost_reason = p_reason, lost_reason_by = 'team', lost_reason_at = now() where id = p_prospect;
    end if;
    v_result := jsonb_build_object('ok', true, 'stage', p_to, 'changed', false);
  else
    if p_to in ('first_order', 'repeat_order') and not public.is_trusted() then
      perform public.app_error('use_confirm_order', 'Orders move a prospect to First Order; confirm the PO instead', 'stage');
    end if;
    if not exists (select 1 from public.stage_transitions where from_stage = v_prospect.stage and to_stage = p_to) then
      perform public.app_error('invalid_transition',
        format('Cannot move from %s to %s', v_prospect.stage, p_to), 'stage');
    end if;
    update public.prospects set stage = p_to, stage_changed_at = now(),
      lost_reason = case when p_to = 'lost' then coalesce(p_reason, lost_reason) else lost_reason end,
      lost_reason_by = case when p_to = 'lost' and p_reason is not null then 'team' else lost_reason_by end,
      lost_reason_at = case when p_to = 'lost' and p_reason is not null then now() else lost_reason_at end
    where id = p_prospect;
    insert into public.prospect_events (manufacturer_id, prospect_id, kind, from_stage, to_stage, body, actor_id, client_ts)
    values (v_prospect.manufacturer_id, p_prospect, 'stage_change', v_prospect.stage, p_to, p_note, auth.uid(), p_client_ts);
    v_result := jsonb_build_object('ok', true, 'stage', p_to, 'changed', true, 'from', v_prospect.stage);
  end if;

  if p_idempotency_key is not null then
    insert into public.idempotency_keys (key, user_id, rpc, result)
    values (p_idempotency_key, auth.uid(), 'set_stage', v_result) on conflict (key) do nothing;
  end if;
  return v_result;
end
$function$;

/** A lead that comes back starts afresh: the old reason no longer holds. */
create or replace function public.lead_reopened() returns trigger
language plpgsql set search_path = public as $$
begin
  new.lost_reason := null;
  new.lost_reason_by := null;
  new.lost_reason_at := null;
  return new;
end $$;
create trigger lead_reopened before update of stage on public.prospects
  for each row when (old.stage = 'lost' and new.stage <> 'lost') execute function public.lead_reopened();

/** Leads per ad campaign that did not buy, and why. Quiet for a week without a reason is "no reply", unless we never answered them. */
create or replace function public.ad_lost_reasons(p_manufacturer uuid, p_since timestamptz)
returns table (campaign_id uuid, leads bigint, bought bigint, talking bigint, price bigint, area bigint, moq bigint, product bigint, no_reply bigint, other bigint, unanswered bigint)
language sql stable security definer set search_path = public as $$
  select l.campaign_id, count(*), count(*) filter (where l.bought), count(*) filter (where not l.bought and not l.gone),
    count(*) filter (where l.gone and l.reason = 'price'), count(*) filter (where l.gone and l.reason = 'area'),
    count(*) filter (where l.gone and l.reason = 'moq'), count(*) filter (where l.gone and l.reason = 'product'),
    count(*) filter (where l.gone and l.reason = 'no_reply'), count(*) filter (where l.gone and l.reason = 'other'),
    count(*) filter (where l.gone and l.reason = 'unanswered')
  from (
    select x.campaign_id, x.bought, not x.bought and (x.stage = 'lost' or x.stopped or coalesce(x.last_in, x.at) < now() - interval '7 days') as gone,
      coalesce(x.lost_reason, case when x.stage = 'lost' or x.stopped then 'other' when x.answered then 'no_reply' else 'unanswered' end) as reason
    from (
      select a.campaign_id, a.at, p.stage, p.lost_reason,
        exists (select 1 from public.orders o where o.prospect_id = p.id and o.status <> 'cancelled' and o.created_at >= a.at) as bought,
        exists (select 1 from public.conversations c where c.prospect_id = p.id and public.consent_status_for(c.contact_id, c.channel) = 'opted_out') as stopped,
        exists (select 1 from public.conversations c join public.messages m on m.conversation_id = c.id where c.prospect_id = p.id
          and m.direction = 'outbound' and m.status in ('sent', 'delivered', 'read') and coalesce(m.sent_at, m.created_at) >= c.last_inbound_at) as answered,
        (select max(c.last_inbound_at) from public.conversations c where c.prospect_id = p.id) as last_in
      from (select t.campaign_id, t.prospect_id, min(t.created_at) as at from public.prospect_attributions t
            where t.manufacturer_id = p_manufacturer and t.kind = 'ctwa_ad' and t.created_at >= p_since group by 1, 2) a
      join public.prospects p on p.id = a.prospect_id
    ) x
  ) l group by l.campaign_id
$$;

create or replace function public.ad_reply_speed(p_manufacturer uuid, p_since timestamptz) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('buyers', count(*), 'answered', count(first_reply_at),
    'median_seconds', round(percentile_cont(0.5) within group (order by extract(epoch from first_reply_at - arrived_at)) filter (where first_reply_at is not null)),
    'late', count(*) filter (where coalesce(first_reply_at, now()) > arrived_at + interval '60 seconds'),
    'waiting', count(*) filter (where first_reply_at is null and arrived_at > now() - interval '1 day'))
  from public.ad_arrivals where manufacturer_id = p_manufacturer and arrived_at >= p_since
$$;

create or replace function public.ad_chats_overview(p_days integer default 30) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_mid uuid := public.auth_mid();
  v_since timestamptz := now() - make_interval(days => least(greatest(coalesce(p_days, 30), 1), 365));
begin
  if v_mid is null or not public.is_manager() then
    perform public.app_error('forbidden', 'Owners and sales heads only', null);
  end if;
  return jsonb_build_object(
    'speed', public.ad_reply_speed(v_mid, v_since),
    'free_open', (select count(distinct a.conversation_id) from public.ad_arrivals a join public.conversations c on c.id = a.conversation_id
      where a.manufacturer_id = v_mid and a.free_until > now() and public.consent_status_for(c.contact_id, c.channel) <> 'opted_out'),
    'followups', (select jsonb_build_object(
        'waiting', count(*) filter (where f.status = 'pending'),
        'sent', count(*) filter (where f.status = 'done'),
        'people', count(distinct f.conversation_id) filter (where f.status = 'done'),
        -- "STOP" and "not interested" are answers too, but nobody came back.
        'came_back', count(distinct f.conversation_id) filter (where f.status = 'done' and coalesce(a.followups_off, '') not in ('stopped', 'declined') and exists (
          select 1 from public.messages m where m.conversation_id = f.conversation_id and m.direction = 'inbound' and m.created_at between f.due_at and f.due_at + interval '7 days')))
      from public.followups f join public.ad_arrivals a on a.id = f.arrival_id where f.manufacturer_id = v_mid and f.step is not null and f.created_at >= v_since),
    'campaigns', (select coalesce(jsonb_agg(to_jsonb(r) || jsonb_build_object('name', coalesce(c.name, 'Ads made outside Distrik')) order by r.leads desc), '[]'::jsonb)
      from public.ad_lost_reasons(v_mid, v_since) r left join public.campaigns c on c.id = r.campaign_id),
    'form', (select to_jsonb(f) - 'manufacturer_id' - 'flow_id' from public.lead_forms f where f.manufacturer_id = v_mid),
    'form_results', public.lead_form_results(v_mid),
    'form_minimum', public.lead_form_minimum());
end $$;

create or replace function public.sysadmin_ad_chats(p_days integer default 30)
returns table (manufacturer_id uuid, manufacturer_name text, speed jsonb, followups_sent bigint, form_mode text, form_state text, reasons jsonb)
language plpgsql stable security definer set search_path = public as $$
declare
  v_since timestamptz := now() - make_interval(days => least(greatest(coalesce(p_days, 30), 1), 365));
begin
  perform public.require_system_admin();
  return query
  select m.id, m.name, public.ad_reply_speed(m.id, v_since),
    (select count(*) from public.followups f where f.manufacturer_id = m.id and f.step is not null and f.status = 'done' and f.created_at >= v_since),
    coalesce(lf.mode, 'off'), coalesce(lf.state, 'none'),
    (select jsonb_build_object('price', sum(r.price), 'area', sum(r.area), 'moq', sum(r.moq), 'product', sum(r.product), 'no_reply', sum(r.no_reply), 'other', sum(r.other), 'unanswered', sum(r.unanswered))
     from public.ad_lost_reasons(m.id, v_since) r)
  from public.manufacturers m left join public.lead_forms lf on lf.manufacturer_id = m.id
  where exists (select 1 from public.ad_arrivals a where a.manufacturer_id = m.id and a.arrived_at >= v_since)
  order by m.name;
end $$;

-- ---------------------------------------------------------------- templates and erasure
/** Texts for the two follow-ups outside 24 hours. Drafts: Meta has to approve them for each company's number first. */
create or replace function public.seed_followup_templates() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.message_templates (manufacturer_id, name, language, category, body, variables, purpose, meta_status) values
    (new.id, 'ad_reminder', 'en', 'marketing', 'Hello {{1}}, you asked {{2}} about {{3}} a few days ago. Shall we send you a rate for your quantity? Reply STOP to opt out.', '{name,manufacturer,product}', 'followup_reminder', 'draft'),
    (new.id, 'ad_reminder', 'hi', 'marketing', 'Namaste {{1}}, aapne kuch din pehle {{2}} se {{3}} ke baare me poocha tha. Aapki quantity ka rate bhej dein? Band karne ke liye STOP likhiye.', '{name,manufacturer,product}', 'followup_reminder', 'draft'),
    (new.id, 'ad_last_message', 'en', 'marketing', 'Hello {{1}}, this is our last message about {{2}}. If you need it later, write here any time and {{3}} will help you. Reply STOP to opt out.', '{name,product,manufacturer}', 'followup_last', 'draft'),
    (new.id, 'ad_last_message', 'hi', 'marketing', 'Namaste {{1}}, {{2}} ke baare me ye hamara aakhri message hai. Baad me zaroorat ho to yahin likhiye, {{3}} madad karega. Band karne ke liye STOP likhiye.', '{name,product,manufacturer}', 'followup_last', 'draft')
  on conflict (manufacturer_id, name, language) do nothing;
  return null;
end $$;
create trigger seed_followup_templates after insert on public.manufacturers for each row execute function public.seed_followup_templates();
insert into public.message_templates (manufacturer_id, name, language, category, body, variables, purpose, meta_status)
select m.id, t.* from public.manufacturers m cross join (values
  ('ad_reminder', 'en', 'marketing', 'Hello {{1}}, you asked {{2}} about {{3}} a few days ago. Shall we send you a rate for your quantity? Reply STOP to opt out.', '{name,manufacturer,product}'::text[], 'followup_reminder', 'draft'::public.template_status),
  ('ad_reminder', 'hi', 'marketing', 'Namaste {{1}}, aapne kuch din pehle {{2}} se {{3}} ke baare me poocha tha. Aapki quantity ka rate bhej dein? Band karne ke liye STOP likhiye.', '{name,manufacturer,product}', 'followup_reminder', 'draft'),
  ('ad_last_message', 'en', 'marketing', 'Hello {{1}}, this is our last message about {{2}}. If you need it later, write here any time and {{3}} will help you. Reply STOP to opt out.', '{name,product,manufacturer}', 'followup_last', 'draft'),
  ('ad_last_message', 'hi', 'marketing', 'Namaste {{1}}, {{2}} ke baare me ye hamara aakhri message hai. Baad me zaroorat ho to yahin likhiye, {{3}} madad karega. Band karne ke liye STOP likhiye.', '{name,product,manufacturer}', 'followup_last', 'draft')
) t on conflict (manufacturer_id, name, language) do nothing;

/** A form holds what a person typed about themselves: it goes when their data is erased. */
create or replace function public.erase_form_answers() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform set_config('app.erasing', 'on', true);
  update public.messages m set interactive = null from public.conversations c
  where c.id = m.conversation_id and c.contact_id = new.id and m.interactive ->> 'kind' = 'form_reply';
  perform set_config('app.erasing', 'off', true);
  -- Also where the answers were copied to the lead's own card.
  update public.prospects p set
    name = case when p.name = left(q.shop, 200) then 'Erased buyer' else p.name end,
    normalized_name = case when p.name = left(q.shop, 200) then 'erased buyer' else p.normalized_name end,
    address = nullif(p.address, left(q.area, 300)), gstin = nullif(p.gstin, q.gstin),
    qualification = p.qualification - 'shop_name' - 'area' - 'gstin' - 'business_type'
  from (select qualification #>> '{shop_name,value}' as shop, qualification #>> '{area,value}' as area, qualification #>> '{gstin,value}' as gstin
        from public.prospects where id = new.prospect_id) q
  where p.id = new.prospect_id;
  return null;
end $$;
create trigger erase_form_answers after update of erased_at on public.contacts
  for each row when (new.erased_at is not null and old.erased_at is null) execute function public.erase_form_answers();

-- ---------------------------------------------------------------- grants and schedule
revoke all on function public.note_ad_arrival(), public.followup_time(timestamptz, text, timestamptz), public.followup_block(uuid), public.plan_ad_followup(uuid),
  public.lock_chat(uuid), public.stop_ad_followups(uuid, text), public.followup_went_out(uuid), public.resume_service(uuid, public.channel, jsonb), public.drop_followup_messages(uuid, text), public.buyer_wrote(uuid), public.stop_text(text), public.asks_to_go_on(text), public.asks_for_message(text), public.is_stop_message(text), public.is_stop_hint(text), public.lead_reopened(), public.ad_chat_on_message(), public.ad_chat_on_change(), public.finish_followup(uuid, boolean, text), public.close_quiet_ad_chats(),
  public.stop_marketing(uuid, text, jsonb), public.marketing_preference(text, text, boolean, timestamptz), public.marketing_refused(), public.confirm_free_window(text),
  public.enqueue_lead_form(uuid, text, text, uuid), public.save_lead_form(uuid, text, jsonb),
  public.ingest_form_reply(text, jsonb, text, text, text, timestamptz, text), public.lead_form_results(uuid), public.lead_form_minimum(), public.set_lead_form(text),
  public.lead_form_made(uuid, text, boolean, text), public.check_ad_replies(), public.note_lost_reason(uuid, text, boolean),
  public.set_stage(uuid, public.prospect_stage, text, timestamptz, text, text), public.ad_lost_reasons(uuid, timestamptz), public.ad_reply_speed(uuid, timestamptz),
  public.ad_chats_overview(integer), public.sysadmin_ad_chats(integer), public.seed_followup_templates(), public.erase_form_answers()
  from public, anon, authenticated;
grant execute on function public.plan_ad_followup(uuid), public.finish_followup(uuid, boolean, text), public.close_quiet_ad_chats(),
  public.marketing_preference(text, text, boolean, timestamptz), public.confirm_free_window(text), public.enqueue_lead_form(uuid, text, text, uuid),
  public.save_lead_form(uuid, text, jsonb), public.ingest_form_reply(text, jsonb, text, text, text, timestamptz, text), public.lead_form_made(uuid, text, boolean, text),
  public.check_ad_replies(), public.note_lost_reason(uuid, text, boolean) to service_role;
grant execute on function public.set_lead_form(text), public.ad_chats_overview(integer), public.sysadmin_ad_chats(integer),
  public.set_stage(uuid, public.prospect_stage, text, timestamptz, text, text) to authenticated, service_role;

select cron.schedule('check-ad-replies', '* * * * *', $$ select public.check_ad_replies() $$);
select cron.schedule('close-quiet-ad-chats', '25 * * * *', $$ select public.close_quiet_ad_chats() $$);
