import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { prisma } from "@/src/lib/prisma";

/**
 * Module 3 plan limits on the chatbots route: the limit caps how many chatbots a workspace
 * has, but saving changes to a chatbot that already exists is always allowed.
 */

delete process.env.STRIPE_SECRET_KEY;

type SignedIn = { user: { id: string; role: string; workspaceId: string; fullName: string; email: string; customRole: null } };
const signedIn: { current: SignedIn | null } = { current: null };

vi.mock("@/src/lib/auth", async (original) => ({
  ...(await original<typeof import("@/src/lib/auth")>()),
  getCurrentSession: async () => signedIn.current,
}));

const billing = await import("@/src/lib/billing");
const chatbotsRoute = await import("@/app/api/chatbots/route");

const suffix = Date.now().toString(36);
let workspaceId = "";
let agentId = "";
let chatbotId = "";

const save = (body: Record<string, unknown>) =>
  chatbotsRoute.POST(new Request("http://localhost/api/chatbots", { method: "POST", body: JSON.stringify(body) }));

beforeAll(async () => {
  workspaceId = (await prisma.workspace.create({ data: { name: `Bot limit ${suffix}`, slug: `bot-limit-${suffix}` } })).id;
  const adminId = (await prisma.user.create({ data: { workspaceId, fullName: "Bilal Admin", username: `bot-limit-${suffix}`, email: `bot-limit-${suffix}@example.com`, role: "ADMIN" } })).id;
  agentId = (await prisma.aIAgent.create({ data: { workspaceId, name: "Limit agent", provider: "Default", model: "groq/llama-3.3-70b-versatile", status: "ACTIVE" } })).id;
  signedIn.current = { user: { id: adminId, role: "ADMIN", workspaceId, fullName: "Bilal Admin", email: `bot-limit-${suffix}@example.com`, customRole: null } };

  // A trial that has ended leaves the workspace on Free: one chatbot.
  await billing.startTrial(workspaceId);
  await prisma.subscription.update({ where: { workspaceId }, data: { trialEndsAt: new Date(Date.now() - 1000) } });
});

afterAll(async () => {
  await prisma.workspace.deleteMany({ where: { id: workspaceId } });
  await prisma.$disconnect();
});

describe("IT-43 chatbot plan limit - Module 3 FE-2, Module 5 FE-1", () => {
  it("IT-43.01 the first chatbot is created on the Free plan", async () => {
    const created = await save({ name: "Website Chat", agentId, allowedDomains: ["example.com"] });
    expect(created.status).toBe(200);
    chatbotId = (await created.json()).chatbot.id;
  });

  it("IT-43.02 a second chatbot is refused with the plan limit message", async () => {
    const refused = await save({ name: "Second Chat", agentId, allowedDomains: ["example.com"] });
    expect(refused.status).toBe(402);
    expect(await refused.json()).toMatchObject({ code: "plan_limit" });
    expect(await prisma.chatbot.count({ where: { workspaceId } })).toBe(1);
  });

  it("IT-43.03 saving changes to the existing chatbot still works at the limit", async () => {
    const updated = await save({ id: chatbotId, name: "Website Chat (renamed)", agentId, allowedDomains: ["example.com"] });
    expect(updated.status).toBe(200);
    expect((await updated.json()).chatbot.name).toBe("Website Chat (renamed)");
  });
});
