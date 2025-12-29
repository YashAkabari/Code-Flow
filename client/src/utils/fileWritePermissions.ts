import type { FileMode, RoomRole } from "@/types/room"

// UI-only mirror of the server rule. Server remains the source of truth.
export const canWriteFile = (role: RoomRole, fileMode: FileMode): boolean => {
	if (fileMode === "ALL") return true
	return role === "OWNER" || role === "ADMIN"
}
