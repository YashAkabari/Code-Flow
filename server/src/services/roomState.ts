import mongoose from "mongoose"
import Room from "../models/Room"
import RoomMember from "../models/RoomMember"
import { RoomRole } from "../types/rbac"
import * as userModel from "../models/userModel"
import type { ChatMode } from "../rbac/chatPermissions"
import type { FileMode } from "../rbac/fileWritePermissions"
import type { DrawingMode } from "../rbac/drawingPermissions"

export type RoomMemberState = {
	// Required contract keys
	id: string
	name: string
	role: RoomRole
	// Extra fields used by existing UI
	online: boolean
	chatPermission?: "ALLOW" | "DENY" | "INHERIT"
	filePermission?: "ALLOW" | "DENY" | "INHERIT"
	fileManagePermission?: "ALLOW" | "DENY" | "INHERIT"
	drawingPermission?: "ALLOW" | "DENY" | "INHERIT"
}

export type RoomState = {
	roomId: string
	chatMode: ChatMode
	fileMode: FileMode
	drawingMode: DrawingMode
	ownerId: string
	members: RoomMemberState[]
}

const toUserDto = (doc: unknown): { _id: mongoose.Types.ObjectId; username: string } => {
	return doc as { _id: mongoose.Types.ObjectId; username: string }
}

export const buildRoomState = async (roomId: string): Promise<RoomState> => {
	const roomDoc = await Room.findOne({ roomId }).lean()
	const chatMode = ((roomDoc as unknown as { chatMode?: ChatMode } | null)?.chatMode ?? "ALL") as ChatMode
	const fileMode = ((roomDoc as unknown as { fileMode?: FileMode } | null)?.fileMode ?? "ALL") as FileMode
	const drawingMode = ((roomDoc as unknown as { drawingMode?: DrawingMode } | null)?.drawingMode ?? "ALL") as DrawingMode

	const members = await RoomMember.find({ roomId }).populate("userId").lean()

	const online = new Set((await userModel.getUsersInRoom(roomId)).map((u) => u.userId))

	const memberStates: RoomMemberState[] = members.map((m) => {
		const u = toUserDto(m.userId)
		const userId = u._id.toString()
		const role = (m.role as RoomRole) ?? RoomRole.USER
		return {
			id: userId,
			name: u.username,
			role,
			online: online.has(userId),
			chatPermission: (m as unknown as { chatPermission?: "ALLOW" | "DENY" | "INHERIT" } | null)?.chatPermission,
			filePermission: (m as unknown as { filePermission?: "ALLOW" | "DENY" | "INHERIT" } | null)?.filePermission,
			fileManagePermission: (m as unknown as { fileManagePermission?: "ALLOW" | "DENY" | "INHERIT" } | null)?.fileManagePermission,
			drawingPermission: (m as unknown as { drawingPermission?: "ALLOW" | "DENY" | "INHERIT" } | null)?.drawingPermission,
		}
	})

	const owner = members.find((m) => (m.role as RoomRole) === RoomRole.OWNER)
	const ownerId = owner ? toUserDto(owner.userId)._id.toString() : ""

	return {
		roomId,
		chatMode,
		fileMode,
		drawingMode,
		ownerId,
		members: memberStates,
	}
}
