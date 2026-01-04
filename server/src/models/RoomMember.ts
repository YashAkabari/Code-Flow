import mongoose, { Schema, type InferSchemaType } from "mongoose"
import { RoomRole } from "../types/rbac"

export type ManualPermission = "ALLOW" | "DENY" | "INHERIT"

const RoomMemberSchema = new Schema(
	{
		roomId: { type: String, required: true, index: true },
		userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
		role: {
			type: String,
			enum: Object.values(RoomRole),
			required: true,
			default: RoomRole.USER,
		},
		chatPermission: { type: String, enum: ["ALLOW", "DENY", "INHERIT"], default: "INHERIT" },
		filePermission: { type: String, enum: ["ALLOW", "DENY", "INHERIT"], default: "INHERIT" },
		fileManagePermission: { type: String, enum: ["ALLOW", "DENY", "INHERIT"], default: "INHERIT" },
		drawingPermission: { type: String, enum: ["ALLOW", "DENY", "INHERIT"], default: "INHERIT" },
	},
	{ timestamps: true },
)

RoomMemberSchema.index({ roomId: 1, userId: 1 }, { unique: true })

export type RoomMemberDoc = InferSchemaType<typeof RoomMemberSchema> & { _id: mongoose.Types.ObjectId }

export default mongoose.model("RoomMember", RoomMemberSchema)
