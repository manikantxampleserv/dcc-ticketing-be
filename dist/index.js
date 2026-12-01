"use strict";
/**
 * Application entry point.
 * Handles environment setup and starts the server.
 */
Object.defineProperty(exports, "__esModule", { value: true });
const env_1 = require("./utils/env");
(0, env_1.loadEnv)();
const server_1 = require("./server");
// Start the server
(0, server_1.startServer)();
