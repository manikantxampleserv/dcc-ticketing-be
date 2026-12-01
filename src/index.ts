/**
 * Application entry point.
 * Handles environment setup and starts the server.
 */

import { loadEnv } from "./utils/env";
loadEnv();

import { startServer } from "./server";

// Start the server
startServer();
