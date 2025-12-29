import { User } from "../types/user"
import type { RoomRole } from "../types/rbac"

let userSocketMap: User[] = []

export function getSocketIdByUserId(roomId: string, userId: string): string | null {
    const found = userSocketMap.find((u) => u.roomId === roomId && u.userId === userId)
    return found?.socketId ?? null
}

export function getAllUsers(): User[] {
    return userSocketMap
}

export function addUser(user: User) {
    // Ensure a single entry per (roomId, userId). This prevents duplicate roster entries
    // when a client reconnects and the old socket did not cleanly disconnect.
    userSocketMap = userSocketMap.filter(
        (u) => !(u.roomId === user.roomId && u.userId === user.userId),
    )
    userSocketMap.push(user)
}

export function removeUserBySocketId(socketId: string) {
    userSocketMap = userSocketMap.filter((u) => u.socketId !== socketId)
}

export function getUsersInRoom(roomId: string): User[] {
    return userSocketMap.filter((user) => user.roomId == roomId)
}

export function getRoomId(socketId: string): string | null {
    const roomId = userSocketMap.find((user) => user.socketId === socketId)?.roomId
    return roomId || null
}

export function getUserBySocketId(socketId: string): User | null {
    const user = userSocketMap.find((user) => user.socketId === socketId)
    return user || null
}

export function updateUser(socketId: string, patch: Partial<User>) {
    userSocketMap = userSocketMap.map((user) => {
        if (user.socketId === socketId) {
            return { ...user, ...patch }
        }
        return user
    })
}

export function setRoomRoles(roomId: string, rolesByUserId: Map<string, RoomRole>) {
	userSocketMap = userSocketMap.map((u) => {
		if (u.roomId !== roomId) return u
		const role = rolesByUserId.get(u.userId)
		return role ? { ...u, role } : u
	})
}
