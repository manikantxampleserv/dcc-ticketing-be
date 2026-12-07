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
exports.ensureUserSignatureColumn = ensureUserSignatureColumn;
exports.ensureCompanySignatureColumn = ensureCompanySignatureColumn;
exports.ensureCompanyFooterColumn = ensureCompanyFooterColumn;
exports.getCompanySignature = getCompanySignature;
exports.getCompanyFooter = getCompanyFooter;
exports.getUserSignatureById = getUserSignatureById;
exports.processSignatureHtml = processSignatureHtml;
exports.formatUserSignatureHtml = formatUserSignatureHtml;
exports.formatCompanyFooterHtml = formatCompanyFooterHtml;
const prisma_config_1 = __importDefault(require("./prisma.config"));
const emailImageExtractor_1 = require("../types/emailImageExtractor");
let columnChecked = false;
let companyColumnChecked = false;
let companyFooterColumnChecked = false;
/**
 * Ensures `users.signature` exists in SQL Server without requiring manual migration.
 */
function ensureUserSignatureColumn() {
    return __awaiter(this, void 0, void 0, function* () {
        if (columnChecked)
            return;
        try {
            yield prisma_config_1.default.$executeRawUnsafe("IF COL_LENGTH('users', 'signature') IS NULL ALTER TABLE users ADD signature NVARCHAR(MAX) NULL;");
            columnChecked = true;
        }
        catch (err) {
            console.warn("⚠️ Could not verify users.signature column:", err);
        }
    });
}
/**
 * Ensures `companies.signature` exists in SQL Server without requiring manual migration.
 */
function ensureCompanySignatureColumn() {
    return __awaiter(this, void 0, void 0, function* () {
        if (companyColumnChecked)
            return;
        try {
            yield prisma_config_1.default.$executeRawUnsafe("IF COL_LENGTH('companies', 'signature') IS NULL ALTER TABLE companies ADD signature NVARCHAR(MAX) NULL;");
            companyColumnChecked = true;
        }
        catch (err) {
            console.warn("⚠️ Could not verify companies.signature column:", err);
        }
    });
}
/**
 * Ensures `companies.footer` exists in SQL Server without requiring manual migration.
 */
function ensureCompanyFooterColumn() {
    return __awaiter(this, void 0, void 0, function* () {
        if (companyFooterColumnChecked)
            return;
        try {
            yield prisma_config_1.default.$executeRawUnsafe("IF COL_LENGTH('companies', 'footer') IS NULL ALTER TABLE companies ADD footer NVARCHAR(MAX) NULL;");
            companyFooterColumnChecked = true;
        }
        catch (err) {
            console.warn("⚠️ Could not verify companies.footer column:", err);
        }
    });
}
/**
 * Resolves a company email signature or footer by explicit companyId, customer/domain match,
 * or default active company with a configured value.
 */
function resolveCompanyField(field_1, _a) {
    return __awaiter(this, arguments, void 0, function* (field, { companyId, requesterEmail, }) {
        var _b, _c, _d, _e, _f, _g, _h, _j;
        if (field === "signature") {
            yield ensureCompanySignatureColumn();
        }
        else {
            yield ensureCompanyFooterColumn();
        }
        try {
            if (companyId) {
                const rows = field === "signature"
                    ? yield prisma_config_1.default.$queryRaw `
              SELECT TOP 1 signature AS val FROM companies WHERE id = ${Number(companyId)}
            `
                    : yield prisma_config_1.default.$queryRaw `
              SELECT TOP 1 footer AS val FROM companies WHERE id = ${Number(companyId)}
            `;
                const val = (_c = (_b = rows === null || rows === void 0 ? void 0 : rows[0]) === null || _b === void 0 ? void 0 : _b.val) === null || _c === void 0 ? void 0 : _c.trim();
                if (val)
                    return val;
            }
            const email = (requesterEmail || "").trim().toLowerCase();
            if (email) {
                const customerCompanyRows = field === "signature"
                    ? yield prisma_config_1.default.$queryRaw `
              SELECT TOP 1 co.signature AS val
              FROM customers c
              INNER JOIN companies co ON co.id = c.company_id
              WHERE LOWER(c.email) = ${email}
                AND co.signature IS NOT NULL
                AND LTRIM(RTRIM(CAST(co.signature AS NVARCHAR(MAX)))) <> ''
            `
                    : yield prisma_config_1.default.$queryRaw `
              SELECT TOP 1 co.footer AS val
              FROM customers c
              INNER JOIN companies co ON co.id = c.company_id
              WHERE LOWER(c.email) = ${email}
                AND co.footer IS NOT NULL
                AND LTRIM(RTRIM(CAST(co.footer AS NVARCHAR(MAX)))) <> ''
            `;
                const custVal = (_e = (_d = customerCompanyRows === null || customerCompanyRows === void 0 ? void 0 : customerCompanyRows[0]) === null || _d === void 0 ? void 0 : _d.val) === null || _e === void 0 ? void 0 : _e.trim();
                if (custVal)
                    return custVal;
                const domain = email.includes("@") ? email.split("@")[1] : "";
                if (domain) {
                    const domainRows = field === "signature"
                        ? yield prisma_config_1.default.$queryRaw `
                SELECT TOP 1 signature AS val
                FROM companies
                WHERE LOWER(domain) = ${domain}
                  AND signature IS NOT NULL
                  AND LTRIM(RTRIM(CAST(signature AS NVARCHAR(MAX)))) <> ''
              `
                        : yield prisma_config_1.default.$queryRaw `
                SELECT TOP 1 footer AS val
                FROM companies
                WHERE LOWER(domain) = ${domain}
                  AND footer IS NOT NULL
                  AND LTRIM(RTRIM(CAST(footer AS NVARCHAR(MAX)))) <> ''
              `;
                    const domainVal = (_g = (_f = domainRows === null || domainRows === void 0 ? void 0 : domainRows[0]) === null || _f === void 0 ? void 0 : _f.val) === null || _g === void 0 ? void 0 : _g.trim();
                    if (domainVal)
                        return domainVal;
                }
            }
            const defaultRows = field === "signature"
                ? yield prisma_config_1.default.$queryRaw `
            SELECT TOP 1 signature AS val
            FROM companies
            WHERE (is_active = 1 OR is_active IS NULL)
              AND signature IS NOT NULL
              AND LTRIM(RTRIM(CAST(signature AS NVARCHAR(MAX)))) <> ''
            ORDER BY id ASC
          `
                : yield prisma_config_1.default.$queryRaw `
            SELECT TOP 1 footer AS val
            FROM companies
            WHERE (is_active = 1 OR is_active IS NULL)
              AND footer IS NOT NULL
              AND LTRIM(RTRIM(CAST(footer AS NVARCHAR(MAX)))) <> ''
            ORDER BY id ASC
          `;
            const defaultVal = (_j = (_h = defaultRows === null || defaultRows === void 0 ? void 0 : defaultRows[0]) === null || _h === void 0 ? void 0 : _h.val) === null || _j === void 0 ? void 0 : _j.trim();
            return defaultVal || null;
        }
        catch (err) {
            console.warn(`⚠️ Failed to load company ${field}:`, err);
            return null;
        }
    });
}
/**
 * Resolves a company email signature by explicit companyId, customer/domain match,
 * or default active company with a signature.
 */
