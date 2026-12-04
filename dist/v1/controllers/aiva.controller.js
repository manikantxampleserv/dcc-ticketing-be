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
Object.defineProperty(exports, "__esModule", { value: true });
exports.aivaController = void 0;
const aivaAssistant_1 = require("../../utils/aivaAssistant");
exports.aivaController = {
    getHistory(req, res) {
        return __awaiter(this, void 0, void 0, function* () {
            var _a, _b;
            try {
                const userId = (_a = req.user) === null || _a === void 0 ? void 0 : _a.id;
                if (!userId) {
                    res.status(401).json({ success: false, error: "Unauthorized" });
                    return;
                }
                const sessionId = typeof ((_b = req.query) === null || _b === void 0 ? void 0 : _b.sessionId) === "string" ? req.query.sessionId : null;
                const data = yield (0, aivaAssistant_1.getAivaHistory)(userId, sessionId);
                res.status(200).json({
                    success: true,
                    data,
                });
            }
            catch (error) {
                res.status(500).json({
                    success: false,
                    error: (error === null || error === void 0 ? void 0 : error.message) || "Failed to load Aiva history",
                });
            }
        });
    },
    createSession(req, res) {
        return __awaiter(this, void 0, void 0, function* () {
            var _a;
            try {
                const userId = (_a = req.user) === null || _a === void 0 ? void 0 : _a.id;
                if (!userId) {
                    res.status(401).json({ success: false, error: "Unauthorized" });
                    return;
                }
                const data = yield (0, aivaAssistant_1.createAivaSession)(userId);
                res.status(200).json({
                    success: true,
                    data,
                });
            }
            catch (error) {
                res.status(500).json({
                    success: false,
                    error: (error === null || error === void 0 ? void 0 : error.message) || "Failed to create new chat",
                });
            }
        });
    },
    ask(req, res) {
        return __awaiter(this, void 0, void 0, function* () {
            var _a, _b, _c;
            try {
                const userId = (_a = req.user) === null || _a === void 0 ? void 0 : _a.id;
                if (!userId) {
                    res.status(401).json({ success: false, error: "Unauthorized" });
                    return;
                }
                const question = String(((_b = req.body) === null || _b === void 0 ? void 0 : _b.question) || "").trim();
                if (!question) {
                    res.status(400).json({
                        success: false,
                        error: "Question is required",
                    });
                    return;
                }
                const sessionId = typeof ((_c = req.body) === null || _c === void 0 ? void 0 : _c.sessionId) === "string" ? req.body.sessionId : null;
                const result = yield (0, aivaAssistant_1.askAiva)(userId, question, sessionId);
                res.status(200).json({
                    success: true,
                    data: result,
                });
            }
            catch (error) {
                console.error("❌ Aiva ask error:", error);
                res.status(500).json({
                    success: false,
                    error: (error === null || error === void 0 ? void 0 : error.message) || "Failed to get answer from Aiva",
                });
            }
        });
    },
    clearHistory(req, res) {
        return __awaiter(this, void 0, void 0, function* () {
            var _a, _b;
            try {
                const userId = (_a = req.user) === null || _a === void 0 ? void 0 : _a.id;
                if (!userId) {
                    res.status(401).json({ success: false, error: "Unauthorized" });
                    return;
                }
                const sessionId = typeof ((_b = req.query) === null || _b === void 0 ? void 0 : _b.sessionId) === "string" ? req.query.sessionId : null;
                const data = yield (0, aivaAssistant_1.clearAivaHistory)(userId, sessionId);
                res.status(200).json({
                    success: true,
                    message: sessionId ? "Chat deleted" : "Aiva chat history cleared",
                    data,
                });
            }
            catch (error) {
                res.status(500).json({
                    success: false,
                    error: (error === null || error === void 0 ? void 0 : error.message) || "Failed to clear Aiva history",
                });
            }
        });
    },
};
