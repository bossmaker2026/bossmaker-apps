# Closing Desk Listener (Chrome add-on) 1.1.0

One click on the Google Meet tab sends the call's audio to Closing Desk (6.0.0 or later; 5.8.0 or later without the auto-open). No screen or tab sharing,
so presenting slides in Meet is untouched. Free: it uses Chrome's own tab capture.

Install once: chrome://extensions, turn on Developer mode, Load unpacked, pick this folder (or the unzipped copy).
Then reload any open Closing Desk tab once. Pin it (puzzle piece, then the pin) so the button is always visible.

On a call: go to the Meet tab and click the add-on (or Alt+Shift+L). 1.1.0: you do not need Closing Desk open first.
It opens Closing Desk next to Meet if needed, and the desk opens the call that matches the Meet room.
The badge shows ON. Click again, or Stop on the desk, to stop. Wear headphones: the prospect plays through the desk tab.

Works on closingdesk.thebossmaker.com and bm-closing-desk.pages.dev. Every change bumps "version" in manifest.json.
