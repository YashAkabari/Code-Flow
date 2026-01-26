import AuditLog from "../models/AuditLog"
import mongoose from "mongoose"
import { RoomRole } from "../types/rbac"
import { EventEmitter } from "events"

export const auditEmitter = new EventEmitter()

interface LogActionParams {
    roomId: string | mongoose.Types.ObjectId
    actorId: string | mongoose.Types.ObjectId
    actorRole: RoomRole | string
    action: string | import("../types/audit").AuditAction
    targetType: "ROOM" | "FILE" | "DIRECTORY" | "USER" | "EXECUTION"
    targetId?: string | mongoose.Types.ObjectId
    targetName?: string
    metadata?: Record<string, any>
}

/**
 * Safely creates an audit log entry.
 * Catches and logs errors to console to prevent affecting the main application flow.
 */
export const logAction = async (params: LogActionParams) => {
    try {
        const log = await AuditLog.create({
            roomId: params.roomId.toString(),
            actorId: params.actorId,
            actorRole: params.actorRole,
            action: params.action,
            targetType: params.targetType,
            targetId: params.targetId?.toString(),
            targetName: params.targetName,
            metadata: params.metadata,
        })

        // Populate actor name for real-time socket payloads so UI avoids "Unknown"
        const populated = await log.populate<{ actorId: { _id: mongoose.Types.ObjectId; username?: string } }>("actorId", "username")
        const doc = populated.toObject()
        const actorName = populated.actorId?.username || "Unknown"
        const targetName =
            doc.targetName ||
            doc.metadata?.fileName ||
            doc.metadata?.directoryName ||
            doc.metadata?.username

        auditEmitter.emit("log", {
            ...doc,
            actorName,
            targetName,
            actorId: (populated.actorId as unknown as { _id?: mongoose.Types.ObjectId })?._id || doc.actorId,
        })
    } catch (err) {
        console.error("Failed to write audit log:", err)
    }
}
