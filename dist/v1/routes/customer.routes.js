"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const auth_1 = require("../../middlewares/auth");
const customer_controller_1 = require("../controllers/customer.controller");
const express_1 = require("express");
const multer_1 = __importDefault(require("multer"));
const validate_1 = require("../../middlewares/validate");
const customer_validator_1 = require("../validators/customer.validator");
const router = (0, express_1.Router)();
const excelUpload = (0, multer_1.default)({
    storage: multer_1.default.memoryStorage(),
    limits: { fileSize: 10 * 1024 * 1024 },
    fileFilter: (_req, file, cb) => {
        const allowedExt = /\.(xlsx|xls|csv)$/i;
        if (allowedExt.test(file.originalname || "")) {
            cb(null, true);
        }
        else {
            cb(new Error("Only .xlsx, .xls, and .csv files are allowed"));
        }
    },
});
router.post("/customers", auth_1.authenticateToken, customer_validator_1.createCustomerValidation, validate_1.validate, customer_controller_1.customerController.createCustomer);
router.get("/customers/:id/report", auth_1.authenticateToken, customer_controller_1.customerController.getCustomerReport);
router.get("/customers/:id/tickets", auth_1.authenticateToken, customer_controller_1.customerController.getCustomerTickets);
router.get("/customers/:id", auth_1.authenticateToken, customer_controller_1.customerController.getCustomerById);
router.get("/customers", auth_1.authenticateToken, customer_controller_1.customerController.getAllCustomer);
router.get("/customers-export", auth_1.authenticateToken, customer_controller_1.customerController.exportCustomers);
router.get("/customers-import-sample", auth_1.authenticateToken, customer_controller_1.customerController.downloadImportSample);
router.post("/customers-import", auth_1.authenticateToken, excelUpload.single("file"), customer_controller_1.customerController.importCustomers);
router.get("/customers-options", auth_1.authenticateToken, customer_controller_1.customerController.getAllCustomerOption);
router.put("/customers/:id", auth_1.authenticateToken, customer_validator_1.updateCustomerValidation, validate_1.validate, customer_controller_1.customerController.updateCustomer);
router.delete("/customers/:id", auth_1.authenticateToken, validate_1.validate, customer_controller_1.customerController.deleteCustomer);
router.delete("/customers", auth_1.authenticateToken, validate_1.validate, customer_controller_1.customerController.deleteCustomer);
exports.default = router;
