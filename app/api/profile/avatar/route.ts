import { NextResponse } from "next/server";
import { auditUser } from "@/src/lib/audit";
import { getCurrentSession } from "@/src/lib/auth";
import { prisma } from "@/src/lib/prisma";
import { consumeRateLimit, RATE_LIMITS, tooManyRequests } from "@/src/lib/rate-limit";
import { imageMimeTypes, storeUpload } from "@/src/lib/uploads";

const MAX_AVATAR_BYTES = 2 * 1024 * 1024;

/** Uploads or replaces the signed-in user's profile avatar image (M7). */
export async function POST(request: Request) {
  const session = await getCurrentSession();

  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const limit = await consumeRateLimit(`profile-avatar:${session.user.id}`, RATE_LIMITS.chatAttachmentPerUser);

  if (!limit.allowed) {
    return tooManyRequests(limit, "You're uploading images too quickly.");
  }

  const formData = await request.formData().catch(() => null);
  const file = formData?.get("file");

  if (!(file instanceof File)) {
    return NextResponse.json({ error: "Choose a PNG, JPG, GIF, or WebP image to upload." }, { status: 400 });
  }

  try {
    const uploaded = await storeUpload({
      file,
      folder: "avatars",
      allowedMimeTypes: imageMimeTypes,
      maxBytes: MAX_AVATAR_BYTES,
    });

    const user = await prisma.user.update({
      where: { id: session.user.id },
      data: { avatarUrl: uploaded.url },
      select: { id: true, avatarUrl: true },
    });

    await auditUser(session.user, {
      action: "profile.avatar_updated",
      category: "users",
      summary: `${session.user.fullName} updated their profile avatar`,
      targetType: "user",
      targetId: session.user.id,
      request,
    });

    return NextResponse.json({ avatarUrl: user.avatarUrl });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? `${error.message} Supported formats: PNG, JPG, GIF, or WebP up to 2 MB.`
            : "Unable to upload this avatar.",
      },
      { status: 400 },
    );
  }
}

/** Removes the signed-in user's profile avatar image. */
export async function DELETE(request: Request) {
  const session = await getCurrentSession();

  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  await prisma.user.update({
    where: { id: session.user.id },
    data: { avatarUrl: null },
    select: { id: true },
  });

  await auditUser(session.user, {
    action: "profile.avatar_removed",
    category: "users",
    summary: `${session.user.fullName} removed their profile avatar`,
    targetType: "user",
    targetId: session.user.id,
    request,
  });

  return NextResponse.json({ avatarUrl: null });
}
