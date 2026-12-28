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
exports.emailConfigurationController = void 0;
const prisma_config_1 = __importDefault(require("../../utils/prisma.config"));
const pagination_1 = require("../../utils/pagination");
const sendCreatedResponse_1 = require("../../types/sendCreatedResponse");
const sendEmailComment_1 = __importDefault(require("../../types/sendEmailComment"));
const serializeEmailConfiguration = (email, includeCreatedAt = false, includeUpdatedAt = false) => {
    var _a;
    return (Object.assign(Object.assign({ id: email.id, smtp_server: email.smtp_server, smtp_port: Number(email.smtp_port), username: email.username, has_password: Boolean(email.password), enable_tls: Boolean(email.enable_tls), from_email: email.from_email, from_name: email.from_name, auto_reply_enabled: Boolean(email.auto_reply_enabled), auto_reply_message: (_a = email.auto_reply_message) !== null && _a !== void 0 ? _a : null, is_active: email.is_active }, (includeCreatedAt && { created_at: email.created_at })), (includeUpdatedAt && { updated_at: email.updated_at })));
};
exports.emailConfigurationController = {
    createEmailConfiguration(req, res) {
        return __awaiter(this, void 0, void 0, function* () {
            try {
                const { smtp_server, smtp_port, username, password, enable_tls, from_email, from_name, is_active, auto_reply_enabled, auto_reply_message, } = req.body;
                const emailConfiguration = yield prisma_config_1.default.email_configurations.create({
                    data: {
                        smtp_server,
                        smtp_port,
                        username,
                        password,
                        enable_tls,
                        from_email,
                        from_name,
                        is_active,
                        auto_reply_enabled,
                        auto_reply_message,
                    },
                });
                (0, sendCreatedResponse_1.clearMailerCache)();
                sendEmailComment_1.default.clearConfigCache();
                res.success("Email Configuration created successfully", serializeEmailConfiguration(emailConfiguration), 201);
            }
            catch (error) {
                console.error(error);
                res.error(error.message);
            }
        });
    },
    getEmailConfigurationById(req, res) {
        return __awaiter(this, void 0, void 0, function* () {
            try {
                const id = Number(req.params.id);
                const emailConfiguration = yield prisma_config_1.default.email_configurations.findUnique({
                    where: { id },
                });
                if (!emailConfiguration) {
                    res.error("Email Configuration not found", 404);
                    return;
                }
                res.success("Email Configuration retrieved successfully", serializeEmailConfiguration(emailConfiguration), 200);
            }
            catch (error) {
                res.error(error.message);
            }
        });
    },
    // async updateEmailConfiguration(req: Request, res: Response): Promise<void> {
    //   try {
    //     const { created_at, updated_at, ...emailConfigurationData } = req.body;
    //     const emailConfiguration = await prisma.email_configurations.update({
    //       where: { id: Number(req.params.id) },
    //       data: {
    //         ...emailConfigurationData,
    //         created_at: created_at ? new Date(created_at) : new Date(),
    //         updated_at: updated_at ? new Date(updated_at) : new Date(),
    //       },
    //     });
    //     res.success(
    //       "Email Configuration updated successfully",
    //       serializeEmailConfiguration(emailConfiguration),
    //       200
    //     );
    //   } catch (error: any) {
    //     console.error(error);
    //     res.error(error.message);
    //   }
    // },
    updateEmailConfiguration(req, res) {
        return __awaiter(this, void 0, void 0, function* () {
            try {
                const id = Number(req.params.id);
                if (!Number.isInteger(id) || id <= 0) {
                    res.error("Invalid email configuration ID", 400);
                    return;
                }
                const { smtp_server, smtp_port, username, password, enable_tls, from_email, from_name, is_active, auto_reply_enabled, auto_reply_message, } = req.body;
                const updateData = { updated_at: new Date() };
                if (smtp_server !== undefined)
                    updateData.smtp_server = smtp_server;
                if (smtp_port !== undefined)
                    updateData.smtp_port = Number(smtp_port);
                if (username !== undefined)
                    updateData.username = username;
                if (typeof password === "string" && password.trim() !== "") {
                    updateData.password = password;
                }
                if (enable_tls !== undefined)
                    updateData.enable_tls = Boolean(enable_tls);
                if (from_email !== undefined)
                    updateData.from_email = from_email;
                if (from_name !== undefined)
                    updateData.from_name = from_name;
                if (is_active !== undefined)
                    updateData.is_active = Boolean(is_active);
                if (auto_reply_enabled !== undefined) {
                    updateData.auto_reply_enabled = Boolean(auto_reply_enabled);
                }
                if (auto_reply_message !== undefined) {
                    updateData.auto_reply_message = auto_reply_message;
                }
                const emailConfiguration = yield prisma_config_1.default.email_configurations.update({
                    where: { id },
                    data: updateData,
                });
                (0, sendCreatedResponse_1.clearMailerCache)();
                sendEmailComment_1.default.clearConfigCache();
                res.success("Email Configuration updated successfully", serializeEmailConfiguration(emailConfiguration), 200);
            }
            catch (error) {
                console.error("Error in updateEmailConfiguration:", error);
                res.error(error.message);
            }
        });
    },
    upsertEmailConfiguration(req, res) {
        return __awaiter(this, void 0, void 0, function* () {
            try {
                const { id, smtp_server, smtp_port, username, password, enable_tls, from_email, from_name, is_active, auto_reply_enabled, auto_reply_message, } = req.body;
                const updateData = {
                    smtp_server,
                    smtp_port: smtp_port !== undefined ? Number(smtp_port) : undefined,
                    username,
                    enable_tls,
                    from_email,
                    from_name,
                    is_active,
                    auto_reply_enabled,
                    auto_reply_message,
                    updated_at: new Date(),
                };
                if (typeof password === "string" && password.trim() !== "") {
                    updateData.password = password;
                }
                const emailConfiguration = yield prisma_config_1.default.email_configurations.upsert({
                    where: { id: id !== null && id !== void 0 ? id : 0 }, // if no id is passed, prisma won't find a match
                    update: updateData,
                    create: {
                        smtp_server,
                        smtp_port: Number(smtp_port),
                        username,
                        password,
                        enable_tls,
                        from_email,
                        from_name,
                        is_active,
                        auto_reply_enabled,
                        auto_reply_message,
                    },
                });
                (0, sendCreatedResponse_1.clearMailerCache)();
                sendEmailComment_1.default.clearConfigCache();
                res.success(id
                    ? "Email Configuration updated successfully"
                    : "Email Configuration created successfully", serializeEmailConfiguration(emailConfiguration, true, true), id ? 200 : 201);
            }
            catch (error) {
                console.error("Error in upsertEmailConfiguration:", error);
                res.error(error.message);
            }
        });
    },
    deleteEmailConfiguration(req, res) {
        return __awaiter(this, void 0, void 0, function* () {
            try {
                const id = Number(req.params.id);
                if (!Number.isInteger(id) || id <= 0) {
                    res.error("Invalid email configuration ID", 400);
                    return;
                }
                yield prisma_config_1.default.email_configurations.delete({
                    where: { id },
                });
                res.success("Email Configuration deleted successfully", null, 200);
            }
            catch (error) {
                console.error("Error in deleteEmailConfiguration:", error);
                const status = (error === null || error === void 0 ? void 0 : error.code) === "P2025" ? 404 : 500;
                res.error(status === 404 ? "Email Configuration not found" : error.message, status);
            }
        });
    },
    getAllEmailConfiguration(req, res) {
        return __awaiter(this, void 0, void 0, function* () {
            try {
                const { page = "1", limit = "10", search = "" } = req.query;
                const page_num = parseInt(page, 10);
                const limit_num = parseInt(limit, 10);
                const searchLower = search.toLowerCase();
                const filters = search
                    ? {
                        username: {
                            contains: searchLower,
                        },
                    }
                    : {};
                const { data, pagination } = yield (0, pagination_1.paginate)({
                    model: prisma_config_1.default.email_configurations,
                    filters,
                    page: page_num,
                    limit: limit_num,
                    orderBy: { id: "desc" },
                });
                res.success("Email Configurations retrieved successfully", data.map((email) => serializeEmailConfiguration(email, true, true)), 200, pagination);
            }
            catch (error) {
                console.error(error);
                res.error(error.message);
            }
        });
    },
};
