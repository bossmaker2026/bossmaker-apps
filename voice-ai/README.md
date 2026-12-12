# Voice AI: speed-to-lead caller (Retell)

Agent: "Sean - Speed to Lead (test)" in the Boss Maker Retell workspace (agent_c5672de0ea141108af85572187). Not published, no phone number yet.

Settings (Dec 12, 2026), chosen for low delay and a natural sound:
- Model: Tell 1 (top of Retell's leaderboard), fast fallback model steps in after 1.5 s, Colloquial rewrite on.
- Agent Handbook: Conversational Tone and Natural Filler Words on.
- Voice: "Mathieu - Relaxed and Smooth" (ElevenLabs community voice, light French accent, cleaner recording). Tried before: "Mathieu - Warm French Canadian Narrator" (liked the accent, but it sounded like a roomy, low-quality recording), Expressive mode on, speed 1.0. Dynamic speed is off (it adds about 50 ms).
- Response wait 0 ms. Interruption sensitivity 0.9 (stops as soon as the caller talks).
- AI speaks first (outbound). Background sound none and speech normalization off for now (each adds about 75 ms).
- Test variables: first_name, reason.

Prompt: retell-speed-to-lead-prompt.md (Errol's relaxed voice; says it's an AI up front; never quotes prices).
