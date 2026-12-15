# DialTap: cloud product plan (2026-12-14)

DialTip is renamed **DialTap**. The in-call AI agent is **Vani**. The office PC server is replaced by
Supabase + Vercel. Windows desktop app stays (it is the only way to capture both voices).

## Decisions (agreed 2026-12-14)
| Topic | Decision |
|---|---|
| Hosting | Next.js web portal on **Vercel Pro**; database, auth, files on **Supabase** (free plan, Mumbai region) |
| Code | New **private GitHub repo** `prafuldesai-prop/dialtap`; Vercel deploys from `main` |
| Roles | **Admin**, **Sales rep** (both use the web portal; reps also use the desktop app for calls) |
| Call audio | Desktop app streams **directly to Deepgram** with a short-lived key minted by the portal. Master keys never leave the server. Office PC no longer needed. |
| API keys | Deepgram, Anthropic (and later others) entered by the admin in the portal; stored encrypted (Supabase Vault), never sent to browsers or the desktop app |
| Project knowledge (RAG) | Admin creates a **project pool** (e.g. EduInsight), uploads documents; text is chunked and embedded with **Supabase built-in gte-small** into pgvector. During a call on a lead tied to that project, Vani retrieves the relevant chunks and answers from them. |
| Recordings | Compressed to **Opus** (~10x smaller than WAV) in Supabase Storage. Admin sees a storage usage bar; at **95%** an alert asks to archive. Archive options: **move to Google Drive** (admin connects a Google account once) or **download as ZIP**; archived files are then removed from Supabase. |
| Look | Enterprise SaaS: left sidebar, per-role dashboards, green brand palette, new DialTap logo. No generic AI look. |
| Desktop app download | From the portal after sign-in (installer in Supabase Storage / GitHub Releases); OTA updates keep working, pointed at the portal |

## Limits to know
- Supabase free: 500 MB database, **1 GB file storage** (about 180 hours of Opus recordings), 2 projects, pauses after 7 days without activity (the portal's daily use prevents this).
- gte-small is English-first; Hindi/Hinglish documents retrieve less well. Can switch to Voyage AI later without changing the rest.
- Vercel functions can't hold live audio, hence direct-to-Deepgram. Vani insights run as short Vercel function calls per line batch.

## Phases
1. **Foundation**: repo + rename to DialTap, logo and design system, Supabase schema (users, roles, leads, calls,
   transcripts, insights, follow-ups, projects, documents, chunks, settings, recordings) with row-level security,
   sign-in, sidebar shell, admin-creates-accounts flow. Deploy to Vercel.
2. **Admin console**: users and roles, API keys page, lead import and assignment, team dashboard, follow-up rules.
3. **Rep portal**: rep dashboard (my day, follow-ups, my calls, transcripts), desktop app download page.
4. **Project pools (RAG)**: create project, upload PDF/DOCX/TXT, chunk + embed, link leads to a project, test-question box.
5. **Desktop app on cloud**: DialTap rename + Vani, sign in against Supabase, Deepgram direct streaming with
   short-lived keys, transcripts and Vani insights saved to Supabase, recordings uploaded as Opus, OTA from the portal.
6. **Storage management**: usage bar, 95% alert, Google Drive move, ZIP download.
7. **Cut-over**: reps install the cloud build, office PC server switched off.

## Phase 5 status (2026-12-14)
- Desktop app 0.3.0 signs in with the portal account and talks only to the portal (`/api/desktop/*`); no office server.
- Call audio goes from the Rust core straight to Deepgram with a 1-hour key from the portal (refreshed every 30 min).
- Lines, voice measures and Vani reads are built in the app; transcript, Vani insights and the recording are saved with the call.
- Recording: one stereo Opus file (left rep, right customer), about 32 kbps, uploaded to the private `recordings` bucket. WAVs stay on the laptop.
- Updates come from signed releases on the portal's Download page. The office build keeps updating from the office server until cut-over.
- Not yet tested on a real call: needs the Deepgram and Anthropic keys added in Settings, API keys.
- The Deepgram key must have the Member role (Default keys can't make the short-lived call keys). Settings, API keys now checks this.

## Phase 6 status (2026-12-14)
- Settings, Storage (admins): used vs quota (1 GB, set in `app_settings.storage`), split by recordings, documents and installers, with hours of calls left.
- Alert: at 95% (`alert_percent`) every admin page shows a red banner linking to Storage; from 80% the Storage page shows an amber note.
- Archive by month:
  - Download ZIP: built in the browser from signed links, file names like `2026-11-12 1030 Lead - Rep (call 11).ogg`. After download the admin confirms, then the recordings are removed from DialTap.
  - Move to Google Drive: each file goes to "DialTap recordings/YYYY-MM" in the connected account and is removed from DialTap only after the copy is checked. Call pages link to the Drive file (admins) or say it was archived.
- Transcripts and Vani notes always stay in DialTap.
- Google Drive needs a Google Cloud OAuth client (Web application, Drive API on, scope `drive.file`). The Storage page lists the steps and the redirect URI.
- Tested: usage bar, ZIP (CRC checked, file plays), remove after ZIP, call page note, 95% banner. Not yet tested: Drive (needs the OAuth client).

## Phase 7 status (2026-12-15)
- Office data checked: 0 leads, 0 calls, 0 follow-ups; only 3 rep logins and one test call. Nothing to move.
- Portal accounts exist for Surya Yadav, Ronak Singh and Vishva Patel (Surya and Vishva still on their one-time password).
- Vani 0.4.2: the installer now removes the office DialTip app as well as DialTap, keeping the shared app data.
  Tested on the office PC (DialTip 0.2.4 + DialTap 0.3.0 → only Vani 0.4.2 left).
- 0.4.2 is published on the portal and on the office update feed (`services/api/data/updates`). Office DialTip apps
  update to Vani at their next start, or show "Restart to update" within 30 minutes; reps then sign in with their portal email.
- Roll back the office feed: restore `release-0.2.4.json.bak` as `release.json` (only stops further updates;
  a laptop already on Vani needs DialTip reinstalled by hand).
- 2026-12-15: office server switched off on Praful's instruction. The "DialTip server" task is disabled and the
  API (8000) and dashboard (3000) are stopped. At that time the portal showed no Vani sign-in yet for any rep and the
  office log showed no rep download of Vani, so a rep still on DialTip has no server: install Vani from the portal's
  Download page. To bring the office server back: `Enable-ScheduledTask -TaskName "DialTip server"`, then
  `Start-ScheduledTask -TaskName "DialTip server"`.
- Still to do: rename the repo folder (allowed now that the office server is off).

## Needed from Praful (accounts; Claude can't create them)
1. A Supabase project (Mumbai region): project URL, anon key, service-role key placed in `apps/web/.env.local` (typed by you).
2. Vercel: import the GitHub repo once in the Vercel dashboard (or install the Vercel CLI and sign in here).
3. Later (phase 6): a Google Cloud OAuth client for Drive.
