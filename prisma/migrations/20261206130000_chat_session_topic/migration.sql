-- Required features: the conversation's current topic and when it last changed.
ALTER TABLE "ChatSession" ADD COLUMN "topic" TEXT;
ALTER TABLE "ChatSession" ADD COLUMN "topicUpdatedAt" TIMESTAMP(3);
