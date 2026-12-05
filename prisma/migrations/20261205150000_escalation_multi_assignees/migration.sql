-- AlterTable
ALTER TABLE "Escalation"
ADD COLUMN "assigneeIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
