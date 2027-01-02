import axios from "axios";
import B2 from "backblaze-b2";
import pLimit from "p-limit";

const b2 = new B2({
  applicationKeyId: process.env.BACKBLAZE_B2_KEY_ID as string,
  applicationKey: process.env.BACKBLAZE_B2_APPLICATION_KEY as string,
});

const testDirectAuth = async () => {
  const keyId = process.env.BACKBLAZE_B2_KEY_ID;
  const appKey = process.env.BACKBLAZE_B2_APPLICATION_KEY;

  console.log("Testing direct auth...");
  console.log("Key ID exists:", !!keyId);
  console.log("App Key exists:", !!appKey);
  console.log("Key ID length:", keyId?.length);
  console.log("App Key length:", appKey?.length);

  if (!keyId || !appKey) {
    throw new Error("Missing Backblaze credentials in environment variables");
  }

  const credentials = Buffer.from(`${keyId}:${appKey}`).toString("base64");

  try {
    const res = await axios.get(
      "https://api.backblazeb2.com/b2api/v2/b2_authorize_account",
      {
        headers: {
          Authorization: `Basic ${credentials}`,
        },
        timeout: 30000,
      }
    );
    console.log("Direct auth successful");
    return res.data;
  } catch (err: any) {
    console.error("Auth failed directly:", err.message);
    console.error("Response data:", err.response?.data);
    console.error("Response status:", err.response?.status);
    throw err;
  }
};
export type BackblazeFolderCategory =
  | "ticket-attachment"
  | "ticket-inline-image"
  | "ticket-comment-attachment"
  | "ticket-comment-inline-image"
  | "email-inbound-attachment"
  | "email-inbound-inline-image"
  | "user-avatar"
  | "user-signature"
  | "company-signature"
  | "company-footer";

export function sanitizeStorageSegment(
  value?: string | number | null,
  fallback = "general",
): string {
  const cleaned = String(value ?? "")
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return cleaned || fallback;
}

export function sanitizeStorageFileName(
  originalName?: string | null,
  fallback = "file",
): string {
  const raw = String(originalName ?? "").trim();
  if (!raw) return fallback;
  const cleaned = raw
    .replace(/[^a-zA-Z0-9._-]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return cleaned || fallback;
}

export function buildBackblazeFolder(
  category: BackblazeFolderCategory,
  identifier?: string | number | null,
): string {
  const idSegment = sanitizeStorageSegment(identifier, "general");

  switch (category) {
    case "ticket-attachment":
      return `tickets/${idSegment}/attachments`;
    case "ticket-inline-image":
      return `tickets/${idSegment}/inline-images`;
    case "ticket-comment-attachment":
      return `tickets/${idSegment}/comments/attachments`;
    case "ticket-comment-inline-image":
      return `tickets/${idSegment}/comments/inline-images`;
    case "email-inbound-attachment":
      return `emails/inbound/${idSegment}/attachments`;
    case "email-inbound-inline-image":
      return `emails/inbound/${idSegment}/inline-images`;
    case "user-avatar":
      return `users/${idSegment}/avatars`;
    case "user-signature":
      return `users/${idSegment}/signatures`;
    case "company-signature":
      return `companies/${idSegment}/signatures`;
    case "company-footer":
      return `companies/${idSegment}/footers`;
  }
}

export function buildBackblazeFilePath(
  category: BackblazeFolderCategory,
  identifier: string | number | null | undefined,
  originalName?: string | null,
  uniquePrefix: string | number = Date.now(),
): string {
  const folder = buildBackblazeFolder(category, identifier);
  const safeFile = sanitizeStorageFileName(originalName, "file");
  return `${folder}/${uniquePrefix}_${safeFile}`;
}

export async function authorizeB2(): Promise<void> {
  await b2.authorize();
}

export async function uploadFile(
  fileBuffer: Buffer,
  fileName: string,
  mimeType: string
): Promise<string> {
  await authorizeB2();

  const {
    data: { uploadUrl, authorizationToken },
  } = await b2.getUploadUrl({
    bucketId: process.env.BACKBLAZE_B2_BUCKET_ID as string,
  });

  await b2.uploadFile({
    uploadUrl,
    uploadAuthToken: authorizationToken,
    fileName,
    data: fileBuffer,
    mime: mimeType || "application/octet-stream",
  });

  return `${process.env.BACKBLAZE_BUCKET_URL}/${fileName}`;
}

function safeDecodeUriComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function extractBackblazeFileName(
  filePathOrUrl?: string | null,
): string | null {
  if (!filePathOrUrl || typeof filePathOrUrl !== "string") return null;

  const trimmed = filePathOrUrl.trim();
  if (!trimmed) return null;

  const bucketUrl = (process.env.BACKBLAZE_BUCKET_URL || "").replace(
    /\/+$/,
    "",
  );
  if (bucketUrl && trimmed.startsWith(`${bucketUrl}/`)) {
    return safeDecodeUriComponent(trimmed.slice(bucketUrl.length + 1));
  }

  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      let isBucketHost = parsed.hostname.endsWith("backblazeb2.com");
      if (!isBucketHost && bucketUrl) {
        isBucketHost = parsed.hostname === new URL(bucketUrl).hostname;
      }
      if (!isBucketHost) {
        return null;
      }

      let pathname = parsed.pathname.replace(/^\/+/, "");
      const bucketName = process.env.BACKBLAZE_B2_BUCKET_NAME;
      // Handle native B2 URL format: /file/<bucketName>/<fileName>
      if (bucketName && pathname.startsWith(`file/${bucketName}/`)) {
        pathname = pathname.slice(`file/${bucketName}/`.length);
      } else if (bucketName && pathname.startsWith(`${bucketName}/`)) {
        pathname = pathname.slice(`${bucketName}/`.length);
      }
      return pathname ? safeDecodeUriComponent(pathname) : null;
    } catch {
      return null;
    }
  }

  return safeDecodeUriComponent(trimmed.replace(/^\/+/, ""));
}