function getCompanySignature(params) {
    return __awaiter(this, void 0, void 0, function* () {
        return resolveCompanyField("signature", params);
    });
}
/**
 * Resolves a company email footer by explicit companyId, customer/domain match,
 * or default active company with a footer.
 */
function getCompanyFooter(params) {
    return __awaiter(this, void 0, void 0, function* () {
        return resolveCompanyField("footer", params);
    });
}
/**
 * Fetches a user's email signature, falling back to raw SQL if Prisma client is stale.
 */
function getUserSignatureById(userId) {
    return __awaiter(this, void 0, void 0, function* () {
        var _a;
        const id = Number(userId);
        if (!id || Number.isNaN(id))
            return null;
        yield ensureUserSignatureColumn();
        try {
            const rows = yield prisma_config_1.default.$queryRaw `
      SELECT TOP 1 signature FROM users WHERE id = ${id}
    `;
            const sig = (_a = rows === null || rows === void 0 ? void 0 : rows[0]) === null || _a === void 0 ? void 0 : _a.signature;
            return sig && sig.trim() ? sig.trim() : null;
        }
        catch (err) {
            console.warn("⚠️ Failed to load user signature:", err);
            return null;
        }
    });
}
/**
 * Escapes HTML special characters when rendering plain-text signatures.
 */
function escapeHtml(value) {
    return value
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}
/**
 * Converts base64 images inside an HTML signature into hosted URLs so email clients render them.
 */
function processSignatureHtml(signature_1) {
    return __awaiter(this, arguments, void 0, function* (signature, prefixKey = "signature") {
        const raw = (signature || "").trim();
        if (!raw || raw === "<p><br></p>" || raw === "<p></p>")
            return null;
        if (raw.includes("data:image")) {
            try {
                const result = yield (0, emailImageExtractor_1.replaceBase64ImagesWithUrls)(raw, prefixKey);
                return result.html.trim() || raw;
            }
            catch (err) {
                console.warn("⚠️ Failed to upload base64 image in signature, keeping inline HTML:", err);
                return raw;
            }
        }
        return raw;
    });
}
/**
 * Formats a user's signature into an email-ready HTML block.
 */
function formatUserSignatureHtml(signature) {
    const raw = (signature || "").trim();
    if (!raw || raw === "<p><br></p>" || raw === "<p></p>")
        return "";
    const looksLikeHtml = /<(?:br|p|div|span|strong|b|em|i|u|a|table|tr|td|img|ul|ol|li|h[1-6])\b/i.test(raw);
    const contentHtml = looksLikeHtml
        ? raw
        : escapeHtml(raw).replace(/\r?\n/g, "<br>");
    return `
    <div style="margin-top: 14px; padding-top: 10px; border-top: 1px solid #d1d5db; font-size: 13px; color: #4b5563; line-height: 1.5;">
      ${contentHtml}
    </div>
  `;
}
/**
 * Formats a company's footer into an email-ready HTML block.
 */
function formatCompanyFooterHtml(footer) {
    const raw = (footer || "").trim();
    if (!raw || raw === "<p><br></p>" || raw === "<p></p>")
        return "";
    const looksLikeHtml = /<(?:br|p|div|span|strong|b|em|i|u|a|table|tr|td|img|ul|ol|li|h[1-6])\b/i.test(raw);
    const contentHtml = looksLikeHtml
        ? raw
        : escapeHtml(raw).replace(/\r?\n/g, "<br>");
    return `
    <div style="margin-top: 10px; padding-top: 10px; border-top: 1px solid #e2e8f0; font-size: 12px; color: #475569; line-height: 1.55;">
      ${contentHtml}
    </div>
  `;
}
