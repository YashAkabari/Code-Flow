import mongoose, { Schema, type InferSchemaType } from "mongoose"

const RoomSchema = new Schema(
	{
		roomId: { type: String, required: true, unique: true, index: true },
		chatMode: { type: String, enum: ["ALL", "HOST_ONLY"], default: "ALL" },
		fileMode: { type: String, enum: ["ALL", "HOST_ONLY"], default: "ALL" },
		drawingMode: { type: String, enum: ["ALL", "HOST_ONLY"], default: "ALL" },
	},
	{ timestamps: true },
)

export type RoomDoc = InferSchemaType<typeof RoomSchema> & { _id: mongoose.Types.ObjectId }

export default mongoose.model("Room", RoomSchema)
