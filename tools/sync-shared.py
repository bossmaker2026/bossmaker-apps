#!/usr/bin/env python3
"""Copy the shared code into each app. Run after editing anything in shared/.
   - shared/team-inbox.js        -> <desk>/team-inbox.js
   - shared/inbox-server.js      -> the TEAM INBOX block at the end of <desk>/_worker.js (replaced, or added once)
   - shared/desk-analytics.js    -> setter-desk/, closing-desk/ and command-center/ (PostHog tracking)"""
import pathlib, re
ROOT = pathlib.Path(__file__).resolve().parent.parent
DESKS = ['setter-desk', 'closing-desk']
client = (ROOT / 'shared/team-inbox.js').read_text()
server = (ROOT / 'shared/inbox-server.js').read_text()
START, END = '// ==== TEAM INBOX server', '// ==== END TEAM INBOX server ===='
for d in DESKS:
    (ROOT / d / 'team-inbox.js').write_text(client)
    w = ROOT / d / '_worker.js'; s = w.read_text()
    if START in s:
        i = s.index(START); j = s.index(END) + len(END)
        s = s[:i] + server.strip() + s[j:]
    else:
        s = s.rstrip() + '\n\n' + server.strip() + '\n'
    w.write_text(s)
    print('synced', d)
analytics = (ROOT / 'shared/desk-analytics.js').read_text()
for d in DESKS + ['command-center']:
    (ROOT / d / 'desk-analytics.js').write_text(analytics)
    print('analytics ->', d)
