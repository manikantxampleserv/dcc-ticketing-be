import prisma from "./prisma.config";

let spamColumnChecked = false;
let ensurePromise: Promise<void> | null = null;

/**
 * Ensures `tickets.isSpam` (`CHAR(1) NOT NULL DEFAULT 'N'`) exists in SQL Server
 * without requiring manual migration.
 */
export async function ensureTicketSpamColumn(): Promise<void> {
  if (spamColumnChecked) return;
  if (ensurePromise) return ensurePromise;

  ensurePromise = (async () => {
    try {
      await prisma.$executeRawUnsafe(
        `IF COL_LENGTH('tickets', 'isSpam') IS NULL
           ALTER TABLE tickets ADD isSpam CHAR(1) NOT NULL CONSTRAINT DF_tickets_isSpam DEFAULT 'N' WITH VALUES;`,
      );
      spamColumnChecked = true;
    } catch (err) {
      console.warn("⚠️ Could not verify tickets.isSpam column:", err);
    } finally {
      ensurePromise = null;
    }
  })();

  return ensurePromise;
}
