import { Router } from "express";
import { getFeedback, getFrontendBaseUrl } from "../controllers/public.controller";

const router = Router();

router.get("/feedback", getFeedback);
router.get("/support-baseurl", getFrontendBaseUrl);

export default router;
