import { AuditLog, AuditLogResponse } from "../types/audit"

const BACKEND_URL = import.meta.env.VITE_BACKEND_URL || "http://localhost:3000"

export type RoomRole = "OWNER" | "ADMIN" | "USER"

export type ChatMode = "ALL" | "HOST_ONLY"

export type FileMode = "ALL" | "HOST_ONLY"

export type DrawingMode = "ALL" | "HOST_ONLY"

export type ManualPermission = "ALLOW" | "DENY" | "INHERIT"

export type RoomMemberDto = {
	userId: string
	username: string
	roomId: string
	role: RoomRole
	online: boolean
}

export type RoomState = {
	roomId: string
	chatMode: ChatMode
	fileMode: FileMode
	drawingMode: DrawingMode
	ownerId: string
	members: Array<{
		id: string
		name: string
		role: RoomRole
		online?: boolean
		chatPermission?: ManualPermission
		filePermission?: ManualPermission
		fileManagePermission?: ManualPermission
		drawingPermission?: ManualPermission
	}>
}

export const updateChatMode = async (roomId: string, chatMode: ChatMode, token: string): Promise<RoomState> => {
	const res = await fetch(`${BACKEND_URL}/api/rooms/${encodeURIComponent(roomId)}/chat-mode`, {
		method: "PATCH",
		headers: {
			"Content-Type": "application/json",
			...authHeaders(token),
		},
		body: JSON.stringify({ chatMode }),
	})
	if (!res.ok) throw new Error(await readError(res))
	return (await res.json()) as RoomState
}

export const updateFileMode = async (roomId: string, fileMode: FileMode, token: string): Promise<RoomState> => {
	const res = await fetch(`${BACKEND_URL}/api/rooms/${encodeURIComponent(roomId)}/file-mode`, {
		method: "PATCH",
		headers: {
			"Content-Type": "application/json",
			...authHeaders(token),
		},
		body: JSON.stringify({ fileMode }),
	})
	if (!res.ok) throw new Error(await readError(res))
	return (await res.json()) as RoomState
}

export const updateDrawingMode = async (roomId: string, drawingMode: DrawingMode, token: string): Promise<RoomState> => {
	const res = await fetch(`${BACKEND_URL}/api/rooms/${encodeURIComponent(roomId)}/drawing-mode`, {
		method: "PATCH",
		headers: {
			"Content-Type": "application/json",
			...authHeaders(token),
		},
		body: JSON.stringify({ drawingMode }),
	})
	if (!res.ok) throw new Error(await readError(res))
	return (await res.json()) as RoomState
}

export const updateMemberPermissions = async (
	roomId: string,
	userId: string,
	permissions: { chatPermission?: ManualPermission; filePermission?: ManualPermission; fileManagePermission?: ManualPermission; drawingPermission?: ManualPermission },
	token: string,
): Promise<RoomState> => {
	const res = await fetch(
		`${BACKEND_URL}/api/rooms/${encodeURIComponent(roomId)}/members/${encodeURIComponent(userId)}/permissions`,
		{
			method: "PATCH",
			headers: {
				"Content-Type": "application/json",
				...authHeaders(token),
			},
			body: JSON.stringify(permissions),
		},
	)
	if (!res.ok) throw new Error(await readError(res))
	return (await res.json()) as RoomState
}

type ApiError = {
	error?: string
	message?: string
}

const readError = async (res: Response): Promise<string> => {
	try {
		const data = (await res.json()) as ApiError
		return data?.error || data?.message || res.statusText
	} catch {
		return res.statusText
	}
}

const authHeaders = (token: string) => ({
	Authorization: `Bearer ${token}`,
})

export const listRoomMembers = async (roomId: string, token: string): Promise<RoomMemberDto[]> => {
	const res = await fetch(`${BACKEND_URL}/api/rooms/${encodeURIComponent(roomId)}/members`, {
		method: "GET",
		headers: {
			...authHeaders(token),
		},
	})

	if (!res.ok) {
		throw new Error(await readError(res))
	}

	return (await res.json()) as RoomMemberDto[]
}

