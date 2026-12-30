import { requireOrg } from "@/lib/authz";
import { listOpenUnits } from "@/lib/services/tenants";
import { formatCents } from "@/lib/money";
import { BackLink, Button, RowCard, RowLink } from "@/components/ui";

export const metadata = { title: "Add a tenant" };

/** A tenant goes into a home: pick the home, and its page starts the lease. */
export default async function AddTenantPage() {
  const session = await requireOrg("/landlord/tenants/new");
  const units = await listOpenUnits({ userId: session.userId, orgId: session.orgId });

  return (
    <div className="mx-auto max-w-3xl">
      <BackLink href="/landlord/tenants">Tenants</BackLink>
      <h1 className="mt-1 text-3xl font-semibold tracking-tight text-stone-900">
        {units.length === 0 ? "Every home has a tenant" : "Which home are they moving into?"}
      </h1>

      {units.length === 0 ? (
        <section className="mt-5 rounded-2xl border border-stone-200 bg-white p-5 sm:p-6">
          <p className="text-stone-700">
            To add someone new, add the home they live in first.
          </p>
          <div className="mt-4">
            <Button href="/landlord/properties/new" variant="accent">
              Add a property
            </Button>
          </div>
        </section>
      ) : (
        <>
          <p className="mt-1 text-stone-600">
            Its page asks for the rent and their email, then sends them a link.
          </p>
          <RowCard>
            {units.map((u) => (
              <li key={u.unitId}>
                <RowLink
                  href={`/landlord/properties/${u.propertyId}/units/${u.unitId}`}
                  title={u.place}
                  sub={
                    u.marketRentCents != null
                      ? `Asking ${formatCents(u.marketRentCents)} a month`
                      : "No asking rent set yet"
                  }
                />
              </li>
            ))}
          </RowCard>
        </>
      )}
    </div>
  );
}
