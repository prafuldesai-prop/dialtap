// The questions a rep answers about a call that DialTap did not record. Stored in calls.answers,
// shown on the call page, and read by Vani to write its read of the call.

export const CHANNELS: Record<string, string> = {
  sim: "Phone call",
  whatsapp: "WhatsApp call",
  video: "Video meeting",
  in_person: "In person",
  other: "Other",
};

export const DECISION_MAKER: Record<string, string> = { yes: "Yes", no: "No", unsure: "Not sure" };

export const OBJECTIONS: Record<string, string> = {
  price: "Price",
  timing: "Timing",
  competitor: "Already uses another product",
  approval: "Needs approval",
  wrong_person: "Not the right person",
  no_need: "No clear need",
  trust: "Wants proof or references",
};

export const SIGNALS: Record<string, string> = {
  asked_price: "Asked about price",
  asked_demo: "Asked for a demo",
  asked_timeline: "Asked how soon it can start",
  shared_budget: "Shared their budget",
  involved_others: "Brought in a colleague",
  asked_details: "Asked detailed questions",
  agreed_next: "Agreed to a next step",
};

export const TIMELINES: Record<string, string> = {
  this_week: "This week",
  this_month: "This month",
  this_quarter: "This quarter",
  later: "Later",
  unknown: "Not known",
};

export const MOODS: Record<string, string> = {
  positive: "Positive",
  neutral: "Neutral",
  hesitant: "Hesitant",
  negative: "Negative",
};

export interface CallAnswers {
  channel: string;
  spoke_to?: string | null;
  role?: string | null;
  decision_maker?: string | null;
  need?: string | null;
  objections?: string[];
  objection_other?: string | null;
  signals?: string[];
  signal_other?: string | null;
  competitors?: string | null;
  budget?: string | null;
  timeline?: string | null;
  mood?: string | null;
  promised?: string | null;
}

/** The answers as label/value pairs, for the call page and for Vani's prompt. */
export function answerRows(a: CallAnswers): [string, string][] {
  const list = (keys: string[] | undefined, map: Record<string, string>, other?: string | null) =>
    [...(keys ?? []).map((k) => map[k] ?? k), ...(other ? [other] : [])].join(", ");
  const rows: [string, string | null | undefined][] = [
    ["How", CHANNELS[a.channel] ?? a.channel],
    ["Spoke to", [a.spoke_to, a.role].filter(Boolean).join(", ")],
    ["Decision maker", a.decision_maker ? DECISION_MAKER[a.decision_maker] : null],
    ["Main need or pain", a.need],
    ["Objections", list(a.objections, OBJECTIONS, a.objection_other)],
    ["Buying signals", list(a.signals, SIGNALS, a.signal_other)],
    ["Other products mentioned", a.competitors],
    ["Budget", a.budget],
    ["Decision timeline", a.timeline ? TIMELINES[a.timeline] : null],
    ["Customer mood", a.mood ? MOODS[a.mood] : null],
    ["What the rep promised", a.promised],
  ];
  return rows.filter((r): r is [string, string] => !!r[1]);
}
