import prisma from "./prisma.config";
import { replaceBase64ImagesWithUrls } from "../types/emailImageExtractor";

let columnChecked = false;
let companyColumnChecked = false;
let companyFooterColumnChecked = false;

/**
 * Ensures `users.signature` exists in SQL Server without requiring manual migration.
 */
export async function ensureUserSignatureColumn(): Promise<void> {
  if (columnChecked) return;
  try {
    await prisma.$executeRawUnsafe(
      "IF COL_LENGTH('users', 'signature') IS NULL ALTER TABLE users ADD signature NVARCHAR(MAX) NULL;",
    );
    columnChecked = true;
  } catch (err) {
    console.warn("⚠️ Could not verify users.signature column:", err);
  }
}

/**
 * Ensures `companies.signature` exists in SQL Server without requiring manual migration.
 */
export async function ensureCompanySignatureColumn(): Promise<void> {
  if (companyColumnChecked) return;
  try {
    await prisma.$executeRawUnsafe(
      "IF COL_LENGTH('companies', 'signature') IS NULL ALTER TABLE companies ADD signature NVARCHAR(MAX) NULL;",
    );
    companyColumnChecked = true;
  } catch (err) {
    console.warn("⚠️ Could not verify companies.signature column:", err);
  }
}

/**
 * Ensures `companies.footer` exists in SQL Server without requiring manual migration.
 */
export async function ensureCompanyFooterColumn(): Promise<void> {
  if (companyFooterColumnChecked) return;
  try {
    await prisma.$executeRawUnsafe(
      "IF COL_LENGTH('companies', 'footer') IS NULL ALTER TABLE companies ADD footer NVARCHAR(MAX) NULL;",
    );
    companyFooterColumnChecked = true;
  } catch (err) {
    console.warn("⚠️ Could not verify companies.footer column:", err);
  }
}

/**
 * Resolves a company email signature or footer by explicit companyId, customer/domain match,
 * or default active company with a configured value.
 */
async function resolveCompanyField(
  field: "signature" | "footer",
  {
    companyId,
    requesterEmail,
  }: {
    companyId?: number | null;
    requesterEmail?: string | null;
  },
): Promise<string | null> {
  if (field === "signature") {
    await ensureCompanySignatureColumn();
  } else {
    await ensureCompanyFooterColumn();
  }

  try {
    if (companyId) {
      const rows =
        field === "signature"
          ? await prisma.$queryRaw<Array<{ val: string | null }>>`
              SELECT TOP 1 signature AS val FROM companies WHERE id = ${Number(companyId)}
            `
          : await prisma.$queryRaw<Array<{ val: string | null }>>`
              SELECT TOP 1 footer AS val FROM companies WHERE id = ${Number(companyId)}
            `;
      const val = rows?.[0]?.val?.trim();
      if (val) return val;
    }

    const email = (requesterEmail || "").trim().toLowerCase();
    if (email) {
      const customerCompanyRows =
        field === "signature"
          ? await prisma.$queryRaw<Array<{ val: string | null }>>`
              SELECT TOP 1 co.signature AS val
              FROM customers c
              INNER JOIN companies co ON co.id = c.company_id
              WHERE LOWER(c.email) = ${email}
                AND co.signature IS NOT NULL
                AND LTRIM(RTRIM(CAST(co.signature AS NVARCHAR(MAX)))) <> ''
            `
          : await prisma.$queryRaw<Array<{ val: string | null }>>`
              SELECT TOP 1 co.footer AS val
              FROM customers c
              INNER JOIN companies co ON co.id = c.company_id
              WHERE LOWER(c.email) = ${email}
                AND co.footer IS NOT NULL
                AND LTRIM(RTRIM(CAST(co.footer AS NVARCHAR(MAX)))) <> ''
            `;
      const custVal = customerCompanyRows?.[0]?.val?.trim();
      if (custVal) return custVal;

      const domain = email.includes("@") ? email.split("@")[1] : "";
      if (domain) {
        const domainRows =
          field === "signature"
            ? await prisma.$queryRaw<Array<{ val: string | null }>>`
                SELECT TOP 1 signature AS val
                FROM companies
                WHERE LOWER(domain) = ${domain}
                  AND signature IS NOT NULL
                  AND LTRIM(RTRIM(CAST(signature AS NVARCHAR(MAX)))) <> ''
              `
            : await prisma.$queryRaw<Array<{ val: string | null }>>`
                SELECT TOP 1 footer AS val
                FROM companies
                WHERE LOWER(domain) = ${domain}
                  AND footer IS NOT NULL
                  AND LTRIM(RTRIM(CAST(footer AS NVARCHAR(MAX)))) <> ''
              `;
        const domainVal = domainRows?.[0]?.val?.trim();
        if (domainVal) return domainVal;
      }
    }

    const defaultRows =
      field === "signature"
        ? await prisma.$queryRaw<Array<{ val: string | null }>>`
            SELECT TOP 1 signature AS val
            FROM companies
            WHERE (is_active = 1 OR is_active IS NULL)
              AND signature IS NOT NULL
              AND LTRIM(RTRIM(CAST(signature AS NVARCHAR(MAX)))) <> ''
            ORDER BY id ASC
          `
        : await prisma.$queryRaw<Array<{ val: string | null }>>`
            SELECT TOP 1 footer AS val
            FROM companies
            WHERE (is_active = 1 OR is_active IS NULL)
              AND footer IS NOT NULL
              AND LTRIM(RTRIM(CAST(footer AS NVARCHAR(MAX)))) <> ''
            ORDER BY id ASC
          `;
    const defaultVal = defaultRows?.[0]?.val?.trim();
    return defaultVal || null;
  } catch (err) {
    console.warn(`⚠️ Failed to load company ${field}:`, err);
    return null;
  }
}

