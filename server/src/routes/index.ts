import { Router } from "express"
import { healthCheck } from "../controllers/healthController"
import chatRoutes from "./chat.routes"
import roomRoutes from "./room.routes"

const router = Router()

router.get("/api/health", healthCheck)

// Chat APIs
router.use("/api", chatRoutes)

// Room + RBAC APIs
router.use("/api", roomRoutes)

export default router
