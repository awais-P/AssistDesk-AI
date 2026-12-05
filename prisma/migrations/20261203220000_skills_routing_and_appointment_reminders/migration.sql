-- AlterTable
ALTER TABLE "User"
ADD COLUMN "skills" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "WorkspaceSetting"
ADD COLUMN "escalationSkillRules" JSONB,
ADD COLUMN "appointmentReminderMinutes" INTEGER NOT NULL DEFAULT 60;

-- AlterTable
ALTER TABLE "Appointment"
ADD COLUMN "reminderSentAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "Appointment_status_startsAt_reminderSentAt_idx"
ON "Appointment"("status", "startsAt", "reminderSentAt");
