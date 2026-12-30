import { z } from "zod";

const optionalText = (max: number) =>
  z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? null : v),
    z.string().trim().max(max, "That is too long.").nullable().optional(),
  );

/** One or more fields of "how tenants pay you". Absent = unchanged; empty = cleared. */
export const paySettingsSchema = z.object({
  zelleContact: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? null : v),
    z
      .string()
      .trim()
      .max(120)
      .refine(
        (s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) || s.replace(/\D/g, "").length >= 10,
        "Enter the email or phone number your Zelle is under.",
      )
      .nullable()
      .optional(),
  ),
  zelleName: optionalText(80),
  checkPayableTo: optionalText(80),
  checkDeliverTo: optionalText(240),
  otherPayLabel: optionalText(30),
  otherPayDetails: optionalText(240),
  bankFeePaidBy: z.enum(["OWNER", "TENANT"]).optional(),
});
export type PaySettingsPatch = z.infer<typeof paySettingsSchema>;

const cents = z
  .number({ invalid_type_error: "Enter the amount." })
  .int("Enter the amount.")
  .positive("Enter the amount.")
  .max(100_000_000, "That amount is too large.");

const day = (message: string) =>
  z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, message)
    .refine((s) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)), message)
    .transform((s) => new Date(`${s}T00:00:00Z`));

/** A tenant says they sent money themselves. */
export const reportPaymentSchema = z.object({
  way: z.enum(["zelle", "check", "other"], { message: "Pick how you paid." }),
  amountCents: cents,
  sentOn: day("Pick the day you sent it."),
});

/** A tenant starts a bank payment. */
export const bankPaymentSchema = z.object({ amountCents: cents });
