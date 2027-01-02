"use strict";
var __awaiter = (this && this.__awaiter) || function (thisArg, _arguments, P, generator) {
    function adopt(value) { return value instanceof P ? value : new P(function (resolve) { resolve(value); }); }
    return new (P || (P = Promise))(function (resolve, reject) {
        function fulfilled(value) { try { step(generator.next(value)); } catch (e) { reject(e); } }
        function rejected(value) { try { step(generator["throw"](value)); } catch (e) { reject(e); } }
        function step(result) { result.done ? resolve(result.value) : adopt(result.value).then(fulfilled, rejected); }
        step((generator = generator.apply(thisArg, _arguments || [])).next());
    });
};
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.sanitizeStorageSegment = sanitizeStorageSegment;
exports.sanitizeStorageFileName = sanitizeStorageFileName;
exports.buildBackblazeFolder = buildBackblazeFolder;
exports.buildBackblazeFilePath = buildBackblazeFilePath;
exports.authorizeB2 = authorizeB2;
exports.uploadFile = uploadFile;
exports.extractBackblazeFileName = extractBackblazeFileName;
exports.extractAttachmentUrls = extractAttachmentUrls;
exports.extractBackblazeUrlsFromHtml = extractBackblazeUrlsFromHtml;
exports.collectTicketFilesFromRecords = collectTicketFilesFromRecords;
exports.deleteFile = deleteFile;
exports.deleteFilesFromBackblaze = deleteFilesFromBackblaze;
const axios_1 = __importDefault(require("axios"));
const backblaze_b2_1 = __importDefault(require("backblaze-b2"));
const p_limit_1 = __importDefault(require("p-limit"));
const b2 = new backblaze_b2_1.default({
    applicationKeyId: process.env.BACKBLAZE_B2_KEY_ID,
    applicationKey: process.env.BACKBLAZE_B2_APPLICATION_KEY,
});
const testDirectAuth = () => __awaiter(void 0, void 0, void 0, function* () {
    var _a, _b;
    const keyId = process.env.BACKBLAZE_B2_KEY_ID;
    const appKey = process.env.BACKBLAZE_B2_APPLICATION_KEY;
    console.log("Testing direct auth...");
    console.log("Key ID exists:", !!keyId);
    console.log("App Key exists:", !!appKey);
    console.log("Key ID length:", keyId === null || keyId === void 0 ? void 0 : keyId.length);
    console.log("App Key length:", appKey === null || appKey === void 0 ? void 0 : appKey.length);
    if (!keyId || !appKey) {
        throw new Error("Missing Backblaze credentials in environment variables");
    }
    const credentials = Buffer.from(`${keyId}:${appKey}`).toString("base64");
    try {
        const res = yield axios_1.default.get("https://api.backblazeb2.com/b2api/v2/b2_authorize_account", {
            headers: {
                Authorization: `Basic ${credentials}`,
            },
            timeout: 30000,
        });
        console.log("Direct auth successful");
        return res.data;
    }
    catch (err) {
        console.error("Auth failed directly:", err.message);
        console.error("Response data:", (_a = err.response) === null || _a === void 0 ? void 0 : _a.data);
        console.error("Response status:", (_b = err.response) === null || _b === void 0 ? void 0 : _b.status);
        throw err;
    }
});
function sanitizeStorageSegment(value, fallback = "general") {
    const cleaned = String(value !== null && value !== void 0 ? value : "")
        .trim()
        .replace(/[^a-zA-Z0-9._-]+/g, "_")
        .replace(/^_+|_+$/g, "");
    return cleaned || fallback;
}
function sanitizeStorageFileName(originalName, fallback = "file") {
    const raw = String(originalName !== null && originalName !== void 0 ? originalName : "").trim();
    if (!raw)
        return fallback;
    const cleaned = raw
        .replace(/[^a-zA-Z0-9._-]+/g, "_")
        .replace(/^_+|_+$/g, "");
    return cleaned || fallback;
}
function buildBackblazeFolder(category, identifier) {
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
function buildBackblazeFilePath(category, identifier, originalName, uniquePrefix = Date.now()) {
    const folder = buildBackblazeFolder(category, identifier);
    const safeFile = sanitizeStorageFileName(originalName, "file");
    return `${folder}/${uniquePrefix}_${safeFile}`;
}
function authorizeB2() {
    return __awaiter(this, void 0, void 0, function* () {
        yield b2.authorize();
    });
}
function uploadFile(fileBuffer, fileName, mimeType) {
    return __awaiter(this, void 0, void 0, function* () {
        yield authorizeB2();
        const { data: { uploadUrl, authorizationToken }, } = yield b2.getUploadUrl({
            bucketId: process.env.BACKBLAZE_B2_BUCKET_ID,
        });
        yield b2.uploadFile({
            uploadUrl,
            uploadAuthToken: authorizationToken,
            fileName,
            data: fileBuffer,
            mime: mimeType || "application/octet-stream",
        });
        return `${process.env.BACKBLAZE_BUCKET_URL}/${fileName}`;
    });
}
function safeDecodeUriComponent(value) {
    try {
        return decodeURIComponent(value);
    }
    catch (_a) {
        return value;
    }
}
function extractBackblazeFileName(filePathOrUrl) {
    if (!filePathOrUrl || typeof filePathOrUrl !== "string")
        return null;
    const trimmed = filePathOrUrl.trim();
    if (!trimmed)
        return null;
    const bucketUrl = (process.env.BACKBLAZE_BUCKET_URL || "").replace(/\/+$/, "");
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
            }
            else if (bucketName && pathname.startsWith(`${bucketName}/`)) {
                pathname = pathname.slice(`${bucketName}/`.length);
            }
            return pathname ? safeDecodeUriComponent(pathname) : null;
        }
        catch (_a) {
            return null;
        }
    }
    return safeDecodeUriComponent(trimmed.replace(/^\/+/, ""));
}
function extractAttachmentUrls(raw) {
    if (!raw || typeof raw !== "string")
        return [];
    const trimmed = raw.trim();
    if (!trimmed)
        return [];
    try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) {
            return parsed.filter((u) => typeof u === "string" && !!u);
        }
        if (typeof parsed === "string" && parsed) {
            return [parsed];
        }
    }
    catch (_a) {
        if (/^https?:\/\//i.test(trimmed) || trimmed.includes("/")) {
            return [trimmed];
        }
    }
    return [];
}
function extractBackblazeUrlsFromHtml(html) {
    if (!html || typeof html !== "string")
        return [];
    const urls = [];
    const srcRegex = /<img[^>]+src=["']([^"']+)["']/gi;
    let match;
    while ((match = srcRegex.exec(html)) !== null) {
        if (match[1] && extractBackblazeFileName(match[1])) {
            urls.push(match[1]);
        }
    }
    return urls;
}
function collectTicketFilesFromRecords(tickets) {
    const files = [];
    for (const ticket of tickets) {
        files.push(...extractAttachmentUrls(ticket.attachment_urls));
        files.push(...extractBackblazeUrlsFromHtml(ticket.description));
        if (ticket.ticket_attachments) {
            for (const att of ticket.ticket_attachments) {
                if (att.file_path)
                    files.push(att.file_path);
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
function deleteSingleAuthorizedFile(filePathOrUrl) {
    return __awaiter(this, void 0, void 0, function* () {
        var _a, _b;
        const fileName = extractBackblazeFileName(filePathOrUrl);
        if (!fileName)
            return;
        const bucketId = process.env.BACKBLAZE_B2_BUCKET_ID;
        let nextFileName = fileName;
        let nextFileId = undefined;
        let deletedAny = false;
        do {
            const listParams = {
                bucketId,
                prefix: fileName,
                maxFileCount: 100,
            };
            if (nextFileName)
                listParams.startFileName = nextFileName;
            if (nextFileId)
                listParams.startFileId = nextFileId;
            const response = yield b2.listFileVersions(listParams);
            const files = ((_a = response.data) === null || _a === void 0 ? void 0 : _a.files) || [];
            const matchingVersions = files.filter((f) => f.fileName === fileName);
            for (const file of matchingVersions) {
                yield b2.deleteFileVersion({
                    fileId: file.fileId,
                    fileName: file.fileName,
                });
                deletedAny = true;
            }
            const lastInPage = files[files.length - 1];
            if (((_b = response.data) === null || _b === void 0 ? void 0 : _b.nextFileName) &&
                lastInPage &&
                lastInPage.fileName === fileName) {
                nextFileName = response.data.nextFileName;
                nextFileId = response.data.nextFileId;
            }
            else {
                nextFileName = undefined;
                nextFileId = undefined;
            }
        } while (nextFileName);
        if (!deletedAny) {
            console.warn(`File not found in Backblaze bucket: ${fileName}`);
        }
        else {
            console.log(`✅ Deleted from Backblaze: ${fileName}`);
        }
    });
}
function deleteFile(filePathOrUrl) {
    return __awaiter(this, void 0, void 0, function* () {
        if (!extractBackblazeFileName(filePathOrUrl))
            return;
        yield authorizeB2();
        yield deleteSingleAuthorizedFile(filePathOrUrl);
    });
}
const b2DeleteLimit = (0, p_limit_1.default)(5);
function deleteFilesFromBackblaze(filePathsOrUrls) {
    return __awaiter(this, void 0, void 0, function* () {
        const uniqueFileNames = Array.from(new Set(filePathsOrUrls
            .map((item) => extractBackblazeFileName(item))
            .filter((name) => Boolean(name))));
        if (uniqueFileNames.length === 0)
            return;
        try {
            yield authorizeB2();
            yield Promise.allSettled(uniqueFileNames.map((fileName) => b2DeleteLimit(() => deleteSingleAuthorizedFile(fileName).catch((err) => {
                console.error(`❌ Failed to delete ${fileName} from Backblaze:`, (err === null || err === void 0 ? void 0 : err.message) || err);
            }))));
        }
        catch (err) {
            console.error("❌ Backblaze authorization failed during file cleanup:", (err === null || err === void 0 ? void 0 : err.message) || err);
        }
    });
}
