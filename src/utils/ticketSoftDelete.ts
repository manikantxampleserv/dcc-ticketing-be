import prisma from "./prisma.config";

let softDeleteColumnsChecked = false;
let ensurePromise: Promise<void> | null = null;

/**
 * Ensures soft-delete columns (`is_deleted`, `deleted_at`, `deleted_by`) exist on `tickets`
 * in SQL Server without requiring manual migration.
 */
export async function ensureTicketSoftDeleteColumns(): Promise<void> {
  if (softDeleteColumnsChecked) return;
  if (ensurePromise) return ensurePromise;

  ensurePromise = (async () => {
    try {
      await prisma.$executeRawUnsafe(
        `IF COL_LENGTH('tickets', 'is_deleted') IS NULL
           ALTER TABLE tickets ADD is_deleted BIT NOT NULL CONSTRAINT DF_tickets_is_deleted DEFAULT 0 WITH VALUES;
         IF COL_LENGTH('tickets', 'deleted_at') IS NULL
           ALTER TABLE tickets ADD deleted_at DATETIME2 NULL;
         IF COL_LENGTH('tickets', 'deleted_by') IS NULL
           ALTER TABLE tickets ADD deleted_by INT NULL;`,
      );
      softDeleteColumnsChecked = true;
    } catch (err) {
      console.warn("⚠️ Could not verify tickets soft-delete columns:", err);
    } finally {
      ensurePromise = null;
    }
  })();

  return ensurePromise;
}
