-- Allow nullable unlimited maxAiMessages and track default prompt seeding once per workspace
ALTER TABLE "Chatbot" ALTER COLUMN "maxAiMessages" DROP NOT NULL;
ALTER TABLE "WorkspaceSetting" ADD COLUMN "promptsSeeded" BOOLEAN NOT NULL DEFAULT false;
