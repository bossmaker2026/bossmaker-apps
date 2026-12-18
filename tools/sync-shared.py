#!/usr/bin/env python3
"""Copy the shared code into each app. Run after editing anything in shared/.
   - shared/team-inbox.js        -> <desk>/team-inbox.js
   - shared/inbox-server.js      -> the TEAM INBOX block at the end of <desk>/_worker.js (replaced, or added once)
   - shared/desk-analytics.js    -> setter-desk/, closing-desk/ and command-center/ (PostHog tracking)
   - shared/facetime.js          -> <desk>/facetime.js (FaceTime Call button)
   - shared/facetime-server.js   -> the FACETIME block in <desk>/_worker.js (replaced; put in by hand the first time,
                                    before the TEAM INBOX block, so only desks that already have it are touched)
   python3 tools/sync-shared.py facetime   copies only the two FaceTime files."""
import pathlib, re, sys
ONLY_FT = 'facetime' in sys.argv[1:]  # python3 tools/sync-shared.py facetime  = copy only the FaceTime files
ROOT = pathlib.Path(__file__).resolve().parent.parent
DESKS = ['setter-desk', 'closing-desk']
client = (ROOT / 'shared/team-inbox.js').read_text()
server = (ROOT / 'shared/inbox-server.js').read_text()
START, END = '// ==== TEAM INBOX server', '// ==== END TEAM INBOX server ===='
for d in ([] if ONLY_FT else DESKS):
    (ROOT / d / 'team-inbox.js').write_text(client)
    w = ROOT / d / '_worker.js'; s = w.read_text()
    if START in s:
        i = s.index(START); j = s.index(END) + len(END)
        s = s[:i] + server.strip() + s[j:]
    else:
        s = s.rstrip() + '\n\n' + server.strip() + '\n'
    w.write_text(s)
    print('synced', d)
ft_client = (ROOT / 'shared/facetime.js').read_text()
ft_server = (ROOT / 'shared/facetime-server.js').read_text()
FT_START, FT_END = '// ==== FACETIME server', '// ==== END FACETIME server ===='
for d in DESKS:
    w = ROOT / d / '_worker.js'; s = w.read_text()
    if FT_START in s:
        i = s.index(FT_START); j = s.index(FT_END) + len(FT_END)
        w.write_text(s[:i] + ft_server.strip() + s[j:])
        (ROOT / d / 'facetime.js').write_text(ft_client)
        print('facetime ->', d)
analytics = (ROOT / 'shared/desk-analytics.js').read_text()
for d in ([] if ONLY_FT else DESKS + ['command-center']):
    (ROOT / d / 'desk-analytics.js').write_text(analytics)
    print('analytics ->', d)
