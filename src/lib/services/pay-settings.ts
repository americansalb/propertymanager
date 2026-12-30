/**
 * How tenants pay an owner: the owner's Zelle, where a check goes, a way of
 * their own, and who covers the fee on a bank payment. A way is offered to
 * tenants as soon as its details are filled in.
 */
import { prisma } from "@/lib/db";
import { audit } from "@/lib/audit";
import type { OrgCtx } from "@/lib/authz/api";
import { feePayerFor, offeredWays, type PaySettings, type PayWay } from "@/lib/pay-ways";
import { getBankStatus, type BankStatus } from "@/lib/services/bank-status";
import type { PaySettingsPatch } from "@/lib/validation/pay-settings";

const SELECT = {
  zelleContact: true,
  zelleName: true,
  checkPayableTo: true,
  checkDeliverTo: true,
  otherPayLabel: true,
  otherPayDetails: true,
  bankFeePaidBy: true,
} as const;

export type OwnerPaySettings = PaySettings & { ways: PayWay[]; bank: BankStatus };

export async function getPaySettings(ctx: OrgCtx): Promise<OwnerPaySettings> {
  const [org, bank] = await Promise.all([
    prisma.organization.findUniqueOrThrow({ where: { id: ctx.orgId }, select: SELECT }),
    getBankStatus(ctx.orgId),
  ]);
  return { ...org, ways: offeredWays(org, bank.ready), bank };
}

export async function updatePaySettings(ctx: OrgCtx, patch: PaySettingsPatch) {
  const data = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
  if (Object.keys(data).length === 0) return;
  await prisma.organization.update({ where: { id: ctx.orgId }, data });
  void audit({
    actorUserId: ctx.userId,
    orgId: ctx.orgId,
    action: "org.pay_settings",
    entityType: "Organization",
    entityId: ctx.orgId,
    meta: { fields: Object.keys(data) },
  });
}

/** What a tenant needs to pay their landlord: only the ways on offer. */
export type TenantPayOptions = PaySettings & { ways: PayWay[]; orgName: string };

export async function getTenantPayOptions(orgId: string): Promise<TenantPayOptions> {
  const [org, bank] = await Promise.all([
    prisma.organization.findUniqueOrThrow({
      where: { id: orgId },
      select: { ...SELECT, name: true },
    }),
    getBankStatus(orgId),
  ]);
  const { name, ...settings } = org;
  return {
    ...settings,
    // Who really pays: a tenant only ever pays the fee while a free way is on.
    bankFeePaidBy: feePayerFor(settings),
    ways: offeredWays(settings, bank.ready),
    orgName: name,
  };
}
