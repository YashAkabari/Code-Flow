import type { FileMode, ChatMode, DrawingMode, ManualPermission, RoomMember, RoomRole, RoomState } from "@/types/room"

const normalize = (value: ManualPermission | null | undefined): ManualPermission => {
	return value ?? "INHERIT"
}

const canChatByRoomMode = (role: RoomRole, chatMode: ChatMode): boolean => {
	if (chatMode === "ALL") return true
	// HOST_ONLY
	return role !== "USER"
}

const canWriteByRoomMode = (role: RoomRole, fileMode: FileMode): boolean => {
	if (fileMode === "ALL") return true
	// HOST_ONLY
	return role === "OWNER" || role === "ADMIN"
}

const canDrawByRoomMode = (role: RoomRole, drawingMode: DrawingMode): boolean => {
	if (drawingMode === "ALL") return true
	// HOST_ONLY
	return role === "OWNER" || role === "ADMIN"
}

export const canUserChatEffective = (
	room: RoomState | null | undefined,
	member: RoomMember | null | undefined,
	fallbackRole: RoomRole,
): boolean => {
	// Back-compat: if room state hasn't arrived yet, keep existing behavior
	if (!room?.chatMode) return true
	const role = (member?.role ?? fallbackRole ?? "USER") as RoomRole
	if (role === "OWNER") return true
	const manual = normalize(member?.chatPermission)
	if (manual === "ALLOW") return true
	if (manual === "DENY") return false
	return canChatByRoomMode(role, room.chatMode)
}

export const canUserWriteFilesEffective = (
	room: RoomState | null | undefined,
	member: RoomMember | null | undefined,
	fallbackRole: RoomRole,
): boolean => {
	// Back-compat: if room state hasn't arrived yet, keep existing behavior
	if (!room?.fileMode) return true
	const role = (member?.role ?? fallbackRole ?? "USER") as RoomRole
	if (role === "OWNER") return true
	const manual = normalize(member?.filePermission)
	if (manual === "ALLOW") return true
	if (manual === "DENY") return false
	return canWriteByRoomMode(role, room.fileMode)
}

export const canUserDrawEffective = (
	room: RoomState | null | undefined,
	member: RoomMember | null | undefined,
	fallbackRole: RoomRole,
): boolean => {
	// Back-compat: if room state hasn't arrived yet, keep existing behavior
	if (!room?.drawingMode) return true
	const role = (member?.role ?? fallbackRole ?? "USER") as RoomRole
	if (role === "OWNER") return true
	const manual = normalize(member?.drawingPermission)
	if (manual === "ALLOW") return true
	if (manual === "DENY") return false
	return canDrawByRoomMode(role, room.drawingMode)
}

// Rename/delete (file management):
// - OWNER: always allowed
// - ADMIN: allowed by default; can be blocked by manual DENY (set by OWNER)
// - USER: blocked by default; can be allowed by manual ALLOW (set by OWNER/ADMIN)
export const canUserManageFilesEffective = (
	_room: RoomState | null | undefined,
	member: RoomMember | null | undefined,
	fallbackRole: RoomRole,
): boolean => {
	const role = (member?.role ?? fallbackRole ?? "USER") as RoomRole
	const manual = normalize((member as unknown as { fileManagePermission?: ManualPermission } | null)?.fileManagePermission)
	if (role === "OWNER") return true
	if (role === "ADMIN") return manual !== "DENY"
	return manual === "ALLOW"
}
