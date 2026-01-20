import { Router } from "express"
import { createShare, getShare } from "../controllers/shareController"

const router = Router()

// POST /api/share
router.post("/share", createShare)

// GET /api/share/:shareId
router.get("/share/:shareId", getShare)

export default router
