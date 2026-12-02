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
exports.ensureCustomerExtendedColumns = ensureCustomerExtendedColumns;
const prisma_config_1 = __importDefault(require("./prisma.config"));
let customerColumnsChecked = false;
/**
 * Ensures `customers.total_ticket_limit` and `customers.server_details` exist
 * in SQL Server without requiring manual migration.
 */
function ensureCustomerExtendedColumns() {
    return __awaiter(this, void 0, void 0, function* () {
        if (customerColumnsChecked)
            return;
        try {
            yield prisma_config_1.default.$executeRawUnsafe(`IF COL_LENGTH('customers', 'total_ticket_limit') IS NULL
         ALTER TABLE customers ADD total_ticket_limit INT NULL;
       IF COL_LENGTH('customers', 'server_details') IS NULL
         ALTER TABLE customers ADD server_details NVARCHAR(MAX) NULL;`);
            customerColumnsChecked = true;
        }
        catch (err) {
            console.warn("⚠️ Could not verify extended customers columns:", err);
        }
    });
}
