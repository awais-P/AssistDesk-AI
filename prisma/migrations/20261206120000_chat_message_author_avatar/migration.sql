-- Required features: the team member's profile picture on their chat messages.
ALTER TABLE "ChatMessage" ADD COLUMN "authorAvatarUrl" TEXT;
