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
exports.microServiceController = void 0;
exports.ensureMicroServicesTable = ensureMicroServicesTable;
const prisma_config_1 = __importDefault(require("../../utils/prisma.config"));
const pagination_1 = require("../../utils/pagination");
let microServicesTableChecked = false;
/**
 * Ensures the `micro_services` table exists in SQL Server automatically.
 */
function ensureMicroServicesTable() {
    return __awaiter(this, void 0, void 0, function* () {
        if (microServicesTableChecked)
            return;
        try {
            yield prisma_config_1.default.$executeRawUnsafe(`
      IF OBJECT_ID('micro_services', 'U') IS NULL
      BEGIN
        CREATE TABLE micro_services (
          id INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
          service_name NVARCHAR(200) NOT NULL,
          category NVARCHAR(100) NULL,
          description NVARCHAR(MAX) NOT NULL,
          is_active BIT NULL DEFAULT 1,
          created_by INT NULL,
          updated_by INT NULL,
          created_at DATETIME2 NULL DEFAULT GETDATE(),
          updated_at DATETIME2 NULL DEFAULT GETDATE()
        );
        CREATE INDEX IX_micro_services_is_active ON micro_services(is_active);
        CREATE INDEX IX_micro_services_service_name ON micro_services(service_name);
      END
    `);
            microServicesTableChecked = true;
        }
        catch (err) {
            console.warn("⚠️ Could not verify micro_services table:", err);
        }
    });
}
const serializeMicroService = (item) => {
    var _a, _b, _c;
    return ({
        id: item.id,
        service_name: item.service_name,
        category: item.category || "",
        description: item.description,
        is_active: (_a = item.is_active) !== null && _a !== void 0 ? _a : true,
        created_by: (_b = item.created_by) !== null && _b !== void 0 ? _b : null,
        updated_by: (_c = item.updated_by) !== null && _c !== void 0 ? _c : null,
        created_at: item.created_at,
        updated_at: item.updated_at,
    });
};
const hasMeaningfulContent = (htmlOrText) => {
    if (typeof htmlOrText !== "string")
        return false;
    const trimmed = htmlOrText.trim();
    if (!trimmed)
        return false;
    const plain = trimmed
        .replace(/<[^>]*>/g, "")
        .replace(/&nbsp;/gi, " ")
        .trim();
    return Boolean(plain) || /<(img|table|hr)\b/i.test(trimmed);
};
exports.microServiceController = {
    createMicroService(req, res) {
        return __awaiter(this, void 0, void 0, function* () {
            var _a, _b, _c, _d;
            try {
                yield ensureMicroServicesTable();
                const { service_name, category, description, is_active } = req.body || {};
                const cleanName = typeof service_name === "string" ? service_name.trim() : "";
                if (!cleanName) {
                    res.error("Service name is required", 400);
                    return;
                }
                if (!hasMeaningfulContent(description)) {
                    res.error("Reply description is required", 400);
                    return;
                }
                const created = yield prisma_config_1.default.micro_services.create({
                    data: {
                        service_name: cleanName,
                        category: typeof category === "string" && category.trim() ? category.trim() : null,
                        description: String(description).trim(),
                        is_active: is_active !== undefined ? Boolean(is_active) : true,
                        created_by: (_b = (_a = req.user) === null || _a === void 0 ? void 0 : _a.id) !== null && _b !== void 0 ? _b : null,
                        updated_by: (_d = (_c = req.user) === null || _c === void 0 ? void 0 : _c.id) !== null && _d !== void 0 ? _d : null,
                        created_at: new Date(),
                        updated_at: new Date(),
                    },
                });
                res.success("Micro service created successfully", serializeMicroService(created), 201);
            }
            catch (error) {
                console.error("createMicroService error:", error);
                res.error((error === null || error === void 0 ? void 0 : error.message) || "Failed to create micro service");
            }
        });
    },
    getAllMicroServices(req, res) {
        return __awaiter(this, void 0, void 0, function* () {
            try {
                yield ensureMicroServicesTable();
                const { page = "1", limit = "10", search = "", activeOnly = "", } = req.query;
                const pageNum = Math.max(1, parseInt(page, 10) || 1);
                const limitNum = Math.min(200, Math.max(1, parseInt(limit, 10) || 10));
                const trimmedSearch = typeof search === "string" ? search.trim() : "";
                const filters = {};
                if (activeOnly === "true" || activeOnly === "1") {
                    filters.is_active = true;
                }
                if (trimmedSearch) {
                    filters.OR = [
                        { service_name: { contains: trimmedSearch } },
                        { category: { contains: trimmedSearch } },
                        { description: { contains: trimmedSearch } },
                    ];
                }
                const { data, pagination } = yield (0, pagination_1.paginate)({
                    model: prisma_config_1.default.micro_services,
                    filters,
                    page: pageNum,
                    limit: limitNum,
                    orderBy: { id: "desc" },
                });
                res.success("Micro services retrieved successfully", data.map(serializeMicroService), 200, pagination);
            }
            catch (error) {
                console.error("getAllMicroServices error:", error);
                res.error((error === null || error === void 0 ? void 0 : error.message) || "Failed to fetch micro services");
            }
        });
    },
    getMicroServiceById(req, res) {
        return __awaiter(this, void 0, void 0, function* () {
            try {
                yield ensureMicroServicesTable();
                const id = Number(req.params.id);
                if (!Number.isFinite(id)) {
                    res.error("Invalid micro service ID", 400);
                    return;
                }
                const item = yield prisma_config_1.default.micro_services.findUnique({ where: { id } });
                if (!item) {
                    res.error("Micro service not found", 404);
                    return;
                }
                res.success("Micro service retrieved successfully", serializeMicroService(item), 200);
            }
            catch (error) {
                console.error("getMicroServiceById error:", error);
                res.error((error === null || error === void 0 ? void 0 : error.message) || "Failed to retrieve micro service");
            }
        });
    },
    updateMicroService(req, res) {
        return __awaiter(this, void 0, void 0, function* () {
            var _a, _b;
            try {
                yield ensureMicroServicesTable();
                const id = Number(req.params.id);
                if (!Number.isFinite(id)) {
                    res.error("Invalid micro service ID", 400);
                    return;
                }
                const existing = yield prisma_config_1.default.micro_services.findUnique({ where: { id } });
                if (!existing) {
                    res.error("Micro service not found", 404);
                    return;
                }
                const { service_name, category, description, is_active } = req.body || {};
                const dataToUpdate = {
                    updated_by: (_b = (_a = req.user) === null || _a === void 0 ? void 0 : _a.id) !== null && _b !== void 0 ? _b : null,
                    updated_at: new Date(),
                };
                if (service_name !== undefined) {
                    const cleanName = typeof service_name === "string" ? service_name.trim() : "";
                    if (!cleanName) {
                        res.error("Service name cannot be empty", 400);
                        return;
                    }
                    dataToUpdate.service_name = cleanName;
                }
                if (category !== undefined) {
                    dataToUpdate.category =
                        typeof category === "string" && category.trim() ? category.trim() : null;
                }
                if (description !== undefined) {
                    if (!hasMeaningfulContent(description)) {
                        res.error("Reply description cannot be empty", 400);
                        return;
                    }
                    dataToUpdate.description = String(description).trim();
                }
                if (is_active !== undefined) {
                    dataToUpdate.is_active = Boolean(is_active);
                }
                const updated = yield prisma_config_1.default.micro_services.update({
                    where: { id },
                    data: dataToUpdate,
                });
                res.success("Micro service updated successfully", serializeMicroService(updated), 200);
            }
            catch (error) {
                console.error("updateMicroService error:", error);
                res.error((error === null || error === void 0 ? void 0 : error.message) || "Failed to update micro service");
            }
        });
    },
    deleteMicroService(req, res) {
        return __awaiter(this, void 0, void 0, function* () {
            var _a;
            try {
                yield ensureMicroServicesTable();
                const bodyIds = (_a = req.body) === null || _a === void 0 ? void 0 : _a.ids;
                const ids = Array.isArray(bodyIds)
                    ? bodyIds.map(Number).filter((n) => Number.isFinite(n))
                    : [];
                const paramId = req.params.id ? Number(req.params.id) : null;
                if (ids.length > 0) {
                    const deleted = yield prisma_config_1.default.micro_services.deleteMany({
                        where: { id: { in: ids } },
                    });
                    res.success(`${deleted.count} micro service${deleted.count === 1 ? "" : "s"} deleted successfully`, { deleted_count: deleted.count }, 200);
                    return;
                }
                if (paramId && Number.isFinite(paramId)) {
                    const existing = yield prisma_config_1.default.micro_services.findUnique({
                        where: { id: paramId },
                        select: { id: true },
                    });
                    if (!existing) {
                        res.error("Micro service not found", 404);
                        return;
                    }
                    yield prisma_config_1.default.micro_services.delete({ where: { id: paramId } });
                    res.success("Micro service deleted successfully", { deleted_id: paramId }, 200);
                    return;
                }
                res.error("Invalid id provided. Provide :id param or body { ids: number[] }", 400);
            }
            catch (error) {
                console.error("deleteMicroService error:", error);
                res.error((error === null || error === void 0 ? void 0 : error.message) || "Failed to delete micro service");
            }
        });
    },
};
