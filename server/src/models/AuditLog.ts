import mongoose, { Schema, type InferSchemaType } from "mongoose"
import { AuditAction } from "../types/audit"

const AuditLogSchema = new Schema(
    {
        roomId: { type: String, required: true, index: true },
        actorId: { type: Schema.Types.ObjectId, ref: "User", required: true },
        actorRole: { type: String, enum: ["OWNER", "ADMIN", "USER"], required: true },
        action: { type: String, enum: Object.values(AuditAction), required: true },
        targetType: { type: String, enum: ["ROOM", "FILE", "DIRECTORY", "USER", "EXECUTION"], required: true },
        targetId: { type: String, required: false },
        targetName: { type: String, required: false, index: true },
        metadata: { type: Schema.Types.Mixed, default: {} },
    },
    { timestamps: { createdAt: true, updatedAt: false } }, // Append-only, so no specific updatedAt needed, but mongoose might add it. Explicitly disabling updatedAt if desired or just leaving standard timestamps. User asked for createdAt default now. Standard timestamps handles createdAt.
)

    AuditLogSchema.index(
        { createdAt: 1 },
        { expireAfterSeconds: 60 * 60 * 24 * 30 } // 30 days
)

AuditLogSchema.index({ roomId: 1, createdAt: -1 })
AuditLogSchema.index({ roomId: 1, actorId: 1 })
AuditLogSchema.index({ roomId: 1, action: 1 })
AuditLogSchema.index({ roomId: 1, targetType: 1, targetId: 1 })

export type AuditLogDoc = InferSchemaType<typeof AuditLogSchema> & { _id: mongoose.Types.ObjectId }

export default mongoose.model<AuditLogDoc>("AuditLog", AuditLogSchema)
