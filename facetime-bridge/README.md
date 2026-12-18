# FaceTime bridge (pilot, v1.0.0, Dec 18, 2026)

Errol, Dec 18: "I just need them to hit call and it does facetime dial" and "This needs to be on Setter as well."

A rented cloud Mac signed in to one Apple account places FaceTime Audio calls for the desks. A closer or setter
presses Call in the browser, talks through the browser, and the prospect's iPhone rings with a FaceTime Audio call.

This folder is the part that runs on the Mac. It sits outside `closing-desk/` and `setter-desk/` on purpose, so a
change here never publishes a desk.

## How a call travels

```
Desk in the browser                Desk server (Cloudflare)              Cloud Mac
-------------------                ------------------------              ---------
press Call  ───────────────────►   holds the one line, stores      ◄──   agent.mjs asks every 2 seconds
mic + speaker (WebRTC)             the sound offer                       "anything to dial?"
        ▲                                                                   │
        │                          passes the answer back          ◄──     bridge.html (small Chrome window)
        └──────── sound travels straight between the two ──────────►        │ answers the offer
                                                                            ▼
                                                             FaceTime app dials FaceTime Audio
                                         FaceTime speaker = "BlackHole 2ch"  ──► bridge.html ──► the caller
                                         FaceTime mic     = "BlackHole 16ch" ◄── bridge.html ◄── the caller
```

- One Mac and one Apple account mean ONE call at a time across both desks. A second person who presses Call while
  the line is in use gets the normal phone dial instead.
- If the Mac is off, FaceTime is switched off, the number is not on FaceTime, or anything fails before ringing,
  the desk dials the normal way. The Call link never stops working.
- The Mac helper only ever asks the desk; nothing on the internet can reach into the Mac.

## Files

| File | What it is |
| --- | --- |
| `agent.mjs` | The helper. Asks the desk for work, runs the sound window, dials and hangs up FaceTime. Node only, no packages. |
| `bridge.html` | The sound window. Carries sound between FaceTime's two sound devices and the caller's browser. |
| `ui.applescript` | Reads and presses FaceTime's buttons. |
| `setup.sh` | Installs what the Mac needs and sets its sound devices. |
| `test/run-tests.mjs` | Tests that need no Mac: the desk server's call paths, and the helper in dry mode. |

Desk side (in the repo, not on the Mac): `shared/facetime-server.js` (server block, copied into each desk's
`_worker.js`) and `shared/facetime.js` (browser part, copied to each desk). After editing either, run
`python3 tools/sync-shared.py facetime`.

## Setting up the Mac

1. Get this folder onto the Mac (for example in `~/ft/facetime-bridge`).
2. In Terminal on the Mac: `bash ~/ft/facetime-bridge/setup.sh`
   It installs Homebrew, Node, Chrome and the two BlackHole sound devices, and points the Mac's sound at them.
   The Mac asks for its own password once. A restart may be needed before the sound devices show; then run it again.
3. On the Mac's screen: System Settings > Privacy & Security > Accessibility, switch on Terminal.
4. `node agent.mjs soundtest` proves both sound paths with no desk and no Apple account.
5. Sign in to FaceTime (see the next part), then `node agent.mjs probe` with FaceTime open shows how this macOS
   version names FaceTime's buttons. If they differ from the `LABELS` list at the top of `agent.mjs`, edit that list.
6. `node agent.mjs dial +1XXXXXXXXXX` places one FaceTime Audio call by hand (Ctrl+C hangs up).
7. `bash setup.sh keys` saves the three desk keys on the Mac, then `bash setup.sh start` runs the helper.
   `bash setup.sh autostart` makes it start by itself at login.

The Mac must stay logged in with its screen unlocked (turn off the screen saver lock), because FaceTime's buttons
can only be pressed in a live desktop session.

## Signing in to FaceTime with a personal Apple account, for one test

Only the account owner does this, on the Mac's screen. Nobody else types or sees the password or the code.

1. Open the FaceTime app and sign in there. Do not sign in under System Settings (that would switch on iCloud:
   photos, contacts, notes, keychain).
2. Leave the Messages app alone. Messages has its own sign-in, separate from FaceTime's, and texts only sync to
   this Mac if someone signs in there. If Messages ever asks to sign in, close it. (Unproven on macOS 26: after
   the FaceTime sign-in, check Messages > Settings > iMessage still shows signed out.)
3. FaceTime > Settings: untick "Calls from iPhone"; under "You can be reached at" untick the phone numbers; under
   "Start new calls from" pick the email address, so the prospect sees the email, not a personal phone number.
4. After the test: FaceTime > Settings > Sign Out. Then sign in with the Boss Maker Apple account once Apple
   lets it be created.

What the prospect sees as the caller is that Apple account's email or number, not (347) 801-0920.

## Switching it on in Cloudflare (each step needs Errol's yes)

| Setting | Where | What it does |
| --- | --- | --- |
| `FACETIME_BRIDGE_TOKEN` (secret, 24+ characters) | Closing Desk Pages project | Switches FaceTime on for Closing Desk and lets the Mac helper in. |
| An Access service token, allowed on the Closing Desk app | Cloudflare Zero Trust | Lets the Mac helper through the desk's sign-in wall. |
| `FACETIME=on` (plain variable) | Setter Desk Pages project | Switches FaceTime on for Setter Desk. |
| `FACETIME_USERS` (optional) | Either desk | Comma list of sign-in emails. When set, only they get FaceTime. Use it for the first test. |
| `FACETIME_DAILY_CAP` (optional) | Either desk | Most FaceTime calls a day across both desks. |
| `FACETIME_ICE` (optional) | Either desk | JSON list of ICE servers. Add a TURN server here if sound fails on some office networks. |

With none of these set, the desks behave exactly as before: every Call link dials from the caller's own phone.

## What is proven and what is not

Proven without a Mac (`node facetime-bridge/test/run-tests.mjs`): the server's call paths (on, off, busy, daily
cap, hang up, browser closed, helper restarted, number not dialable, test-users list, access limits) and a whole
call through the real helper in dry mode.

Not proven until it runs on the real Mac:

- The browser part (`shared/facetime.js`) and the sound window have not run in a real browser yet.
- FaceTime's button names on macOS 26, and reading "connected" and "ended" from its window. If the helper cannot
  read them, the call still works, but the desk shows "ringing" until the caller hangs up.
- Whether a MacinCloud server lets BlackHole install and whether FaceTime sign-in is allowed there.
- Sound through strict office networks (no TURN server is set up yet).
- Apple's limits. Many calls to people who have never been in touch can get an Apple account's FaceTime restricted.
  Start with a low `FACETIME_DAILY_CAP`.

## If something goes wrong

- `node agent.mjs check` lists what is ready and what is missing.
- The desk shows "FaceTime" beside Call links only while the helper has checked in during the last 45 seconds.
- To switch everything off at once: delete `FACETIME_BRIDGE_TOKEN` (and `FACETIME` on Setter Desk), or stop the helper.
