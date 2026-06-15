// Shared call state for WebRTC signaling.
// The client still establishes the media mesh directly.

import { getRedisClient } from "../config/redis"

export type ActiveCallState = {
	// Socket/user that is considered the current call host.
	// Historically this was the call starter; we keep naming for wire-compat.
	ownerSocketId: string
	ownerUserId: string
	startedAt: number
	// Persist membership across reconnects by tracking the stable userId.
	participantsByUserId: Map<string, string> // userId -> socketId
	selfMutedByUserId: Map<string, boolean>
	pendingDisconnectUntilByUserId: Map<string, number>
	usernamesByUserId: Map<string, string> // userId -> username
}

type StoredCallState = {
	ownerSocketId: string
	ownerUserId: string
	startedAt: number
	participantsByUserId: Record<string, string>
	selfMutedByUserId: Record<string, boolean>
	pendingDisconnectUntilByUserId: Record<string, number>
	usernamesByUserId: Record<string, string>
}

const localCalls = new Map<string, StoredCallState>()
const CALL_STATE_KEY_PREFIX = "codeflow:call:"

const getCallStateKey = (roomId: string) => `${CALL_STATE_KEY_PREFIX}${roomId}`

const cloneStoredCallState = (state: StoredCallState): StoredCallState => ({
	ownerSocketId: state.ownerSocketId,
	ownerUserId: state.ownerUserId,
	startedAt: state.startedAt,
	participantsByUserId: { ...state.participantsByUserId },
	selfMutedByUserId: { ...state.selfMutedByUserId },
	pendingDisconnectUntilByUserId: { ...state.pendingDisconnectUntilByUserId },
	usernamesByUserId: { ...state.usernamesByUserId },
})

const cloneRuntimeCallState = (state: ActiveCallState): ActiveCallState => ({
	ownerSocketId: state.ownerSocketId,
	ownerUserId: state.ownerUserId,
	startedAt: state.startedAt,
	participantsByUserId: new Map(state.participantsByUserId),
	selfMutedByUserId: new Map(state.selfMutedByUserId),
	pendingDisconnectUntilByUserId: new Map(state.pendingDisconnectUntilByUserId),
	usernamesByUserId: new Map(state.usernamesByUserId),
})

const toStoredCallState = (state: ActiveCallState): StoredCallState => ({
	ownerSocketId: state.ownerSocketId,
	ownerUserId: state.ownerUserId,
	startedAt: state.startedAt,
	participantsByUserId: Object.fromEntries(state.participantsByUserId.entries()),
	selfMutedByUserId: Object.fromEntries(state.selfMutedByUserId.entries()),
	pendingDisconnectUntilByUserId: Object.fromEntries(state.pendingDisconnectUntilByUserId.entries()),
	usernamesByUserId: Object.fromEntries(state.usernamesByUserId.entries()),
})

const toRuntimeCallState = (state: StoredCallState): ActiveCallState => ({
	ownerSocketId: state.ownerSocketId,
	ownerUserId: state.ownerUserId,
	startedAt: state.startedAt,
	participantsByUserId: new Map(Object.entries(state.participantsByUserId)),
	selfMutedByUserId: new Map(
		Object.entries(state.selfMutedByUserId).map(([userId, isMuted]) => [userId, !!isMuted]),
	),
	pendingDisconnectUntilByUserId: new Map(
		Object.entries(state.pendingDisconnectUntilByUserId).map(([userId, expiresAt]) => [userId, Number(expiresAt)]),
	),
	usernamesByUserId: new Map(Object.entries(state.usernamesByUserId || {})),
})

const readStoredCallState = async (roomId: string): Promise<StoredCallState | null> => {
	const redisClient = await getRedisClient()
	if (redisClient) {
		const raw = await redisClient.get(getCallStateKey(roomId))
		if (!raw) return null
		return cloneStoredCallState(JSON.parse(raw) as StoredCallState)
	}

	const local = localCalls.get(roomId)
	return local ? cloneStoredCallState(local) : null
}

