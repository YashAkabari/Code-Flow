import mongoose, { Schema, type InferSchemaType } from "mongoose"
import { RoomRole } from "../types/rbac"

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
	},
	{ timestamps: true },
)

RoomMemberSchema.index({ roomId: 1, userId: 1 }, { unique: true })

export type RoomMemberDoc = InferSchemaType<typeof RoomMemberSchema> & { _id: mongoose.Types.ObjectId }

export default mongoose.model("RoomMember", RoomMemberSchema)
