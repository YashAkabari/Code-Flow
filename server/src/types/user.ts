import type { RoomRole } from "./rbac"

enum USER_CONNECTION_STATUS {
	OFFLINE = "offline",
	ONLINE = "online",
}

interface User {
	userId: string
	username: string
	roomId: string
	role?: RoomRole
	status: USER_CONNECTION_STATUS
	cursorPosition: number
	typing: boolean
	currentFile: string | null
	socketId: string
	selectionStart?: number
	selectionEnd?: number
}

export { USER_CONNECTION_STATUS, User }
