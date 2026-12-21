import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/app/modules/auth/actions";
import { isDemoWorkspaceUser } from "@/lib/platform-connections";
import { DemoWorkspaceSettings } from "@/app/modules/settings/components/demo-workspace-settings";

export const metadata: Metadata = { title: "Demo workspace settings" };
export const instant = false;

export default async function SettingsPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/sign-in");
  // Demo workspace settings are isolated to the designated demo account.
  if (!isDemoWorkspaceUser(user.id)) notFound();
  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-6 sm:px-6 sm:py-8">
      <DemoWorkspaceSettings />
    </div>
  );
}
