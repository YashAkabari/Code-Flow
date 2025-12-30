import { RoomRole, ROOM_ROLES_ORDER } from "../types/rbac"

export const canPromoteUser = (actor: RoomRole, target: RoomRole): boolean => {
	// Promote means USER -> ADMIN
	if (target !== RoomRole.USER) return false
	return actor === RoomRole.OWNER || actor === RoomRole.ADMIN
}

export const canDemoteUser = (actor: RoomRole, target: RoomRole): boolean => {
	// Demote means ADMIN -> USER
	if (target !== RoomRole.ADMIN) return false
	return actor === RoomRole.OWNER
}

export const canRemoveUser = (actor: RoomRole, target: RoomRole): boolean => {
	if (actor === RoomRole.OWNER) return target !== RoomRole.OWNER
	if (actor === RoomRole.ADMIN) return target === RoomRole.USER
	return false
}

export const canTransferOwnership = (actor: RoomRole, target: RoomRole): boolean => {
	// Only OWNER can transfer ownership, and never to an existing OWNER (there should be exactly one)
	return actor === RoomRole.OWNER && target !== RoomRole.OWNER
}

export const canDeleteRoom = (actor: RoomRole): boolean => {
	return actor === RoomRole.OWNER
}

export const canManageMemberPermissions = (actor: RoomRole, target: RoomRole): boolean => {
	// Per spec/UI expectations:
	// - ADMIN cannot change OWNER permissions
	// - Keep semantics aligned with other moderation actions: ADMIN can manage USER only
	// - OWNER can manage ADMIN/USER but never another OWNER
	if (actor === RoomRole.OWNER) return target !== RoomRole.OWNER
	if (actor === RoomRole.ADMIN) return target === RoomRole.USER
	return false
}

export const isAtLeastRole = (actor: RoomRole, required: RoomRole): boolean => {
	return ROOM_ROLES_ORDER[actor] >= ROOM_ROLES_ORDER[required]
}
