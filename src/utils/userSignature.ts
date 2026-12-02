import prisma from "./prisma.config";

let columnChecked = false;
let companyColumnChecked = false;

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
 * Resolves a company email signature by explicit companyId, customer/domain match,
 * or default active company with a signature.
 */
export async function getCompanySignature({
  companyId,
  requesterEmail,
}: {
  companyId?: number | null;
  requesterEmail?: string | null;
}): Promise<string | null> {
  await ensureCompanySignatureColumn();

  try {
    if (companyId) {
      const rows = await prisma.$queryRaw<Array<{ signature: string | null }>>`
        SELECT TOP 1 signature FROM companies WHERE id = ${Number(companyId)}
      `;
      const sig = rows?.[0]?.signature?.trim();
      if (sig) return sig;
    }

    const email = (requesterEmail || "").trim().toLowerCase();
    if (email) {
      const customerCompanyRows = await prisma.$queryRaw<
        Array<{ signature: string | null }>
      >`
        SELECT TOP 1 co.signature
        FROM customers c
        INNER JOIN companies co ON co.id = c.company_id
        WHERE LOWER(c.email) = ${email}
          AND co.signature IS NOT NULL
          AND LTRIM(RTRIM(CAST(co.signature AS NVARCHAR(MAX)))) <> ''
      `;
      const custSig = customerCompanyRows?.[0]?.signature?.trim();
      if (custSig) return custSig;

      const domain = email.includes("@") ? email.split("@")[1] : "";
      if (domain) {
        const domainRows = await prisma.$queryRaw<
          Array<{ signature: string | null }>
        >`
          SELECT TOP 1 signature
          FROM companies
          WHERE LOWER(domain) = ${domain}
            AND signature IS NOT NULL
            AND LTRIM(RTRIM(CAST(signature AS NVARCHAR(MAX)))) <> ''
        `;
        const domainSig = domainRows?.[0]?.signature?.trim();
        if (domainSig) return domainSig;
      }
    }

    const defaultRows = await prisma.$queryRaw<
      Array<{ signature: string | null }>
    >`
      SELECT TOP 1 signature
      FROM companies
      WHERE (is_active = 1 OR is_active IS NULL)
        AND signature IS NOT NULL
        AND LTRIM(RTRIM(CAST(signature AS NVARCHAR(MAX)))) <> ''
      ORDER BY id ASC
    `;
    const defaultSig = defaultRows?.[0]?.signature?.trim();
    return defaultSig || null;
  } catch (err) {
    console.warn("⚠️ Failed to load company signature:", err);
    return null;
  }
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
 * Formats a user's signature into an email-ready HTML block.
 */
export function formatUserSignatureHtml(signature?: string | null): string {
  const raw = (signature || "").trim();
  if (!raw) return "";

  const looksLikeHtml = /<(?:br|p|div|span|strong|b|em|i|a|table|img)\b/i.test(raw);
  const contentHtml = looksLikeHtml
    ? raw
    : escapeHtml(raw).replace(/\r?\n/g, "<br>");

  return `
    <div style="margin-top: 14px; padding-top: 10px; border-top: 1px solid #d1d5db; font-size: 13px; color: #4b5563; line-height: 1.5;">
      ${contentHtml}
    </div>
  `;
}
