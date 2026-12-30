import type { PayWay } from "@/lib/pay-ways";

/**
 * A small mark for each way to pay, cut the same way as the icon set:
 * straight edges, solid fills. It sits in a soft green tile so a list of
 * ways reads at a glance.
 */
const MARKS: Record<PayWay, string> = {
  // A bank: a roof, four columns, a base.
  bank: "M12 3L21 8V10H3V8Z M5 11.5H7.5V17H5Z M9 11.5H11.5V17H9Z M12.5 11.5H15V17H12.5Z M16.5 11.5H19V17H16.5Z M3 18.5H21V21H3Z",
  // Zelle is the quick one: a bolt.
  zelle: "M13.5 2.5L5 13.5H11L9.5 21.5L19 10H12.5Z",
  // A check: the slip, a line to sign on, an amount box.
  check: "M2.5 6H21.5V18H2.5Z M4.5 8V16H19.5V8Z M6 13.5H13V15H6Z M15 9.5H18V11.5H15Z",
  // The owner's own way: a wallet.
  other: "M3 6.5H19V8.5H21V19.5H3Z M5 10.5V17.5H19V15.5H15.5V12.5H19V10.5Z",
};

export function PayWayMark({ way, tone = "tint" }: { way: PayWay; tone?: "tint" | "plain" }) {
  return (
    <span
      aria-hidden="true"
      className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl ${
        tone === "tint" ? "bg-patina-tint text-patina" : "bg-stone-100 text-stone-400"
      }`}
    >
      <svg viewBox="0 0 24 24" className="h-6 w-6" fill="currentColor" focusable="false">
        <path d={MARKS[way]} fillRule="evenodd" />
      </svg>
    </span>
  );
}
