import React from 'react';
import { Download, Printer, X } from 'lucide-react';

interface BetaValidationKitModalProps {
  open: boolean;
  onClose: () => void;
}

const PILOT_COHORT = [
  {
    slot: '#1',
    niche: "Women's Clothing / Boutique",
    volume: '30–50 orders/day',
  },
  {
    slot: '#2',
    niche: 'Sneakers / Streetwear',
    volume: '20–40 orders/day · high RTO',
  },
  {
    slot: '#3',
    niche: 'Cosmetics / Skincare',
    volume: '25+ orders/day · heavy DMs',
  },
  {
    slot: '#4',
    niche: 'Gadgets / Electronics',
    volume: '15+ orders/day · warranty Qs',
  },
  {
    slot: '#5',
    niche: 'Home Decor / Gift Shop',
    volume: '10–20 orders/day · outside-valley',
  },
];

const ONBOARDING_TASKS = [
  {
    task: 'Sign in with Google + finish 3-step Setup Wizard',
    target: '≤ 3 min',
  },
  {
    task: 'Add 5 products with stock count & variants (size/color)',
    target: '≤ 4 min',
  },
  {
    task: 'Enable courier(s), set Inside/Outside Valley fees + PAN/VAT',
    target: '≤ 2 min',
  },
  {
    task: 'Pick Nepal Niche Comment Auto-Reply preset & run live test',
    target: '≤ 2 min',
  },
  {
    task: 'Reply in Inbox, create COD order, & print 1 Packing Slip',
    target: '≤ 4 min',
  },
];

const SCORECARD_METRICS = [
  {
    metric: 'Time to 1st real order logged',
    target: '< 20 mins',
    trigger: '> 45 mins or needs founder help',
  },
  {
    metric: 'Daily active usage (14 days)',
    target: '≥ 10 of 14 days',
    trigger: 'Owner reverts to notebook / Excel',
  },
  {
    metric: 'AI reply acceptance rate',
    target: '≥ 60% sent/edited',
    trigger: 'Wrong prices or robotic tone',
  },
  {
    metric: 'Comment auto-reply adoption',
    target: '≥ 3 of 5 shops ON',
    trigger: 'Too risky / spam complaints',
  },
  {
    metric: 'COD order creation & slips',
    target: '≥ 15 orders + slips',
    trigger: 'Courier mismatch / slow entry',
  },
  {
    metric: 'RTO / Cancel reason logged',
    target: '≥ 80% tagged',
    trigger: 'Owner skips reason chips',
  },
  {
    metric: 'Willingness to pay Day 14',
    target: '≥ 3/5 pay NPR 1,499',
    trigger: '0–1 willing to pay (value gap)',
  },
];

