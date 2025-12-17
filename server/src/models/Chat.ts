import mongoose, { Schema, Document } from "mongoose"

export interface IChat extends Document {
    roomId: string
    senderId?: string
    senderName?: string
    message: string
    editedAt?: Date
    deleted?: boolean
    createdAt: Date
}

const ChatSchema: Schema<IChat> = new mongoose.Schema({
    roomId: { type: String, required: true },
    senderId: { type: String },
    senderName: { type: String },
    message: { type: String, required: true },
    editedAt: { type: Date },
    deleted: { type: Boolean, default: false },
    createdAt: { type: Date, default: Date.now },
})

export default mongoose.model<IChat>("Chat", ChatSchema)
