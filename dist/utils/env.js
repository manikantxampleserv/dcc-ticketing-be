"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.loadEnv = loadEnv;
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const dotenv_1 = __importDefault(require("dotenv"));
/**
 * Loads environment variables from `.env`, checking cwd and project root
 * so IIS/iisnode runs work even when cwd differs from the app root.
 */
let envLoaded = false;
function loadEnv() {
    if (envLoaded)
        return;
    envLoaded = true;
    const candidates = [
        path_1.default.resolve(process.cwd(), ".env"),
        path_1.default.resolve(__dirname, "../.env"),
        path_1.default.resolve(__dirname, "../../.env"),
        path_1.default.resolve(__dirname, "../../../.env"),
    ];
    const envPath = candidates.find((candidate) => fs_1.default.existsSync(candidate));
    if (envPath) {
        dotenv_1.default.config({ path: envPath, quiet: true });
    }
    else {
        dotenv_1.default.config({ quiet: true });
    }
}
