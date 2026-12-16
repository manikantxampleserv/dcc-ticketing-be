"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.createCaptchaChallenge = createCaptchaChallenge;
exports.verifyCaptchaChallenge = verifyCaptchaChallenge;
const crypto_1 = __importDefault(require("crypto"));
const CAPTCHA_TTL_MS = 5 * 60 * 1000; // 5 minutes
const MAX_ACTIVE_CAPTCHAS = 10000;
const CAPTCHA_LENGTH = 6;
// Exclude ambiguous characters (0, O, 1, I, L) for better readability
const CAPTCHA_CHARSET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const captchaStore = new Map();
function pruneExpiredCaptchas(now) {
    for (const [id, entry] of captchaStore.entries()) {
        if (entry.expiresAt <= now) {
            captchaStore.delete(id);
        }
    }
}
function generateRandomCode(length = CAPTCHA_LENGTH) {
    const bytes = crypto_1.default.randomBytes(length);
    let code = "";
    for (let i = 0; i < length; i++) {
        code += CAPTCHA_CHARSET[bytes[i] % CAPTCHA_CHARSET.length];
    }
    return code;
}
function randomInt(min, max) {
    return crypto_1.default.randomInt(min, max + 1);
}
function buildCaptchaSvg(code) {
    const width = 180;
    const height = 56;
    const palette = ["#1e3a8a", "#1d4ed8", "#312e81", "#0f766e", "#334155"];
    const noiseLines = [];
    for (let i = 0; i < 6; i++) {
        const x1 = randomInt(0, width);
        const y1 = randomInt(0, height);
        const x2 = randomInt(0, width);
        const y2 = randomInt(0, height);
        const stroke = palette[randomInt(0, palette.length - 1)];
        noiseLines.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${stroke}" stroke-opacity="0.22" stroke-width="1.3" />`);
    }
    const noiseDots = [];
    for (let i = 0; i < 28; i++) {
        const cx = randomInt(4, width - 4);
        const cy = randomInt(4, height - 4);
        const r = (randomInt(8, 16) / 10).toFixed(1);
        const fill = palette[randomInt(0, palette.length - 1)];
        noiseDots.push(`<circle cx="${cx}" cy="${cy}" r="${r}" fill="${fill}" fill-opacity="0.25" />`);
    }
    const charSpacing = Math.floor((width - 28) / code.length);
    const charsSvg = code
        .split("")
        .map((char, idx) => {
        const x = 18 + idx * charSpacing + randomInt(-2, 2);
        const y = 37 + randomInt(-4, 4);
        const rotate = randomInt(-18, 18);
        const fontSize = randomInt(25, 29);
        const fill = palette[randomInt(0, palette.length - 1)];
        return `<text x="${x}" y="${y}" fill="${fill}" font-family="'Courier New', Consolas, monospace" font-size="${fontSize}" font-weight="700" transform="rotate(${rotate} ${x} ${y})">${char}</text>`;
    })
        .join("");
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="Security Captcha">
  <defs>
    <linearGradient id="captchaBg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#f8fafc" />
      <stop offset="100%" stop-color="#e2e8f0" />
    </linearGradient>
  </defs>
  <rect width="100%" height="100%" rx="8" fill="url(#captchaBg)" />
  ${noiseLines.join("\n  ")}
  ${noiseDots.join("\n  ")}
  ${charsSvg}
</svg>`;
    const base64 = Buffer.from(svg, "utf8").toString("base64");
    return `data:image/svg+xml;base64,${base64}`;
}
function createCaptchaChallenge() {
    const now = Date.now();
    if (captchaStore.size >= MAX_ACTIVE_CAPTCHAS) {
        pruneExpiredCaptchas(now);
        if (captchaStore.size >= MAX_ACTIVE_CAPTCHAS) {
            const oldestKey = captchaStore.keys().next().value;
            if (oldestKey)
                captchaStore.delete(oldestKey);
        }
    }
    const captchaId = crypto_1.default.randomUUID();
    const code = generateRandomCode();
    captchaStore.set(captchaId, {
        answer: code,
        expiresAt: now + CAPTCHA_TTL_MS,
    });
    return {
        captchaId,
        image: buildCaptchaSvg(code),
        expiresIn: Math.floor(CAPTCHA_TTL_MS / 1000),
    };
}
function verifyCaptchaChallenge(captchaId, userInput) {
    const id = typeof captchaId === "string" ? captchaId.trim() : "";
    const input = typeof userInput === "string" ? userInput.trim().toUpperCase() : "";
    if (!id || !input) {
        return { valid: false, reason: "missing" };
    }
    const entry = captchaStore.get(id);
    // Single-use: consume immediately on verification attempt
    captchaStore.delete(id);
    if (!entry || entry.expiresAt <= Date.now()) {
        return { valid: false, reason: "expired" };
    }
    const expectedBuf = Buffer.from(entry.answer, "utf8");
    const actualBuf = Buffer.from(input, "utf8");
    if (expectedBuf.length !== actualBuf.length ||
        !crypto_1.default.timingSafeEqual(expectedBuf, actualBuf)) {
        return { valid: false, reason: "mismatch" };
    }
    return { valid: true };
}
