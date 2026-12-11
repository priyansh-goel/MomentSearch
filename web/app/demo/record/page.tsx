import { companies } from "@/lib/company-workspaces";
export default function Scripts() {
  return (
    <main className="mx-auto max-w-3xl px-6 py-12">
      <a href="/demo" className="text-accent">
        Company workspaces
      </a>
      <h1 className="my-5 text-4xl font-semibold tracking-tight">
        Presenter guide
      </h1>
      <p>Two minutes per company. Each segment below takes about 30 seconds.</p>
      <a href="/demo/start?record=1" data-testid="start-recording-mode" className="mt-3 inline-block text-accent">
        Record the product tour with presenter notes
      </a>
      {companies.map((c) => (
        <section key={c.slug} className="my-8 border-t border-line pt-6">
          <h2 className="text-2xl font-semibold">{c.name}</h2>
          <p className="mt-1 text-ink-2">
            {c.role} · {c.task}
          </p>
          <ol className="my-4 list-decimal space-y-2 pl-5">
            {c.script.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ol>
          <a
            className="text-accent"
            href={`/demo/start?company=${c.slug}&task=1`}
          >
            Open {c.name}
          </a>
          <a className="ml-4 text-accent" href={`/demo/start?company=${c.slug}&record=1`}>
            Start guided tour with notes
          </a>
        </section>
      ))}
    </main>
  );
}
