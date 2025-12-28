import mongoose, { Schema, type InferSchemaType } from "mongoose"

const UserSchema = new Schema(
	{
		username: { type: String, required: true, trim: true },
	},
	{ timestamps: true },
)

UserSchema.index({ username: 1 })

export type UserDoc = InferSchemaType<typeof UserSchema> & { _id: mongoose.Types.ObjectId }

export default mongoose.model("User", UserSchema)
