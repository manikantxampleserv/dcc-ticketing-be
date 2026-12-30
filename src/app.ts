// app.ts
import cookieParser from "cookie-parser";
import cors from "cors";
import express, { Application } from "express";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import routes from "./routes";
import { responseHandler } from "./middlewares/responseHandler";
import { BusinessHoursAwareSLAMonitoringService } from "./utils/SLAMonitoringService";
import { ensureTicketSoftDeleteColumns } from "./utils/ticketSoftDelete";
import { ensureTicketSpamColumn } from "./utils/ticketSpam";

export const createApp = (): Application => {
  // Create Express application
  const app = express();

  // Security headers (CSP disabled because API serves JSON & styled feedback page)
  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginResourcePolicy: { policy: "cross-origin" },
    })
  );

  // Rate limit authentication and password-reset endpoints against brute force
  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 60,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, message: "Too many attempts. Please try again later." },
  });
  app.use("/api/v1/auth/login", authLimiter);
  app.use("/api/v1/forgot-password", authLimiter);
  app.use("/api/v1/reset-password", authLimiter);

  // Middleware to parse JSON bodies
  app.use(express.json({ limit: "10mb" }));
  app.use(express.urlencoded({ limit: "10mb", extended: true }));

  // Middleware to parse cookies
  app.use(cookieParser());

  // Enable CORS
  const productionOrigins = [
    "https://ticketing.dcctz.com",
    "https://ticketing_live.dcctz.com",
    ...(process.env.FRONTEND_URL ? [process.env.FRONTEND_URL.trim()] : []),
  ];
  const devOrigins = [
    "http://192.168.29.127:3000",
    "http://localhost:5174",
    "http://localhost:5173",
    "http://localhost:5175",
    "http://localhost:5176",
    "http://localhost:4173",
    "http://127.0.0.1:5174",
    "http://127.0.0.1:5173",
    "http://127.0.0.1:4173",
  ];
  const allowedOrigins = Array.from(
    new Set(
      process.env.NODE_ENV === "production"
        ? productionOrigins
        : [...productionOrigins, ...devOrigins]
    )
  ).filter(Boolean);

  app.use(
    cors({
      origin: allowedOrigins,
      credentials: true,
    })
  );

  // Custom response handler middleware
  app.use(responseHandler);

  // Ensure soft-delete and isSpam columns exist before SLA monitoring / API queries run
  void Promise.all([
    ensureTicketSoftDeleteColumns(),
    ensureTicketSpamColumn(),
  ]).finally(() => {
    BusinessHoursAwareSLAMonitoringService.startMonitoring();
  });

  // Mount API routes
  app.use("/api", routes);

  return app;
};

/**
 * Express application configuration.
 * Sets up middleware, routes, and application-level configurations.
//  */
// import { Server as SocketIOServer } from "socket.io";
// import { createServer } from "http";
// import cookieParser from "cookie-parser";
// import cors from "cors";
// import express, { Application } from "express";
// import routes from "./routes";
// import { responseHandler } from "./middlewares/responseHandler";
// import { BusinessHoursAwareSLAMonitoringService } from "./utils/SLAMonitoringService";
// import notificationService from "./v1/services/notification";

// // Create an Express application
// const app = express();

// export const createApp = (): Application => {
//   // Middleware to parse JSON bodies
//   app.use(express.json());
//   app.use(express.json({ limit: "10mb" }));
//   app.use(express.urlencoded({ limit: "10mb", extended: true }));
//   BusinessHoursAwareSLAMonitoringService.startMonitoring();
//   // Middleware to parse URL-encoded bodies
//   app.use(express.urlencoded({ extended: true }));

//   // Middleware to parse cookies
//   app.use(cookieParser());

//   // Enable CORS for all origins with credentials
//   app.use(
//     cors({
//       origin: [
//         "https://ticketing.dcctz.com",
//         "https://ticketing_live.dcctz.com",
//         "http://192.168.29.127:3000",
//         "http://localhost:5174",
//         "http://localhost:5173",
//         "http://localhost:5175",
//       ],
//       credentials: true,
//     })
//   );
//   app.use(responseHandler);

//   // Mount API routes under /api (AFTER middleware setup)
//   app.use("/api", routes);

//   return app;
// };
