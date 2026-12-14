# DialTip for the sales team: how it works and how to run it

DialTip runs on **one office PC** (the server). Reps use the **DialTip desktop app** on their laptops.
The admin uses the **dashboard** in a browser. Everything stays on the office network.

```
Rep laptops (DialTip app) ──audio + call logs──▶  Office PC: API :8000 + dashboard :3000  ◀── Admin (browser)
                                                   SQLite database + call recordings
```

## One-time setup on the office PC
1. Do the one-time setup in `README.md` (Python env, `npm install`, `.env` with the keys).
2. Run `scripts\open-firewall.ps1` **as administrator** (opens ports 8000 and 3000 on the Private network).
3. Run `scripts\start-office.ps1`. It prints the dashboard address (`http://<this-pc-ip>:3000`) and the server address the reps type.
   To start it by itself whenever you sign in to this PC, run `scripts\install-autostart.ps1` once (already done on the
   current office PC). Windows must be signed in: after a restart, sign in and DialTip starts about 30 seconds later.
4. Open the dashboard. The first visit asks you to **create the admin account**.
5. **Team** page: create one account per rep (name, username, password). Tell each rep their username and password.
6. **Leads** page: **Import** your Excel/CSV. Check the column mapping, set the source, and split the leads evenly between reps (or give them to one rep).

The office PC's address may change from day to day. That's fine: if the rep app can't reach the server, it looks for it by the PC's name and then searches the office network, and reconnects by itself. Reps can also click **Server** in the top bar to search or type a new address.

## On each rep's laptop
Full one-time checklist for phone calls: [rep-laptop-setup.md](rep-laptop-setup.md). DialTip's **Ready for calls** card on My day checks it.

1. On the laptop, open **http://<office-pc-address>:8000/download** in the browser and run the installer it downloads
   (installs for that Windows user, no admin needed). If Smart App Control blocks it, see the note below.
2. Pair the rep's phone with the laptop over Bluetooth and set up **Phone Link** with calls allowed.
3. Use a **wired or USB headset** (Bluetooth earbuds on the laptop break phone-call capture; see `docs/results/phone-calls-and-jarvis.md`).
4. Open DialTip and sign in: username, password, and the server address (the office PC's IP).
5. Check detection once: start a test call through Phone Link; DialTip should pop up **Call detected**.
   If it doesn't, run `dialtip-cli watch` (in `src-tauri\target\release\`) during a call and send the output to the developer.

## A rep's day
1. **My day** shows, in order: overdue follow-ups (red), follow-ups due today, chances with no next step, new leads, coming up.
2. Pick a lead → lead card: number, past calls and summaries, open follow-up.
3. **Call with Phone Link** dials the number through Phone Link.
4. When the call connects, DialTip **detects it** and asks **Start Jarvis?** with the lead already picked. One click starts the recording, live transcript and Jarvis.
   - Not a sales call → "Not a sales call" (nothing is recorded).
   - Already talking and the prompt was missed → **Start Jarvis now** on the lead card.
5. When the call ends, DialTip notices, counts down 5 s and stops (the rep can keep listening).
6. **Wrap-up**: the AI fills in the outcome, interest, summary, next step and a follow-up date. The rep checks it and saves. Nothing is saved without the rep confirming.
7. Didn't connect → one click: **No answer / Busy / Switched off**. DialTip retries in about 3 hours, up to 3 tries.
8. Call taken **without DialTip** (away from desk, customer called the mobile, WhatsApp on the phone) → **Log call without DialTip**: outcome, why no DialTip, a short note. **Tidy my note** lets the AI clean it up and suggest a follow-up.

## Follow-up rules
- Logging any call on a lead closes its open follow-ups.
- The follow-up date in the wrap-up creates the next one.
- No date picked, but the call was **flagged**, or the rep or the AI judged it **hot/warm**, or the outcome is interested / call back / meeting → DialTip sets one for the **next working day 11:00** by itself.
- Won / not interested / wrong number / do not call close the lead and cancel its follow-ups.
- Reminders: a Windows notification about 10 minutes before a follow-up is due (DialTip must be running), plus the My day list.
- Moving a follow-up needs a reason, so the admin can see why it slipped.

## What the admin sees
- **Today** (or 7 / 30 days): per rep: online now, first/last seen, minutes with DialTip open, calls, connected,
  DialTip vs manual, **Recorded %** (red under 50%: calls taken without DialTip), talk time, interested /
  meetings / won, follow-ups done / due / overdue, average customer sentiment, rep talk share. Leaderboard, hot calls,
  overdue follow-ups, pipeline, lead sources.
- **Leads**: filter, assign / reassign, import, edit. Lead page: every call, follow-ups, sentiment across calls.
- **Calls**: every call; recorded ones have the audio, the transcript with emotions, Jarvis's read, and a coaching note.
- **Follow-ups**: overdue / today / upcoming / done for the whole team.

## Data and privacy
- Database: `services\api\data\dialtip.db`. Recordings: `services\api\data\recordings\`. **Back up the `data` folder nightly.**
- Reps see only their own leads and calls; the admin sees everything.
- Tell customers the call is recorded.

## Updating the rep app
The app updates itself from the office PC. To publish a new version, on the office PC:

```powershell
powershell -ExecutionPolicy Bypass -File scripts
elease.ps1 -Notes "what changed"
```

- Apps install it by themselves when they start, or show **Restart to update** within 30 minutes. Never during a call.
- Updates are signed. The key is in `%USERPROFILE%\.dialtip\` on the office PC: **back that folder up**. Without it, installed
  apps can't be updated any more (reps would have to reinstall by hand once).
- Server-side changes (transcripts, Jarvis, follow-up rules, dashboard) need no app update: just restart the server.

Smart App Control: Windows 11 blocks unsigned apps with no "run anyway" button. Turn it off on rep laptops
(Windows Security > App & browser control > Smart App Control > Off), or sign the app with a code-signing certificate.
