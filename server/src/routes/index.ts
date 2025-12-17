import { Router } from "express"
import { healthCheck } from "../controllers/healthController"
import chatRoutes from "./chat.routes"

const router = Router()

router.get("/api/health", healthCheck)

// Chat APIs
router.use("/api", chatRoutes)

export default router
