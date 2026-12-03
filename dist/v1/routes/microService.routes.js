"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const auth_1 = require("../../middlewares/auth");
const microService_controller_1 = require("../controllers/microService.controller");
const router = (0, express_1.Router)();
// Every authenticated user can read/use micro services
router.get("/micro-services", auth_1.authenticateToken, microService_controller_1.microServiceController.getAllMicroServices);
router.get("/micro-services/:id", auth_1.authenticateToken, microService_controller_1.microServiceController.getMicroServiceById);
// Only Admin users can create, update, or delete micro services
router.post("/micro-services", auth_1.authenticateToken, auth_1.requireAdmin, microService_controller_1.microServiceController.createMicroService);
router.put("/micro-services/:id", auth_1.authenticateToken, auth_1.requireAdmin, microService_controller_1.microServiceController.updateMicroService);
router.delete("/micro-services/:id", auth_1.authenticateToken, auth_1.requireAdmin, microService_controller_1.microServiceController.deleteMicroService);
router.delete("/micro-services", auth_1.authenticateToken, auth_1.requireAdmin, microService_controller_1.microServiceController.deleteMicroService);
exports.default = router;
