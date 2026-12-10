"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Eye, EyeOff, MoreHorizontal, Plus, RefreshCw, TriangleAlert, Trash2 } from "lucide-react";
import { toastError, useStore } from "@/lib/store";
import { API_BASE } from "@/lib/api";
import { useNow } from "@/lib/useNow";
import { ago, dateLong } from "@/lib/format";
import type { ApiKey } from "@/lib/types";
import { Badge, Button, CopyId, Field, Modal, PageHeader, Td, Th, cx, inputCls } from "@/components/ui/ui";
import { CodeBlock } from "@/components/ui/code";
import { toast } from "@/components/ui/toast";
import { DevTabs, maskKey } from "@/components/developers/dev-tabs";

export default function ApiKeysPage() {
  const { state, createKey, revokeKey, rollKey, secrets } = useStore();
  const [busy, setBusy] = useState(false);
  // Full secrets exist only for keys made or rolled in this tab. The API never sends them again.
  const fullSecret = (id: string) => secrets.find((x) => x.id === id)?.secret;
  const create = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    try {
      const k = await createKey(name.trim());
      setCreated(k);
      toast({ tone: "success", title: "Secret key created", description: k.name });
    } catch (e) {
      toastError(e, "Couldn't create the key");
    } finally {
      setBusy(false);
    }
  };
  // Key timestamps are wall-clock.
  const now = useNow();
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});
  const [menu, setMenu] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState("");
  const [created, setCreated] = useState<ApiKey | null>(null);
  const [confirm, setConfirm] = useState<{ kind: "roll" | "revoke"; key: ApiKey } | null>(null);
  const [rolled, setRolled] = useState<ApiKey | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menu) return;
    const h = (e: MouseEvent) => !menuRef.current?.contains(e.target as Node) && setMenu(null);
    window.addEventListener("mousedown", h);
    return () => window.removeEventListener("mousedown", h);
  }, [menu]);

  const active = state.keys.filter((k) => !k.revokedAt);
  const sample = (active[0] && fullSecret(active[0].id)) ?? "$MOMENTSEARCH_KEY";

  return (
    <>
      <PageHeader
        title="Developers"
        description="Call the same API the console uses. Every billable response tells you what it cost."
        actions={
          <Button variant="primary" icon={<Plus size={15} />} onClick={() => { setName(""); setCreated(null); setCreateOpen(true); }}>
            Create secret key
          </Button>
        }
      />
      <DevTabs />

      <div className="grid grid-cols-[minmax(0,1fr)_340px] gap-10">
        <section>
          <div className="mb-3">
            <h2 className="text-[15px] font-semibold leading-[22px] text-ink">Secret keys</h2>
            <p className="mt-0.5 text-[13px] text-ink-2">Keys start with ms_test_ and go in the Authorization header as a bearer token.</p>
          </div>
          <table className="w-full">
            <thead>
              <tr>
                <Th>Name</Th>
                <Th>Token</Th>
                <Th>Created</Th>
                <Th>Last used</Th>
                <Th className="w-10" />
              </tr>
            </thead>
            <tbody>
              {state.keys.map((k) => {
                const revoked = !!k.revokedAt;
                const full = fullSecret(k.id);
                const shown = revealed[k.id] && !revoked && !!full;
                return (
                  <tr key={k.id} className={cx(revoked && "text-ink-3")}>
                    <Td>
                      <div className="flex items-center gap-2">
                        <span className={cx("font-medium", revoked ? "text-ink-3" : "text-ink")}>{k.name}</span>
                        {revoked && <Badge>Revoked</Badge>}
                      </div>
                    </Td>
                    <Td>
                      <div className="flex items-center gap-1.5">
                        {shown ? (
                          <CopyId value={full!} className="max-w-[300px]" />
                        ) : (
                          <span className={cx("font-mono text-[12.5px]", revoked ? "text-ink-3 line-through" : "text-ink-2")}>{maskKey(k.secret)}</span>
                        )}
                        {!revoked && full && (
                          <button
                            onClick={() => setRevealed((r) => ({ ...r, [k.id]: !r[k.id] }))}
                            className="rounded p-1 text-ink-3 hover:bg-wash hover:text-ink"
                            aria-label={shown ? "Hide key" : "Reveal key"}
                            title={shown ? "Hide key" : "Reveal test key"}
                          >
                            {shown ? <EyeOff size={14} /> : <Eye size={14} />}
                          </button>
                        )}
                      </div>
                    </Td>
                    <Td className="text-ink-2">{dateLong(k.createdAt)}</Td>
                    <Td className="text-ink-2">{revoked ? `Revoked ${ago(k.revokedAt!, now)}` : k.lastUsedAt ? ago(k.lastUsedAt, now) : "Never"}</Td>
                    <Td align="right">
                      {!revoked && (
                        <div className="relative inline-block" ref={menu === k.id ? menuRef : undefined}>
                          <button
                            onClick={() => setMenu((m) => (m === k.id ? null : k.id))}
                            className="rounded p-1 text-ink-3 hover:bg-wash hover:text-ink"
                            aria-label={`Actions for ${k.name}`}
                          >
                            <MoreHorizontal size={16} />
                          </button>
                          {menu === k.id && (
                            <div className="pop-in absolute right-0 top-8 z-20 w-[170px] rounded-lg bg-white p-1 text-left shadow-pop">
                              <button
                                onClick={() => { setMenu(null); setRolled(null); setConfirm({ kind: "roll", key: k }); }}
                                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-[13.5px] text-ink hover:bg-wash"
                              >
                                <RefreshCw size={14} className="text-ink-3" /> Roll key
                              </button>
                              <button
                                onClick={() => { setMenu(null); setConfirm({ kind: "revoke", key: k }); }}
                                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-[13.5px] text-bad hover:bg-bad-bg"
                              >
                                <Trash2 size={14} /> Revoke key
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </Td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>

        <aside className="self-start rounded-lg border border-line p-5">
          <h3 className="text-[14px] font-semibold text-ink">Using the API</h3>
          <dl className="mt-3 space-y-3 text-[13px]">
            <div>
              <dt className="text-ink-2">Base URL</dt>
              <dd className="mt-0.5">
                <CopyId value={`${API_BASE}/v1`} />
              </dd>
            </div>
            <div>
              <dt className="text-ink-2">Idempotency</dt>
              <dd className="mt-0.5 text-ink">Send an Idempotency-Key header on every POST. A retry with the same key never runs or bills twice.</dd>
            </div>
            <div>
              <dt className="text-ink-2">Costs</dt>
              <dd className="mt-0.5 text-ink">Every billable response carries a usage object with the meter, the cost, and its ledger ID.</dd>
            </div>
          </dl>
          <CodeBlock
            className="mt-4"
            lang="shell"
            code={`curl ${API_BASE}/v1/credits \\\n  -H "Authorization: Bearer ${sample.startsWith("$") ? sample : `${sample.slice(0, 15)}…`}"`}
          />
          <Link href="/developers/docs" className="mt-3 inline-block text-[13px] font-medium text-accent hover:text-accent-ink">
            Read the API docs
          </Link>
        </aside>
      </div>

      {/* Create */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title={created ? "Copy your new key" : "Create secret key"}
        description={created ? undefined : "Give it a name you'll recognize later, like the machine or service that uses it."}
        footer={
          created ? (
            <Button variant="primary" onClick={() => setCreateOpen(false)}>
              Done
            </Button>
          ) : (
            <>
              <Button onClick={() => setCreateOpen(false)}>Cancel</Button>
              <Button variant="primary" disabled={!name.trim()} loading={busy} onClick={() => void create()}>
                Create key
              </Button>
            </>
          )
        }
      >
        {created ? (
          <NewSecret k={created} />
        ) : (
          <Field label="Key name">
            <input
              className={inputCls}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Editing suite, Zapier, my script"
              onKeyDown={(e) => {
                if (e.key === "Enter") void create();
              }}
            />
          </Field>
        )}
      </Modal>

      {/* Roll / revoke */}
      <Modal
        open={!!confirm}
        onClose={() => { setConfirm(null); setRolled(null); }}
        title={confirm?.kind === "roll" ? (rolled ? "Key rolled" : `Roll “${confirm?.key.name}”?`) : `Revoke “${confirm?.key.name}”?`}
        description={
          rolled
            ? undefined
            : confirm?.kind === "roll"
              ? "This makes a new secret and stops the old one right away. Anything still using the old key gets HTTP 401 until you update it."
              : "Requests with this key will fail with HTTP 401 from now on. This can't be undone."
        }
        footer={
          rolled ? (
            <Button variant="primary" onClick={() => { setConfirm(null); setRolled(null); }}>
              Done
            </Button>
          ) : (
            <>
              <Button onClick={() => setConfirm(null)}>Cancel</Button>
              {confirm?.kind === "roll" ? (
                <Button
                  variant="primary"
                  loading={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      const k = await rollKey(confirm.key.id);
                      setRolled(k);
                      toast({ tone: "success", title: "Key rolled", description: `${k.name} has a new secret.` });
                    } catch (e) {
                      toastError(e, "Couldn't roll the key");
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  Roll key
                </Button>
              ) : (
                <Button
                  variant="danger"
                  loading={busy}
                  onClick={async () => {
                    if (!confirm) return;
                    setBusy(true);
                    try {
                      await revokeKey(confirm.key.id);
                      toast({ title: "Key revoked", description: confirm.key.name });
                      setConfirm(null);
                    } catch (e) {
                      toastError(e, "Couldn't revoke the key");
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  Revoke key
                </Button>
              )}
            </>
          )
        }
      >
        {rolled ? <NewSecret k={rolled} /> : undefined}
      </Modal>
    </>
  );
}

function NewSecret({ k }: { k: ApiKey }) {
  return (
    <div>
      <div className="mb-3 flex items-start gap-2.5 rounded-md bg-warn-bg px-3 py-2.5 text-[13px] leading-5 text-warn">
        <TriangleAlert size={15} className="mt-0.5 shrink-0" />
        <span>Copy it now and keep it somewhere safe. Anyone with this key can spend your credit.</span>
      </div>
      <div className="text-[12.5px] font-medium text-ink-2">{k.name}</div>
      <div className="mt-1.5 rounded-md border border-line bg-wash px-3 py-2.5">
        <CopyId value={k.secret} className="!mx-0 w-full" />
      </div>
    </div>
  );
}
