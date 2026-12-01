import fs from "fs";
import path from "path";
import dotenv from "dotenv";

/**
 * Loads environment variables from `.env`, checking cwd and project root
 * so IIS/iisnode runs work even when cwd differs from the app root.
 */
export function loadEnv(): void {
  if (process.env.DATABASE_URL) return;

  const candidates = [
    path.resolve(process.cwd(), ".env"),
    path.resolve(__dirname, "../.env"),
    path.resolve(__dirname, "../../.env"),
    path.resolve(__dirname, "../../../.env"),
  ];

  const envPath = candidates.find((candidate) => fs.existsSync(candidate));
  if (envPath) {
    dotenv.config({ path: envPath, quiet: true });
  } else {
    dotenv.config({ quiet: true });
  }
}
