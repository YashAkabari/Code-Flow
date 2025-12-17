import { Router, Request, Response } from "express"
import Chat from "../models/Chat"

const router = Router()

// GET /api/chats/:roomId - messages for a room
router.get("/chats/:roomId", async (req: Request, res: Response) => {
    try {
        const roomId = req.params.roomId
        // only return messages that were not soft-deleted
        const messages = await Chat.find({ roomId, deleted: false }).sort({ createdAt: 1 }).lean()
        res.json(messages)
    } catch (err) {
        console.error("Failed to fetch messages", err)
        res.status(500).json({ error: "failed to fetch messages" })
    }
})

export default router
