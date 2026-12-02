-- DATA-07: Index Integration.webhookSecret for inbound email & webhook lookups.
CREATE INDEX "Integration_webhookSecret_idx" ON "Integration"("webhookSecret");