const INTERVIEW_PARTS = [
  {
    part: 'Part A · Current Pain & Workflow (Minutes 0–7)',
    subtitle: 'No pitching yet — ask about yesterday’s real orders',
    questions: [
      {
        num: 'Q1',
        prompt:
          'Walk me through the last 5 orders you received yesterday — where did they come from (IG, FB, WhatsApp, TikTok) and where did you write them down?',
        cue: 'Look for: WhatsApp/Messenger copy-paste fatigue, lost addresses, Google Sheet or paper register pain.',
        lines: 2,
      },
      {
        num: 'Q2',
        prompt:
          'Last month, how many COD parcels came back undelivered (RTO), and what did that cost you in delivery fees + stuck inventory?',
        cue: 'Quantify real rupee loss to compare directly against NPR 1,499/mo.',
        lines: 2,
      },
      {
        num: 'Q3',
        prompt:
          'What is the #1 message or comment you hate answering 50 times a day? (Price, size, inside/outside valley delivery?)',
        cue: 'Validates Comment Auto-Reply & Inbox Quick Replies value.',
        lines: 1,
      },
    ],
  },
  {
    part: 'Part B · Product Feedback on SocialDesk AI (Minutes 7–15)',
    subtitle: 'Run after 15-min onboarding or Day 7 check-in',
    questions: [
      {
        num: 'Q4',
        prompt:
          'When you tested the AI reply draft / Comment Auto-Reply, did it sound like how you talk to Nepali customers (Romanized Nepali / English)? What felt off?',
        cue: 'Check tone, currency formatting (Rs / NPR), and variant/stock accuracy.',
        lines: 1,
      },
      {
        num: 'Q5',
        prompt:
          'Look at the Orders screen & printable Packing Slip — is anything missing that your Pathao / NCM / Upaya rider or accountant needs?',
        cue: 'Probe: COD collect amount box, PAN/VAT #, bulk print, dispatcher phone.',
        lines: 1,
      },
      {
        num: 'Q6',
        prompt:
          'What is the ONE thing you still had to open another app, Excel, or WhatsApp for today?',
        cue: 'Uncovers hidden workflow gaps (TikTok leads, Viber, Khalti reconciliation, stock edits).',
        lines: 1,
      },
      {
        num: 'Q7',
        prompt:
          'Did the COD Risk Badge (Repeat Buyer vs High RTO Risk) show up on real buyers? Would you call before dispatching a flagged buyer?',
        cue: 'Tests trust-score usefulness before shipping.',
        lines: 1,
      },
      {
        num: 'Q8',
        prompt:
          'If you had to train your sales staff on this tomorrow, which button or screen would confuse them?',
        cue: 'Pinpoints UI friction for multi-rep shops.',
        lines: 1,
      },
    ],
  },
  {
    part: 'Part C · Willingness to Pay & Commitment (Minutes 15–20)',
    subtitle: 'Never settle for polite praise — ask for a real commitment',
    questions: [
      {
        num: 'Q9',
        prompt:
          'At NPR 1,499/month (or NPR 14,990/year with 2 months free), does this save you more than Rs 1,500 in staff time and prevented COD returns? Why or why not?',
        cue: 'Listen for ROI math vs hesitation.',
        lines: 1,
      },
      {
        num: 'Q10',
        prompt:
          'If we activate your shop on Growth today (14-day free trial, then eSewa/Khalti), will you put your real live customers in this week — or pay today for Founder Annual?',
        cue: 'Circle outcome: [ Started Trial Today ]   [ Paid Annual / Monthly ]   [ Declined / Stalled ]',
        lines: 1,
      },
    ],
  },
];

