-- CreateEnum
CREATE TYPE "TicketType" AS ENUM ('SUPPORT', 'SALES');

-- AlterTable
ALTER TABLE "Ticket" ADD COLUMN     "customFields" JSONB,
ADD COLUMN     "customStatus" TEXT,
ADD COLUMN     "requesterPhone" TEXT,
ADD COLUMN     "type" "TicketType" NOT NULL DEFAULT 'SUPPORT';

-- AlterTable
ALTER TABLE "WorkspaceSetting" ADD COLUMN     "salesTicketFields" JSONB,
ADD COLUMN     "salesTicketStatuses" JSONB;

-- CreateIndex
CREATE INDEX "Ticket_workspaceId_type_createdAt_idx" ON "Ticket"("workspaceId", "type", "createdAt");
