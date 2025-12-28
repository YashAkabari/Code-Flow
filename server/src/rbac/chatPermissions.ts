import { RoomRole } from "../types/rbac"

export type ChatMode = "ALL" | "HOST_ONLY"

export const CHAT_MODES = ["ALL", "HOST_ONLY"] as const

export const isChatMode = (value: unknown): value is ChatMode => {
	return value === "ALL" || value === "HOST_ONLY"
}

export const canChangeChatMode = (actorRole: RoomRole): boolean => {
	return actorRole === RoomRole.OWNER || actorRole === RoomRole.ADMIN
}

export const canSendMessage = (actorRole: RoomRole, chatMode: ChatMode): boolean => {
	if (chatMode === "ALL") return true
	// HOST_ONLY
	return actorRole !== RoomRole.USER
}
