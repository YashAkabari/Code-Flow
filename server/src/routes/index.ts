import { Router } from "express"
import { healthCheck } from "../controllers/healthController"

const router = Router()

router.get("/api/health", healthCheck)

export default router