/**
 * Resolves a company email signature by explicit companyId, customer/domain match,
 * or default active company with a signature.
 */
export async function getCompanySignature(params: {
  companyId?: number | null;
  requesterEmail?: string | null;
}): Promise<string | null> {
  return resolveCompanyField("signature", params);
}

/**
 * Resolves a company email footer by explicit companyId, customer/domain match,
 * or default active company with a footer.
 */
export async function getCompanyFooter(params: {
  companyId?: number | null;
  requesterEmail?: string | null;
}): Promise<string | null> {
  return resolveCompanyField("footer", params);
}

/**
 * Fetches a user's email signature, falling back to raw SQL if Prisma client is stale.
 */
export async function getUserSignatureById(
  userId?: number | null,
): Promise<string | null> {
  const id = Number(userId);
  if (!id || Number.isNaN(id)) return null;

  await ensureUserSignatureColumn();

  try {
    const rows = await prisma.$queryRaw<Array<{ signature: string | null }>>`
      SELECT TOP 1 signature FROM users WHERE id = ${id}
    `;
    const sig = rows?.[0]?.signature;
    return sig && sig.trim() ? sig.trim() : null;
  } catch (err) {
    console.warn("⚠️ Failed to load user signature:", err);
    return null;
  }
}

/**
 * Escapes HTML special characters when rendering plain-text signatures.
 */
function escapeHtml(value: string): string {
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
export async function processSignatureHtml(
  signature?: string | null,
  prefixKey: string = "signature",
): Promise<string | null> {
  const raw = (signature || "").trim();
  if (!raw || raw === "<p><br></p>" || raw === "<p></p>") return null;

  if (raw.includes("data:image")) {
    try {
      const result = await replaceBase64ImagesWithUrls(raw, prefixKey);
      return result.html.trim() || raw;
    } catch (err) {
      console.warn("⚠️ Failed to upload base64 image in signature, keeping inline HTML:", err);
      return raw;
    }
  }

  return raw;
}

/**
 * Formats a user's signature into an email-ready HTML block.
 */
export function formatUserSignatureHtml(signature?: string | null): string {
  const raw = (signature || "").trim();
  if (!raw || raw === "<p><br></p>" || raw === "<p></p>") return "";

  const looksLikeHtml = /<(?:br|p|div|span|strong|b|em|i|u|a|table|tr|td|img|ul|ol|li|h[1-6])\b/i.test(
    raw,
  );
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
export function formatCompanyFooterHtml(footer?: string | null): string {
  const raw = (footer || "").trim();
  if (!raw || raw === "<p><br></p>" || raw === "<p></p>") return "";

  const looksLikeHtml = /<(?:br|p|div|span|strong|b|em|i|u|a|table|tr|td|img|ul|ol|li|h[1-6])\b/i.test(
    raw,
  );
  const contentHtml = looksLikeHtml
    ? raw
    : escapeHtml(raw).replace(/\r?\n/g, "<br>");

  return `
    <div style="margin-top: 10px; padding-top: 10px; border-top: 1px solid #e2e8f0; font-size: 12px; color: #475569; line-height: 1.55;">
      ${contentHtml}
    </div>
  `;
}
