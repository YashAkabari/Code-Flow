export type RoomRole = "OWNER" | "ADMIN" | "USER"

export type ChatMode = "ALL" | "HOST_ONLY"

export type FileMode = "ALL" | "HOST_ONLY"

export type DrawingMode = "ALL" | "HOST_ONLY"

export type ManualPermission = "ALLOW" | "DENY" | "INHERIT"

export type RoomMember = {
	id: string
	name: string
	role: RoomRole
	online?: boolean
	chatPermission?: ManualPermission
	filePermission?: ManualPermission
	fileManagePermission?: ManualPermission
	drawingPermission?: ManualPermission
}

export type RoomState = {
	roomId: string
	chatMode: ChatMode
	fileMode: FileMode
	drawingMode: DrawingMode
	ownerId: string
	members: RoomMember[]
}
