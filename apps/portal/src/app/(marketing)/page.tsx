import Link from "next/link";
import {
  ArrowRight, Books, CalendarCheck, ChartBar, ChatCircleText, ClockCountdown, CloudArrowDown,
  DeviceMobile, DownloadSimple, Key, Lightbulb, LockKey, NotePencil, ShieldCheck, Sparkle, TrendUp, UsersThree, WhatsappLogo,
} from "@phosphor-icons/react/dist/ssr";
import { DEMO_URL } from "./site";

export const metadata = {
  title: { absolute: "DialTap: hear both sides of every sales call" },
  description: "DialTap records the rep and the customer on every call. Vani, the live assistant, suggests the next line while the call is still on.",
  openGraph: {
    title: "DialTap: hear both sides of every sales call",
    description: "Vani by DialTap suggests the next line while the call is live. Managers see every rep's day in one place.",
    images: ["/landing/portal-call.png"],
  },
};

/** A product screenshot that swaps to its dark capture when the visitor uses dark mode. */
function Shot({ name, alt, w, h, className, lazy = true }: { name: string; alt: string; w: number; h: number; className?: string; lazy?: boolean }) {
  return (
    <picture className={`lp-shot ${className ?? ""}`}>
      <source srcSet={`/landing/${name}-dark.png`} media="(prefers-color-scheme: dark)" />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={`/landing/${name}.png`} alt={alt} width={w} height={h} loading={lazy ? "lazy" : "eager"} />
    </picture>
  );
}

