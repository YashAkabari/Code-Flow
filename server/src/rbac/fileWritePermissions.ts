import { RoomRole } from "../types/rbac"

export type FileMode = "ALL" | "HOST_ONLY"

export const FILE_MODES = ["ALL", "HOST_ONLY"] as const

export const isFileMode = (value: unknown): value is FileMode => {
	return value === "ALL" || value === "HOST_ONLY"
}

// Per spec:
// ALL -> everyone can write
// HOST_ONLY -> only OWNER & ADMIN can write
export const canWriteFile = (role: RoomRole, fileMode: FileMode): boolean => {
	if (fileMode === "ALL") return true
	return role === RoomRole.OWNER || role === RoomRole.ADMIN
}

export const canManageFileMode = (role: RoomRole): boolean => {
	return role === RoomRole.OWNER || role === RoomRole.ADMIN
}
