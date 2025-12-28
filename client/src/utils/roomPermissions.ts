import type { RoomRole } from "@/types/room"

export const canPromoteUserToAdmin = (actor: RoomRole, target: RoomRole): boolean => {
	// UI helper only; server enforces permissions
	return (actor === "OWNER" || actor === "ADMIN") && target === "USER"
}

export const canDemoteAdminToUser = (actor: RoomRole, target: RoomRole): boolean => {
	return actor === "OWNER" && target === "ADMIN"
}

export const canRemoveUserFromRoom = (actor: RoomRole, target: RoomRole): boolean => {
	if (actor === "OWNER") return target !== "OWNER"
	if (actor === "ADMIN") return target === "USER"
	return false
}

export const canTransferOwnershipTo = (actor: RoomRole, target: RoomRole): boolean => {
	// Per spec: only OWNER can transfer ownership, target must be ADMIN
	return actor === "OWNER" && target === "ADMIN"
}

export const canDeleteRoom = (actor: RoomRole): boolean => {
	return actor === "OWNER"
}
