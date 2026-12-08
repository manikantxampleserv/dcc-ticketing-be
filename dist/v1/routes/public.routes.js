"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const public_controller_1 = require("../controllers/public.controller");
const router = (0, express_1.Router)();
router.get("/feedback", public_controller_1.getFeedback);
router.get("/support-baseurl", public_controller_1.getFrontendBaseUrl);
exports.default = router;
