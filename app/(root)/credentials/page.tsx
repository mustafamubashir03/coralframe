import { redirect } from "next/navigation";
import { getCurrentUser } from "@/app/modules/auth/actions";
import { CredentialsClient } from "@/app/modules/credentials/components/credentials-manager";

// Reads the session via headers(); never prerender this route.
export const instant = false;

export const metadata = {
  title: "Credentials",
};

export default async function CredentialsPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/sign-in");

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-6 sm:px-6 sm:py-8">
          <CredentialsClient />
    </div>
  );
}
