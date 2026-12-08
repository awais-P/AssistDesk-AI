-- Custom (OpenAI-compatible) AI provider: the base URL the agent calls.
ALTER TABLE "AIAgent" ADD COLUMN "baseUrl" TEXT;
