"use client";

import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { Pill, buttonCls, inputCls } from "@/components/ui";
import { ConfirmButton, useToast } from "@/components/ui-feedback";
import { PayWayMark } from "@/components/pay-way-mark";
import type { PaySettings, SendWay } from "@/lib/pay-ways";

type FieldDef = {
  key: keyof Omit<PaySettings, "bankFeePaidBy">;
  label: string;
  placeholder: string;
  optional?: boolean;
  long?: boolean;
};

const WAYS: Array<{
  way: SendWay;
  title: string;
  /** What it is, before it is set up. */
  pitch: string;
  fields: FieldDef[];
}> = [
  {
    way: "zelle",
    title: "Zelle",
    pitch: "Free for you and for them. It usually arrives in minutes.",
    fields: [
      {
        key: "zelleContact",
        label: "The email or phone your Zelle is under",
        placeholder: "you@example.com or 312 555 0100",
      },
      {
        key: "zelleName",
        label: "The name they will see before sending",
        placeholder: "Dana Rivera",
        optional: true,
      },
    ],
  },
  {
    way: "check",
    title: "Check",
    pitch: "They see who to make it out to and where it goes.",
    fields: [
      { key: "checkPayableTo", label: "Make it out to", placeholder: "Rivera Properties LLC" },
      {
        key: "checkDeliverTo",
        label: "Where to mail it or drop it off",
        placeholder: "PO Box 1200, Chicago, IL 60614",
        optional: true,
        long: true,
      },
    ],
  },
  {
    way: "other",
    title: "Another way",
    pitch: "Anything else you take: Venmo, Cash App, cash in person.",
    fields: [
      { key: "otherPayLabel", label: "What it is called", placeholder: "Venmo" },
      {
        key: "otherPayDetails",
        label: "How to do it",
        placeholder: "@dana-rivera. Put your unit in the note.",
        long: true,
      },
    ],
  },
];

/** A way is on once every line it cannot work without is filled in. */
function isOn(settings: PaySettings, fields: FieldDef[]): boolean {
  return fields.filter((f) => !f.optional).every((f) => settings[f.key] != null);
}

function WayCard({
  def,
  settings,
}: {
  def: (typeof WAYS)[number];
  settings: PaySettings;
}) {
  const router = useRouter();
  const { push: toast } = useToast();
  const id = useId();
  const on = isOn(settings, def.fields);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const title = def.way === "other" && on ? (settings.otherPayLabel ?? def.title) : def.title;

  function start() {
    setDraft(Object.fromEntries(def.fields.map((f) => [f.key, settings[f.key] ?? ""])));
    setError(null);
    setOpen(true);
  }

  async function send(body: Record<string, string | null>, done: string) {
    setBusy(true);
    setError(null);
    const res = await fetch("/api/v1/landlord/pay-settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    setBusy(false);
    if (!res.ok) {
      setError(data.error ?? "Something went wrong. Nothing changed.");
      return;
    }
    setOpen(false);
    toast(done);
    router.refresh();
  }

  function save() {
    const missing = def.fields.find((f) => !f.optional && (draft[f.key] ?? "").trim() === "");
    if (missing) {
      setError(`Fill in: ${missing.label.toLowerCase()}.`);
      return;
    }
    void send(
      Object.fromEntries(def.fields.map((f) => [f.key, (draft[f.key] ?? "").trim() || null])),
      on ? "Saved." : `Saved. Your tenants can pay by ${def.way === "other" ? draft.otherPayLabel : def.title} now.`,
    );
  }

  const summary = def.fields
    .map((f) => settings[f.key])
    .filter((v): v is string => v != null && v !== settings.otherPayLabel);

  return (
    <section className="rounded-2xl border border-stone-200 bg-white p-5 sm:p-6">
      <div className="flex items-center gap-4">
        <PayWayMark way={def.way} tone={on ? "tint" : "plain"} />
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-semibold tracking-tight text-stone-900">{title}</h2>
          <p className="mt-0.5 break-words text-sm text-stone-500">
            {on ? summary.join(" · ") : def.pitch}
          </p>
        </div>
        {!open &&
          (on ? (
            <span className="flex shrink-0 flex-col items-end gap-1.5">
              <Pill tone="patina">On</Pill>
              <button onClick={start} className="text-sm font-medium text-patina underline underline-offset-4">
                Change
              </button>
            </span>
          ) : (
            <button onClick={start} className={`${buttonCls("secondary", "sm")} shrink-0`}>
              Set up
            </button>
          ))}
      </div>

      {open && (
        <div className="animate-step mt-5 border-t border-stone-100 pt-5">
          <div className="grid gap-4">
            {def.fields.map((f, i) => (
              <div key={f.key}>
                <label htmlFor={`${id}-${f.key}`} className="mb-1.5 block text-sm font-medium text-stone-700">
                  {f.label}
                  {f.optional && <span className="font-normal text-stone-400"> (if you like)</span>}
                </label>
                {f.long ? (
                  <textarea
                    id={`${id}-${f.key}`}
                    rows={2}
                    value={draft[f.key] ?? ""}
                    placeholder={f.placeholder}
                    onChange={(e) => setDraft((d) => ({ ...d, [f.key]: e.target.value }))}
                    className={inputCls}
                  />
                ) : (
                  <input
                    id={`${id}-${f.key}`}
                    autoFocus={i === 0}
                    value={draft[f.key] ?? ""}
                    placeholder={f.placeholder}
                    onChange={(e) => setDraft((d) => ({ ...d, [f.key]: e.target.value }))}
                    onKeyDown={(e) => e.key === "Enter" && save()}
                    className={inputCls}
                  />
                )}
              </div>
            ))}
          </div>
          {error && (
            <p role="alert" className="mt-3 text-sm font-medium text-red-700">
              {error}
            </p>
          )}
          <div className="mt-5 flex flex-wrap items-center gap-2">
            <button onClick={save} disabled={busy} className={buttonCls("primary")}>
              {busy ? "Saving…" : "Save"}
            </button>
            <button onClick={() => setOpen(false)} disabled={busy} className={buttonCls("ghost")}>
              Cancel
            </button>
            {on && (
              <span className="ml-auto">
                <ConfirmButton
                  onConfirm={() =>
                    send(
                      Object.fromEntries(def.fields.map((f) => [f.key, null])),
                      "Turned off. Your tenants no longer see it.",
                    )
                  }
                  confirmLabel="Yes, stop"
                  className="min-h-9 rounded-lg px-3 text-sm font-medium text-stone-500 transition hover:bg-red-50 hover:text-red-700"
                >
                  Stop taking it
                </ConfirmButton>
              </span>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

/**
 * How tenants pay this owner: one card per way. A way is on once its
 * details are filled in, and tenants see it on their Rent page straight
 * away. Nothing is a form until the owner taps Set up or Change.
 */
export function PayWaysEditor({
  settings,
  children,
}: {
  settings: PaySettings;
  /** The bank payment card, which has its own steps. */
  children?: React.ReactNode;
}) {
  return (
    <div className="mt-6 grid gap-3">
      {children}
      {WAYS.map((def) => (
        <WayCard key={def.way} def={def} settings={settings} />
      ))}
    </div>
  );
}
