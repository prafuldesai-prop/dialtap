# Sales team layer: status 2026-12-09

Goal: track the 3 reps' cold calling. Leads come from the admin. Every call is logged, recorded with DialTip or by hand.
Follow-ups are never lost. The admin sees who works best and how each customer is responding. Runs on the office PC, office network only.

## What was built
| Part | What |
|---|---|
| API (`services/api`) | Accounts (admin creates reps; PBKDF2 passwords, bearer tokens). Leads with CSV/XLSX import (column guess, duplicate check on the last 10 digits of the phone, round-robin assign). Calls (recorded or manual, outcome, interest, summary, next step, reason when DialTip was not used). Follow-ups with automatic rules (see `crm.py` header). Heartbeats (minutes with DialTip open). Per-rep stats and team dashboard. AI wrap-up draft from the transcript, and AI read of a manual note. Server-side stereo recording of every call. Reps only see their own leads, calls and live runs. |
| Desktop app | Sign-in (server address + username/password). **My day** (overdue → today → chances with no next step → new → coming up). Lead card (dial through Phone Link via `tel:`, quick no-answer/busy/switched-off, history, follow-ups with reschedule-with-reason, flag). **Call detection** → "Call detected: Start Jarvis?" with the lead pre-picked → the existing live Jarvis view → auto-stop 5 s after the call ends → **wrap-up filled in by AI**. Manual log with "Tidy my note". Windows notifications for follow-ups due and calls detected. Heartbeat. |
| Call detector (`src-tauri/src/callwatch.rs`) | Polls once a second. Phone call = a process other than DialTip has an active audio session on the phone's Bluetooth hands-free endpoint. App call = WhatsApp / Zoom / Teams / browser / Phone Link has an active session on a mic. Debounced: starts after 2 s, ends after 5 s quiet. `dialtip-cli watch` prints what it sees. |
| Dashboard (`apps/web`) | Today (per-rep cards, leaderboard, hot calls, overdue, pipeline, sources), Leads (filter, assign, import with mapping, add), Lead detail, Calls, Call detail (audio, transcript with emotions, Jarvis read, AI read, coaching note), Follow-ups, Team (create reps, reset passwords, switch off), Live. |

## Verified (test server, mock transcription and mock Jarvis)
| Check | Result |
|---|---|
| API smoke test: setup admin, create reps, import CSV (duplicate skipped), rep sign-in, access control (rep cannot open another rep's lead: 403), no-answer → retry follow-up, interested → automatic follow-up next working day 11:00, recorded run over the WebSocket with token → server WAV, draft, log | ✅ |
| Desktop UI (browser preview): sign in, My day, lead card, manual log + AI note read → follow-up set, overdue cleared | ✅ |
| Recorded call (fake desktop streaming as the rep): live Jarvis view follows, wrap-up opens with the AI draft and the lead pre-filled, save → "Recorded" in history, recorded share 33% | ✅ |
| Dashboard: admin sign-in, Today shows the rep online with correct counts, Calls list, call detail plays the 10 s stereo recording | ✅ |
| Rust: builds; `dialtip-cli watch` runs and reports "no call" with no call on | ✅ |
| Type-checks (desktop, web) and `next build` | ✅ |

## Not verified yet (needs a real phone call on a rep laptop)
- **Call detection on a real Phone Link / WhatsApp call.** The signals follow from the earlier capture tests, but the detector has not seen a real call yet. Test: start a call, run `dialtip-cli watch`, check it prints `CALL source=phone ...`.
- Auto-stop when the call ends, inside the real app.
- The full desktop app window (Tauri) with notifications. The UI was tested in the browser preview, the Rust core separately.
- Real Claude wrap-up on a real transcript (the code path is the same as Jarvis's; tested only with the mock).

## Known limits
- Calls taken on the phone without the laptop are only known if the rep logs them; the **Recorded %** per rep is the honesty signal.
- Caller ID is not read from the phone; the rep picks the lead (pre-filled when they dialled from DialTip).
- Phone calls are captured only with no Bluetooth headset connected to the laptop (wired/USB headset), as found earlier.
- The office PC must stay on; back up `services/api/data/`.
