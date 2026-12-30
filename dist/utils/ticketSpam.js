"use strict";
var __awaiter = (this && this.__awaiter) || function (thisArg, _arguments, P, generator) {
    function adopt(value) { return value instanceof P ? value : new P(function (resolve) { resolve(value); }); }
    return new (P || (P = Promise))(function (resolve, reject) {
        function fulfilled(value) { try { step(generator.next(value)); } catch (e) { reject(e); } }
        function rejected(value) { try { step(generator["throw"](value)); } catch (e) { reject(e); } }
        function step(result) { result.done ? resolve(result.value) : adopt(result.value).then(fulfilled, rejected); }
        step((generator = generator.apply(thisArg, _arguments || [])).next());
    });
};
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ensureTicketSpamColumn = ensureTicketSpamColumn;
const prisma_config_1 = __importDefault(require("./prisma.config"));
let spamColumnChecked = false;
let ensurePromise = null;
/**
 * Ensures `tickets.isSpam` (`CHAR(1) NOT NULL DEFAULT 'N'`) exists in SQL Server
 * without requiring manual migration.
 */
function ensureTicketSpamColumn() {
    return __awaiter(this, void 0, void 0, function* () {
        if (spamColumnChecked)
            return;
        if (ensurePromise)
            return ensurePromise;
        ensurePromise = (() => __awaiter(this, void 0, void 0, function* () {
            try {
                yield prisma_config_1.default.$executeRawUnsafe(`IF COL_LENGTH('tickets', 'isSpam') IS NULL
           ALTER TABLE tickets ADD isSpam CHAR(1) NOT NULL CONSTRAINT DF_tickets_isSpam DEFAULT 'N' WITH VALUES;`);
                spamColumnChecked = true;
            }
            catch (err) {
                console.warn("⚠️ Could not verify tickets.isSpam column:", err);
            }
            finally {
                ensurePromise = null;
            }
        }))();
        return ensurePromise;
    });
}
