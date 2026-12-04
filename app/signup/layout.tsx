import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Create your account",
  description: "Start with AssistDesk: AI support agents on your website, WhatsApp, Slack and email, trained on your own knowledge.",
  alternates: { canonical: "/signup" },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
