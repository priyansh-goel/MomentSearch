import type { Metadata } from "next";
import Link from "next/link";
import { headers } from "next/headers";
import { reviewerGuide } from "@/lib/demo-guide";
import { demoOrigins } from "@/lib/demo-origin";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const { base } = demoOrigins(await headers());
  return {
    title: "Guided demo",
    description: "Review MomentSearch in a three-minute product tour or follow a company’s daily decision from a question to its cited footage.",
    robots: { index: false, follow: false },
    alternates: { types: { "text/markdown": `${base}/llms.txt`, "application/json": `${base}/demo.json` } },
  };
}

export default async function DemoGuide() {
  const guide = reviewerGuide(demoOrigins(await headers()));

  return (
    <div className="min-h-screen bg-white text-ink">
      <header className="border-b border-line">
        <div className="mx-auto flex h-14 max-w-[880px] items-center justify-between px-5">
          <Link href="/demo" className="text-[15px] font-semibold tracking-[-0.01em]">
            MomentSearch
          </Link>
          <Link href="/" className="text-[14px] font-medium text-accent hover:text-accent-ink">
            Open the console
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-[880px] px-5 pb-24">
        {/* intro */}
        <section className="max-w-[680px] pt-12">
          <p className="text-[14px] font-medium text-accent-ink">Guided demo, about 3 minutes</p>
          <h1 className="mt-2 text-[34px] font-semibold leading-[40px] tracking-[-0.02em]">Search any video in plain words, watch live cameras, and see every action billed through Stripe</h1>
          <p className="mt-4 text-[16px] leading-[26px] text-ink-2">{guide.pitch}</p>
          <div className="mt-7 flex flex-wrap items-center gap-3">
            <a
              href="/demo/start"
              data-testid="start-guided-demo"
              className="inline-flex h-10 items-center rounded-md bg-accent px-4 text-[15px] font-medium text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.14),0_1px_1px_rgb(26_29_43/0.12)] hover:bg-accent-hover"
            >
              Start the guided demo
            </a>
            <a
              href="/demo/start?tour=0"
              data-testid="skip-guided-demo"
              className="inline-flex h-10 items-center rounded-md bg-white px-4 text-[15px] font-medium text-ink shadow-btn hover:bg-wash"
            >
              Skip the tour, open the app
            </a>
            <a href="#steps" className="inline-flex h-10 items-center px-1 text-[15px] font-medium text-accent hover:text-accent-ink">
              Read the steps first
            </a>
          </div>
          <p className="mt-4 text-[13px] leading-5 text-ink-3">
            The tour opens {guide.account.name} with test credit and points to the controls as you go. No sign-up. You can also <a href="#workspaces" className="font-medium text-accent hover:underline">choose a company walkthrough</a>.
          </p>
        </section>

        {/* agents */}
        <aside id="for-agents" className="mt-10 max-w-[680px] rounded-lg border border-line bg-wash px-5 py-4">
          <h2 className="text-[15px] font-semibold">Reviewing with an AI agent?</h2>
          <p className="mt-1.5 text-[14px] leading-[22px] text-ink-2">
            Read the <a className="font-medium text-accent hover:underline" href="/llms.txt">Markdown instructions</a> or the{" "}
            <a className="font-medium text-accent hover:underline" href="/demo.json">JSON guide</a> for direct links, actions and expected results.
            Open a cited clip or page to check each answer. To review over HTTP, use the{" "}
            <a className="font-medium text-accent hover:underline" href="#api">API examples</a> and the{" "}
            <a className="font-medium text-accent hover:underline" href={guide.links.openapi}>OpenAPI schema</a>.
            Each step has a direct URL and an expected result. For ranked searches, count the distinct playable citations.
          </p>
        </aside>

        <section id="workspaces" aria-labelledby="workspace-heading" className="mt-12">
          <h2 id="workspace-heading" className="text-[22px] font-semibold tracking-[-0.01em]">Choose a company</h2>
          <p className="mt-1 text-[14px] text-ink-2">Two minutes per walkthrough. Choose a company to open its Home, or follow the guided tour.</p>
          <ul className="mt-5 divide-y divide-line border-y border-line">
            {guide.workspaces.map((company) => (
              <li key={company.slug} className="flex items-center justify-between gap-4 py-4">
                <div className="min-w-0">
                  <h3 className="text-[16px] font-semibold">
                    <a href={company.launch} data-testid={`launch-${company.slug}`} className="hover:text-accent hover:underline">{company.name}</a>
                  </h3>
                  <p className="mt-0.5 text-[14px] leading-5 text-ink-2">{company.role} · {company.task}</p>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1 sm:flex-row sm:items-center sm:gap-4">
                  <a href={company.ranked_scene_check?.open ?? company.review.open} className="text-[14px] font-medium text-accent hover:underline" aria-label={`Try ${company.name} in Ask`}>Try in Ask</a>
                  <a href={company.guided_tour} data-testid={`tour-${company.slug}`} aria-label={`Guided tour of ${company.name}`} className="py-2 text-[14px] font-medium text-accent hover:underline">
                    Guided tour <span aria-hidden>→</span>
                  </a>
                </div>
              </li>
            ))}
          </ul>
        </section>

        {/* steps */}
        <section id="steps" className="mt-14">
          <h2 className="text-[22px] font-semibold tracking-[-0.01em]">The tour</h2>
          <p className="mt-1 text-[14px] text-ink-2">Follow all six steps in order, or open any step directly in the Apex account.</p>
          <ol className="mt-6 divide-y divide-line border-y border-line">
            {guide.steps.map((s, i) => (
              <li key={s.id} id={`step-${s.id}`} data-tour-step={i + 1} className="grid gap-x-6 py-7 md:grid-cols-[40px_minmax(0,1fr)]">
                <span className="tnum text-[22px] font-semibold leading-8 text-ink-3" aria-hidden>
                  {i + 1}
                </span>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                    <h3 className="text-[18px] font-semibold leading-8">{s.title}</h3>
                    <a href={s.open} className="text-[14px] font-medium text-accent hover:text-accent-ink" data-testid={`open-step-${i + 1}`}>
                      Open step {i + 1}
                    </a>
                  </div>
                  <p className="mt-1 max-w-[640px] text-[15px] leading-6 text-ink-2">{s.summary}</p>
                  <div className="mt-4 grid gap-5 sm:grid-cols-2">
                    <div>
                      <h4 className="text-[13px] font-semibold text-ink">Do</h4>
                      <ul className="mt-1.5 space-y-1.5 text-[14px] leading-[21px] text-ink-2">
                        {s.do.map((d) => (
                          <li key={d} className="flex gap-2">
                            <span className="mt-[9px] h-1 w-1 shrink-0 rounded-full bg-ink-3" aria-hidden />
                            <span>{d}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                    <div>
                      <h4 className="text-[13px] font-semibold text-ink">You should see</h4>
                      <ul className="mt-1.5 space-y-1.5 text-[14px] leading-[21px] text-ink-2">
                        {s.expect.map((e) => (
                          <li key={e} className="flex gap-2">
                            <span className="mt-[9px] h-1 w-1 shrink-0 rounded-full bg-ok" aria-hidden />
                            <span>{e}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                  {(s.stripe?.length || s.api) && (
                    <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 text-[13px] text-ink-3">
                      {s.stripe?.map((f) => (
                        <span key={f} className="rounded border border-line px-1.5 py-0.5 text-ink-2">
                          Stripe {f}
                        </span>
                      ))}
                      {s.api && (
                        <code className="font-mono text-[12px] text-ink-2">
                          {s.api.method} {s.api.path}
                        </code>
                      )}
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ol>
        </section>

        {/* stripe */}
        <section id="stripe" className="mt-16">
          <h2 className="text-[22px] font-semibold tracking-[-0.01em]">Stripe, feature by feature</h2>
          <p className="mt-1 max-w-[680px] text-[14px] leading-[22px] text-ink-2">
            Follow a metered search through to the test invoice and credit balance. Settings also has the original Reviewer library and billing presets.
          </p>
          <div className="mt-5 overflow-x-auto">
            <table className="w-full min-w-[620px] border-collapse text-left text-[14px] leading-[21px]">
              <thead>
                <tr className="border-b border-line text-[13px] text-ink-3">
                  <th className="w-[150px] py-2 pr-4 font-medium">Feature</th>
                  <th className="py-2 pr-4 font-medium">What it does here</th>
                  <th className="w-[220px] py-2 font-medium">Where to see it</th>
                </tr>
              </thead>
              <tbody>
                {guide.stripe.map((r) => (
                  <tr key={r.feature} className="border-b border-line align-top">
                    <td className="py-3 pr-4 font-medium text-ink">{r.feature}</td>
                    <td className="py-3 pr-4 text-ink-2">{r.what}</td>
                    <td className="py-3 text-ink-2">{r.where}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* api */}
        <section id="api" className="mt-16 max-w-[760px]">
          <h2 className="text-[22px] font-semibold tracking-[-0.01em]">Use the API directly</h2>
          <p className="mt-1 text-[14px] leading-[22px] text-ink-2">
            Run these commands in the same shell with curl and Python 3. The preset selects the same Apex account as the product tour.
          </p>
          <h3 className="mt-5 text-[14px] font-semibold">1. Get a token</h3>
          <pre className="mt-2 overflow-x-auto rounded-md bg-ink px-4 py-3 font-mono text-[12.5px] leading-5 text-white">{guide.quickstart.token}</pre>
          <h3 className="mt-5 text-[14px] font-semibold">2. Search, ask, and check the meters</h3>
          <pre className="mt-2 overflow-x-auto rounded-md bg-ink px-4 py-3 font-mono text-[12.5px] leading-5 text-white">{guide.quickstart.calls}</pre>
          <h3 className="mt-5 text-[14px] font-semibold">3. Prepare the shift handover</h3>
          <pre className="mt-2 overflow-x-auto rounded-md bg-ink px-4 py-3 font-mono text-[12.5px] leading-5 text-white">{guide.quickstart.workspace}</pre>
          <p className="mt-3 text-[13px] leading-5 text-ink-2">
            In the retrieval event, follow a finding’s proof ID into <code>analysis.citations</code> to inspect its camera and timestamp.
            The <a className="font-medium text-accent hover:underline" href="/llms.txt">reviewer instructions</a> include an account preset, a question and an evidence check for each company.
          </p>
        </section>

        {/* recording */}
        <section id="record" className="mt-16 max-w-[680px]">
          <h2 className="text-[22px] font-semibold tracking-[-0.01em]">Recording a walkthrough</h2>
          <p className="mt-1 text-[14px] leading-[22px] text-ink-2">
            Open presenter notes for the product tour or a two-minute script for each company, from the first question to the saved result.
          </p>
          <a href="/demo/record" className="mt-3 inline-block text-[14px] font-medium text-accent hover:text-accent-ink">
            Open the recording script
          </a>
        </section>

        <footer className="mt-20 border-t border-line pt-5 text-[13px] leading-5 text-ink-3">
          <p>
            The demo runs on a Mac and is shared through Tailscale. The libraries include publisher videos, public decks, filings and sample camera footage.
            Each company’s evidence identifies its source.
          </p>
          <p className="mt-2">
            Reviewer guides are available as <a className="text-accent hover:underline" href="/llms.txt">Markdown</a> and <a className="text-accent hover:underline" href="/demo.json">JSON</a>.
          </p>
        </footer>
      </main>
    </div>
  );
}
