import { Router } from "express"
import { healthCheck } from "../controllers/healthController"
import chatRoutes from "./chat.routes"
import roomRoutes from "./room.routes"
import executeRoutes from "./execute.routes"
import shareRoutes from "./share.routes"

const router = Router()

router.get("/api/health", healthCheck)

// Chat APIs
router.use("/api", chatRoutes)

// Room + RBAC APIs
router.use("/api", roomRoutes)

// Share code files (no auth)
router.use("/api", shareRoutes)

// Code execution (Piston proxy)
router.use("/api", executeRoutes)

export default router
