-- Allow attaching multiple AI agents to a knowledge source.
CREATE TABLE "KnowledgeSourceAgent" (
    "id" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "agentId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "KnowledgeSourceAgent_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "KnowledgeSourceAgent_sourceId_agentId_key" ON "KnowledgeSourceAgent"("sourceId", "agentId");
CREATE INDEX "KnowledgeSourceAgent_agentId_idx" ON "KnowledgeSourceAgent"("agentId");

ALTER TABLE "KnowledgeSourceAgent"
ADD CONSTRAINT "KnowledgeSourceAgent_sourceId_fkey"
FOREIGN KEY ("sourceId") REFERENCES "KnowledgeSource"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "KnowledgeSourceAgent"
ADD CONSTRAINT "KnowledgeSourceAgent_agentId_fkey"
FOREIGN KEY ("agentId") REFERENCES "AIAgent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Preserve any existing single-agent assignments.
INSERT INTO "KnowledgeSourceAgent" ("id", "sourceId", "agentId")
SELECT 'ksa_' || md5("id" || ':' || "agentId"), "id", "agentId"
FROM "KnowledgeSource"
WHERE "agentId" IS NOT NULL
ON CONFLICT ("sourceId", "agentId") DO NOTHING;
