import "dotenv/config";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

export const DEFAULT_MICRO_SERVICES = [
  {
    service_name: "Ticket Acknowledged — Under Investigation",
    category: "General",
    description:
      "<p>Hello,</p><p>Thank you for contacting DoubleClick IT Support. We have received your ticket and assigned it to our technical team for review. We are currently investigating the issue and will update you shortly with our findings.</p><p>Thank you for your patience.</p>",
    is_active: true,
  },
  {
    service_name: "Request Additional Details / Screenshot",
    category: "Follow-up",
    description:
      "<p>Hello,</p><p>To help us investigate and resolve this issue faster, please share the following details:</p><ol><li>Full screenshot of the error message or screen</li><li>Exact steps to reproduce the issue</li><li>Affected username, company/database name, and approximate time it occurred</li></ol><p>Once received, we will proceed immediately.</p>",
    is_active: true,
  },
  {
    service_name: "Remote Session / AnyDesk Request",
    category: "Support",
    description:
      "<p>Hello,</p><p>We would like to connect remotely to inspect this issue directly on your system. Please share your <strong>AnyDesk / TeamViewer ID</strong> along with your preferred time slot so our engineer can join and assist you.</p>",
    is_active: true,
  },
  {
    service_name: "Password Reset / Account Unlock",
    category: "Access",
    description:
      "<p>Hello,</p><p>Your account password has been reset / your account has been unlocked. Please try logging in again using your updated credentials and change your temporary password upon first login.</p><p>Let us know if you continue to experience any login issues.</p>",
    is_active: true,
  },
  {
    service_name: "SAP / Application Cache & Re-login Check",
    category: "SAP Support",
    description:
      "<p>Hello,</p><p>We have refreshed the configuration on our end. Please completely log out of the application, clear your browser/client cache, and log back in to verify whether the issue is resolved.</p><p>Please reply to this ticket if the error still appears.</p>",
    is_active: true,
  },
  {
    service_name: "Server Maintenance / Restart Notice",
    category: "Server",
    description:
      "<p>Hello,</p><p>Please note that a scheduled service/server restart is required to apply the fix. Kindly confirm a convenient downtime window (for example, after business hours) so we can proceed without disrupting your team.</p>",
    is_active: true,
  },
  {
    service_name: "Issue Fixed — Pending User Confirmation",
    category: "Resolution",
    description:
      "<p>Hello,</p><p>The reported issue has now been resolved from our side. Please test the workflow at your end and confirm everything is working as expected so we can mark this ticket as closed.</p>",
    is_active: true,
  },
  {
    service_name: "Escalated to L2 / Development Team",
    category: "Escalation",
    description:
      "<p>Hello,</p><p>Your request has been escalated to our senior engineering / L2 support team for deeper analysis. We are prioritizing this and will keep you informed as soon as an update is available.</p>",
    is_active: true,
  },
  {
    service_name: "Closing Reminder (No Response Received)",
    category: "Follow-up",
    description:
      "<p>Hello,</p><p>We are following up on our previous message regarding this ticket. Please let us know if the issue is resolved or if you still need assistance. If we do not hear back, we will proceed to close the ticket, and you can reopen it anytime by replying to this thread.</p>",
    is_active: true,
  },
];

async function ensureMicroServicesTableExists() {
  await prisma.$executeRawUnsafe(`
    IF OBJECT_ID('micro_services', 'U') IS NULL
    BEGIN
      CREATE TABLE micro_services (
        id INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        service_name NVARCHAR(200) NOT NULL,
        category NVARCHAR(100) NULL,
        description NVARCHAR(MAX) NOT NULL,
        is_active BIT NULL DEFAULT 1,
        created_by INT NULL,
        updated_by INT NULL,
        created_at DATETIME2 NULL DEFAULT GETDATE(),
        updated_at DATETIME2 NULL DEFAULT GETDATE()
      );
      CREATE INDEX IX_micro_services_is_active ON micro_services(is_active);
      CREATE INDEX IX_micro_services_service_name ON micro_services(service_name);
    END
  `);
}

async function seedMicroServices() {
  console.log("Ensuring micro_services table exists...");
  await ensureMicroServicesTableExists();

  const existing = await prisma.micro_services.findMany({
    select: { service_name: true },
  });
  const existingNames = new Set(
    existing.map((item) => item.service_name.trim().toLowerCase())
  );

  let inserted = 0;
  let skipped = 0;

  for (const item of DEFAULT_MICRO_SERVICES) {
    if (existingNames.has(item.service_name.trim().toLowerCase())) {
      skipped++;
      continue;
    }

    await prisma.micro_services.create({
      data: {
        service_name: item.service_name,
        category: item.category,
        description: item.description,
        is_active: item.is_active,
        created_at: new Date(),
        updated_at: new Date(),
      },
    });
    inserted++;
  }

  console.log(
    `Micro services seed complete: ${inserted} inserted, ${skipped} already existed (total=${inserted + existing.length}).`
  );
}

seedMicroServices()
  .catch((error) => {
    console.error("Failed to seed micro services:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