const writeStoredCallState = async (roomId: string, state: StoredCallState): Promise<void> => {
	const redisClient = await getRedisClient()
	if (redisClient) {
		await redisClient.set(getCallStateKey(roomId), JSON.stringify(state))
		return
	}

	localCalls.set(roomId, cloneStoredCallState(state))
}

const deleteStoredCallState = async (roomId: string): Promise<void> => {
	const redisClient = await getRedisClient()
	if (redisClient) {
		await redisClient.del(getCallStateKey(roomId))
		return
	}

	localCalls.delete(roomId)
}

export const getActiveCallState = async (roomId: string): Promise<ActiveCallState | null> => {
	const stored = await readStoredCallState(roomId)
	return stored ? toRuntimeCallState(stored) : null
}

export const setActiveCallState = async (roomId: string, state: ActiveCallState): Promise<void> => {
	await writeStoredCallState(roomId, toStoredCallState(state))
}

export const deleteActiveCallState = async (roomId: string): Promise<void> => {
	await deleteStoredCallState(roomId)
}

export const updateActiveCallState = async (
	roomId: string,
	mutator: (state: ActiveCallState | null) => ActiveCallState | null,
): Promise<ActiveCallState | null> => {
	const redisClient = await getRedisClient()
	if (!redisClient) {
		const current = await readStoredCallState(roomId)
		const next = mutator(current ? toRuntimeCallState(current) : null)
		if (!next) {
			await deleteStoredCallState(roomId)
			return null
		}
		await writeStoredCallState(roomId, toStoredCallState(next))
		return cloneRuntimeCallState(next)
	}

	const key = getCallStateKey(roomId)

	for (let attempt = 0; attempt < 3; attempt += 1) {
		await redisClient.watch(key)
		try {
			const raw = await redisClient.get(key)
			const current = raw ? toRuntimeCallState(JSON.parse(raw) as StoredCallState) : null
			const next = mutator(current ? cloneRuntimeCallState(current) : null)

			if (!next) {
				const tx = redisClient.multi()
				tx.del(key)
				const result = await tx.exec()
				if (result) return null
				continue
			}

			const tx = redisClient.multi()
			tx.set(key, JSON.stringify(toStoredCallState(next)))
			const result = await tx.exec()
			if (result) return cloneRuntimeCallState(next)
		} catch {
			// Retry the optimistic transaction a few times before falling back.
		} finally {
			await redisClient.unwatch()
		}
	}

	const fallbackCurrent = await readStoredCallState(roomId)
	const fallbackNext = mutator(fallbackCurrent ? toRuntimeCallState(fallbackCurrent) : null)
	if (!fallbackNext) {
		await deleteStoredCallState(roomId)
		return null
	}
	await writeStoredCallState(roomId, toStoredCallState(fallbackNext))
	return cloneRuntimeCallState(fallbackNext)
}

export const setPendingDisconnectUntil = async (roomId: string, userId: string, expiresAt: number): Promise<ActiveCallState | null> => {
	return updateActiveCallState(roomId, (state) => {
		if (!state) return null
		state.pendingDisconnectUntilByUserId.set(userId, expiresAt)
		return state
	})
}

export const clearPendingDisconnectUntil = async (roomId: string, userId: string): Promise<ActiveCallState | null> => {
	return updateActiveCallState(roomId, (state) => {
		if (!state) return null
		state.pendingDisconnectUntilByUserId.delete(userId)
		return state
	})
}

export const buildCallPresencePayload = (state: ActiveCallState) => {
	const participants = Array.from(state.participantsByUserId.entries()).map(([userId, socketId]) => ({
		socketId,
		userId,
		username: state.usernamesByUserId?.get(userId) || "Unknown",
		isMuted: !!state.selfMutedByUserId.get(userId),
	}))

	return {
		isActive: true,
		ownerSocketId: state.ownerSocketId,
		startedAt: state.startedAt,
		participants,
	}
}
