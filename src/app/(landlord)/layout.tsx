import { requireOrg } from "@/lib/authz";
import { PortalShell } from "@/components/shells/portal-shell";
import { IconKeep, IconProperty, IconRent, IconTenants, IconWrench } from "@/components/icons";

// Money and people first: the two things an owner checks. Messages live
// with the tenant they belong to.
const NAV = [
  { href: "/landlord/dashboard", label: "Home", icon: <IconKeep className="h-4 w-4" /> },
  { href: "/landlord/rent", label: "Rent", icon: <IconRent className="h-4 w-4" /> },
  { href: "/landlord/tenants", label: "Tenants", icon: <IconTenants className="h-4 w-4" /> },
  { href: "/landlord/maintenance", label: "Repairs", icon: <IconWrench className="h-4 w-4" /> },
  { href: "/landlord/properties", label: "Properties", icon: <IconProperty className="h-4 w-4" /> },
];

export default async function LandlordLayout({ children }: { children: React.ReactNode }) {
  const session = await requireOrg("/landlord/dashboard");
  const orgName = session.orgs.find((o) => o.id === session.orgId)?.name;
  return (
    <PortalShell
      portalLabel="Landlord"
      userName={`${session.firstName} ${session.lastName}`}
      contextName={orgName}
      nav={NAV}
    >
      {children}
    </PortalShell>
  );
}
