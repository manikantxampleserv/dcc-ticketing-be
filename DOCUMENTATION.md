# DCC Ticketing System — Backend Documentation

Comprehensive technical documentation for the **DCC Ticketing System** backend (`dcc-ticketing-be`), a Node.js, Express, TypeScript, and Prisma ORM service backed by Microsoft SQL Server.

---

## Table of Contents

1. [Architecture Overview](#1-architecture-overview)
2. [Tech Stack](#2-tech-stack)
3. [Project Structure](#3-project-structure)
4. [Getting Started & Scripts](#4-getting-started--scripts)
5. [Environment Variables](#5-environment-variables)
6. [Database Schema (Prisma / SQL Server)](#6-database-schema-prisma--sql-server)
7. [Authentication & Response Conventions](#7-authentication--response-conventions)
8. [API Reference (`/api/v1`)](#8-api-reference-apiv1)
9. [Background Services & Integrations](#9-background-services--integrations)
10. [Deployment (IIS / iisnode)](#10-deployment-iis--iisnode)

---

## 1. Architecture Overview

```
src/index.ts
  └─► src/server.ts (startServer)
        ├─► src/app.ts (createApp)
        │     ├─► Express JSON / URL-encoded parsers (10 MB limit)
        │     ├─► cookie-parser & CORS (whitelist + credentials)
        │     ├─► responseHandler middleware (res.success / res.error)
        │     ├─► BusinessHoursAwareSLAMonitoringService.startMonitoring()
        │     └─► /api ─► src/routes/index.ts ─► /v1/* route modules
        └─► Email Ticket System (src/types/email.ts -> main())
```

- **Entry Point**: `src/index.ts` loads `.env` via `dotenv` and invokes `startServer()`.
- **HTTP Server**: `src/server.ts` starts the Express app on `process.env.PORT || 8000` and initializes the IMAP email-to-ticket ingestion service (`main()`).
- **SLA Cron Jobs**: `src/app.ts` starts `BusinessHoursAwareSLAMonitoringService.startMonitoring()`, which schedules periodic SLA checks using `node-cron`.
- **API Versioning**: All endpoints are mounted under `/api/v1`.

---

## 2. Tech Stack

| Layer | Technology |
| --- | --- |
| **Runtime & Language** | Node.js, TypeScript (`^5.8.3`) |
| **Web Framework** | Express (`^5.1.0`) |
| **Database & ORM** | Microsoft SQL Server (`sqlserver`), Prisma (`^6.13.0` / `@prisma/client` `^6.16.2`) |
| **Authentication** | JSON Web Tokens (`jsonwebtoken`), `bcryptjs`, `cookie-parser` |
| **Validation** | `express-validator` + custom `validate` middleware |
| **Logging** | `winston` (`src/config/logger.ts`) |
| **File Uploads & Storage** | `multer`, Backblaze B2 (`backblaze-b2`), `sharp` |
| **Email (Inbound / Outbound)** | `imap` / `node-imap`, `mailparser`, `nodemailer` |
| **Scheduling** | `node-cron` |
| **Utilities & Other** | `exceljs`, `axios`, `@google/genai`, `date-fns`, `p-limit`, `helmet`, `express-rate-limit` |

---

## 3. Project Structure

```text
dcc-ticketing-be/
├── prisma/
│   ├── schema.prisma          # SQL Server data models (20 models)
│   ├── seed.create.ts         # Database seed script
│   └── seed.clean.ts          # Database cleanup script
├── src/
│   ├── index.ts               # Application entry point
│   ├── server.ts              # HTTP server & email system bootstrap
│   ├── app.ts                 # Express app, middleware, SLA monitor, /api mount
│   ├── config/
│   │   ├── constants.ts
│   │   ├── database.ts
│   │   └── logger.ts          # Winston custom logger (error, warn, success, info, debug)
│   ├── middlewares/
│   │   ├── auth.ts            # JWT verify & role/department authorization helpers
│   │   ├── cors.ts
│   │   ├── debuger.ts
│   │   ├── error.ts
│   │   ├── logger.ts
│   │   ├── rateLimiter.ts
│   │   ├── responseHandler.ts # Attaches res.success() and res.error()
│   │   ├── validate.ts        # express-validator error formatter
│   │   └── validation.ts
│   ├── routes/
│   │   └── index.ts           # Mounts /v1/health and all v1 route modules
│   ├── types/
│   │   ├── email.ts           # IMAP email-to-ticket ingestion & auto-reply system
│   │   ├── emailImageExtractor.ts
│   │   ├── sendCreatedResponse.ts
│   │   ├── sendEmailComment.ts
│   │   ├── sendForgetPasswordEmail.ts
│   │   ├── sendSatisfactionEmail.ts
│   │   ├── slaMonitorService.ts
│   │   └── ...                # Request/service TypeScript types
│   ├── utils/
│   │   ├── backBlaze.ts       # Backblaze B2 upload/download helpers
│   │   ├── blackbaze.ts       # Backblaze B2 helper used by email/ticket attachments
│   │   ├── BussinessHoursSLACalculation.ts
│   │   ├── SLAMonitoringService.ts
│   │   ├── ZendeskTicketImportService.ts
│   │   ├── fileUpload.ts      # Multer single/multi-file upload & error handling
│   │   ├── multer.ts
│   │   ├── GenerateTicket.ts  # Ticket number generator
│   │   ├── jwt.ts / bcrypt.ts / pagination.ts / prisma.ts / response.ts
│   └── v1/
│       ├── controllers/       # Route handlers (18 controllers)
│       ├── models/            # Auth & User models
│       ├── routes/            # Express routers (17 route files)
│       ├── services/          # Business logic (auth, email, employee, notification, slaService, user)
│       └── validators/        # express-validator rule sets
├── package.json
├── tsconfig.json
├── tsconfig.prod.json
└── web.config                 # IIS / iisnode configuration
```

---

## 4. Getting Started & Scripts

### Prerequisites

- Node.js (v16+ recommended)
- Microsoft SQL Server instance
- Backblaze B2 account/bucket (for attachment storage)
- SMTP / IMAP credentials (for outbound notifications and inbound email-to-ticket)

### Installation & Database Setup

```bash
npm install
npx prisma generate
npx prisma migrate dev
```

### Available NPM Scripts

| Script | Command | Description |
| --- | --- | --- |
| `npm start` | `nodemon --exec ts-node -r tsconfig-paths/register src/index.ts` | Start development server with hot reload |
| `npm run build` | `tsc && resolve-tspaths --project tsconfig.prod.json` | Compile TypeScript to `dist/` and resolve path aliases |
| `npm run serve` | `node dist/index.js` | Run compiled production build |
| `npm run seed-create` | `ts-node prisma/seed.create.ts` | Populate initial seed data |
| `npm run seed-clean` | `ts-node prisma/seed.clean.ts` | Clean seeded data |
| `npm run seed` | `ts-node prisma/seed.clean.ts && ts-node prisma/seed.create.ts` | Reset and re-seed the database |

---

## 5. Environment Variables

Variables referenced across the application:

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | SQL Server connection string for Prisma |
| `PORT` | HTTP server port (defaults to `8000` in `src/server.ts`) |
| `NODE_ENV` | `development` or `production` (controls logger level & environment info) |
| `JWT_SECRET` | Secret key used to sign and verify JWT bearer tokens |
| `PUBLIC_BASE_URL` | Base URL used in outbound links (e.g., feedback/reset links) |
| `MAX_ATTACHMENT_SIZE` | Maximum upload file size limit |
| `BACKBLAZE_B2_KEY_ID` | Backblaze B2 Key ID |
| `BACKBLAZE_B2_APPLICATION_KEY` | Backblaze B2 Application Key |
| `BACKBLAZE_B2_BUCKET_ID` | Backblaze B2 Bucket ID |
| `BACKBLAZE_B2_BUCKET_NAME` | Backblaze B2 Bucket Name |
| `BACKBLAZE_BUCKET_URL` | Public/base URL for Backblaze B2 bucket files |
| `SMTP_HOST` | Outbound SMTP host |
| `SMTP_USERNAME` | Outbound SMTP username |
| `SMTP_PASSWORD` | Outbound SMTP password |
| `SMTP_FROM_EMAIL` | Default sender email address |
| `MAIL_HOST` | Mail server host |
| `MAIL_FROM` | Mail sender address |

---

## 6. Database Schema (Prisma / SQL Server)

Defined in `prisma/schema.prisma` using the `sqlserver` provider:

### Identity, Roles & Access
- **`users`**: System users (`username`, `email`, `password_hash`, `role_id`, `department_id`, `manager_id`, `is_active`, `reset_otp`, `reset_otp_expiry`, `reset_otp_attempts`).
- **`user_sessions`**: Active session tokens, IP address, user agent, expiration.
- **`user_permissions`**: Per-user granular permissions (`user_id`, `permission`, `granted_by`).
- **`role`**: User and agent roles (`name`, `is_active`).
- **`department`**: Organizational departments (`department_name`, `is_active`).

### Agents & Performance
- **`agents`**: Support agent profiles linked to `role`, `department`, and `users`.
- **`agent_performance`**: Periodic agent KPIs (`total_tickets`, `resolved_tickets`, `avg_resolution_time_hours`, `avg_response_time_minutes`, `sla_compliance_percent`, `customer_satisfaction_avg`).

### Customers & Categorization
- **`companies`**: Client organizations (`company_name`, `domain`, `contact_email`, `contact_phone`, `address`).
- **`customers`**: Client contacts linked to `companies` and `categories` (`support_type`, `server_hosted_on`, `signed_waiver_form`, `l1_support_applicable`, `l1_support_hours`, `l1_support_used_hours`).
- **`categories`**: Ticket and customer support categories.

### Tickets & Lifecycle
- **`tickets`**: Core ticket entity (`ticket_number`, `zendesk_ticket_id`, `customer_id`, `assigned_agent_id`, `category_id`, `subject`, `description`, `email_body_text`, `priority` -> `sla_configurations`, `status`, `source`, `sla_deadline`, `sla_status`, `first_response_at`, `resolved_at`, `closed_at`, `is_merged`, `merged_into_ticket_id`, `reopen_count`, `time_spent_minutes`, `customer_satisfaction_rating`, `customer_feedback`, `email_thread_id`, `original_email_message_id`, `sla_taken_time_sec`, `sla_paused_at`).
- **`ticket_comments`**: Public replies and internal notes (`comment_text`, `comment_type`, `is_internal`, `email_message_id`, `attachment_urls`, `mentioned_users`).
- **`cc_of_ticket`**: Ticket CC recipients (internal users and external email addresses).
- **`support_ticket_responses`**: Structured agent/customer responses.
- **`ticket_history`**: Audit trail of ticket field/status changes.
- **`ticket_attachments`**: Attachment metadata (`file_name`, `original_file_name`, `file_path`, `file_size`, `content_type`, `file_hash`, `is_public`, `virus_scanned`, `scan_result`).
- **`ticket_allocations`**: Ticket assignment/reassignment history (`from_user_id`, `to_user_id`, `allocated_by`, `allocation_reason`).
- **`ticket_merges`**: Parent-child merge records.
- **`ticket_reopens`**: Reopen history (`reopened_by`, `reopen_reason`, `previous_status`).

### SLA, Notifications & System Configuration
- **`sla_configurations`**: Priority-based SLA rules (`priority`, `response_time_hours`, `resolution_time_hours`, `business_hours_only`, `business_start_time`, `business_end_time`, `include_weekends`).
- **`sla_history`**: Per-ticket SLA tracking (`sla_type`, `paused_at`, `target_time`, `actual_time`, `status`, `time_to_breach`).
- **`notifications`** & **`notification_settings`**: In-app notifications and per-agent alert preferences (SLA warnings, new ticket alerts, escalation alerts, feedback alerts, `warning_threshold_percent`).
- **`email_configurations`** & **`email_queue`**: SMTP/IMAP server settings, auto-reply templates, and outbound email retry queue.
- **`system_settings`**: Key-value system settings.
- **`audit_log`**: Table-level change audit log.

---

## 7. Authentication & Response Conventions

### Authentication (`src/middlewares/auth.ts`)
Protected routes use `authenticateToken`, which expects an `Authorization: Bearer <token>` header.
- Verified payload (`req.user`) contains: `id`, `username`, `email`, `first_name`, `last_name`, `role`, `department`.
- Helper guards available in `src/middlewares/auth.ts`: `authorizeRoles(...)`, `authorizeDepartment(...)`, `requireAdmin`, `requireManagerOrAdmin`.

### Standard Response Envelope (`src/middlewares/responseHandler.ts`)

Success responses (`res.success`):
```json
{
  "success": true,
  "message": "Operation successful",
  "data": {},
  "pagination": {
    "current_page": 1,
    "total_pages": 5,
    "total_count": 50,
    "has_next": true,
    "has_previous": false
  }
}
```

Error responses (`res.error`):
```json
{
  "success": false,
  "error": "Error description"
}
```

---

## 8. API Reference (`/api/v1`)

All routes below are prefixed with `/api/v1`.

### Health & Public

| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/health` | Public | API health, uptime, memory usage, and environment status |
| `GET` | `/feedback` | Public | Customer satisfaction feedback endpoint |

### Authentication (`auth.routes.ts`)

| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `POST` | `/auth/register` | Public | Register a new user |
| `POST` | `/auth/login` | Public | Authenticate user and return JWT |
| `GET` | `/auth/me` | Bearer | Get current authenticated user profile |

### Users & Password Recovery (`user.routes.ts`)

| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `POST` | `/users` | Bearer | Create user (supports `avatar` file upload) |
| `GET` | `/users` | Bearer | List users (paginated/filtered) |
| `GET` | `/users-option` | Bearer | Get user dropdown options |
| `GET` | `/users/:id` | Bearer | Get user by ID |
| `PUT` | `/users/:id` | Bearer | Update user (supports `avatar` file upload) |
| `DELETE` | `/users` | Bearer | Delete user(s) |
| `PATCH` | `/users/status/:id` | Bearer | Update user active status |
| `POST` | `/forgot-password` | Public | Request password reset email/OTP |
| `POST` | `/reset-password/:token` | Public | Reset password via token (min 8 chars) |
| `POST` | `/forgot-password/verify-otp` | Public | Verify password reset OTP |
| `POST` | `/forgot-password/reset-with-otp` | Public | Reset password using verified OTP |

### Tickets & Comments (`ticket.routes.ts`)

| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `POST` | `/ticket` | Bearer | Create a ticket (supports `attachment_urls` single file upload) |
| `POST` | `/ticket-comment` | Bearer | Add ticket comment/reply (supports up to 10 `attachments`) |
| `PUT` | `/ticket/:id` | Bearer | Update ticket details |
| `PUT` | `/ticket-action/:id` | Bearer | Perform ticket lifecycle actions (assign, status, reopen, etc.) |
| `PUT` | `/ticket-merge/:id` | Bearer | Merge tickets |
| `PUT` | `/ticket-cc-add/:id` | Bearer | Add CC recipients to a ticket |
| `GET` | `/ticket/:id` | Bearer | Get ticket details by ID |
| `GET` | `/ticket` | Bearer | Get all tickets with filtering & pagination |
| `GET` | `/ticket-for-customer` | Bearer | Get tickets scoped for customer view |
| `GET` | `/ticket-list` | Bearer | Get simplified ticket list |
| `DELETE` | `/ticket` | Validation | Delete ticket(s) |
| `GET` | `/remove-duplicate` | Public | Clean up duplicate tickets by `zendesk_ticket_id` |
| `GET` | `/import-zendesk-tickets` | Public | Trigger background Zendesk ticket import |

### Ticket Attachments (`ticketAttachment.routes.ts`)

| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `POST` | `/ticket-attachment` | Bearer | Upload ticket attachment (`file_path` field) |
| `GET` | `/ticket-attachment` | Bearer | List ticket attachments |
| `GET` | `/ticket-attachment/:id` | Bearer | Get attachment by ID |
| `PUT` | `/ticket-attachment/:id` | Bearer | Update attachment (`file_path` field) |
| `DELETE` | `/ticket-attachment/:id` | Bearer | Delete attachment |

### Dashboard & Analytics (`dashboard.routes.ts`)

| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/getTicketStatus` | Bearer | Ticket counts grouped by status |
| `GET` | `/analitics-data` | Bearer | General analytics summary |
| `GET` | `/priority-distribution` | Bearer | Ticket distribution by priority |
| `GET` | `/trends-data` | Bearer | Ticket volume trends over time |
| `GET` | `/hourly-ticket` | Bearer | Hourly ticket creation metrics |
| `GET` | `/agents-performance` | Bearer | Agent performance metrics |

### Companies & Customers (`company.routes.ts`, `customer.routes.ts`)

| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `POST` | `/company` | Bearer | Create company |
| `GET` | `/company` | Bearer | List companies |
| `GET` | `/company/:id` | Bearer | Get company by ID |
| `PUT` | `/company/:id` | Bearer | Update company |
| `DELETE` | `/company/:id` | Bearer | Delete company |
| `POST` | `/customers` | Bearer | Create customer |
| `GET` | `/customers` | Bearer | List customers |
| `GET` | `/customers-options` | Bearer | Get customer dropdown options |
| `GET` | `/customers/:id` | Bearer | Get customer by ID |
| `PUT` | `/customers/:id` | Bearer | Update customer |
| `DELETE` | `/customers/:id` | Bearer | Delete customer by ID |
| `DELETE` | `/customers` | Bearer | Bulk delete customers |

### Categories, Roles & Departments (`category.routes.ts`, `role.routes.ts`, `department.routes.ts`)

| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `POST/GET/PUT/DELETE` | `/category` (`/:id`) | Bearer | CRUD for ticket/support categories |
| `POST/GET/PUT/DELETE` | `/role` (`/:id`) | Bearer | CRUD for roles |
| `POST/GET/PUT/DELETE` | `/department` (`/:id`) | Bearer | CRUD for departments |

### SLA, Email & System Settings (`SLAconfiguration.routes.ts`, `emailConfiguration.routes.ts`, `systemSetting.routes.ts`)

| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `POST` | `/SLA` | Bearer | Create or update SLA configuration |
| `GET` | `/SLA` / `/SLA/:id` | Public | List or get SLA configuration |
| `DELETE` | `/SLA/:id` | Public | Delete SLA configuration |
| `POST/GET/PUT/DELETE` | `/email-configuration` (`/:id`, `/upsert`) | Bearer | Manage SMTP/IMAP email configurations |
| `POST/GET/PUT/DELETE` | `/system-setting` (`/:id`, `/upsert`) | Bearer | Manage key-value system settings |

### Notifications & Settings (`notification.routes.ts`, `notificationSetting.routes.ts`)

| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/notifications/:userId` | Bearer | Get notifications for a user |
| `PUT` | `/notifications/:id/read` | Bearer | Mark single notification as read |
| `PUT` | `/notifications/user/:userId/read-all` | Bearer | Mark all user notifications as read |
| `GET` | `/notifications/settings/:userId` | Bearer | Get notification settings for user |
| `GET` | `/notifications/user/:userId/unread-count` | Bearer | Notification unread/settings endpoint |
| `POST/GET/PUT/DELETE` | `/notification-setting` (`/:id`, `/upsert`) | Bearer | Manage notification preferences |

> **Note**: `src/v1/routes/agent.routes.ts` defines `/agents` CRUD routes, but it is not currently mounted in `src/routes/index.ts`.

---

## 9. Background Services & Integrations

1. **Email-to-Ticket Ingestion (`src/types/email.ts`)**
   - Connects to configured IMAP mailboxes (`email_configurations` table) using `imap` + `mailparser`.
   - Tracks processed message UIDs (`lastUid_*.txt`) to avoid duplicate ticket creation.
   - Extracts inline base64 images (`emailImageExtractor.ts`) and attachments, uploads them to Backblaze B2 (`src/utils/blackbaze.ts`), creates or threads tickets/comments, generates SLA history, and sends auto-reply confirmation emails (`sendCreatedResponse.ts`).

2. **Business-Hours SLA Monitoring (`src/utils/SLAMonitoringService.ts` & `BussinessHoursSLACalculation.ts`)**
   - Started automatically inside `createApp()` (`src/app.ts`).
   - Schedules `node-cron` jobs:
     - Every 5 minutes: monitors all active tickets.
     - Every 2 minutes (during configured business hours): monitors business-hours-only SLAs.
     - Every 1 minute (during configured business hours): monitors critical tickets.
     - Hourly: clears in-memory deduplication cache (`sentNotifications`).

3. **Backblaze B2 Storage (`src/utils/backBlaze.ts`, `src/utils/blackbaze.ts`)**
   - Handles authentication and file uploads to Backblaze B2 buckets for ticket attachments and extracted email images.

4. **Zendesk Migration (`src/utils/ZendeskTicketImportService.ts`)**
   - Supports importing historical tickets (e.g., from `zendesk_ticket_emails.xlsx`) via `/api/v1/import-zendesk-tickets` and deduplication via `/api/v1/remove-duplicate`.

---

## 10. Deployment (IIS / iisnode)

The repository includes `web.config` for hosting on Windows IIS with `iisnode`:
- Build the project first:
  ```bash
  npm run build
  ```
- IIS routes all non-file requests to `/dist/index.js` via `iisnode`.
- `node_modules` and `iisnode` directories are configured as hidden segments under `<security><requestFiltering>`.
