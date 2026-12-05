import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getCurrentSession } from "@/src/lib/auth";
import { getWorkspaceSetupState } from "@/src/lib/setup";
import { SetupWizard } from "@/src/components/setup/setup-wizard";

export const metadata: Metadata = {
  title: "Set up your workspace",
  robots: { index: false, follow: false },
};

export default async function SetupPage() {
  const session = await getCurrentSession({ allowUnverified: true });

  if (!session) {
    redirect("/login");
  }

  if (!session.user.isEmailVerified && !session.user.emailVerified) {
    redirect(`/verify-email?pending=true&email=${encodeURIComponent(session.user.email)}`);
  }

  if (session.user.role !== "OWNER" && session.user.role !== "ADMIN") {
    redirect("/dashboard");
  }

  const setupState = await getWorkspaceSetupState(session.user.workspaceId);

  if (!setupState) {
    redirect("/login");
  }

  return (
    <SetupWizard
      user={{
        fullName: session.user.fullName,
        email: session.user.email,
      }}
      initialState={setupState}
    />
  );
}
