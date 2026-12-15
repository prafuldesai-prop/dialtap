import { COMPANY, DEMO_URL } from "../site";

export const metadata = { title: "Privacy policy", description: "How DialTap handles account details, leads, call recordings and transcripts." };

export default function Privacy() {
  return (
    <section className="lp-legal">
      <div className="lp-wrap">
        <article>
          <h1>Privacy policy</h1>
          <p className="lp-updated">Last updated 14 December 2026</p>

          <p>DialTap is a calling workspace for sales teams, made by {COMPANY}. This page explains what DialTap stores, why, and who it is shared with. A company that uses DialTap (&quot;the customer&quot;) decides whose calls are recorded and which leads are added; DialTap processes that data on the customer&apos;s behalf.</p>

          <h2>What we store</h2>
          <ul>
            <li><b>Account details:</b> the name, work email and role of each person the customer&apos;s admin adds.</li>
            <li><b>Leads:</b> names, phone numbers, companies and notes that the customer imports or types in.</li>
            <li><b>Calls:</b> audio recordings of both sides of a call, transcripts, summaries, next steps, follow-ups and the assistant&apos;s notes.</li>
            <li><b>Project documents:</b> files the customer uploads so the assistant can answer product questions.</li>
            <li><b>App diagnostics:</b> the Windows app version and whether it is online, so admins can see that reps are ready for calls.</li>
          </ul>

          <h2>Why we use it</h2>
          <p>Only to run DialTap for the customer: to show live suggestions during calls, keep call history and follow-ups, and give managers a view of their team. We do not sell personal data or use it for advertising.</p>

          <h2>Who processes it</h2>
          <ul>
            <li><b>Supabase</b> stores the database, recordings and documents.</li>
            <li><b>Vercel</b> hosts the web portal.</li>
            <li><b>Deepgram</b> turns call audio into text, using a key the customer provides.</li>
            <li><b>Anthropic</b> runs the assistant, Vani, using a key the customer provides.</li>
            <li><b>Google Drive</b>, only if the customer&apos;s admin connects it to archive recordings.</li>
          </ul>

          <h2>Recording calls</h2>
          <p>The customer is responsible for telling the people on a call that it is recorded and for having a lawful basis to record it under the laws that apply to them, including India&apos;s Digital Personal Data Protection Act, 2023.</p>

          <h2>How long we keep it</h2>
          <p>Data stays until the customer deletes it, archives it, or closes the workspace. Admins can download recordings as a ZIP or move them to Google Drive and remove them from DialTap at any time.</p>

          <h2>Your rights</h2>
          <p>If your data is in a customer&apos;s workspace, contact that company first; they control it. You can also reach {COMPANY} through our <a href={DEMO_URL} target="_blank" rel="noopener">contact page</a> to ask about, correct or delete your data.</p>
        </article>
      </div>
    </section>
  );
}