export const BetaValidationKitModal: React.FC<BetaValidationKitModalProps> = ({
  open,
  onClose,
}) => {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-[1px] p-3 sm:p-6 print:static print:inset-auto print:bg-white print:p-0 print:block"
      role="dialog"
      aria-modal="true"
      aria-label="5-Shop Beta Validation Scorecard and Interview Script"
    >
      <div className="bg-white border border-[#E2E8F0] rounded-2xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden shadow-xl print:max-w-none print:max-h-none print:border-0 print:rounded-none print:shadow-none">
        {/* Toolbar (hidden when printing) */}
        <div className="px-5 py-3.5 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3 shrink-0 print:hidden">
          <div>
            <h2 className="font-display text-sm font-semibold text-[#0F172A]">
              5-Shop Beta Validation Kit (Scorecard + Interview Script)
            </h2>
            <p className="text-[11px] text-[#64748B]">
              2-page A4 founder field kit · Download ready-made .pdf or print directly.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <a
              href="/5-shop-beta-validation-kit.pdf"
              download="5-shop-beta-validation-kit.pdf"
              className="inline-flex items-center gap-1.5 min-h-[36px] px-3.5 py-1.5 rounded-lg bg-[#2563EB] text-white text-xs font-semibold hover:bg-[#1D4ED8] transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download .PDF</span>
            </a>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 min-h-[36px] px-3.5 py-1.5 rounded-lg bg-[#0F172A] text-white text-xs font-semibold hover:bg-[#1E293B] transition-colors cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print / Save PDF</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close beta validation kit"
              className="inline-flex items-center justify-center w-8 h-8 rounded-lg border border-[#E2E8F0] text-[#64748B] hover:text-[#0F172A] hover:bg-[#F8FAFC] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Printable Document Body */}
        <div className="print-kit-sheet p-4 sm:p-6 overflow-y-auto space-y-6 bg-[#F8FAFC] print:p-0 print:bg-white print:overflow-visible">
          {/* PAGE 1: SCORECARD */}
          <article className="bg-white border border-[#CBD5E1] rounded-xl p-5 sm:p-6 space-y-4 text-xs text-[#0F172A] print:border-0 print:rounded-none print:p-2 print:break-after-page">
            <header className="bg-[#0F172A] text-white rounded-lg px-4 py-3 flex items-start justify-between gap-4 print:rounded-none">
              <div>
                <h3 className="font-display text-base font-bold tracking-tight">
                  SocialDesk AI · 5-Shop Nepal Beta Validation Scorecard
                </h3>
                <p className="text-[11px] text-[#CBD5E1] mt-0.5">
                  Founder Field Kit · Unassisted Onboarding + 14-Day Go / No-Go Scorecard (Growth: NPR 1,499/mo)
                </p>
              </div>
              <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-[#93C5FD] shrink-0">
                Page 1 of 2
              </span>
            </header>

            {/* Section 1: Ideal 5-Shop Cohort */}
            <section className="space-y-1.5">
              <div className="flex items-center justify-between gap-2 bg-[#F1F5F9] border-l-4 border-[#2563EB] px-3 py-1.5">
                <h4 className="font-semibold text-xs text-[#0F172A]">
                  1. Ideal 5-Shop Pilot Cohort Mix
                </h4>
                <span className="text-[10px] italic text-[#64748B]">
                  Pick high-frequency COD sellers before opening paid tiers
                </span>
              </div>
              <table className="w-full border-collapse text-[11px]">
                <thead>
                  <tr className="bg-[#F8FAFC] text-[#475569] border border-[#CBD5E1]">
                    <th className="py-1.5 px-2 text-left w-10 border-r border-[#CBD5E1]">Slot</th>
                    <th className="py-1.5 px-2 text-left border-r border-[#CBD5E1]">
                      Target Niche &amp; Volume
                    </th>
                    <th className="py-1.5 px-2 text-left w-36 border-r border-[#CBD5E1]">
                      Shop Name
                    </th>
                    <th className="py-1.5 px-2 text-left w-32 border-r border-[#CBD5E1]">
                      Owner Phone / IG
                    </th>
                    <th className="py-1.5 px-2 text-left w-24">Start Date</th>
                  </tr>
                </thead>
                <tbody>
                  {PILOT_COHORT.map((row) => (
                    <tr key={row.slot} className="border border-[#CBD5E1]">
                      <td className="py-2 px-2 font-mono font-bold border-r border-[#CBD5E1]">
                        {row.slot}
                      </td>
                      <td className="py-2 px-2 border-r border-[#CBD5E1]">
                        <span className="font-semibold">{row.niche}</span>{' '}
                        <span className="text-[#64748B]">({row.volume})</span>
                      </td>
                      <td className="py-2 px-2 border-r border-[#CBD5E1]" />
                      <td className="py-2 px-2 border-r border-[#CBD5E1]" />
                      <td className="py-2 px-2" />
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>

            {/* Section 2: 15-Minute Unassisted Onboarding */}
            <section className="space-y-1.5">
              <div className="flex items-center justify-between gap-2 bg-[#F1F5F9] border-l-4 border-[#2563EB] px-3 py-1.5">
                <h4 className="font-semibold text-xs text-[#0F172A]">
                  2. 15-Minute Unassisted Onboarding Test
                </h4>
                <span className="text-[10px] italic text-[#64748B]">
                  Watch silently via screen share; intervene only if stuck &gt; 2 min
                </span>
              </div>
              <table className="w-full border-collapse text-[11px]">
                <thead>
                  <tr className="bg-[#F8FAFC] text-[#475569] border border-[#CBD5E1]">
                    <th className="py-1.5 px-2 text-center w-10 border-r border-[#CBD5E1]">Done</th>
                    <th className="py-1.5 px-2 text-left border-r border-[#CBD5E1]">
                      Onboarding Task (Observe Without Prompting)
                    </th>
                    <th className="py-1.5 px-2 text-left w-20 border-r border-[#CBD5E1]">
                      Target
                    </th>
                    <th className="py-1.5 px-2 text-left w-28 border-r border-[#CBD5E1]">
                      Shop # / Time
                    </th>
                    <th className="py-1.5 px-2 text-left w-36">Stuck / Friction Note</th>
                  </tr>
                </thead>
                <tbody>
                  {ONBOARDING_TASKS.map((item) => (
                    <tr key={item.task} className="border border-[#CBD5E1]">
                      <td className="py-2 px-2 text-center border-r border-[#CBD5E1]">
                        <span className="inline-block w-3.5 h-3.5 border border-[#64748B] rounded-[2px] align-middle" />
                      </td>
                      <td className="py-2 px-2 border-r border-[#CBD5E1]">{item.task}</td>
                      <td className="py-2 px-2 font-mono font-semibold text-[#2563EB] border-r border-[#CBD5E1]">
                        {item.target}
                      </td>
                      <td className="py-2 px-2 border-r border-[#CBD5E1]" />
                      <td className="py-2 px-2" />
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>

            {/* Section 3: 14-Day Go / No-Go Scorecard */}
            <section className="space-y-1.5">
              <div className="flex items-center justify-between gap-2 bg-[#F1F5F9] border-l-4 border-[#2563EB] px-3 py-1.5">
                <h4 className="font-semibold text-xs text-[#0F172A]">
                  3. 14-Day Go / No-Go Scorecard
                </h4>
                <span className="text-[10px] italic text-[#64748B]">
                  Track across all 5 pilot shops
                </span>
              </div>
              <table className="w-full border-collapse text-[11px]">
                <thead>
                  <tr className="bg-[#F8FAFC] text-[#475569] border border-[#CBD5E1]">
                    <th className="py-1.5 px-2 text-left border-r border-[#CBD5E1]">Metric</th>
                    <th className="py-1.5 px-2 text-left w-28 border-r border-[#CBD5E1]">Target</th>
                    <th className="py-1.5 px-2 text-left w-44 border-r border-[#CBD5E1]">
                      Fix Trigger (No-Go)
                    </th>
                    {['S1', 'S2', 'S3', 'S4', 'S5'].map((s, idx) => (
                      <th
                        key={s}
                        className={`py-1.5 px-1 text-center w-9 ${
                          idx < 4 ? 'border-r border-[#CBD5E1]' : ''
                        }`}
                      >
                        {s}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {SCORECARD_METRICS.map((row) => (
                    <tr key={row.metric} className="border border-[#CBD5E1]">
                      <td className="py-2 px-2 font-semibold border-r border-[#CBD5E1]">
                        {row.metric}
                      </td>
                      <td className="py-2 px-2 font-semibold text-[#047857] border-r border-[#CBD5E1]">
                        {row.target}
                      </td>
                      <td className="py-2 px-2 text-[#B91C1C] border-r border-[#CBD5E1]">
                        {row.trigger}
                      </td>
                      {[0, 1, 2, 3, 4].map((i) => (
                        <td
                          key={i}
                          className={`py-2 px-1 ${i < 4 ? 'border-r border-[#CBD5E1]' : ''}`}
                        />
                      ))}
                    </tr>
                  ))}
                  <tr className="border border-[#CBD5E1] bg-[#F1F5F9]">
                    <td
                      colSpan={3}
                      className="py-2 px-2 font-bold text-[#0F172A] border-r border-[#CBD5E1]"
                    >
                      PASS / PAID AT DAY 14? (Circle Y / N)
                    </td>
                    {[0, 1, 2, 3, 4].map((i) => (
                      <td
                        key={i}
                        className={`py-2 px-1 text-center font-mono text-[10px] text-[#64748B] ${
                          i < 4 ? 'border-r border-[#CBD5E1]' : ''
                        }`}
                      >
                        Y/N
                      </td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </section>

            {/* Decision Rule */}
            <div className="bg-[#EFF6FF] border border-[#93C5FD] rounded-lg p-3 space-y-1 text-[11px]">
              <div className="font-bold text-[#1D4ED8] uppercase tracking-wide text-[10px]">
                Go / No-Go Decision Rule (Day 14)
              </div>
              <p>
                <span className="font-mono">[ ]</span>{' '}
                <strong>GO (Scale to 50 shops):</strong> ≥ 3 of 5 shops hit daily usage AND pay NPR
                1,499/mo (or NPR 14,990/yr) via eSewa/Khalti.
              </p>
              <p>
                <span className="font-mono">[ ]</span>{' '}
                <strong>ITERATE (Fix Top 2 Friction Points):</strong> 2 shops pay, 3 churn due to
                specific workflow/courier/AI-tone bugs.
              </p>
              <p>
                <span className="font-mono">[ ]</span>{' '}
                <strong>PIVOT / STOP:</strong> 0–1 shops pay → Do not build extra channels yet;
                diagnose positioning or niche fit first.
              </p>
            </div>
          </article>

          {/* PAGE 2: 10-QUESTION INTERVIEW SCRIPT */}
          <article className="bg-white border border-[#CBD5E1] rounded-xl p-5 sm:p-6 space-y-3.5 text-xs text-[#0F172A] print:border-0 print:rounded-none print:p-2">
            <header className="bg-[#0F172A] text-white rounded-lg px-4 py-3 flex items-start justify-between gap-4 print:rounded-none">
              <div>
                <h3 className="font-display text-base font-bold tracking-tight">
                  10-Question Discovery &amp; Validation Interview Script (20 Min)
                </h3>
                <p className="text-[11px] text-[#CBD5E1] mt-0.5">
                  Ask open-ended past-behavior questions (Mom Test) · Record exact quotes; do NOT pitch during Part A
                </p>
              </div>
              <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-[#93C5FD] shrink-0">
                Page 2 of 2
              </span>
            </header>

            {/* Interviewee Fill-In Bar */}
            <div className="bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg px-3 py-2 grid grid-cols-2 sm:grid-cols-3 gap-2 text-[11px] font-semibold">
              <div>Shop Name: _______________________</div>
              <div>City: _________________</div>
              <div>Date: ____________</div>
              <div>Owner / Phone: ____________________</div>
              <div>Channels (FB/IG/WA/TT): ___________</div>
              <div>Orders/Day: _____</div>
            </div>

            {INTERVIEW_PARTS.map((section) => (
              <section key={section.part} className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 bg-[#F1F5F9] border-l-4 border-[#2563EB] px-3 py-1.5">
                  <h4 className="font-semibold text-xs text-[#0F172A]">{section.part}</h4>
                  <span className="text-[10px] italic text-[#64748B]">{section.subtitle}</span>
                </div>
                <div className="space-y-2">
                  {section.questions.map((q) => (
                    <div
                      key={q.num}
                      className="border border-[#E2E8F0] rounded-lg px-3 py-2 space-y-1.5"
                    >
                      <p className="text-[11px] font-semibold text-[#0F172A]">
                        <span className="font-mono text-[#2563EB] mr-1">{q.num}.</span>
                        {q.prompt}
                      </p>
                      <p className="text-[10px] italic text-[#64748B]">{q.cue}</p>
                      {Array.from({ length: q.lines }).map((_, i) => (
                        <div
                          key={i}
                          className="border-b border-dashed border-[#CBD5E1] h-4 print:h-3.5"
                        />
                      ))}
                    </div>
                  ))}
                </div>
              </section>
            ))}

            {/* 3 Red Flags */}
            <div className="bg-[#FEF2F2] border border-[#FCA5A5] rounded-lg p-3 space-y-1 text-[11px]">
              <div className="font-bold text-[#B91C1C] uppercase tracking-wide text-[10px]">
                3 Red Flags to Watch (Don&apos;t Be Fooled by Polite Feedback)
              </div>
              <p>
                <strong>1. &ldquo;Nice app! I&apos;ll try next month after festival/exams.&rdquo;</strong>{' '}
                → Translation: Not urgent enough right now.
              </p>
              <p>
                <strong>2. &ldquo;Can you make it Rs 300/month?&rdquo;</strong> → Wrong segment
                (&lt;10 orders/day) or hasn&apos;t felt RTO/staff pain.
              </p>
              <p>
                <strong>3. &ldquo;Just add TikTok Shop &amp; full accounting first.&rdquo;</strong> →
                Feature deflection; verify core IG/FB/WA order entry works first.
              </p>
            </div>
          </article>
        </div>
      </div>
    </div>
  );
};
