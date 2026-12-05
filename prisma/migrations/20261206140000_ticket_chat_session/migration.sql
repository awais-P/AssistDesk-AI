-- Required feature (6 Dec): a ticket opened from a chat remembers that chat, so the
-- team's replies go back to the customer there.
ALTER TABLE "Ticket" ADD COLUMN "sessionId" TEXT;

CREATE INDEX "Ticket_sessionId_idx" ON "Ticket"("sessionId");

ALTER TABLE "Ticket" ADD CONSTRAINT "Ticket_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "ChatSession"("id") ON DELETE SET NULL ON UPDATE CASCADE;
