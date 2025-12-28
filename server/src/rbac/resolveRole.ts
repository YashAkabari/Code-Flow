import RoomMember from "../models/RoomMember"
import { RoomRole } from "../types/rbac"

export const getUserRoomRole = async (roomId: string, userId: string): Promise<RoomRole | null> => {
	const member = await RoomMember.findOne({ roomId, userId }).lean()
	return (member?.role as RoomRole) ?? null
}
