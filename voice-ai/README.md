# Voice AI: speed-to-lead caller (Retell)

Agent: "Sean - Speed to Lead (test)" in the Boss Maker Retell workspace (agent_c5672de0ea141108af85572187). Not published, no phone number yet.

Settings (Dec 12, 2026), chosen for low delay and a natural sound:
- Model: Tell 1 (top of Retell's leaderboard), fast fallback model steps in after 1.5 s, Colloquial rewrite on.
- Agent Handbook: Conversational Tone and Natural Filler Words on.
- Voice: "Laye - Warm, West African French" (ElevenLabs community voice). Tried: Nico (platform, too stiff), "Mathieu - Warm French Canadian Narrator" (Errol liked it best so far, but the recording sounds roomy), "Mathieu - Relaxed and Smooth" (too fast, too young).
- Response wait 0 ms. Interruption sensitivity 0.9 (stops as soon as the caller talks).
- AI speaks first (outbound). Background sound none and speech normalization off for now (each adds about 75 ms).
- Test variables: first_name, reason.

Prompt: retell-speed-to-lead-prompt.md (Errol's relaxed voice; says it's an AI up front; never quotes prices).

## Settings as of Dec 12, 2026 (3 PM test round)
- Voice: Mathieu - Warm French Canadian Narrator (Laye sounded patched together, dropped)
- Voice volume 0.54 (was 1.0, then 0.7; Errol: too loud, louder than the caller)
- Voice speed 1.08
- Response wait 300 ms (was 0; Errol: answering a smidgen too quick)
- Prompt: Setter Desk call flow (see retell-speed-to-lead-prompt.md)

## AI disclosure decision (Dec 12, 2026)
- Errol's call: Sean does not announce he's an AI up front. He answers honestly the moment anyone asks, never denies it or hints he's human.
- Sean discloses up front if the lead says they're in Maine or California (state laws as of Dec 2026). Errol will exclude those states from ads.
- Outbound AI-voice calls still need prior consent (TCPA): the /apply consent line must cover AI / artificial-voice calls before any live calling.
- Have a lawyer sign off before launch.

## Consent and calling window (Dec 12, 2026)
- Consent line is live on both /apply split-test pages (Survey and Survey B) in the global "Footer - New" section, small text above the copyright. Errol chose small at the bottom.
- Calling window (Errol approved): Sean only calls 9 AM to 8 PM in the lead's local time. Leads who apply outside that window get the normal text right away and Sean's call at 9 AM their time. Build this into the HighLevel workflow that triggers the Retell call (wait step until the window opens, based on the contact's time zone).

## Phone number (Dec 12, 2026)
- Sean's number: +1 (347) 746-5906, Brooklyn, bought in Retell via Bandwidth, $2/month (Errol approved). Calls only, no SMS.
- Outbound agent: Sean - Speed to Lead (test), "Latest Created". Inbound: not assigned yet.
- Retell account is now Pay As You Go (Errol added the card; ID verified via Persona).

## After first phone test (Dec 12, 3:45 PM)
- Errol: sounded pre-recorded, odd replies, no ums. Transcript showed: he talked over "Hello" and restarted with "sorry", asked "Where are you calling from?" on an outbound call, used "Great".
- Changes: User speaks first (AI speaks after silence on), voice model ElevenLabs V4 Turbo (was Flash V2; cost now ~$0.18/min), stronger filler rule with Errol's own fillers, "where are you based?", softer why-now dig, no restart on talk-over.
- Inbound on (347) 746-5906 goes to Sean. Pending: weekday 9-6 ET callbacks to Andrae (need which number).

## Errol voice clone (Dec 12, 4:26 PM)
- Errol uploaded his own clone ("Shawn") and set it on Sean.
- Too fast and upbeat: speed 1.08 -> 0.92, voice temperature 1.00 -> 0.60 (calmer), prompt now asks for calm, unhurried, low-key delivery.
- 4:30 PM: upward intonation on questions. Fix: questions written with periods, not question marks (flat delivery); temperature 0.60 -> 0.40. Speed 0.92 and reply timing unchanged.

## Recording analysis (test_1234.mp3, 98 s, Dec 12 4:37 PM call; measured, not listened)
Speakers split by pitch and matched to the Retell transcript; one short sample, so treat as directional.
| | Sean (Errol clone) | Marcus (client AI) |
|---|---|---|
| Median pitch | 167 Hz | 104 Hz |
| Pitch swing inside a phrase | 8.0 semitones | 5.7 semitones |
| Phrases ending on a rise | 29% | 12% |
| Phrases ending flat | 36% | 53% |
| Speaking rate | 5.7 syllables/s | 5.8 syllables/s |
- Sean sits high (typical relaxed male talk is ~100-130 Hz), swings more and lifts at the end ~1 in 3 phrases: the "upbeat / acting" sound. Speed is not the problem.
- LLM still writes "?" despite the rule. Moved the no-question-mark rule to the top of the prompt.
- Biggest lever: re-record the clone sample calm and low-key; the clone copies the energy of the sample.

## Retell billing (Dec 12, 4:55 PM)
- Auto-recharge on (Errol approved): refills to $35 when balance drops below $10 (Retell minimum floor is $10). First top-up on save brought balance from $3.43 to $35.43.

## Calm clone (Dec 12, 5:02 PM)
- New sample from Errol: 2:01, single speaker, median pitch 115 Hz (old clone output sat at 167 Hz), range 5.8 semitones, quiet room.
- Uploaded as "Errol - calm" (Retell Voice Clone, ElevenLabs) and set on Sean. Kept V4 Turbo, speed 0.92, temperature 0.40, volume 0.54.

## Round after calm clone (Dec 12, 5:15 PM)
- Errol: still a bit like acting, less than before; latency felt higher. Measured avg 0.63 s (faster than earlier rounds); slow turns were long objection answers.
- Added real client stories from thebossmaker.com/success-stories (Dr. Dannie, Clarence, Jon; facts only, Errol says all clients cleared), example lines in Errol style, 2-sentence cap on objections, timing question moved after pitch, no AI mention during pushback unless asked.
- Kept Tell 1 (83 ms model latency; Claude 5.5 Sonnet ~806 ms, too slow). Response wait stays 300 ms (Retell only offers 0 or 300 at this end).
- 5:21 PM: added Boss Maker fact sheet from thebossmaker.com (home, how-it-works); "never restart the sentence after an interruption" rule; interruption sensitivity 0.9 -> 0.65 so quick "mm/yeah" no longer cuts him off.

## Dana round (Dec 12, 5:33 PM)
- Booked. Errol: better but still over-inflected ("bad actor"), wants faster cadence.
- Found the cause of the question lift: the prompt itself had ~40 scripted lines ending in a question mark, which overrode the rule. All replaced with periods.
- Sean told Dana there are no starter packages or payment plans (made up). New rule: never state what payment options exist; Errol covers options. Also: don't agree to floated numbers; say booking time in their zone and Eastern; Andrae confirms.
- Voice: ElevenLabs Flash V2.5 (less dramatic than V4 Turbo, faster, $0.04/min), speed 1.00, temperature 0.24.
- 5:45 PM: speed 1.00 -> 0.96 (Errol: a bit fast). Interruption sensitivity 0.65 -> 0.45 (still cut off mid-word, e.g. "No" then "No worries"). After-silence message was a canned "Hello, how can I help you today?" (said at 0:10 of the Priya test); now dynamic from the prompt, after 4.2 s of silence instead of 10 s.
- 5:50 PM: speed 0.96 -> 0.94, response wait 300 -> 450 ms (Errol: a smidgen slower, pauses a bit quick).
- 5:52 PM (Greg round, booked, time zone right): added honest "how did you get my number" line, exact guarantee wording from the site (no money-back promise), and a 3-item prep list after booking.
- OPEN ISSUE: the /apply consent line says "By submitting". Partial applicants never submitted, so calling them with an AI voice may not be covered. Needs a lawyer's view / consent capture at the phone field.
- 5:53 PM: Errol likes Flash 2.5 much more; still a tad quick, not matching energy. Speed 0.94 -> 0.92 and voice speed now "dynamically adjust based on user input" (matches the caller's pace).
- 5:54 PM: "says okay too much" -> acknowledgments trimmed; "okay" max twice per call, most replies no acknowledgment.
- 5:58 PM (vague prospect, weak booking): added vague/checked-out handling (name it, ask their name, exact time or no booking), warmth line; speed 0.92 -> 0.94, temperature 0.24 -> 0.36 (a tad quicker, a bit more care).
- 5:59 PM: "too tapped in / too much attention": laid-back friend-of-a-friend line, no repeating answers back, no over-validating; removed read-back on expertise.
- 6:03 PM (Tasha, hot lead, booked Sat 7 PM ET): added hot-lead fast track (skip qualifying, no payment by Sean, no repeat questions). Note: Sean has no calendar access; he booked a Saturday 7 PM, so availability must be confirmed by Andrae until booking is wired to HighLevel.

## Real calendar booking (Dec 12, 2026)
- Errol approved giving the booking automation access to the HighLevel calendar. "Setter Desk bridge" private integration now has calendars/events.write (token not rotated).
- Setter Desk v2.6.1 adds POST /voice/slots and /voice/book (calendar "Consultation Call v2.0"). Contacts get tag booked-by-sean. Header X-Voice-Key must match the VOICE_FN_SECRET secret in Pages project bm-setter-desk, or the call returns 401.
- Cloudflare Access app "Setter Desk - Sean voice booking" bypasses login for setter.thebossmaker.com/voice only; the key check guards it.
- Retell custom functions on Sean: check_availability (10 s timeout) and book_appointment (15 s), both talk-while-waiting, payload not args-only.
- Prompt step 10 now pulls real open times, offers two, books on a clear yes with the full name, and falls back to "Andrae will text you a time" if booking fails.
- Still needed: Errol sets the same secret value in VOICE_FN_SECRET and in both functions' X-Voice-Key header value. Test bookings go on his real calendar, so delete them after.
- Dec 12 (after Kevin test): Errol said too loud, flat, no emotion, timing loose. Volume 0.54 -> 0.42, voice temperature 0.36 -> 0.56, response wait 450 -> 300 ms. Prompt: dropped "flat" wording, added "let real feeling come through", "answer right away".
- Dec 12: more empathy (start from their side on pushback); fillers made required (over half of replies) and written into scripted lines 4, 5, 7, 8, 10.
- Dec 12: added fillers "yeah, so", "okay, so", "okay, alright", "and uh"; okay cap raised to three (mostly "okay, so"/"okay, alright").
- Dec 12 (after Linda test): family/"talk it over" now books a joint call instead of the not-yet close; never promise how payment works; always lock an exact time even if booking fails; comparison-shopper objection; more fillers, light stutters, "..." pauses.
- Voice back to "Mathieu - Warm French Canadian Narrator" (Flash V2.5) as a trial, same settings: speed 1.00, temperature 0.62, volume 0.42, wait 300 ms. "Errol - calm" clone is still in the list to switch back.
- Dec 12 (after Jordan test): Jordan's 1:45 Tuesday booking failed only because browser tests have no phone number (HighLevel needs phone or email). Nothing landed on the calendar. v2.6.3 returns a clean booked:false in that case. Sean handled the failure right (locked the time, Andre to confirm).
- Jordan fixes: answer direct questions before the next script question; "where the leak is" line early for people who already have a business; prep list drops "anyone you'd decide with" unless relevant; "Okay... you're gonna make it, right?" goes up at the end (the one allowed question mark); spoken "Andrae" spelled "Andre" so the voice stops saying "Andrea".
- Voice: speed 1.12, volume 0.38, temperature 0.62, Mathieu.
- Dec 12 (after Ray test): the 1.12 speed / 0.38 volume change had not saved; Ray ran at 1.00 / 0.42. Now saved and re-checked: speed 1.04, emotion 0.68, volume 0.38, interruption sensitivity 0.45 -> 0.35 (harder to cut him off). check_availability takes after_hour / before_hour in the lead's time (Setter Desk v2.6.4). Prompt: honor their time window, never offer ruled-out times, hand evening-only leads to Andre; a bit more inflection.
- Open: Consultation Call v2.0 has no evening slots, so parents with day jobs can't be booked by Sean. Errol to decide on 1-2 late slots a week.
- Dec 12: trial of a soft "heh"/"ha" when the lead laughs first (max 2-3 per call). Flash V2.5 may read it as a word; drop it if it sounds off.
- Dec 12 (Maria, David, Nicole tests): David and Nicole "booked" in browser tests (no phone, so nothing created). Fixes: "Oh, sorry, go ahead" / "Pardon me" after being cut off; skip the confirm-text line if they refuse texts; step 8 line reworded to "Is that still true for you."; ask first and last name before booking; never comment on legality or claim past legal handling ("I can't give legal advice... go through it with Errol"); data question answer points to the privacy policy; never re-ask something already answered. Voice: speed 1.12, emotion 0.72.
- Dec 12: Setter Desk v2.6.5 adds a call log: Retell agent webhook -> /voice/postcall?k=KEY stores each call (D1 coll sean_calls); /voice/digest?k=KEY&hours=24 returns them for the morning review. KEY = VOICE_FN_SECRET. Review results go to Command Center (dataset seanReview, store data/team/sean, card on Leads & setters).
- Dec 12 (after Tony test): latency had crept from ~630 ms to 740-890 ms as the prompt grew to 22.4k chars (~9.4k tokens/call). Prompt condensed to 14.3k chars, same rules (tokens per reply 7.2-9.3k -> 5.3-7.5k). Added: "book it"/in-a-hurry leads skip the rest of the script and lock the closest slot in one turn; drop the decision-maker question once they say it is their call; never repeat a line already heard; hands-on trade objection (chef: in-person business, we build how clients find and book you).
- Dec 12 (Angela, Mark tests): book anyone ready within about 60 days if the decision-maker joins ("January" is not a no); step 7 asks "next month or two"; more asides and "ha"/"hey"; repeat leads who say nobody followed up get an apology and go straight to booking. Voice: speed 1.20, emotion 0.76. Note: Consultation Call v2.0 has its own lead confirmation texts/emails turned off; confirmations come from the HighLevel workflow on appointment booked.
- Dec 12: interruption sensitivity 0.35 -> 0.55 (yields sooner); wider set of apologies after being cut off.
- Dec 12 (Brianna test): Sean talked over callers who paused mid-thought. Response wait 300 -> 450 ms and "Dynamically adjust based on user input" turned on for response wait (waits longer for slow or pausing talkers, stays quick for fast ones).
- Dec 12 (Tom, Keisha, evasive tests): place comment required; right pronoun for the partner; "when is he free" or a named free day jumps to booking; answer doubts and time-zone checks immediately; never say they do not run it; no time zone ask before a yes; "would people pay" and scam/passive-income answers; "you are gonna make it, right?!" with big energy; interruption sensitivity 0.55 -> 0.70. Finding: transcripts show Tell 1 ignores filler and no-question-mark instructions (1 of 13 replies had a filler, questions end in "?"). GPT 6.2 Sol listed at ~698 ms model latency (default tier) vs Tell 1 ~83 ms.
- Dec 12: Errol declined a slower model (stays on Tell 1). Background sound "Call Center" added at volume 0.5 (scale 0-2). Other options: Coffee Shop, Convention Hall, Summer/Mountain Outdoor, Static Noise.
- Dec 12: Retell model latencies (their list): Tell 1 82 ms, GPT 5.6 Luna 239 ms (capability 86.9%, $0.0064/min), GPT 6 Luna 316 ms, GPT 5.6 Terra 500 ms, GPT 6.2 Sol 696 ms. Switched Sean to GPT 5.6 Luna (default tier) as a test so he follows fillers and flat questions; agent cost $0.161 -> $0.111/min. Switch back to Tell 1 if the delay is noticeable.
- Dec 12: GPT 5.6 Luna made his cadence noticeably slower and still had no ums; back on Tell 1. Root cause of missing fillers and "?" found: Retell "Colloquial model" (model settings gear) was ON, rewriting every reply after the LLM. Turned it OFF (also saves $0.005/min). LLM temperature is 0.00; fast fallback GPT 5.6 Terra after 1.5 s.
- Dec 12: removed the general "..." breath instruction (slowed cadence); only the pause before "you are gonna make it, right?!" stays. Confirmed Tell 1 and voice speed 1.20.
- Dec 12 (Derek test, colloquial rewrite off): ums came through. Fixes: no-name fallback "Hey."; use the name they give (said "Eric" for Derek); "Could she join" for spouse; "you are gonna MAKE it, right?!" is its own turn, then wait for the answer; goodbye is its own turn and waits for their bye. Note: Retell test variables set first_name=Errol, so tests greet "Hey Errol".
- Dec 12 (Priya test): calendar lookup now waits ~1.5 s server-side (Setter Desk v2.6.6, env VOICE_SLOTS_PAUSE_MS to tune, max 3 s) so there is a natural pause after "let me pull up his calendar"; times now start with "Okay, so, um...".
- Dec 12: five realism adds: echo their words, react to surroundings, vary reactions, one small self-correction per call (never on booking details), typing sound during check_availability (talk-while-waiting prompt: "Let me pull up his calendar real quick.").
- Dec 12: driving leads get a safe, short call: offer a callback when they are sitting down, or book Errol for when they will be at a computer.
- Dec 12 (Victor hard test): speed 1.20 -> 1.32; dig past job title in step 5; decision-maker question only after they know the offer; no "on your application" if they only clicked a link; straight answer to call length. "Errol" was once spoken as "Arrow" (voice, no pronunciation dictionary on this voice).
- Dec 12: "send me something in writing" answer (team texts summary + free training, one soft try to hold a time).
- Dec 12: voicemail detection was on but set to hang up; now leaves Sean's short voicemail (static sentence).
- Dec 12: Setter Desk v2.7.0 adds POST /voice/dial?k=KEY (body {contact_id}). Reads the lead's App: answers, Setter: fields and last notes, checks DND / not-a-fit tags, a 12-hour no-repeat and the 9 AM-8 PM local window, then calls Retell create-phone-call from +13477465906 with dynamic variables (first_name, reason, app_status, city, background, problems_solved, help_type, start_timing, decision_makers, investment_readiness, prior_contact). &dry=1 returns the variables without calling. Needs RETELL_API_KEY secret in bm-setter-desk. Logged calls now carry contact_id. Prompt has a "What you already know about them" section using these.
- Still to do: HighLevel workflow that posts new leads to /voice/dial (with a wait-until 9-8 local step), Retell API key, and Errol's decision on calling partial applicants (consent line covers "By submitting").
- Dec 12 (v2.7.1-2.7.6): Sean remembers past calls (last_call from the call log, by contact or phone) and knows inbound callers (Retell inbound webhook /voice/inbound on +1 347-746-5906). Live warm transfer to Andre (transfer_to_andre -> +1 347-801-0920, Andre's HighLevel line) only Mon-Fri 9-6 ET (andre_available). Energy matching. Opener A/B test, auto 80/20 to the winner after 25 answered calls each with a 5-point lead (/voice/openers). Confirmation SMS on booking and "Sean: Booked Time" contact field + sean-booked-confirm tag. Missed first call -> text now + one Retell-scheduled retry ~3h later if before 7 PM local (sean-missed-call tag). Reminder calls (purpose=reminder) skipped during Andre's hours. Webhooks accept Retell signatures or ?k=. Morning review grades Listening/Booking/Compliance 1-5 and reports opener rates.
- HighLevel workflows (drafts until the key is in their URLs): "Sean: call new and partial applicants" (tags app-partial, app-v2-submitted -> /voice/dial) and "Sean: reminder calls outside Andre's hours" (Consultation Call v2.0 confirmed -> wait until 2h before -> /voice/dial?purpose=reminder).
- Dec 12 (Gloria test): voice speed 1.32 -> 1.40; response wait 450 -> 550 ms; "Let them finish" listening rule (mid-thought pauses, echo best detail, no start-date question after they give a time).
- Dec 12 (Marcus/Denise tests): v2.7.9 calendar looks 2 weeks ahead when a day or window is given, understands weekend/weekday, never offers off-window times; step 6 explains Boss Maker before the decision-maker question; step 8 no longer asks when they want to start; response wait 550 -> 650 ms; interruption sensitivity 0.7 -> 0.8 (stops faster when the caller keeps talking); speed confirmed 1.40.
- Dec 12 (Tanya test): v2.8.0 browser test calls get booked:true (test) without a real calendar entry; step 6 explanation now mandatory before decision-maker/money; calendar talk only states what the tool returned and books a previously offered time on yes; prep line ends the turn before "you're gonna make it".
- Dec 12, 9:52 PM ET: Sean LIVE. Both HighLevel workflows published after a key check (test run on Errol's contact returned 200 from /voice/dial). New and partial applicants are called within a minute, 9 AM-8 PM their time.
- Dec 13 (morning review, Errol approved all): Setter Desk v2.8.1 opener test no longer counts voicemails or unanswered calls as answered. Prompt changes approved, waiting to be applied in Retell (branch sean-approved-2026-12-13): no "looking forward to it" after a failed booking; voicemail adds "or just call me back at this number"; the call is with Errol's team, not Errol himself, to match the new ad ("45 minutes with my team"), plus a "will I be talking to Errol" answer; reminder line drops "Perfect".
- Dec 13 (night): Setter Desk v2.8.4 / Closing Desk 5.6.2: every Sean call updates the team. On Retell's call_analyzed event the Setter Desk writes, once per call: a "Sean (AI caller)" note on the lead in HighLevel (when, kind, length, outcome, summary, Retell analysis fields if set, next step, recording), contact fields Sean: Last Call / Last Outcome / Last Summary / Next Step / Call Count / Recording, tag sean-called, a row in the shared events table (type sean.call or sean.booked) and coll sean_feed (GET /api/sean). Setter Desk: "Sean's calls" button bottom left, "Sean:" chip per lead, Sean section in the profile. Closing Desk hand-off adds Sean's last call. Command Center: "Sean (AI caller): latest calls" card (dataset seanCalls, HighLevel contacts tagged sean-called). Browser test calls are skipped. Callbacks: Mon-Fri 9-6 ET go to Andre live, otherwise Sean handles them (unchanged, confirmed).
- Dec 13 (night): Setter Desk v2.8.5: the dialer no longer drops after-hours leads. Outside 9 AM-8 PM their time it asks Retell (create-batch-call, trigger_timestamp) to call them at 9:00-9:10 AM their time, and stamps sean_dials at that time so the 12-hour no-repeat rule still holds. Reminder calls outside the window are still skipped. The HighLevel workflow has no wait step, so before this, after-hours applicants got no Sean call.
- Dec 13 (night): Setter Desk v2.8.6: Sean's missed-call text goes by iMessage (Sendblue) to prompt a reply; Sean may start the thread with any US lead (Errol: under 10 new leads a day, so Sendblue's 10-new-contacts limit isn't a constraint). Non-US numbers get HighLevel SMS. Text: 'Hey [name], it's Sean with Errol's team. Just tried calling you about your application.' + 'When's a good time for a quick call?' Replies go to the queue for Andre.
- Dec 14: Setter Desk v2.8.7: Sean's missed-call iMessage and booking text say "Sean with the Boss Maker team" (was "Errol's team"). Errol wants Sean to refer to the team, not Errol; the matching prompt edits wait for a Retell sign-in.
- Dec 14: Setter Desk v2.8.8: weekend callbacks. A missed new lead on Friday evening or the weekend gets one more Sean call about 11 AM their time the next weekend day. New endpoint /voice/callback (args day, hour, minute, timezone, note; X-Voice-Key) for a schedule_callback function: in Andre's hours (Mon-Fri 9-6 ET) it makes an Andre callback task, otherwise Sean calls back at that time, 9 AM-8 PM their time. To switch on: add the function in Retell and a prompt line.
- Dec 14: Setter Desk v2.8.9: no Sean call to anyone already booked. /voice/dial (new_lead and retry) waits ~12 s on new leads, then skips contacts with a live appointment (not cancelled/invalid/noshow, starting from 1 hour ago on) or a booked tag. Retell: transfer_to_andre caller ID set to Sean's number (Bandwidth numbers may reject showing the lead's number on a warm transfer); prompt reaction rule now affirms specific things the lead shares and bans "sounds good" (Andrae's feedback).
- Dec 14 (10:40 AM): schedule_callback added in Retell (POST /voice/callback, X-Voice-Key like check_availability; day, hour, timezone required; minute, note optional) and the Callbacks prompt rule now calls it once the lead agrees, confirming with its say line. Sean's number provider is Bandwidth. Live transfer test placed to Errol's cell with andre_available=yes.
- Dec 14: Setter Desk v2.9.0: on Retell's call_started webhook for new_lead/retry calls, /voice/postcall re-checks HighLevel appointments and calls POST /v2/stop-call if the lead is booked (Retell can't cancel held batch calls; Jabari booked overnight and still got the 9 AM "you just applied" call). New dynamic variables: system_timezone (lead's zone, so {{current_time}} is their local time) and applied_when ("a few minutes ago", "last night", "earlier this morning", "a little earlier" for retries). Held batch tasks carry metadata.held = true. Stopped calls are logged in docs coll sean_stopped.
- Dec 14: Setter Desk v2.9.1: after call_analyzed, seanSync looks for an Agent line promising Andre will reach out / call / text / follow up / confirm (seanPromiseLine). On a match: tag sean-needs-andre in HighLevel, store docs coll sean_promise, and buildQueue adds lane seanpromise (top of the queue, 3 days, dropped once booked). HighLevel workflow "Sean: promised Andre (Slack alert)" posts the tag to #setter-alerts.
- Dec 14: Setter Desk v2.9.2: /voice/slots accepts preferred_day "this week" | "next week" | "next <weekday>" | YYYY-MM-DD (plus today/tomorrow/weekday names/weekend/weekday as before) and optional earliest_date / latest_date (YYYY-MM-DD, lead's zone). Narrowed searches look 21 days ahead. Response adds "today" and tells Sean to say weekday AND date. Cause: Francisco said "next week, before Christmas", Sean sent preferred_day "Tuesday" and booked Dec 15.
- Dec 14: Setter Desk v2.9.3: /voice/callback (Andre hours) returns a spoken line with voiceSayNear ("today at 4 PM", "tomorrow at 10:30 AM", "Tuesday the 22nd at 4 PM") and tells Sean to wait for the answer before goodbye. seanSync skips the sean-needs-andre promise when the call has a successful Andre callback. Cause: Andrae test call 12:55 PM, Sean read back "Monday, December 14 at four PM your time" and hung up mid-goodbye.
- Dec 14: Setter Desk v2.10.0: Sean first calls paused (new_lead, retry, reminder) unless env SEAN_FIRST_CALLS=on. Env SEAN_AFTERHOURS_AB_PCT (default 0) = share of after-hours (outside Andre's Mon-Fri 9-6 ET) new leads that still get Sean's call; arms logged in docs coll sean_ab, sticky by contact hash; call metadata.ab. New /voice/reply?k=KEY&contact_id=ID (POST, optional message body; else last inbound text from HighLevel): if the reply asks to talk (seanWantsCall), outside Andre's hours and 8 AM-9 PM local, Sean calls via create-phone-call with override_agent_id = env SEAN_UPFRONT_AGENT_ID or agent_014bf98a79df9662f72449ffd0 ('Sean - after hours (upfront AI)'), metadata.purpose 'requested', 6-hour no-repeat (sean_dials reply:ID). Needs a HighLevel workflow: Customer Replied -> webhook POST /voice/reply?k=KEY with contact_id. Retell agents: 'Sean - BACKUP Dec 14 before rewrite' (agent_e71d15329839554edf3a824e7d), 'Sean - v2 rewrite (test)' (agent_db0f2def83b4c6d62d391e7527, expressive off, speed 0.88), upfront copy of v2.