export function extractAttachmentUrls(raw?: string | null): string[] {
  if (!raw || typeof raw !== "string") return [];
  const trimmed = raw.trim();
  if (!trimmed) return [];

  try {
    const parsed = JSON.parse(trimmed);
    if (Array.isArray(parsed)) {
      return parsed.filter((u): u is string => typeof u === "string" && !!u);
    }
    if (typeof parsed === "string" && parsed) {
      return [parsed];
    }
  } catch {
    if (/^https?:\/\//i.test(trimmed) || trimmed.includes("/")) {
      return [trimmed];
    }
  }

  return [];
}

export function extractBackblazeUrlsFromHtml(html?: string | null): string[] {
  if (!html || typeof html !== "string") return [];
  const urls: string[] = [];
  const srcRegex = /<img[^>]+src=["']([^"']+)["']/gi;
  let match: RegExpExecArray | null;
  while ((match = srcRegex.exec(html)) !== null) {
    if (match[1] && extractBackblazeFileName(match[1])) {
      urls.push(match[1]);
    }
  }
  return urls;
}

export function collectTicketFilesFromRecords(
  tickets: Array<{
    attachment_urls?: string | null;
    description?: string | null;
    ticket_attachments?: Array<{ file_path?: string | null }>;
    ticket_comments?: Array<{
      attachment_urls?: string | null;
      comment_text?: string | null;
    }>;
  }>,
): string[] {
  const files: string[] = [];

  for (const ticket of tickets) {
    files.push(...extractAttachmentUrls(ticket.attachment_urls));
    files.push(...extractBackblazeUrlsFromHtml(ticket.description));

    if (ticket.ticket_attachments) {
      for (const att of ticket.ticket_attachments) {
        if (att.file_path) files.push(att.file_path);
      }
    }

    if (ticket.ticket_comments) {
      for (const comment of ticket.ticket_comments) {
        files.push(...extractAttachmentUrls(comment.attachment_urls));
        files.push(...extractBackblazeUrlsFromHtml(comment.comment_text));
      }
    }
  }

  return files;
}

async function deleteSingleAuthorizedFile(filePathOrUrl: string): Promise<void> {
  const fileName = extractBackblazeFileName(filePathOrUrl);
  if (!fileName) return;

  const bucketId = process.env.BACKBLAZE_B2_BUCKET_ID as string;
  let nextFileName: string | undefined = fileName;
  let nextFileId: string | undefined = undefined;
  let deletedAny = false;

  do {
    const listParams: any = {
      bucketId,
      prefix: fileName,
      maxFileCount: 100,
    };
    if (nextFileName) listParams.startFileName = nextFileName;
    if (nextFileId) listParams.startFileId = nextFileId;

    const response = await b2.listFileVersions(listParams);
    const files = response.data?.files || [];
    const matchingVersions = files.filter((f: any) => f.fileName === fileName);

    for (const file of matchingVersions) {
      await b2.deleteFileVersion({
        fileId: file.fileId,
        fileName: file.fileName,
      });
      deletedAny = true;
    }

    const lastInPage = files[files.length - 1];
    if (
      response.data?.nextFileName &&
      lastInPage &&
      lastInPage.fileName === fileName
    ) {
      nextFileName = response.data.nextFileName;
      nextFileId = response.data.nextFileId;
    } else {
      nextFileName = undefined;
      nextFileId = undefined;
    }
  } while (nextFileName);

  if (!deletedAny) {
    console.warn(`File not found in Backblaze bucket: ${fileName}`);
  } else {
    console.log(`✅ Deleted from Backblaze: ${fileName}`);
  }
}

export async function deleteFile(filePathOrUrl: string): Promise<void> {
  if (!extractBackblazeFileName(filePathOrUrl)) return;
  await authorizeB2();
  await deleteSingleAuthorizedFile(filePathOrUrl);
}

const b2DeleteLimit = pLimit(5);

export async function deleteFilesFromBackblaze(
  filePathsOrUrls: (string | null | undefined)[],
): Promise<void> {
  const uniqueFileNames = Array.from(
    new Set(
      filePathsOrUrls
        .map((item) => extractBackblazeFileName(item))
        .filter((name): name is string => Boolean(name)),
    ),
  );

  if (uniqueFileNames.length === 0) return;

  try {
    await authorizeB2();
    await Promise.allSettled(
      uniqueFileNames.map((fileName) =>
        b2DeleteLimit(() =>
          deleteSingleAuthorizedFile(fileName).catch((err) => {
            console.error(
              `❌ Failed to delete ${fileName} from Backblaze:`,
              err?.message || err,
            );
          }),
        ),
      ),
    );
  } catch (err: any) {
    console.error(
      "❌ Backblaze authorization failed during file cleanup:",
      err?.message || err,
    );
  }
}
