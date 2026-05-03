import { User } from "../types/user"
import type { RoomRole } from "../types/rbac"
import { getRedisClient } from "../config/redis"

export async function getSocketIdByUserId(roomId: string, userId: string): Promise<string | null> {
    const client = await getRedisClient()
    if (!client) return null
    return await client.get(`user_socket:${roomId}:${userId}`)
}

export async function getAllUsers(): Promise<User[]> {
    return []
}

export async function addUser(user: User): Promise<void> {
    const client = await getRedisClient()
    if (!client) return

    const multi = client.multi()
    multi.hSet(`room_users:${user.roomId}`, user.socketId, JSON.stringify(user))
    multi.set(`socket_room:${user.socketId}`, user.roomId, { EX: 120 })
    multi.set(`user_socket:${user.roomId}:${user.userId}`, user.socketId, { EX: 120 })
    multi.set(`socket_alive:${user.socketId}`, "1", { EX: 120 })
    await multi.exec()
}

export async function removeUserBySocketId(socketId: string): Promise<void> {
    const client = await getRedisClient()
    if (!client) return

    const roomId = await client.get(`socket_room:${socketId}`)
    if (!roomId) return

    const userStr = await client.hGet(`room_users:${roomId}`, socketId)
    if (!userStr) {
        // still try to cleanup
        const multi = client.multi()
        multi.del(`socket_room:${socketId}`)
        multi.hDel(`room_users:${roomId}`, socketId)
        await multi.exec()
        return
    }

    try {
        const user = JSON.parse(userStr) as User
        const multi = client.multi()
        multi.hDel(`room_users:${roomId}`, socketId)
        multi.del(`socket_room:${socketId}`)
        multi.del(`user_socket:${roomId}:${user.userId}`)
        multi.del(`socket_alive:${socketId}`)
        await multi.exec()
    } catch (e) {
        // fallback
        const multi = client.multi()
        multi.hDel(`room_users:${roomId}`, socketId)
        multi.del(`socket_room:${socketId}`)
        multi.del(`socket_alive:${socketId}`)
        await multi.exec()
    }
}

export async function getUsersInRoom(roomId: string): Promise<User[]> {
    const client = await getRedisClient()
    if (!client) return []

    const usersMap = await client.hGetAll(`room_users:${roomId}`)
    const users: User[] = []
    for (const [socketId, userStr] of Object.entries(usersMap)) {
        const alive = await client.exists(`socket_alive:${socketId}`)
        if (alive) {
            try {
                users.push(JSON.parse(userStr))
            } catch (e) {}
        } else {
            await client.hDel(`room_users:${roomId}`, socketId)
        }
    }
    return users
}

export async function getRoomId(socketId: string): Promise<string | null> {
    const client = await getRedisClient()
    if (!client) return null
    return await client.get(`socket_room:${socketId}`)
}

export async function getUserBySocketId(socketId: string): Promise<User | null> {
    const client = await getRedisClient()
    if (!client) return null

    const roomId = await client.get(`socket_room:${socketId}`)
    if (!roomId) return null

    const userStr = await client.hGet(`room_users:${roomId}`, socketId)
    if (!userStr) return null

    try {
        return JSON.parse(userStr) as User
    } catch (e) {
        return null
    }
}

export async function updateUser(socketId: string, patch: Partial<User>): Promise<void> {
    const client = await getRedisClient()
    if (!client) return

    const roomId = await client.get(`socket_room:${socketId}`)
    if (!roomId) return

    const userStr = await client.hGet(`room_users:${roomId}`, socketId)
    if (!userStr) return

    try {
        const user = JSON.parse(userStr) as User
        const updatedUser = { ...user, ...patch }
        await client.hSet(`room_users:${roomId}`, socketId, JSON.stringify(updatedUser))
    } catch (e) {}
}

export async function setRoomRoles(roomId: string, rolesByUserId: Map<string, RoomRole>): Promise<void> {
    const client = await getRedisClient()
    if (!client) return

    const usersMap = await client.hGetAll(`room_users:${roomId}`)
    const multi = client.multi()
    let hasChanges = false

    for (const [socketId, userStr] of Object.entries(usersMap)) {
        try {
            const user = JSON.parse(userStr) as User
            const role = rolesByUserId.get(user.userId)
            if (role && user.role !== role) {
                user.role = role
                multi.hSet(`room_users:${roomId}`, socketId, JSON.stringify(user))
                hasChanges = true
            }
        } catch (e) {}
    }

    if (hasChanges) {
        await multi.exec()
    }
}

export async function extendUserTTL(socketId: string): Promise<void> {
    const client = await getRedisClient()
    if (!client) return

    const roomId = await client.get(`socket_room:${socketId}`)
    if (!roomId) return

    const userStr = await client.hGet(`room_users:${roomId}`, socketId)
    if (!userStr) return

    try {
        const user = JSON.parse(userStr) as User
        const multi = client.multi()
        multi.expire(`socket_room:${socketId}`, 120)
        multi.expire(`user_socket:${roomId}:${user.userId}`, 120)
        multi.expire(`socket_alive:${socketId}`, 120)
        await multi.exec()
    } catch (e) {}
}
