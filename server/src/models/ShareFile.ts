import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose"

const SHARE_TTL_SECONDS = 60 * 60 * 24 * 7

const ShareFileSchema = new Schema(
	{
		shareId: { type: String, required: true, unique: true, index: true, trim: true },
		language: { type: String, required: true, trim: true },
		code: { type: String, required: true },
		stdin: { type: String, default: "" },
		createdAt: { type: Date, default: Date.now, expires: SHARE_TTL_SECONDS },
	},
	{ versionKey: false },
)

export type ShareFileDocument = InferSchemaType<typeof ShareFileSchema>

const ShareFile: Model<ShareFileDocument> =
	mongoose.models.ShareFile || mongoose.model<ShareFileDocument>("ShareFile", ShareFileSchema)

export default ShareFile
