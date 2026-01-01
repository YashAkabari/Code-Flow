import type { RoomRole } from "../types/rbac"
import { RoomRole as RoomRoleEnum } from "../types/rbac"
import { canSendMessage, type ChatMode } from "./chatPermissions"
import { canWriteFile, type FileMode } from "./fileWritePermissions"
import { canUseDrawing, type DrawingMode } from "./drawingPermissions"

export type ManualPermission = "ALLOW" | "DENY" | "INHERIT"

export const isManualPermission = (value: unknown): value is ManualPermission => {
	return value === "ALLOW" || value === "DENY" || value === "INHERIT"
}

const normalize = (value: ManualPermission | null | undefined): ManualPermission => {
	return value ?? "INHERIT"
}

export const canSendMessageEffective = (role: RoomRole, chatMode: ChatMode, manual: ManualPermission | null | undefined): boolean => {
	if (role === RoomRoleEnum.OWNER) return true
	const m = normalize(manual)
	if (m === "ALLOW") return true
	if (m === "DENY") return false
	return canSendMessage(role as RoomRoleEnum, chatMode)
}

export const canWriteFileEffective = (role: RoomRole, fileMode: FileMode, manual: ManualPermission | null | undefined): boolean => {
	if (role === RoomRoleEnum.OWNER) return true
	const m = normalize(manual)
	if (m === "ALLOW") return true
	if (m === "DENY") return false
	return canWriteFile(role as RoomRoleEnum, fileMode)
}

export const canUseDrawingEffective = (role: RoomRole, drawingMode: DrawingMode, manual: ManualPermission | null | undefined): boolean => {
	if (role === RoomRoleEnum.OWNER) return true
	const m = normalize(manual)
	if (m === "ALLOW") return true
	if (m === "DENY") return false
	return canUseDrawing(role as RoomRoleEnum, drawingMode)
}
