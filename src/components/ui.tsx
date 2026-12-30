import Link from "next/link";
import { formatCents } from "@/lib/money";
import { IconChevronLeft, IconChevronRight } from "@/components/icons";

/**
 * The UI kit. Small, dependency-free primitives that carry the design
 * language (docs/product/design-language.md): dark green for text and the
 * main action, copper for what needs you, flat depth (borders + background
 * steps), green focus rings, tabular money. Server-safe; usable from
 * client components too.
 */

type ButtonVariant = "primary" | "accent" | "secondary" | "ghost" | "danger";
type ButtonSize = "md" | "sm";

const BTN_BASE =
  "inline-flex items-center justify-center gap-2 font-semibold transition " +
  "active:translate-y-px disabled:pointer-events-none disabled:opacity-50";

const BTN_VARIANT: Record<ButtonVariant, string> = {
  // The main action: dark green, white lettering.
  primary: "rounded-xl bg-keep-deep text-white hover:bg-patina",
  // Something that needs you: copper, dark green lettering (white on
  // copper fails contrast).
  accent: "rounded-xl bg-copper text-iron-deep hover:bg-copper-bright",
  secondary:
    "rounded-lg border border-stone-300 text-stone-700 hover:border-patina hover:text-stone-900",
  ghost: "rounded-lg text-stone-500 hover:bg-stone-100 hover:text-stone-700",
  danger: "rounded-lg text-stone-400 hover:bg-red-50 hover:text-red-600",
};

// md is a full 44px touch target; sm (36px) is for buttons inside a row.
const BTN_SIZE: Record<ButtonSize, string> = {
  md: "min-h-11 px-5 py-2 text-[15px]",
  sm: "min-h-9 px-3.5 py-1.5 text-sm",
};

export function buttonCls(variant: ButtonVariant = "primary", size: ButtonSize = "md") {
  return `${BTN_BASE} ${BTN_VARIANT[variant]} ${BTN_SIZE[size]}`;
}

type ButtonProps = {
  variant?: ButtonVariant;
  size?: ButtonSize;
  href?: string;
  className?: string;
  children: React.ReactNode;
} & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "className" | "children">;

/** Renders a Link when href is given, a button otherwise. */
export function Button({ variant = "primary", size = "md", href, className, children, ...rest }: ButtonProps) {
  const cls = `${buttonCls(variant, size)} ${className ?? ""}`;
  if (href) {
    return (
      <Link href={href} className={cls}>
        {children}
      </Link>
    );
  }
  return (
    <button className={cls} {...rest}>
      {children}
    </button>
  );
}

export function Card({ className, children }: { className?: string; children: React.ReactNode }) {
  return (
    <div className={`rounded-xl border border-stone-200 bg-white ${className ?? ""}`}>
      {children}
    </div>
  );
}

type BadgeTone = "patina" | "copper" | "amber" | "stone" | "red";

const BADGE_TONE: Record<BadgeTone, string> = {
  patina: "bg-patina-tint text-patina",
  copper: "bg-copper-tint text-copper-deep",
  amber: "bg-amber-50 text-amber-800",
  stone: "bg-stone-100 text-stone-600",
  red: "bg-red-50 text-red-700",
};