export const getRoomState = async (roomId: string, token: string): Promise<RoomState> => {
	const res = await fetch(`${BACKEND_URL}/api/rooms/${encodeURIComponent(roomId)}/state`, {
		method: "GET",
		headers: {
			...authHeaders(token),
		},
	})
	if (!res.ok) throw new Error(await readError(res))
	return (await res.json()) as RoomState
}

export const promoteMember = async (roomId: string, targetUserId: string, token: string): Promise<RoomState> => {
	const res = await fetch(
		`${BACKEND_URL}/api/rooms/${encodeURIComponent(roomId)}/members/${encodeURIComponent(targetUserId)}/promote`,
		{
			method: "POST",
			headers: {
				...authHeaders(token),
			},
		},
	)
	if (!res.ok) throw new Error(await readError(res))
	return (await res.json()) as RoomState
}

export const demoteMember = async (roomId: string, targetUserId: string, token: string): Promise<RoomState> => {
	const res = await fetch(
		`${BACKEND_URL}/api/rooms/${encodeURIComponent(roomId)}/members/${encodeURIComponent(targetUserId)}/demote`,
		{
			method: "POST",
			headers: {
				...authHeaders(token),
			},
		},
	)
	if (!res.ok) throw new Error(await readError(res))
	return (await res.json()) as RoomState
}

export const removeMember = async (roomId: string, targetUserId: string, token: string): Promise<RoomState> => {
	const res = await fetch(
		`${BACKEND_URL}/api/rooms/${encodeURIComponent(roomId)}/members/${encodeURIComponent(targetUserId)}`,
		{
			method: "DELETE",
			headers: {
				...authHeaders(token),
			},
		},
	)
	if (!res.ok) throw new Error(await readError(res))
	return (await res.json()) as RoomState
}

export const transferOwnership = async (roomId: string, targetUserId: string, token: string): Promise<RoomState> => {
	const res = await fetch(`${BACKEND_URL}/api/rooms/${encodeURIComponent(roomId)}/transfer-ownership`, {
		method: "PATCH",
		headers: {
			"Content-Type": "application/json",
			...authHeaders(token),
		},
		body: JSON.stringify({ targetUserId }),
	})
	if (!res.ok) throw new Error(await readError(res))
	return (await res.json()) as RoomState
}

export const deleteRoom = async (roomId: string, token: string): Promise<{ ok: true; roomId: string }> => {
	const res = await fetch(`${BACKEND_URL}/api/rooms/${encodeURIComponent(roomId)}`, {
		method: "DELETE",
		headers: {
			...authHeaders(token),
		},
	})
	if (!res.ok) throw new Error(await readError(res))
	return (await res.json()) as { ok: true; roomId: string }
}

export const getAuditLogs = async (
	roomId: string,
	page: number,
	limit: number,
	token: string,
): Promise<AuditLogResponse> => {
	const skip = (page - 1) * limit
	const res = await fetch(
		`${BACKEND_URL}/api/rooms/${encodeURIComponent(roomId)}/audit-logs?limit=${limit}&skip=${skip}`,
		{
			method: "GET",
			headers: {
				...authHeaders(token),
			},
		},
	)
	if (!res.ok) throw new Error(await readError(res))
	return (await res.json()) as AuditLogResponse
}

export const exportAuditLogs = async (roomId: string, token: string): Promise<AuditLog[]> => {
	const res = await fetch(`${BACKEND_URL}/api/rooms/${encodeURIComponent(roomId)}/audit-logs-export`, {
		method: "GET",
		headers: {
			...authHeaders(token),
		},
	})
	if (!res.ok) throw new Error(await readError(res))
	const data = (await res.json()) as { logs: AuditLog[] }
	return data.logs
}
