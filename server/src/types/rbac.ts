export enum RoomRole {
	OWNER = "OWNER",
	ADMIN = "ADMIN",
	USER = "USER",
}

export const ROOM_ROLES_ORDER: Record<RoomRole, number> = {
	[RoomRole.OWNER]: 3,
	[RoomRole.ADMIN]: 2,
	[RoomRole.USER]: 1,
}
