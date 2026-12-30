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
exports.ensureTicketSoftDeleteColumns = ensureTicketSoftDeleteColumns;
const prisma_config_1 = __importDefault(require("./prisma.config"));
let softDeleteColumnsChecked = false;
let ensurePromise = null;
/**
 * Ensures soft-delete columns (`is_deleted`, `deleted_at`, `deleted_by`) exist on `tickets`
 * in SQL Server without requiring manual migration.
 */
function ensureTicketSoftDeleteColumns() {
    return __awaiter(this, void 0, void 0, function* () {
        if (softDeleteColumnsChecked)
            return;
        if (ensurePromise)
            return ensurePromise;
        ensurePromise = (() => __awaiter(this, void 0, void 0, function* () {
            try {
                yield prisma_config_1.default.$executeRawUnsafe(`IF COL_LENGTH('tickets', 'is_deleted') IS NULL
           ALTER TABLE tickets ADD is_deleted BIT NOT NULL CONSTRAINT DF_tickets_is_deleted DEFAULT 0 WITH VALUES;
         IF COL_LENGTH('tickets', 'deleted_at') IS NULL
           ALTER TABLE tickets ADD deleted_at DATETIME2 NULL;
         IF COL_LENGTH('tickets', 'deleted_by') IS NULL
           ALTER TABLE tickets ADD deleted_by INT NULL;`);
                softDeleteColumnsChecked = true;
            }
            catch (err) {
                console.warn("⚠️ Could not verify tickets soft-delete columns:", err);
            }
            finally {
                ensurePromise = null;
            }
        }))();
        return ensurePromise;
    });
}
