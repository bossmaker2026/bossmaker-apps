# Closing Desk changelog

## 6.9.0 (Dec 24, 2026)
Errol, Dec 24: "You said Outda booked again. We need to be able to look at closer or GHL and see it's a follow up so it's tagged properly and provides needed context when troubleshooting." 6.8.4 stays on branch rollback-closing-desk-6.8.4.
- What happened: Outda Blu had a first call on Dec 21 and a second call booked for Dec 28 from the contact page, with a plain title. Nothing on the desk's home list or in HighLevel said the Dec 28 call is a follow-up. The desk only treated a call as a follow-up when its own records held the first call.
- Every booking on the day's list now carries its kind, worked out from that person's own bookings in HighLevel: Follow-up (an earlier call was marked Showed, or the title says follow-up), Rebooked after no-show (no call held yet, an earlier one was a no-show), Rescheduled (an earlier booking was cancelled before it happened, or this one was moved to a new time), and Booked again, earlier call not marked (an earlier call's time has passed and nobody marked it, so it cannot be told yet which of the others it is). A plain first call shows no label.
- Why from the bookings and not from tags: follow-ups are booked during the first call, before that call is marked Showed (Outda, Yolanda Brumfield, Angellette Warfield, Tiffany Tucker-Pryor, Daniel O'Rourke), so the tag first-call-held is not on the contact yet when the booking is made.
- Home: the label is a badge on Next appointment and on each row under it, with one line of history on the next call ("Follow-up. Call 2. First call held Mon, Dec 21.").
- Prepare: a Call history card under "What kind of call is this?" lists each earlier booking with its date and how it ended (showed, no-show, cancelled, not marked), plus the last outcome the desk wrote to HighLevel.
- A booking that is a follow-up now opens as a Follow-up call even when the desk has no record of the first call. A type the closer picked by hand is never changed, and neither is a call that has started.
- The HighLevel side (a "call type:" tag and one note per booking) is written by the Setter Desk 3.13.0, on its 5-minute timer. The rules are the same block of code in both apps (callKind).
- PostHog, Dec 17 to 24: the home screen was opened 52 times in 24 sessions and every real call start came from a booking on that list, which is why the label sits there. All 7 real call starts since Dec 18 ran as first calls: no follow-up has been run through the desk in that time. Recordings only start at Start the call, so they do not show the home list.
- Internal only: nothing is sent to the prospect. The desk itself writes nothing new to HighLevel. One more HighLevel read per person on the day's list (at most 15).

## 6.8.4 (Dec 22, 2026)
Errol, Dec 22, on Daniel Allen's live call: "filled in already? 10 minutes in?" All seven pillars were green about six minutes after the desk started listening. 6.8.3 stays on branch rollback-closing-desk-6.8.3.
- What happened: the listener ticked a pillar when its topic came up, not when the prospect gave the answer. Money went green on the closer's own funding question ("how would you typically fund an investment for yourself like this"; the prospect's answer was that it depends on the amount), Trust on the closer's question "Have you ever tried working for yourself before?", Support on a sentence about his job. The 6.8.3 Money word check passed because the closer's question has "fund" and "investment" in it. Fathom was not involved: the desk only looks for a recording after the call.
- Every pillar now has a strict test like Money's: what counts, with examples, and what does not. The wording shown on the desk is unchanged.
- A tick is dropped when the words quoted as proof are a question, when the model says the closer said them or is unsure who did, when the same words are offered for two pillars, or when they were already used for a pillar ticked earlier in the call.
- The listener is told that the topic coming up is not enough, and that finding no new pillar is the normal answer early in a call.
- Nothing changes for pillars ticked by hand, and an auto pillar the closer unticks is still never ticked again. Field filling ("Filled from the call") is unchanged.

## 6.8.3 (Dec 22, 2026)
Errol, Dec 22: Fill from recording failed on Yolanda Brumfield's Fathom link ("Fathom answered 403 for that link"), and "tighten what counts for that pillar in Closing Desk" (the Money pillar). 6.8.2 stays on branch rollback-closing-desk-6.8.2.
- Why the link failed: the link was fine. Since about Dec 17 Fathom answers 403 when the desk's server asks for a share page. The desk's code for reading the page had not changed since Dec 12, and links worked through Dec 16. Every scored call since Dec 18 was scored from a pasted transcript.
- A pasted share link is now read through Fathom's own API when the desk has the Fathom API key (Cloudflare secret FATHOM_API_KEY, from Fathom > Settings > API Access). The desk finds the recording that owns the link and reads its transcript there. With that key the desk also finds a call's recording by itself, as built in 6.0.0. Without the key the desk still tries the share page, and when Fathom refuses it says so plainly: the link is fine, paste the transcript.
- A pasted transcript now wins over the link. Before, a transcript pasted while the link was still in the box was ignored and the same error came back. The link stays saved on the score.
- "Paste a transcript instead" opens by itself when the link could not be read.
- Write my follow-up no longer fails on the same 403: when Fathom will not give the recording, it is written from what the desk heard live.
- Money pillar ("I know whether this is a cash issue or a decision."). Old rule: the model ticked it whenever it judged the prospect had covered that one sentence. On the desk's saved calls that meant income goals, the closer's own question, or words with nothing about money in them. New rule: it ticks only when the prospect says how they would pay for this program, whether they can, or how much money they have (for example "from savings", "I can't do that today", "money isn't the issue"), and the words quoted as proof must themselves be about money or paying. Income goals, prices, business costs, wanting it, having decided and timing do not count. The closer can still tick it by hand.
- Checked on Dec 22 with the desk's own model on six real calls from the desk's records (three runs each). It ticked on: "it'll be out of my personal resources" (Yolanda Brumfield), "I can't do that today" (Tiffany), "a little bank account, under 800 right now" (Outda Blu, two runs of three), "I will need funding to begin to pay people" (Yewande, the loosest of the four). No tick on the two calls where the desk heard nothing about the prospect's money. The sentence from Errol's screenshot did not tick in four runs.
- The other six pillars, their wording on the desk and the questions are unchanged. Nothing is sent to the prospect.

## 6.8.2 (Dec 20, 2026)
Same ask as 6.8.1. 6.8.1 stays on branch rollback-closing-desk-6.8.1.
- When the desk marks a call showed, no-show or cancelled, it now tells HighLevel not to treat the change as a new booking (toNotify false). Before, HighLevel re-ran the booking workflow (WF2) on every desk mark. WF2 then set the call back to confirmed a few minutes later and, for Reginald Walton on Dec 17, re-sent his booking confirmation email and iMessage. That is how Joel Phillips (Dec 10) and Reginald (Dec 16) lost their marks.
- The status workflows still run as before: the no-show follow-up, the outcome workflow and the tagging. Five calls marked this way on Dec 20 showed it: none went back into WF2, the outcome and tagging workflows ran.
- Nothing else changes. Nothing is sent to the prospect.

## 6.8.1 (Dec 20, 2026)
Errol, Dec 20 (call), on the nine calls that never showed as marked: "Maybe it's an issue with config. We need to figure that out." 6.8.0 stays on branch rollback-closing-desk-6.8.0.
- Reset this call and Cancel this call no longer take a showed or no-show mark off a call whose time has passed. Before, both put the appointment back to confirmed in HighLevel every time. That is how Datus Murray (Dec 3), Tami Mann (Dec 4) and Jerald Jackson (Dec 8) lost their no-show marks, and putting a past call back to confirmed also re-started the booking texts.
- Before the call time, nothing changes: a mark made by mistake is still undone by a reset.
- When a mark is kept, the desk says so in the toast and in the call log ("HighLevel kept as noshow (the call time has passed)"). To change it, pick the right outcome again.
- Nothing else changes. Nothing is sent to the prospect.

## 6.8.0 (Dec 20, 2026)
Errol, Dec 20: "get all the fixes done" (tracking fixes, so call outcomes and sales reach HighLevel and desk events in PostHog carry ids). 6.7.0 stays on branch rollback-closing-desk-6.7.0.
- Call outcomes now reach HighLevel. Until now the desk only set the appointment status. When a call is finished (Complete and move on, They did not show, They cancelled the appointment, Reschedule), the desk writes two fields on the contact: Last Call Outcome (for example "Follow-up required" or "Enrolled, DFY - PIF 9.8K" as the desk words it) and Last Call Outcome Date (that day, Eastern time).
- A sale (outcome Enrolled) also writes Sale Amount on the contact: the total of the plan the closer logged, with the promo taken off when it was used. Then the contact's open opportunity in the Sales Pipeline goes to won with that value, and last the tag sale-logged is added. That tag starts the HighLevel workflow that reports one purchase to Meta. The tag is added only after HighLevel confirms the Sale Amount it saved, and it is never added twice.
- Not a fit and Not moving forward set that opportunity to lost. Follow-up required, Payment pending and Reserved with deposit move it to Interested - Follow Up. A deposit is not a sale: no Sale Amount, no won, no tag.
- When the contact has no open opportunity in the Sales Pipeline, none is made; the fields are still written. When the plan amount cannot be read for sure, the outcome is written and the sale steps are skipped.
- It runs in the background. Nothing on the screen waits for it, and a failure never stops the closer. The result is kept on the call record (hlSync: when, worked or not, what each step did). A finished call shows one quiet line under the Complete button: written, or not fully updated with the reason. Save changes tries again.
- Never for practice calls, private calls, or calls with no HighLevel contact. Calls finished before 6.8.0 are left alone when they are only re-saved. Reopening a logged enrollment undoes nothing in HighLevel; a corrected plan updates the Sale Amount but does not send a second purchase.
- PostHog (desk-analytics 1.1.0): call_started, call_ended, call_outcome_logged and recording_started carry contact_id and appointment_id (HighLevel ids, never names, phones or emails). Two new events when a wrap-up is completed: sale_logged (amount, first payment, plan type) and follow_up_scheduled (due date, owner). Practice calls get no ids and neither new event.
- Internal only: nothing is sent to the prospect. No change to texts, the appointment status buttons, the coaching board or the Team inbox.

## 6.7.0 (Dec 18, 2026)
Errol, Dec 18 (call), on Forrest Bradley's 10:30 call: "No matter where it comes from, we have to find a way to pre-populate the details so we can have some insight into who we're speaking about. This is completely blank." 6.6.0 stays on branch rollback-closing-desk-6.6.0.
- Why it was blank: the desk's Cloudflare sign-in lasts 24 hours and ran out at 9:43 AM. After that nothing could load, and the pre-call screen said "Nothing on file" as if the record were empty. Forrest's application and setter notes were in HighLevel the whole time.
- The pre-call brief now has four parts, and each one is either filled or says plainly what is not there: Where they came from (application form, DM chat with Sean, a phone call with Sean, booked by the team, plus the ad, campaign, qualification and earlier no-shows), From the application, From the setter (hand-off notes plus each call try from the Setter Desk), and From their messages.
- DM bookings: a short summary of what the person wrote to Sean in Messenger or Instagram, and in texts and email replies. If the summary cannot be made, their last messages show word for word. Phone calls on file are counted with the last one's result.
- Details are pulled again every time a call is opened before it starts, so setter notes typed after the first look show up. A Refresh details button does it on demand. What the closer typed by hand is kept.
- More of the application shows: career stage, problems they solve, decision makers, 45 minute answer, payment answer.
- The ad and campaign shown are the ones on their newest application, so they match the "came from" line. When the first ad they ever clicked was a different one, it shows on its own row.
- A load that fails now says "Their details did not load. That is a loading problem, not an empty record" with a Try again button.
- When the sign-in runs out, a red bar across the top says so with a Reload and sign in button, and the desk reloads by itself if nobody is typing or on a live call. The home screen warns ahead of time when the sign-in ends before a call that day is over.
- Internal only: nothing is sent to the prospect, and nothing is written to HighLevel. Message summaries are kept in the desk's own database so each chat is summarized once. PostHog now reports the right app version (was stuck at 6.5.0).

## 6.6.0 (Dec 18, 2026)
Errol, Dec 17 (call): a Call press writes the call onto that contact in HighLevel, who called and when ("Exactly what you're suggesting"), plus a one-line note after each call ("I think that'd be a good practice. But it shouldn't be a barrier to progress if they don't want to do it."). 6.5.0 stays on branch rollback-closing-desk-6.5.0.
- Every Call link on the desk (the late-prospect bar's 1. Call, the phone on the pre-call screen, which is now a Call link, and the phone links on the follow-up and coaching lists) still dials from the closer's own phone or computer, and now also writes a note on the HighLevel contact: "Call logged from Closing Desk: (closer) called (name) at (phone) on (day, time) ET."
- HighLevel's own call record for outside calls needs a conversation provider that only a marketplace app can own, so the log is a contact note.
- A small box in the top-right corner asks "How did it go? One line (optional)". Save adds the line to the same note. Skip, Escape or leaving it closes it. The call is logged either way, and nothing else on the desk waits on it.
- Internal only: nothing is sent to the prospect. No change to the coaching board or PostHog tracking.

## 6.5.0 (Dec 18, 2026)
Errol, Dec 17 (call), on his routine when a prospect is late (call them, then text "this is Errol, not a bot... I'm joining our call now"), said "Let's do it" to: "A reminder in her Closing Desk. Say it's three minutes past and the prospect isn't in. The desk flashes and tells her to call, then text..." 6.4.0 stays on branch rollback-closing-desk-6.4.0.
- Three minutes after a booked call's start time, a flashing bar shows at the bottom of every screen: "N min past: (name) isn't in yet?"
- 1. Call (name): dials their number from the closer's own phone or computer (number from HighLevel).
- 2. Text (name): opens the joining text that already sits on the pre-call screen under Text Meet link ("this is (closer) from The Boss Maker (not a bot). I'm joining our scheduled meeting now." plus the Meet link). Same words, nothing added. During a live call it opens the Send text panel with those words. The closer presses Send.
- They're in, Hide, They did not show, or finishing the call clears it. It stops on its own 30 minutes after the start. Cancelled and no-show bookings never show it, nor do practice calls.
- The desk sends nothing by itself. No change to the coaching board or PostHog tracking.

## 6.4.0 (Dec 17, 2026)
Errol, Dec 17 (call): "I would put that just underneath the goals... then I could scroll down and see what to improve... today's list would probably be on the side, because like this is super inefficient right now. With the death by scrolling." 6.3.0 stays on branch rollback-closing-desk-6.3.0.
- My numbers, layout only: goals stay on top (the set-and-save box, or the short Your goals line with Edit once they are set), the Your numbers graph is right under them, then the three counts, then What to improve.
- Today's list is in its own column on the right on wide screens and scrolls by itself, so the page no longer runs long. On narrow screens it sits under What to improve.
- Every closer (owner only) is still last, full width.
- No change to numbers, labels, the list's items or check-offs, saving, or PostHog tracking.

## 6.3.0 (Dec 17, 2026)
Errol, Dec 17 (call): "Maybe we should put post hog on closing desk so we could use real data to enhance it." and "those recordings should happen on post hog when we hit record... Or when we hit start." 6.2.0 stays on branch rollback-closing-desk-6.2.0.
- PostHog tracking through the shared file desk-analytics.js (source in shared/, version 1.0.0). It uses the PostHog project the ad funnel already uses, and every event carries app = closing-desk and the desk version.
- What is sent: which screen is open and which step of the live call (desk_screen), call_started, call_ended (with the call length and outcome), call_outcome_logged, and ordinary clicks. The signed-in closer is identified by their work email.
- Session recordings start when the closer presses Start the call (or starts a practice call), run through the wrap-up, and stop two minutes after the closer leaves it. Nothing is recorded before Start.
- Private calls are never recorded or tracked.
- Masking happens in the browser before anything is sent: typed fields are always masked; phone numbers and emails are starred out; the names, notes and answers of prospects the desk has loaded are starred out in recordings and in click text.
- The old views under /v4/ and /v5/ are not tracked.
- Turn tracking off on one browser by opening the desk once with ?bma=off (back on with ?bma=on).

## 6.2.0 (Dec 17, 2026), on branch closing-desk-6.2.0, not live until Errol says yes
Errol, Dec 17: practice belongs inside Closing Desk, runs like a live call, spoken prospects with a woman's voice for a woman and a man's for a man, more than six prospects with more easy ones, a score and how to improve, plus a feedback loop. 6.1.2 stays on branch rollback-closing-desk-6.1.2.
- Practice button in the header opens the Practice screen: 15 made-up prospects built from patterns in Errol's calls (3 Easy, 8 Medium, 4 Hard; 8 women, 7 men), each with the objection it trains, plus the rep's score history, average, trend and weakest steps. Owners also see every rep's practice.
- A practice call runs on the real live-call screen. The closer talks; after a short pause the prospect answers out loud. Both sides go into the call's transcript, so the pillars, the fields and the notes fill in the same way as on a real call. A typing box and a Hint button sit in the practice panel.
- Voices: ElevenLabs through the desk server once the ELEVENLABS_API_KEY secret is set on bm-closing-desk; until then the browser's own voice, picked to match each prospect (a woman's or a man's voice).
- End call opens a practice scorecard instead of Complete appointment: overall score, a score out of 10 for each of the ten steps, her own words quoted next to a better line, what she did well, any rule breaks, and the one thing to work on next. Each score is saved (practicescores) for her history.
- Practice calls never touch HighLevel, never text anyone, never save as calls and never show as "on a sales call" in the Team inbox.
- Prospects live in practice/closer-prospects.json on the data-only branch practice-data (same format as Setter Desk; that branch has no workflows, so a commit never deploys). The Sunday run appends one easy, one medium and one hard and commits; the newest 3 easy, 8 medium and 4 hard stay active and older ones retire on their own, keeping their scores. The desk re-reads the file every 10 minutes; if it can't, it uses the database copy (/api/practice/people) or the launch set bundled in the worker.
- Feedback button in the header (and a link under each scorecard): "What would you change?" Saved with name, date, screen and version, and sent to Errol's Team inbox.
- Guarantee wording stays neutral ("the written guarantee terms") until Errol picks which one closers coach.

## 6.1.2 (Dec 17, 2026)
Errol, Dec 17: the calendar icon in step 4 (By when) on Complete appointment was dark in a dark box and hard to see. 6.1.1 stays on branch rollback-closing-desk-6.1.1.
- Every date, date-and-time and time field on the desk now shows a light calendar (or clock) icon on a lighter tile, about twice the old size, with a hover color. That covers By when, the Today date picker, the reschedule day and time, the date for the rest of a deposit, and the decision call field.
- The fields also use the dark color scheme, so the browser's own date popup is dark to match. Style only (app.css); nothing else changed.

## 6.1.1 (Dec 17, 2026)
Fixes from Errol's call with Reginald Walton (Dec 16). 6.1.0 stays on branch rollback-closing-desk-6.1.0.
- The follow-up email came back empty. Cause: the model writes the closer-only read first (personality, motivations, objections, trust, readiness, strategy, promises, checks), and on a long call the 6,000-token budget ran out before subject, email and text. The budget is now 16,000, other key names are accepted, and if the email or text is still missing a second pass writes just the email and text from the call and the read already made. If the email still does not come back, the box says so instead of showing an empty field.
- Follow-up already sent: before offering a new draft, the desk looks in the prospect's HighLevel conversation for a text or email the team sent after the call ended (automated workflow and campaign messages, and failed sends, do not count). If one went out, it shows "Follow-up already sent" with the date and how, instead of a new draft. Write one anyway is there if needed.
- I already sent it: mail sent straight from Gmail does not show in HighLevel, so the closer can mark the follow-up as sent; the desk then shows it as sent and offers no new draft.
- A link on its own line in the email (for example https://thebossmaker.com under the signature) came out as "Https://" because the first letter of each line was capitalized. Links are never capitalized now, so they stay exactly as written.
- New route GET /api/followup-sent?contactId=&since=. The desk records when the call ended (End call) and uses 30 minutes after the start time for older calls.

## 6.1.0 (Dec 17, 2026)
Text the prospect from the desk (Errol, Dec 16-17: reps do the whole job from the laptop; iMessage as much as possible through Sendblue in HighLevel). 6.0.2 stays on branch rollback-closing-desk-6.0.2.
- Send text buttons: next to the prospect's name on Prepare ("Text Pat"), on the Google Meet card (sends the Meet link text), under Write my follow-up (sends the written text), and Text on each Qualified, didn't book row (hidden for people marked Call only, no texts).
- The Text panel checks HighLevel first and shows it: not opted out (no STOP), not on Do Not Disturb for texts, and 8 AM to 9 PM in their time zone (Eastern when HighLevel has none). Red means it won't send. It also shows the last five texts with them, marked iMessage or Text.
- Send goes through HighLevel: iMessage through the Sendblue provider first (their existing iMessage thread when there is one). The desk reads the message back after about 6 seconds; if Sendblue refused it (for example the 10-new-contacts-a-day limit, or a number that isn't on iMessage), the same words go as a text message from (347) 801-0920. A green check says which way it went. Every text is in the contact's HighLevel conversation.
- The server enforces the same checks (POST /api/text/:contactId); the HighLevel token stays on the server. Optional settings: IMESSAGE_PROVIDER_ID, SMS_FROM_NUMBER.
- Instructions: "How a call works" has a step 5 (Text them) and an animated picture of a text going out; closers who hid the guide see a one-time "New: text from the desk" card. More, then How texting works brings it back.
- Test before deploy (Dec 17, to Errol's own phone): iMessage was refused by Sendblue for a new contact (error 403), and the fallback text from (347) 801-0920 was delivered and logged in HighLevel.

## 6.0.2 (Dec 17, preview)
- Live call: the Say next line names the pillar it covers ("Pillar: Pain") with an I heard it button that ticks the pillar and moves to the next line.
- Finishing every line of a step (Said it on the last one) ticks that step's pillars and puts a check on the step in the rail.
- Listening: on Listen to my mic only the closer is heard, so the pillar check now counts the closer repeating back an answer. Why the pillars did not tick on the Reginald Walton call (Dec 16): the transcript held only the closer's voice.
- Pillar check reads the answer when the model writes it as text, and a field no longer fills with "[object Object]".

## 6.0.1 (Dec 17)
- Hearing the call help now has a download link for the Listener add-on 1.1.0 (served from the desk at /closing-desk-listener-1.1.0.zip) and the Developer mode install steps.

## 6.0.0 (Dec 17, 2026)
A simpler desk for a first-time closer, and a listener that no longer errors. Built on 5.11.3 (live) with 5.12.0 and 5.13.0 merged in. Not live: 5.11.3 stays live and is the rollback. Nothing was taken out.
- Home is now "Today": one "Do this now" line at the top (resume an open call, get ready for the next call, finish a wrap-up, or the most overdue follow-up), with its button.
- "+ Start a call now" sits next to the title (it was at the bottom of the page). The bottom button stays too.
- Follow-ups show one row per person: only their newest call counts, so the same person no longer shows two or three times, and a person whose newest call closed them out drops off. Older calls stay in search and results. First 6 rows, then "Show all". Long notes are cut to one line (full text on hover).
- Empty calls opened by mistake (no name, nothing typed, nothing heard) leave "Finish these" and get one Clear link.
- "How a call works": a 4-step guide card for a first call, until "Got it". It comes back from More.
- Header: Inbox, Private, the old desks (Simple and Classic view), the guide and listener help moved into one "More" menu.
- Listener: clicking the add-on on the Meet tab with no call open no longer errors. The desk opens the call that matches the Meet room (else the booked call nearest now, else the call open on Prepare, else a new call) and starts listening.
- Follow-up and payment calls get the listening card too (before, only first calls had it).
- The desk hears in 8-second pieces (was 12), so lines and ticks show sooner.
- After the call the desk finds the call's Fathom recording by itself (Fathom API: Meet room, then the prospect's email, then the name) and fills from it, looking every minute for 20 minutes. Needs the FATHOM_API_KEY secret; without it the Recording box works exactly as before (paste the link).
- Fix: "Write my follow-up" (5.12.0/5.13.0) asked the model for a forced tool call, which this model refuses (the 5.11.2 error). It now uses the same fix as 5.11.3.
- Closing Desk Listener add-on 1.1.0: with no desk tab open, one click opens Closing Desk next to Meet, waits for it, and starts. It sends the Meet room so the right call opens.

## 5.13.0 (Dec 17, 2026)
Post-call communications follow Errol's standard for every prospect communication. Built on top of 5.12.0; neither is live yet, and 5.11.0 stays the live rollback.
- "Write my follow-up" on Complete appointment now reads the whole call and gives two parts.
- For the closer only: how the prospect communicates and decides; what drives them; their objections (open or resolved); what they need to trust you; buying readiness out of 10 with what is still in the way; and a follow-up strategy (timing, tone, next steps). Every point carries the prospect's own words or what they did on the call. No diagnoses or guesses about health, money or family.
- Also for the closer: every promise made on the call (refund, price, timeline, what is included), quoted word for word with its timestamp, so the email states it on exactly the same terms; and a list of the facts the email states, each with the line from the call it rests on. A refund or guarantee in the email that was never promised on the call is flagged.
- For the prospect: an email in the closer's voice from the actual conversation (their situation in their terms, the value of their experience, a Construct, Build, Acquire plan shaped to them, the open objection answered, a clear next step), two or three client stories picked for their situation (TDUES, Clarence Long real estate, the Dr. Dannie video, the Success Stories page), and a short conversational text that ends in an easy question.
- Payment link: only the plan the closer picked on the call, at its normal price, and only if the prospect agreed to enroll or asked for it. Any other payment link is removed.
- Writing rules enforced after the draft comes back: no em or en dashes, no bold or headings, short "- " lines allowed in the email, stock AI phrases taken out or flagged, and links limited to the approved plain addresses (https://thebossmaker.com, https://thebossmaker.com/success-stories, https://www.tdues.com, https://www.cjl4realestate.com, the Dr. Dannie video). Any other link is removed and flagged.
- Optional phone number for the email signature, saved on the closer's computer.
- Nothing is sent from the desk. Open in Gmail and Open in Messages only open a draft. Nothing else changed.

## 5.12.0 (Dec 16, 2026)
Each closer gets a coaching board, a smart follow-up after every call, and a name prompt on first use. 5.11.0 stays on main for rollback until this is approved.
- My numbers tab (next to Team): the closer's own calls held, show rate, close rate, cash collected and average call score by call type, with follow-ups pending and no-shows. Each number shows four marks: You, Your goal, Top closer pace and Team average. Top closer pace is a labeled target set a little above the closer's own numbers, not a person. Team average shows only once two or more closers have calls.
- Your goals: each closer sets their own targets (close rate, calls held per week, show rate, cash per month, call score) and why it matters to them. Saved per closer and editable. Only the closer can change their goals.
- What to improve: overdue follow-ups first, then the two biggest gaps against goal or pace with a tip for each, then the weakest part of the call from the scores.
- Today's list: follow-ups due, no-shows to rebook, Qualified didn't book leads not called today (from HighLevel, read only), recordings to add, and one practice drill. Items tick themselves off when the desk sees them done, and the closer can tick them by hand. Kept per day so Errol can see completion.
- Privacy: a closer sees only their own board and results. The owner (hello@ and errol.henry@, or OWNER_EMAILS) sees every closer, with a table of close rate vs goal, held per week, cash and today's list done. The server refuses a closer reading or changing another closer's goals or list.
- A thin strip on the home, prepare and results screens shows close rate (30 days) against goal and pace, and the next item on today's list. Never shown on a live call.
- Inbox button: opens the closer's Boss Maker Gmail in a new browser tab (Gmail can't load inside the desk). Uses the sign-in when it is a company address, otherwise asks once and remembers it on that computer.
- Your follow-up, written from this call: on Complete appointment, "Write my follow-up" reads the whole call (the Fathom link, a pasted transcript, or what the desk heard live) and writes a text and an email to that one person: what they said, their open objection, the cost of waiting they described and the agreed next step, in the closer's voice. No em dashes, no lists or bold, none of the stock phrases people spot as AI (those are taken out, and anything left is flagged). Links only the exact plain https://thebossmaker.com and https://thebossmaker.com/success-stories; any other link is removed. The closer edits it in place. Open in Gmail and Open in Messages only open a draft; nothing is sent from the desk. The old templates stay under "Standard follow-up templates".
- Name first: with no name set, a pulsing "First, your name" card is the first thing on every screen but a live call, and the name box in the top bar pulses. The name stays in the browser and follows the sign-in, and tags calls, scores, My numbers, follow-ups, the Text Meet link and today's list.
- whoami now says whether the person is the owner. Nothing else changed.

## 5.11.3 (2026-12-16)
- Fix: Fill from recording failed with "Claude 400: tool_choice ... not supported for this model". The scorer is asked to use the fill tool instead of being forced to, and an empty score is still asked for again (up to 3 tries) and never saved as 0.

## 5.11.2 (2026-12-16)
- Fill from recording: the scorer must now answer with the score, and an empty score is asked for again (up to 3 tries). An empty answer is never saved as 0 / 100; you get a message to press the button again instead.
- After Fill from recording, a green line says what happened: how many lines to check, or that the blank fields had nothing new (or none were blank), plus the score.
- Results: empty 0 / 100 scores from failed reads (three on Melody Miller, Dec 16) are left out of the list and the average.

## 5.11.1 (Dec 16, 2026)
One line for when they hesitate after the price.
- Investment: after "How does that land with you?", Say next gives "Is it the money, the timing, or whether this will work for you?", marked "If they hesitate. Deal only with the one they name".
- Resolve now opens with the same line, and its Steering reads "Deal only with the one they name. Handle it, then ask again."
- Nothing else changed. 5.11.0 is kept on rollback-closing-desk-5.11.0.

## 5.11.0 (Dec 16, 2026)
Follow-up calls are scored on their own terms.
- Before scoring, the recording reader decides what kind of call it was: First consultation, Follow-up, or Payment check-in. It goes by the call itself, not only by the type picked on the desk, since that is often left at the default.
- A first consultation is scored as before (frame, why now, outcome, gap, money and decision, recommend and close, objections).
- A follow-up or payment check-in is scored out of 100 on four things: a clear answer (yes, no, or a firm date) 35, any new objection handled 20 (full marks if none came up), the next step locked 25, kept short and on point 20. Skipping discovery or the pitch on these calls costs nothing. A tight five-minute call that gets a decision scores high.
- Past scores are read again once, the first time My results opens on 5.11.0, with a progress line while it runs. Follow-ups and payment calls get the new score; first consultations keep the score they had. The old score is kept on the record and shows as "was 20" next to the new one. A score made from a pasted transcript can't be read again (no link was saved), so it stays as it was. "Re-check all scores" runs it again on demand.
- Each score now says which rubric it used, and the call screen picks up a re-checked score from the shared store.
- Header now shows the right version. Nothing else changed.

## 5.10.1 (Dec 16, 2026)
- Text Meet link now names whoever is signed in to the desk: "Hi [first name], this is Savannah from The Boss Maker (not a bot). I'm joining our scheduled meeting now." It used to always say Errol.
- The name is the closer's saved name, else the one from their sign-in. Savannah's two personal sign-in addresses map to Savannah, and andrae@thebossmaker.com to Andrae. A personal address with no known name no longer becomes a made-up name; the desk asks for the name once and saves it.
- With no name known, the text says "this is The Boss Maker team (not a bot). We're joining our scheduled meeting now."
- A text nobody has edited follows whoever has the call open; an edited text stays as typed. Reset text rebuilds it with the current name. Nothing else changed.

## 5.10.0 (Dec 16, 2026)
Errol's script fixes from the sales call review, and one exact line to say.
- Say next: a card at the top of every call step shows the one exact line to say now, and a short Steering line for where the prospect is being led. "Said it. Next line" moves to the next line; the full step stays below.
- Money + Decision moves up to step 3, right after Why Now, marked "by min 15". The lines are "How do you typically fund an investment like this?" then "And when you make a call like this, is anyone else part of it?"
- Pace nudges on first calls: from minute 12, if Money + Decision is not done, a banner gives both lines and a Go to Money button. From minute 25, if the price is not given, a banner says the price is due by minute 30. Both turn red at 15 and 30.
- Price: Investment is marked "by min 30". "They asked the price? Give it now" is on every step before the number.
- Payment ladder, every call: 1. pay in full, 2. the 2, 3 or 4 payment plan as one step, 3. a $1,000 deposit with the date for the rest set on the call. Shown on Investment, as the Say next lines after the number, and at the top of Decide. The 3 and 4 pay no longer need the extra "genuinely difficult" ticks. The $1,000 deposit needs the date for the rest before its link shows, and the date is saved with the reservation. No surprise discounts.
- Everything in 5.9.1 is kept (Reschedule, Text Meet link, huddles, live listening).

## 5.9.1 (Dec 15, 2026)
- Pre-call screen: "They rescheduled" is now "Reschedule". It opens a day picker (tomorrow to start) with the open times on that booking's own HighLevel calendar, and a box to type any other time. Times that overlap another of your calls, on any calendar, are left out, and a typed time is still checked so it never lands on another call.
- Pick a time, press "Move to …", then "Yes, move it". The booking moves in HighLevel, and the desk reads it back to make sure HighLevel shows the new time. HighLevel's calendar sync moves the Google Calendar event, and the call record keeps its notes and moves to the new day.
- When a booking moves, HighLevel sends the lead its own rescheduled text and email with the new time, and the reminders move with it. The confirm step says so before anything moves.
- "Mark only, already rebooked" is still there for a call that was rebooked somewhere else. Nothing else changed.

## 5.9.0 (Dec 15, 2026)
- Pre-call screen: a Google Meet card with "Open Meet room" (opens the booking's Meet link in a new tab) and "Text Meet link" (an editable text to the prospect with their first name and the link, "Open in Messages" to fill it in your own messaging app, and Copy). The desk never sends a text itself.
- The Meet link comes from the HighLevel booking. Only a real meet.google.com room counts; otherwise the card says "No Meet link on this booking".
- Nothing else changed: listening and the Chrome add-on are as in 5.8.0, and the Team tab huddles are as in 5.8.2.

## 5.8.2 (Dec 15, 2026)
- Team tab huddles (Team Inbox 2.6.0). A Huddle button at the top of the Team panel starts a group call on Google Meet: pick who joins, add a topic and the Meet link (and its join-by-phone number). Everyone picked gets the link in their Team inbox and a ring if they are on a desk. While you are on a live sales call a huddle does not ring you; the link waits in your inbox. No other change.

## 5.8.1 (Dec 15, 2026)
- The header now shows the real version (it still said V5.6 after 5.7 and 5.8 went live). No other change.

## 5.8.0 (Dec 15, 2026)
- Listen without sharing: works with the new Closing Desk Listener Chrome add-on (repo folder closing-desk-listener/, version 1.0.0). With the call open in Closing Desk, click the add-on on the Google Meet tab (or press Alt+Shift+L there). Closing Desk hears both sides, ticks pillars and fills fields, and you can present slides in Meet as usual. Click the add-on again, or Stop on the desk, to stop.
- The Meet tab's sound plays through the Closing Desk tab while the add-on listens (Chrome mutes a captured tab), so you keep hearing the prospect.
- "Listen to the call" (tab sharing) and "Listen to my mic" still work as before.

## 5.7.0 (Dec 15, 2026)
- Fields fill themselves while the call is heard. Why now, desired outcome, main problem, what they tried, cost of waiting, trust needs, money, ad spend readiness, decision-maker and their words fill in as the prospect answers, so they're done by the pitch. They show in a new "Filled from the call" list on the pillars card, marked "heard", and each can be corrected there.
- A filled field can be improved later in the call if the prospect says more. Anything the closer typed or edited is never overwritten.
- Same listening as before (Meet tab or mic). Fathom only sends its transcript after the call, so it still fills what's missed afterwards with "Fill from recording".

## 5.6.3 (Dec 14, 2026)
- "They rescheduled" → "Move the appointment" no longer double-books. Before moving, it checks the owner's calendar and refuses a time that overlaps another live call ("That overlaps Jean JosephJoseph at 4:00 PM ET. Pick a time that's open."). Rachel had been moved to 4:30 PM on top of Jean's 4:00–4:45 call because the move skipped HighLevel's open-time check.

## 5.6.2 (Dec 13, 2026)
- The hand-off now includes Sean's (AI caller) last call: when, the result, his summary and next step, and how many times he has called. If the setter hasn't written a hand-off yet, Sean's lines become the hand-off.

## 5.6.1 (Dec 12, 2026)
- No pop-up cards: the Team tab pulses until you open it; unread people stay highlighted until read.

## 5.6.0 (Dec 12, 2026)
- Team tab: Message, Note, Call (voice only) and Video on each person. New messages pop up on screen (Reply or dismiss), and the Team tab and unread people pulse until read. Silent while busy, on a live sales call or on a team call. Everything runs inside the page, so pop-up and tracker blockers do not stop it.

## 5.5.1 (Dec 12, 2026)
- Team tab: a Voice button right beside Video starts a voice note to that person in one click.

## 5.5.0 (Dec 12, 2026)
- Busy status: set it in the Team tab, and during a live sales call you show as "On a sales call" automatically. While busy, calls do not ring you (the caller is told to leave a voice note or message) and new-message chimes are muted.
- VAs (Jane, Joracel) can join the Team inbox through the Setter Desk Team page, without access to any desk.

## 5.4.1 (Dec 12, 2026)
- The Team list shows everyone from the start, not only people who have opened a desk since the update.

## 5.4.0 (Dec 12, 2026)
- In-app video calls in the Team tab (browser to browser, free, no Google Meet): the other desk rings, Answer opens a video window with Mute, Camera off, Bigger and Hang up. Unanswered after 60 s: a missed-call note and a prompt for a voice note.
- Messages can be deleted: by the sender, or by Errol for any message he is part of.

## 5.3.0 (Dec 12, 2026)
- Find a person: a search box on the home screen finds anyone by name, phone (any format, or the last 4 digits) or email across every saved call (all closers), the day's calendar and the Qualified, didn't book list, with Open buttons. Press / to jump to it, Esc to clear.

## 5.2.1 (Dec 12, 2026)
- Team tab: saving the video room now shows "Saved" and the current room.

## 5.2.0 (Dec 12, 2026)
- "Listen to the call" is on: the Workers AI binding (AI) was added to bm-closing-desk.
- Team tab on the right edge (shared with the Setter Desk): messages, voice notes, Google Meet video calls that ring the other person's desk, and Errol's daily agenda. Errol sets the team's standing Meet room once in the Team panel.
- Activity log: desk opens, calls, rings, messages and agenda reads go to the shared database (events table) for Command Center.

## 5.1.0 (Dec 12, 2026)
- Live pillars: the 7 beliefs are now a checklist at the top of the live call. "Ask next" shows the next question (wording unchanged from the script). Pillars tick themselves while the desk listens, marked "auto"; tick or untick by hand any time, and an unticked auto pillar is never re-ticked.
- Listening: "Listen to my mic" (Chrome speech recognition, your side only) works now. "Listen to the call" (share the Meet tab with its audio, both sides, transcribed on the desk server) appears once the Workers AI binding named AI is added to bm-closing-desk. Audio is never stored; the words are saved with the call.
- Closer identity: the desk reads who is signed in through Cloudflare Access and fills the name. A name you type is saved to your sign-in, so it follows you to any computer. New calls carry your sign-in email. Home asks for your name first when it's missing, and a call can't start without one.
- Results per closer: Me, Everyone (with a By closer table: calls, held, no-shows, enrolled, reserved, close rate), or one closer. Calls were already saved centrally (shared D1 store); results now use that.
- Switch view: one button to pick New desk, Simple view or Classic view. The choice is remembered on this device. The old desk has the same button, including New desk. /?view=new always opens this desk.
- Readability: links and link-buttons (like "Old desk") were showing in the browser's default blue/purple. They now use the desk's colours.
