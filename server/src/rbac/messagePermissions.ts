import { RoomRole } from "../types/rbac"

export type MessageLike = {
	// In this codebase, senderId/senderName are currently the username.
	senderId?: string | null
	senderName?: string | null
}

export function canDeleteMessage(
	actorRole: RoomRole,
	actorId: string,
	message: MessageLike,
): boolean {
	if (actorRole === "OWNER" || actorRole === "ADMIN") return true
	return actorId === (message.senderId ?? message.senderName ?? "")
}
