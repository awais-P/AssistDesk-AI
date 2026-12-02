import { mimeTypeForStoredFile, readLocalUpload, verifySignedUploadUrl } from "@/src/lib/uploads";

type UploadRouteContext = {
  params: Promise<{
    folder: string;
    file: string;
  }>;
};

export async function GET(request: Request, context: UploadRouteContext) {
  const { folder, file } = await context.params;

  if (folder === "attachments") {
    const searchParams = new URL(request.url).searchParams;

    if (!verifySignedUploadUrl(folder, file, searchParams)) {
      return new Response("Forbidden", { status: 403 });
    }
  }

  const content = await readLocalUpload(folder, file);

  if (!content) {
    return new Response("Not found", { status: 404 });
  }

  const mimeType = mimeTypeForStoredFile(file);
  const isImage = mimeType.startsWith("image/");

  return new Response(new Uint8Array(content), {
    headers: {
      "Content-Type": mimeType,
      "Content-Disposition": isImage ? "inline" : `attachment; filename="${file}"`,
      "Cache-Control":
        folder === "attachments" ? "private, no-store" : "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
