import { RoomRole } from "../types/rbac"

export type DrawingMode = "ALL" | "HOST_ONLY"

export const DRAWING_MODES = ["ALL", "HOST_ONLY"] as const

export const isDrawingMode = (value: unknown): value is DrawingMode => {
	return value === "ALL" || value === "HOST_ONLY"
}

export const canManageDrawingMode = (role: RoomRole): boolean => {
	return role === RoomRole.OWNER || role === RoomRole.ADMIN
}

// Per spec (mirrors file rules):
// ALL -> everyone can draw
// HOST_ONLY -> only OWNER & ADMIN can draw
export const canUseDrawing = (role: RoomRole, drawingMode: DrawingMode): boolean => {
	if (drawingMode === "ALL") return true
	return role === RoomRole.OWNER || role === RoomRole.ADMIN
}