export function Badge({ tone = "stone", children }: { tone?: BadgeTone; children: React.ReactNode }) {
  return (
    <span
      className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${BADGE_TONE[tone]}`}
    >
      {children}
    </span>
  );
}

/** A titled white card: every section of every page looks the same. */
export function Section({
  title,
  hint,
  aside,
  children,
}: {
  title: string;
  hint?: string;
  aside?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="mt-5 rounded-2xl border border-stone-200 bg-white p-5 sm:p-6">
      <div className="mb-2 flex min-h-9 items-center justify-between gap-3">
        <h2 className="text-lg font-semibold tracking-tight text-stone-900">{title}</h2>
        {aside}
      </div>
      {hint && <p className="-mt-1 mb-2 text-sm text-stone-500">{hint}</p>}
      {children}
    </section>
  );
}

/** A white card of rows, for lists that have no title of their own. */
export function RowCard({ children }: { children: React.ReactNode }) {
  return (
    <section className="mt-5 rounded-2xl border border-stone-200 bg-white px-5 py-2 sm:px-6">
      <ul className="divide-y divide-stone-100">{children}</ul>
    </section>
  );
}

export const rowLinkCls =
  "group -mx-3 flex min-h-16 items-center gap-3 rounded-lg px-3 py-3 transition hover:bg-stone-50 focus-visible:bg-stone-50";

type RowTone = "copper" | "patina" | "stone";

/**
 * One row of a list, and the whole row is the link: who or what on the
 * left, the number that matters on the right, a chevron. Copper marks a row
 * that needs the person; green one that is fine.
 */
export function RowLink({
  href,
  title,
  sub,
  value,
  note,
  tone = "stone",
}: {
  href: string;
  title: React.ReactNode;
  sub?: React.ReactNode;
  value?: React.ReactNode;
  note?: React.ReactNode;
  tone?: RowTone;
}) {
  return (
    <Link href={href} className={rowLinkCls}>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-base font-semibold text-stone-900">{title}</span>
        {sub && <span className="mt-0.5 block break-words text-sm text-stone-600">{sub}</span>}
      </span>
      {(value || note) && (
        <span className="shrink-0 text-right">
          {value && (
            <span className="block text-base font-semibold tabular-nums text-stone-900">{value}</span>
          )}
          {note && <RowNote tone={tone}>{note}</RowNote>}
        </span>
      )}
      <IconChevronRight className="h-4 w-4 shrink-0 text-stone-400 transition group-hover:translate-x-0.5 group-hover:text-patina" />
    </Link>
  );
}

/** The small line under a row's number: a dot when it carries a state. */
export function RowNote({ tone = "stone", children }: { tone?: RowTone; children: React.ReactNode }) {
  return (
    <span
      className={`flex items-center justify-end gap-1.5 text-sm ${
        tone === "copper" ? "font-medium text-copper-deep" : "text-stone-600"
      }`}
    >
      {tone !== "stone" && (
        <span
          aria-hidden="true"
          className={`h-2 w-2 shrink-0 rounded-full ${tone === "copper" ? "bg-copper" : "bg-patina"}`}
        />
      )}
      {children}
    </span>
  );
}

/** The way back up one level, always in the same place. */
export function BackLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      className="-ml-1 inline-flex min-h-9 items-center gap-1.5 rounded-lg px-1 text-sm font-medium text-stone-500 transition hover:text-stone-800"
    >
      <IconChevronLeft className="h-3 w-3" /> {children}
    </Link>
  );
}

/** One fact in a summary card: a plain label over the answer. */
export function Stat({
  label,
  value,
  unit,
  note,
  noteTone = "stone",
}: {
  label: string;
  value: React.ReactNode;
  unit?: string;
  note?: React.ReactNode;
  noteTone?: "stone" | "copper";
}) {
  return (
    <div>
      <dt className="text-sm text-stone-500">{label}</dt>
      <dd className="mt-0.5 text-xl font-semibold tabular-nums tracking-tight text-stone-900">
        {value}
        {unit && <span className="ml-1.5 text-sm font-normal text-stone-500">{unit}</span>}
      </dd>
      {note && (
        <p
          className={`text-sm ${noteTone === "copper" ? "font-medium text-copper-deep" : "text-stone-500"}`}
        >
          {note}
        </p>
      )}
    </div>
  );
}

/** A fact that is read, not edited. Lines up with the editable rows. */
export function InfoRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 py-2.5 sm:grid sm:grid-cols-[10rem_1fr] sm:items-baseline sm:gap-x-4">
      <dt className="text-sm leading-6 text-stone-500">{label}</dt>
      <dd className="min-w-0 break-words text-base font-medium leading-6 text-stone-900">
        {children}
      </dd>
    </div>
  );
}

/** A step's tick: green when done, an empty ring while waiting. */
export function StepMark({ done = false }: { done?: boolean }) {
  return done ? (
    <span
      aria-hidden="true"
      className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-patina text-xs font-bold text-white"
    >
      ✓
    </span>
  ) : (
    <span
      aria-hidden="true"
      className="mt-0.5 h-6 w-6 shrink-0 rounded-full border-2 border-stone-300"
    />
  );
}

export function SectionHeading({ children }: { children: React.ReactNode }) {
  return <h2 className="text-lg font-semibold tracking-tight text-stone-900">{children}</h2>;
}

export function PageTitle({ children }: { children: React.ReactNode }) {
  return (
    <h1 className="font-display text-2xl font-semibold tracking-tight text-stone-900">
      {children}
    </h1>
  );
}

/** Money is always tabular so columns of numbers align. */
export function Money({ cents, className }: { cents: number; className?: string }) {
  return <span className={`tabular-nums ${className ?? ""}`}>{formatCents(cents)}</span>;
}

// 16px text so phones do not zoom in on focus; 48px tall.
export const inputCls =
  "w-full rounded-xl border border-stone-300 bg-white px-3.5 py-3 text-base text-stone-900 placeholder-stone-400 focus:border-patina focus:outline-none focus:ring-2 focus:ring-patina/25";

export function Field({
  label,
  htmlFor,
  hint,
  children,
}: {
  label: string;
  htmlFor: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <label htmlFor={htmlFor} className="mb-1 block text-sm font-medium text-stone-700">
        {label}
        {hint && <span className="ml-1 font-normal text-stone-400">({hint})</span>}
      </label>
      {children}
    </div>
  );
}

// ── The pieces that make a page feel like a product, not a form ─────────────

/**
 * The top of a money page: one deep green block that says the number the
 * person came for, large, with the one thing to do about it.
 */
export function Hero({
  label,
  value,
  href,
  children,
}: {
  label: React.ReactNode;
  value: React.ReactNode;
  /** Makes the whole block the way in to its page. */
  href?: string;
  children?: React.ReactNode;
}) {
  const cls = "animate-rise mt-5 block rounded-3xl bg-keep-deep p-6 text-white sm:p-8";
  const inner = (
    <>
      <p className="flex items-center justify-between gap-3 text-[15px] font-medium text-patina-bright">
        {label}
        {href && <IconChevronRight className="h-4 w-4 text-white/50 transition group-hover:translate-x-0.5 group-hover:text-white" />}
      </p>
      <p className="mt-1 text-5xl font-semibold tabular-nums tracking-tight sm:text-6xl">{value}</p>
      {children}
    </>
  );
  return href ? (
    <Link href={href} className={`group ${cls} transition hover:bg-iron`}>
      {inner}
    </Link>
  ) : (
    <section className={cls}>{inner}</section>
  );
}

/** A line under the hero number. Copper when it needs the person. */
export function HeroNote({ tone = "calm", children }: { tone?: "calm" | "needs"; children: React.ReactNode }) {
  return (
    <p
      className={`mt-2 flex items-center gap-2 text-[15px] ${
        tone === "needs" ? "font-medium text-copper-bright" : "text-white/80"
      }`}
    >
      <span
        aria-hidden="true"
        className={`h-2 w-2 shrink-0 rounded-full ${tone === "needs" ? "bg-copper-bright" : "bg-patina-bright"}`}
      />
      {children}
    </p>
  );
}

/** How much of the money is in: a bar, with the two numbers under it. */
export function HeroProgress({
  inCents,
  owedCents,
  inLabel,
  owedLabel,
}: {
  inCents: number;
  owedCents: number;
  inLabel: string;
  owedLabel: string;
}) {
  const total = inCents + owedCents;
  const pct = total > 0 ? Math.round((inCents / total) * 100) : 0;
  return (
    <div className="mt-6">
      <div
        role="img"
        aria-label={`${pct}% in`}
        className="h-2 overflow-hidden rounded-full bg-white/15"
      >
        <div className="h-full rounded-full bg-patina-bright" style={{ width: `${pct}%` }} />
      </div>
      <dl className="mt-3 flex justify-between gap-4 text-sm">
        <div>
          <dt className="text-white/70">{inLabel}</dt>
          <dd className="mt-0.5 text-base font-semibold tabular-nums">{formatCents(inCents)}</dd>
        </div>
        <div className="text-right">
          <dt className="text-white/70">{owedLabel}</dt>
          <dd className="mt-0.5 text-base font-semibold tabular-nums">{formatCents(owedCents)}</dd>
        </div>
      </dl>
    </div>
  );
}

/** The copper button that sits on a hero: the one thing to do. */
export const heroButtonCls =
  "inline-flex min-h-12 w-full items-center justify-center rounded-2xl bg-copper px-6 text-base font-semibold text-iron-deep transition hover:bg-copper-bright active:translate-y-px sm:w-auto";

/** A person, as their initials in a soft green circle. */
export function Avatar({ name, size = "md" }: { name: string; size?: "md" | "lg" }) {
  const words = name.replace(/@.*$/, "").split(/[\s._-]+/).filter(Boolean);
  const initials = ((words[0]?.[0] ?? "") + (words.length > 1 ? (words.at(-1)?.[0] ?? "") : "")).toUpperCase();
  return (
    <span
      aria-hidden="true"
      className={`flex shrink-0 items-center justify-center rounded-full bg-patina-tint font-semibold text-patina ${
        size === "lg" ? "h-14 w-14 text-xl" : "h-11 w-11 text-[15px]"
      }`}
    >
      {initials || "?"}
    </span>
  );
}

/** A state in two or three words: green is fine, copper needs you. */
export function Pill({ tone = "stone", children }: { tone?: RowTone; children: React.ReactNode }) {
  const cls =
    tone === "copper"
      ? "bg-copper-tint text-copper-deep"
      : tone === "patina"
        ? "bg-patina-tint text-patina"
        : "bg-stone-100 text-stone-600";
  return (
    <span className={`inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-1 text-[13px] font-medium ${cls}`}>
      {children}
    </span>
  );
}

/**
 * A person or a payment in a list: a face, who, one quiet line, and on the
 * right the number with its state. The whole row is the link.
 */
export function PersonRow({
  href,
  name,
  sub,
  value,
  pill,
  tone = "stone",
}: {
  href: string;
  name: string;
  sub?: React.ReactNode;
  value?: React.ReactNode;
  pill?: React.ReactNode;
  tone?: RowTone;
}) {
  return (
    <Link href={href} className={`${rowLinkCls} min-h-[4.5rem]`}>
      <Avatar name={name} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-base font-semibold text-stone-900">{name}</span>
        {sub && <span className="mt-0.5 block break-words text-sm text-stone-500">{sub}</span>}
      </span>
      <span className="flex shrink-0 flex-col items-end gap-1">
        {value && (
          <span className="text-base font-semibold tabular-nums text-stone-900">{value}</span>
        )}
        {pill && <Pill tone={tone}>{pill}</Pill>}
      </span>
      <IconChevronRight className="h-4 w-4 shrink-0 text-stone-300 transition group-hover:translate-x-0.5 group-hover:text-patina" />
    </Link>
  );
}

/** Facts side by side, like a receipt: the label, then the value at the right edge. */
export function Facts({ children }: { children: React.ReactNode }) {
  return <dl className="divide-y divide-stone-100">{children}</dl>;
}

export function FactLine({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-6 py-3">
      <dt className="shrink-0 text-[15px] text-stone-500">{label}</dt>
      <dd className="min-w-0 break-words text-right text-[15px] font-medium text-stone-900">
        {children}
      </dd>
    </div>
  );
}

/** A quiet heading over a list, in place of a boxed section title. */
export function ListHeading({ children, aside }: { children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <div className="mb-2 mt-8 flex items-baseline justify-between gap-3 px-1">
      <h2 className="text-[15px] font-semibold text-stone-900">{children}</h2>
      {aside}
    </div>
  );
}

/** A white card of rows with no title inside it: the heading sits above. */
export function ListCard({ children }: { children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-stone-200 bg-white px-5 py-1 sm:px-6">
      <ul className="divide-y divide-stone-100">{children}</ul>
    </section>
  );
}
