export type RoomAuthRecord = {
	roomId: string
	token: string
	userId?: string
	username?: string
	role?: "OWNER" | "ADMIN" | "USER"
}

const keyForRoom = (roomId: string) => `roomAuth:${roomId}`

export const loadRoomAuth = (roomId: string): RoomAuthRecord | null => {
	try {
		const raw = localStorage.getItem(keyForRoom(roomId))
		if (!raw) return null
		const parsed = JSON.parse(raw) as RoomAuthRecord
		if (!parsed?.token) return null
		return parsed
	} catch {
		return null
	}
}

export const saveRoomAuth = (record: RoomAuthRecord): void => {
	try {
		localStorage.setItem(keyForRoom(record.roomId), JSON.stringify(record))
	} catch {
		// ignore
	}
}

export const clearRoomAuth = (roomId: string): void => {
	try {
		localStorage.removeItem(keyForRoom(roomId))
	} catch {
		// ignore
	}
}
