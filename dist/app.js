"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.createApp = void 0;
// app.ts
const cookie_parser_1 = __importDefault(require("cookie-parser"));
const cors_1 = __importDefault(require("cors"));
const express_1 = __importDefault(require("express"));
const helmet_1 = __importDefault(require("helmet"));
const express_rate_limit_1 = __importDefault(require("express-rate-limit"));
const routes_1 = __importDefault(require("./routes"));
const responseHandler_1 = require("./middlewares/responseHandler");
const SLAMonitoringService_1 = require("./utils/SLAMonitoringService");
const ticketSoftDelete_1 = require("./utils/ticketSoftDelete");
const ticketSpam_1 = require("./utils/ticketSpam");
const createApp = () => {
    // Create Express application
    const app = (0, express_1.default)();
    // Security headers (CSP disabled because API serves JSON & styled feedback page)
    app.use((0, helmet_1.default)({
        contentSecurityPolicy: false,
        crossOriginResourcePolicy: { policy: "cross-origin" },
    }));
    // Rate limit authentication and password-reset endpoints against brute force
    const authLimiter = (0, express_rate_limit_1.default)({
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
    app.use(express_1.default.json({ limit: "10mb" }));
    app.use(express_1.default.urlencoded({ limit: "10mb", extended: true }));
    // Middleware to parse cookies
    app.use((0, cookie_parser_1.default)());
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
    const allowedOrigins = Array.from(new Set(process.env.NODE_ENV === "production"
        ? productionOrigins
        : [...productionOrigins, ...devOrigins])).filter(Boolean);
    app.use((0, cors_1.default)({
        origin: allowedOrigins,
        credentials: true,
    }));
    // Custom response handler middleware
    app.use(responseHandler_1.responseHandler);
    // Ensure soft-delete and isSpam columns exist before SLA monitoring / API queries run
    void Promise.all([
        (0, ticketSoftDelete_1.ensureTicketSoftDeleteColumns)(),
        (0, ticketSpam_1.ensureTicketSpamColumn)(),
    ]).finally(() => {
        SLAMonitoringService_1.BusinessHoursAwareSLAMonitoringService.startMonitoring();
    });
    // Mount API routes
    app.use("/api", routes_1.default);
    return app;
};
exports.createApp = createApp;
/**
 * Express application configuration.
 * Sets up middleware, routes, and application-level configurations.
//  */
// import { Server as SocketIOServer } from "socket.io";
// import { createServer } from "http";
// import cookieParser from "cookie-parser";
// import cors from "cors";
// import express, { Application } from "express";
// import routes from "./routes/index.js";
// import { responseHandler } from "./middlewares/responseHandler.js";
// import { BusinessHoursAwareSLAMonitoringService } from "./utils/SLAMonitoringService.js";
// import notificationService from "./v1/services/notification.js";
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
