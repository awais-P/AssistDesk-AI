-- AlterTable
ALTER TABLE "KnowledgeSource"
ADD COLUMN "storageUrl" TEXT;

-- AlterTable
ALTER TABLE "ChatSession"
ADD COLUMN "teamReadAt" TIMESTAMP(3),
ADD COLUMN "visitorReadAt" TIMESTAMP(3),
ADD COLUMN "visitorLastSeenAt" TIMESTAMP(3),
ADD COLUMN "identityVerifiedAt" TIMESTAMP(3),
ADD COLUMN "pendingVerifyContactId" TEXT,
ADD COLUMN "pendingVerifyEmail" TEXT,
ADD COLUMN "verifyCodeHash" TEXT,
ADD COLUMN "verifyCodeExpiresAt" TIMESTAMP(3),
ADD COLUMN "verifyAttempts" INTEGER NOT NULL DEFAULT 0;

-- CreateIndex
CREATE INDEX "ChatSession_workspaceId_visitorLastSeenAt_idx"
ON "ChatSession"("workspaceId", "visitorLastSeenAt");
