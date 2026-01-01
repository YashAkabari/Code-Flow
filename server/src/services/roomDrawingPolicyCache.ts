import Room from "../models/Room"
import type { DrawingMode } from "../rbac/drawingPermissions"

const TTL_MS = 10_000
type CacheEntry = { drawingMode: DrawingMode; expiresAt: number }
const cache = new Map<string, CacheEntry>()

export const getRoomDrawingMode = async (roomId: string): Promise<DrawingMode> => {
	const now = Date.now()
	const cached = cache.get(roomId)
	if (cached && cached.expiresAt > now) return cached.drawingMode

	const doc = await Room.findOne({ roomId }).lean()
	const drawingMode = ((doc as unknown as { drawingMode?: DrawingMode } | null)?.drawingMode ?? "ALL") as DrawingMode
	cache.set(roomId, { drawingMode, expiresAt: now + TTL_MS })
	return drawingMode
}

export const setRoomDrawingMode = (roomId: string, drawingMode: DrawingMode): void => {
	cache.set(roomId, { drawingMode, expiresAt: Date.now() + TTL_MS })
}
