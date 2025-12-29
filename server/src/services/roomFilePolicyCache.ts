import Room from "../models/Room"
import type { FileMode } from "../rbac/fileWritePermissions"

type CacheEntry = { fileMode: FileMode; expiresAt: number }

const cache = new Map<string, CacheEntry>()

const TTL_MS = 10_000

export const getRoomFileMode = async (roomId: string): Promise<FileMode> => {
	const now = Date.now()
	const cached = cache.get(roomId)
	if (cached && cached.expiresAt > now) return cached.fileMode

	const doc = await Room.findOne({ roomId }).lean()
	const fileMode = ((doc as unknown as { fileMode?: FileMode } | null)?.fileMode ?? "ALL") as FileMode
	cache.set(roomId, { fileMode, expiresAt: now + TTL_MS })
	return fileMode
}

export const setRoomFileMode = (roomId: string, fileMode: FileMode): void => {
	cache.set(roomId, { fileMode, expiresAt: Date.now() + TTL_MS })
}

