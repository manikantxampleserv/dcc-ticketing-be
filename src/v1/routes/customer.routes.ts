import { authenticateToken } from "../../middlewares/auth";
import { customerController } from "../controllers/customer.controller";
import { Router } from "express";
import multer from "multer";
import { validate } from "../../middlewares/validate";
import {
  createCustomerValidation,
  updateCustomerValidation,
} from "../../v1/validators/customer.validator";

const router = Router();
const excelUpload = multer({ storage: multer.memoryStorage() });

router.post(
  "/customers",
  authenticateToken,
  createCustomerValidation,
  validate,
  customerController.createCustomer,
);
router.get(
  "/customers/:id/report",
  authenticateToken,
  customerController.getCustomerReport,
);
router.get(
  "/customers/:id/tickets",
  authenticateToken,
  customerController.getCustomerTickets,
);
router.get(
  "/customers/:id",
  authenticateToken,
  customerController.getCustomerById,
);

router.get("/customers", authenticateToken, customerController.getAllCustomer);
router.get(
  "/customers-export",
  authenticateToken,
  customerController.exportCustomers,
);
router.get(
  "/customers-import-sample",
  authenticateToken,
  customerController.downloadImportSample,
);
router.post(
  "/customers-import",
  authenticateToken,
  excelUpload.single("file"),
  customerController.importCustomers,
);
router.get(
  "/customers-options",
  authenticateToken,
  customerController.getAllCustomerOption,
);

router.put(
  "/customers/:id",
  authenticateToken,
  updateCustomerValidation,
  validate,
  customerController.updateCustomer,
);

router.delete(
  "/customers/:id",
  authenticateToken,
  validate,
  customerController.deleteCustomer,
);
router.delete(
  "/customers",
  authenticateToken,
  validate,
  customerController.deleteCustomer,
);

export default router;
