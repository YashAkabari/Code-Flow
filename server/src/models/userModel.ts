import { User } from "../types/user"

let userSocketMap: User[] = []

export function getAllUsers(): User[] {
    return userSocketMap
}

export function addUser(user: User) {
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
