export type RoomRole = "OWNER" | "ADMIN" | "USER"

export type ChatMode = "ALL" | "HOST_ONLY"

export type RoomMember = {
	id: string
	name: string
	role: RoomRole
	online?: boolean
}

export type RoomState = {
	roomId: string
	chatMode: ChatMode
	ownerId: string
	members: RoomMember[]
}