export default function Landing() {
  return (
    <>
      {/* Hero: one message, two actions, the product itself as the visual. */}
      <section className="lp-hero">
        <div className="lp-wrap">
          <div className="lp-hero-copy lp-rise">
            <h1>Hear both sides of every sales call.</h1>
            <p>DialTap records the rep and the customer. Vani suggests the next line while the call is still on.</p>
            <div className="lp-cta-row">
              <a href={DEMO_URL} className="lp-btn lp-btn-primary lp-btn-lg" target="_blank" rel="noopener">Book a demo <ArrowRight size={16} weight="bold" /></a>
              <Link href="/login" className="lp-btn lp-btn-ghost lp-btn-lg">Sign in</Link>
            </div>
          </div>
        </div>
        <div className="lp-wrap lp-hero-visual lp-rise lp-rise-2">
          <picture className="lp-shot lp-shot-hero">
            <source srcSet="/landing/vani-live-dark.png" media="(prefers-color-scheme: dark)" />
            <img fetchPriority="high" src="/landing/vani-live-light.png" alt="Vani during a live call: the transcript on the left with mood tags on the customer's lines, and the next line, buying signals and objections on the right" width={1280} height={800} />
          </picture>
        </div>
      </section>

      {/* What it captures: plain list, honest scope. */}
      <section className="lp-sources" aria-labelledby="sources-title">
        <div className="lp-wrap lp-sources-row">
          <h2 id="sources-title">Works with the calls your reps already take</h2>
          <ul>
            <li><DeviceMobile size={20} /> SIM calls through Phone Link</li>
            <li><WhatsappLogo size={20} /> WhatsApp Desktop calls</li>
            <li><NotePencil size={20} /> Calls logged by hand</li>
          </ul>
        </div>
      </section>

      {/* Vani: split, text left, product right. */}
      <section id="vani" className="lp-section">
        <div className="lp-wrap lp-split">
          <div className="lp-split-copy">
            <h2 className="lp-h2">Vani reads the call while you talk.</h2>
            <p className="lp-lead">Every customer line is tagged with mood and intent. The rep sees what to say next without looking away from the conversation.</p>
            <ul className="lp-points">
              <li><Lightbulb size={20} weight="duotone" /><span><b>The next line, ready.</b> A short suggestion that changes as the customer talks.</span></li>
              <li><TrendUp size={20} weight="duotone" /><span><b>Buying signals and objections.</b> Picked out as they happen, not after the call.</span></li>
              <li><Books size={20} weight="duotone" /><span><b>Answers from your own documents.</b> Upload brochures, price lists and FAQs per project.</span></li>
            </ul>
          </div>
          <picture className="lp-shot lp-shot-side">
            <img src="/landing/vani-detected.png" alt="Vani when a WhatsApp call is detected, asking the rep to pick the lead before starting" width={1280} height={800} loading="lazy" />
          </picture>
        </div>
      </section>

      {/* After the call: bento with one large, two small, one tinted. */}
      <section className="lp-section lp-section-tint">
        <div className="lp-wrap">
          <h2 className="lp-h2 lp-h2-narrow">When the call ends, the notes are already written.</h2>
          <div className="lp-bento">
            <article className="lp-cell lp-cell-wide">
              <div className="lp-cell-copy">
                <ChatCircleText size={22} weight="duotone" />
                <h3>Transcript, summary and next step</h3>
                <p>Both voices, separated and timed. Vani drafts the summary and the next step, and the rep saves it in one click.</p>
              </div>
              <div className="lp-cell-crop" aria-hidden>
                <picture>
                  <source srcSet="/landing/portal-call-dark.png" media="(prefers-color-scheme: dark)" />
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src="/landing/portal-call.png" alt="" width={1440} height={900} loading="lazy" />
                </picture>
              </div>
            </article>
            <article className="lp-cell">
              <CalendarCheck size={22} weight="duotone" />
              <h3>Follow-ups set for you</h3>
              <p>Your team&apos;s rules decide when to call back. Anything overdue turns red on the rep&apos;s list and the manager&apos;s dashboard.</p>
            </article>
            <article className="lp-cell lp-cell-green">
              <Sparkle size={22} weight="fill" />
              <h3>Coaching after every call</h3>
              <p>One specific tip per call, such as asking who approves the budget before booking the demo.</p>
            </article>
          </div>
        </div>
      </section>

      {/* Managers: split, product left, text right. */}
      <section id="managers" className="lp-section">
        <div className="lp-wrap lp-split lp-split-flip">
          <Shot name="portal-dashboard" alt="The DialTap dashboard: calls today, connect rate, overdue follow-ups, a 14-day calls chart and each rep's numbers" w={1440} h={900} className="lp-shot-side" />
          <div className="lp-split-copy">
            <h2 className="lp-h2">The whole team&apos;s day on one screen.</h2>
            <p className="lp-lead">Managers open the web portal. Reps stay in the Windows app and only take calls.</p>
            <ul className="lp-points">
              <li><ChartBar size={20} weight="duotone" /><span><b>Calls and connect rate per rep.</b> Today against yesterday, and the last 14 days.</span></li>
              <li><ClockCountdown size={20} weight="duotone" /><span><b>Overdue follow-ups.</b> Counted on the dashboard and flagged in the sidebar.</span></li>
              <li><UsersThree size={20} weight="duotone" /><span><b>Leads you can hand out.</b> Import a spreadsheet, assign owners, search by name or phone.</span></li>
            </ul>
          </div>
        </div>
      </section>

      {/* Setup: horizontal sequence, verbs as labels. */}
      <section id="setup" className="lp-section lp-section-tint">
        <div className="lp-wrap">
          <h2 className="lp-h2 lp-h2-narrow">Set up once, then just take calls.</h2>
          <ol className="lp-steps">
            <li>
              <span className="lp-step-icon"><UsersThree size={20} /></span>
              <h3>Add your team</h3>
              <p>The admin creates accounts for reps and imports leads from Excel or CSV.</p>
            </li>
            <li>
              <span className="lp-step-icon"><DownloadSimple size={20} /></span>
              <h3>Install Vani</h3>
              <p>Each rep installs the Windows 11 app and signs in. Updates install themselves.</p>
            </li>
            <li>
              <span className="lp-step-icon"><DeviceMobile size={20} /></span>
              <h3>Connect the phone</h3>
              <p>Pair the phone with Phone Link, or use WhatsApp Desktop. Vani notices the call and starts.</p>
            </li>
          </ol>
        </div>
      </section>

      {/* Security: two-column checklist on a single tinted panel. */}
      <section id="security" className="lp-section">
        <div className="lp-wrap lp-security">
          <div>
            <h2 className="lp-h2">Recorded calls need careful handling.</h2>
            <p className="lp-lead">Your workspace, your keys, and a clear line between what admins and reps can see.</p>
          </div>
          <ul className="lp-checks">
            <li><LockKey size={20} weight="duotone" /><span><b>Reps see only their own work.</b> Leads, calls and recordings are limited by role in the database itself.</span></li>
            <li><Key size={20} weight="duotone" /><span><b>Your own AI keys.</b> Transcription and Vani run on Deepgram and Anthropic keys that you add and can replace.</span></li>
            <li><CloudArrowDown size={20} weight="duotone" /><span><b>Archive when you choose.</b> Move old recordings to a ZIP download or your Google Drive.</span></li>
            <li><ShieldCheck size={20} weight="duotone" /><span><b>Signed updates.</b> The Windows app checks the signature on every update before it installs.</span></li>
          </ul>
        </div>
      </section>

      {/* Closing call to action. */}
      <section className="lp-final">
        <div className="lp-wrap"><div className="lp-final-inner">
          <div>
            <h2>See DialTap on your own calls.</h2>
            <p>Talk to the Propelius team about a trial with your own reps.</p>
          </div>
          <div className="lp-cta-row">
            <a href={DEMO_URL} className="lp-btn lp-btn-onbrand lp-btn-lg" target="_blank" rel="noopener">Book a demo <ArrowRight size={16} weight="bold" /></a>
          </div>
        </div></div>
      </section>
    </>
  );
}

