import prisma from "./prisma.config";

let customerColumnsChecked = false;

/**
 * Ensures `customers.total_ticket_limit` and `customers.server_details` exist
 * in SQL Server without requiring manual migration.
 */
export async function ensureCustomerExtendedColumns(): Promise<void> {
  if (customerColumnsChecked) return;
  try {
    await prisma.$executeRawUnsafe(
      `IF COL_LENGTH('customers', 'total_ticket_limit') IS NULL
         ALTER TABLE customers ADD total_ticket_limit INT NULL;
       IF COL_LENGTH('customers', 'server_details') IS NULL
         ALTER TABLE customers ADD server_details NVARCHAR(MAX) NULL;`,
    );
    customerColumnsChecked = true;
  } catch (err) {
    console.warn("⚠️ Could not verify extended customers columns:", err);
  }
}
