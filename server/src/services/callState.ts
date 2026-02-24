// Shared in-memory call state (signaling only). Mesh is established client-side.

export type ActiveCallState = {
	// Socket/user that is considered the current call host.
	// Historically this was the call starter; we keep naming for wire-compat.
	ownerSocketId: string
	ownerUserId: string
	startedAt: number
	// Persist membership across reconnects by tracking the stable userId.
	participantsByUserId: Map<string, string> // userId -> socketId
	selfMutedByUserId: Map<string, boolean>
	pendingDisconnectByUserId: Map<string, NodeJS.Timeout>
}

export const activeCallsByRoom = new Map<string, ActiveCallState>()

export const buildCallPresencePayload = (state: ActiveCallState) => {
	const participants = Array.from(state.participantsByUserId.values())
	const mutedBySocketId: Record<string, boolean> = {}

	for (const [userId, socketId] of state.participantsByUserId.entries()) {
		if (!socketId) continue
		mutedBySocketId[socketId] = !!state.selfMutedByUserId.get(userId)
	}

	return {
		ownerSocketId: state.ownerSocketId,
		startedAt: state.startedAt,
		participants,
		mutedBySocketId,
	}
}
