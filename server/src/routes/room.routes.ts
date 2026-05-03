import { Router, type Response } from "express"
import mongoose from "mongoose"
import RoomMember from "../models/RoomMember"
import Room from "../models/Room"
import Chat from "../models/Chat"
import User from "../models/User"
import { requireJwtAuth, type AuthedRequest } from "../auth/middleware"
import { getUserRoomRole } from "../rbac/resolveRole"
import { RoomRole } from "../types/rbac"
import { canDemoteUser, canPromoteUser, canRemoveUser, canTransferOwnership, canDeleteRoom, canManageMemberPermissions } from "../rbac/permissions"
import { canChangeChatMode, isChatMode, type ChatMode } from "../rbac/chatPermissions"
import { canManageFileMode, isFileMode, type FileMode } from "../rbac/fileWritePermissions"
import { canManageDrawingMode, isDrawingMode, type DrawingMode } from "../rbac/drawingPermissions"
import { isManualPermission, type ManualPermission } from "../rbac/manualPermissions"
import type { Server as SocketIoServer } from "socket.io"
import { SocketEvent } from "../types/socket"
import * as userModel from "../models/userModel"
import { buildRoomState } from "../services/roomState"
import { setRoomFileMode } from "../services/roomFilePolicyCache"
import { setRoomDrawingMode } from "../services/roomDrawingPolicyCache"
import { logAction } from "../services/auditService"
import { AuditAction } from "../types/audit"
import {
	buildCallPresencePayload,
	clearPendingDisconnectUntil,
	deleteActiveCallState,
	getActiveCallState,
	setActiveCallState,
} from "../services/callState"
import AuditLog from "../models/AuditLog"	

const router = Router()

const getIo = (req: AuthedRequest): SocketIoServer => {
	const io = req.app.get("io") as SocketIoServer | undefined
	if (!io) throw new Error("Socket.IO server not initialized")
	return io
}

const emitRoomUpdated = async (io: SocketIoServer, roomId: string) => {
	const room = await buildRoomState(roomId)
	// Keep in-memory connected user roles in sync for server-side enforcement.
	await userModel.setRoomRoles(roomId, new Map(room.members.map((m) => [m.id, m.role])))
	io.to(roomId).emit(SocketEvent.ROOM_UPDATED, room)
	return room
}

const emitUserRoleChanged = (
	io: SocketIoServer,
	roomId: string,
	payload: {
		userId: string
		username: string
		oldRole: RoomRole
		newRole: RoomRole
		actorId: string
		actorName: string
		actorRole: RoomRole
	},
) => {
	io.to(roomId).emit(SocketEvent.USER_ROLE_CHANGED, { roomId, ...payload })
}

router.patch("/rooms/:roomId/chat-mode", requireJwtAuth, async (req: AuthedRequest, res: Response) => {
	const { roomId } = req.params
	const chatMode = (req.body as { chatMode?: unknown } | null)?.chatMode

	if (!req.auth) return res.status(401).json({ error: "unauthorized" })
	if (req.auth.roomId !== roomId) return res.status(403).json({ error: "wrong_room" })
	if (!isChatMode(chatMode)) return res.status(400).json({ error: "invalid_chat_mode" })

	const actorRole = await getUserRoomRole(roomId, req.auth.sub)
	if (!actorRole) return res.status(403).json({ error: "not_a_member" })
	if (!canChangeChatMode(actorRole)) return res.status(403).json({ error: "forbidden" })

	await Room.updateOne({ roomId }, { $set: { chatMode: chatMode as ChatMode } }, { upsert: true })

	logAction({
		roomId,
		actorId: req.auth.sub,
		actorRole,
		action: AuditAction.CHAT_MODE_CHANGED,
		targetType: "ROOM",
		targetId: roomId,
		metadata: { mode: chatMode },
	})

	const io = getIo(req)
	const room = await emitRoomUpdated(io, roomId)
	return res.json(room)
})

router.patch("/rooms/:roomId/file-mode", requireJwtAuth, async (req: AuthedRequest, res: Response) => {
	const { roomId } = req.params
	const fileMode = (req.body as { fileMode?: unknown } | null)?.fileMode

	if (!req.auth) return res.status(401).json({ error: "unauthorized" })
	if (req.auth.roomId !== roomId) return res.status(403).json({ error: "wrong_room" })
	if (!isFileMode(fileMode)) return res.status(400).json({ error: "invalid_file_mode" })

	const actorRole = await getUserRoomRole(roomId, req.auth.sub)
	if (!actorRole) return res.status(403).json({ error: "not_a_member" })
	if (!canManageFileMode(actorRole)) return res.status(403).json({ error: "forbidden" })

	await Room.updateOne({ roomId }, { $set: { fileMode: fileMode as FileMode } }, { upsert: true })
	setRoomFileMode(roomId, fileMode as FileMode)

	logAction({
		roomId,
		actorId: req.auth.sub,
		actorRole,
		action: AuditAction.FILE_MODE_CHANGED,
		targetType: "ROOM",
		targetId: roomId,
		metadata: { mode: fileMode },
	})

	const io = getIo(req)
	const room = await emitRoomUpdated(io, roomId)
	return res.json(room)
})

router.patch("/rooms/:roomId/drawing-mode", requireJwtAuth, async (req: AuthedRequest, res: Response) => {
	const { roomId } = req.params
	const drawingMode = (req.body as { drawingMode?: unknown } | null)?.drawingMode

	if (!req.auth) return res.status(401).json({ error: "unauthorized" })
	if (req.auth.roomId !== roomId) return res.status(403).json({ error: "wrong_room" })
	if (!isDrawingMode(drawingMode)) return res.status(400).json({ error: "invalid_drawing_mode" })

	const actorRole = await getUserRoomRole(roomId, req.auth.sub)
	if (!actorRole) return res.status(403).json({ error: "not_a_member" })
	if (!canManageDrawingMode(actorRole)) return res.status(403).json({ error: "forbidden" })

	await Room.updateOne({ roomId }, { $set: { drawingMode: drawingMode as DrawingMode } }, { upsert: true })
	setRoomDrawingMode(roomId, drawingMode as DrawingMode)

	logAction({
		roomId,
		actorId: req.auth.sub,
		actorRole,
		action: AuditAction.DRAWING_MODE_CHANGED,
		targetType: "ROOM",
		targetId: roomId,
		metadata: { mode: drawingMode },
	})

	const io = getIo(req)
	const room = await emitRoomUpdated(io, roomId)
	return res.json(room)
})

router.get("/rooms/:roomId/me", requireJwtAuth, async (req: AuthedRequest, res: Response) => {
	const { roomId } = req.params
	if (!req.auth) return res.status(401).json({ error: "unauthorized" })
	if (req.auth.roomId !== roomId) return res.status(403).json({ error: "wrong_room" })

	const role = await getUserRoomRole(roomId, req.auth.sub)
	if (!role) return res.status(403).json({ error: "not_a_member" })

	return res.json({ userId: req.auth.sub, username: req.auth.username, roomId, role })
})

router.get("/rooms/:roomId/members", requireJwtAuth, async (req: AuthedRequest, res: Response) => {
	const { roomId } = req.params
	if (!req.auth) return res.status(401).json({ error: "unauthorized" })
	if (req.auth.roomId !== roomId) return res.status(403).json({ error: "wrong_room" })

	const actorRole = await getUserRoomRole(roomId, req.auth.sub)
	if (!actorRole) return res.status(403).json({ error: "not_a_member" })

	const members = await RoomMember.find({ roomId }).populate("userId").lean()
	const online = new Set((await userModel.getUsersInRoom(roomId)).map((u) => u.userId))

	return res.json(
		members.map((m) => {
			const u = m.userId as unknown as { _id: mongoose.Types.ObjectId; username: string }
			return {
				userId: u._id.toString(),
				username: u.username,
				roomId,
				role: m.role,
				online: online.has(u._id.toString()),
			}
		}),
	)
})

router.get("/rooms/:roomId/state", requireJwtAuth, async (req: AuthedRequest, res: Response) => {
	const { roomId } = req.params
	if (!req.auth) return res.status(401).json({ error: "unauthorized" })
	if (req.auth.roomId !== roomId) return res.status(403).json({ error: "wrong_room" })

	const role = await getUserRoomRole(roomId, req.auth.sub)
	if (!role) return res.status(403).json({ error: "not_a_member" })

	const room = await buildRoomState(roomId)
	return res.json(room)
})

router.post(
	"/rooms/:roomId/members/:targetUserId/promote",
	requireJwtAuth,
	async (req: AuthedRequest, res: Response) => {
		const { roomId, targetUserId } = req.params
		if (!req.auth) return res.status(401).json({ error: "unauthorized" })
		if (req.auth.roomId !== roomId) return res.status(403).json({ error: "wrong_room" })

		const actorRole = await getUserRoomRole(roomId, req.auth.sub)
		if (!actorRole) return res.status(403).json({ error: "not_a_member" })

		const targetMember = await RoomMember.findOne({ roomId, userId: targetUserId }).populate("userId")
		if (!targetMember) return res.status(404).json({ error: "target_not_found" })

		if (!canPromoteUser(actorRole, targetMember.role as RoomRole)) {
			return res.status(403).json({ error: "forbidden" })
		}

		const oldRole = targetMember.role
		targetMember.role = RoomRole.ADMIN
		await targetMember.save()

		const targetUser = targetMember.userId as unknown as { username: string }
		const io = getIo(req)

		logAction({
			roomId,
			actorId: req.auth.sub,
			actorRole,
			action: AuditAction.ROLE_PROMOTED,
			targetType: "USER",
			targetId: targetUserId,
			targetName: targetUser.username,
			metadata: { oldRole, newRole: RoomRole.ADMIN, targetUserName: targetUser.username },
		})

		emitUserRoleChanged(io, roomId, {
			userId: targetUserId,
			username: targetUser.username,
			oldRole: oldRole as RoomRole,
			newRole: RoomRole.ADMIN,
			actorId: req.auth.sub,
			actorName: req.auth.username,
			actorRole,
		})
		const room = await emitRoomUpdated(io, roomId)
		return res.json(room)
	},
)

router.post(
	"/rooms/:roomId/members/:targetUserId/demote",
	requireJwtAuth,
	async (req: AuthedRequest, res: Response) => {
		const { roomId, targetUserId } = req.params
		if (!req.auth) return res.status(401).json({ error: "unauthorized" })
		if (req.auth.roomId !== roomId) return res.status(403).json({ error: "wrong_room" })

		const actorRole = await getUserRoomRole(roomId, req.auth.sub)
		if (!actorRole) return res.status(403).json({ error: "not_a_member" })

		const targetMember = await RoomMember.findOne({ roomId, userId: targetUserId }).populate("userId")
		if (!targetMember) return res.status(404).json({ error: "target_not_found" })

		if (!canDemoteUser(actorRole, targetMember.role as RoomRole)) {
			return res.status(403).json({ error: "forbidden" })
		}

		const oldRole = targetMember.role
		targetMember.role = RoomRole.USER
		await targetMember.save()

		const targetUser = targetMember.userId as unknown as { username: string }
		const io = getIo(req)

		logAction({
			roomId,
			actorId: req.auth.sub,
			actorRole,
			action: AuditAction.ROLE_DEMOTED,
			targetType: "USER",
			targetId: targetUserId,
			targetName: targetUser.username,
			metadata: { oldRole, newRole: RoomRole.USER, targetUserName: targetUser.username },
		})

		emitUserRoleChanged(io, roomId, {
			userId: targetUserId,
			username: targetUser.username,
			oldRole: oldRole as RoomRole,
			newRole: RoomRole.USER,
			actorId: req.auth.sub,
			actorName: req.auth.username,
			actorRole,
		})
		const room = await emitRoomUpdated(io, roomId)

		// If the demoted admin was the call host, host falls back to the room OWNER.
		if (oldRole === RoomRole.ADMIN) {
			const callState = await getActiveCallState(roomId)
			if (callState && callState.ownerUserId === targetUserId && room.ownerId) {
				callState.ownerUserId = room.ownerId
				callState.ownerSocketId = callState.participantsByUserId.get(room.ownerId) || ""
				await setActiveCallState(roomId, callState)
				io.to(roomId).emit("call:presence", buildCallPresencePayload(callState))
			}
		}
		return res.json(room)
	},
)

router.delete(
	"/rooms/:roomId/members/:targetUserId",
	requireJwtAuth,
	async (req: AuthedRequest, res: Response) => {
		const { roomId, targetUserId } = req.params
		if (!req.auth) return res.status(401).json({ error: "unauthorized" })
		if (req.auth.roomId !== roomId) return res.status(403).json({ error: "wrong_room" })

		const actorRole = await getUserRoomRole(roomId, req.auth.sub)
		if (!actorRole) return res.status(403).json({ error: "not_a_member" })

		const targetMember = await RoomMember.findOne({ roomId, userId: targetUserId }).populate("userId")
		if (!targetMember) return res.status(404).json({ error: "target_not_found" })

		if (!canRemoveUser(actorRole, targetMember.role as RoomRole)) {
			return res.status(403).json({ error: "forbidden" })
		}

		await RoomMember.deleteOne({ roomId, userId: targetUserId })

		const targetUser = targetMember.userId as unknown as { username: string }

		logAction({
			roomId,
			actorId: req.auth.sub,
			actorRole,
			action: AuditAction.USER_REMOVED_FROM_ROOM,
			targetType: "USER",
			targetId: targetUserId,
			targetName: targetUser.username,
			metadata: { targetUserName: targetUser.username },
		})

		const io = getIo(req)
		io.to(roomId).emit(SocketEvent.USER_REMOVED, { roomId, userId: targetUserId })

		const socketId = await userModel.getSocketIdByUserId(roomId, targetUserId)
		if (socketId) {
			io.to(socketId).emit(SocketEvent.USER_REMOVED, { roomId, userId: targetUserId })
			const sock = io.sockets.sockets.get(socketId)
			sock?.disconnect(true)
		}

		// If the removed user is in an active call, remove them immediately and transfer host if needed.
		const callState = await getActiveCallState(roomId)
		if (callState) {
			const leavingSocketId = callState.participantsByUserId.get(targetUserId)
			await clearPendingDisconnectUntil(roomId, targetUserId)

			callState.participantsByUserId.delete(targetUserId)
			callState.selfMutedByUserId.delete(targetUserId)
			callState.pendingDisconnectUntilByUserId.delete(targetUserId)

			if (callState.participantsByUserId.size === 0) {
				await deleteActiveCallState(roomId)
				io.to(roomId).emit("call:ended", { by: leavingSocketId || "" })
			} else {
				// If they were the call host, host falls back to the room OWNER.
				const roomAfter = await buildRoomState(roomId)
				if (callState.ownerUserId === targetUserId && roomAfter.ownerId) {
					callState.ownerUserId = roomAfter.ownerId
					callState.ownerSocketId = callState.participantsByUserId.get(roomAfter.ownerId) || ""
				}

				if (leavingSocketId) {
					io.to(roomId).emit("call:peer-left", { peerId: leavingSocketId })
				}
				await setActiveCallState(roomId, callState)
				io.to(roomId).emit("call:presence", buildCallPresencePayload(callState))
			}
		}

		// Even if USER_REMOVED is emitted, ROOM_UPDATED must also be emitted
		const room = await emitRoomUpdated(io, roomId)
		return res.json(room)
	},
)

router.patch("/rooms/:roomId/transfer-ownership", requireJwtAuth, async (req: AuthedRequest, res: Response) => {
	const { roomId } = req.params
	const targetUserId = (req.body as { targetUserId?: string } | null)?.targetUserId

	if (!req.auth) return res.status(401).json({ error: "unauthorized" })
	if (req.auth.roomId !== roomId) return res.status(403).json({ error: "wrong_room" })
	if (!targetUserId) return res.status(400).json({ error: "target_required" })

	const actorRole = await getUserRoomRole(roomId, req.auth.sub)
	if (!actorRole) return res.status(403).json({ error: "not_a_member" })

	const currentOwner = await RoomMember.findOne({ roomId, role: RoomRole.OWNER })
	if (!currentOwner) return res.status(409).json({ error: "owner_missing" })
	if (currentOwner.userId.toString() !== req.auth.sub) return res.status(403).json({ error: "forbidden" })

	const targetMember = await RoomMember.findOne({ roomId, userId: targetUserId }).populate("userId")
	if (!targetMember) return res.status(404).json({ error: "target_not_found" })
	if ((targetMember.role as RoomRole) !== RoomRole.ADMIN) return res.status(400).json({ error: "target_must_be_admin" })
	if (!canTransferOwnership(actorRole, targetMember.role as RoomRole)) return res.status(403).json({ error: "forbidden" })
	const previousOwnerUserId = currentOwner.userId.toString()
	const previousOwnerDoc = await User.findById(currentOwner.userId).lean()

	currentOwner.role = RoomRole.ADMIN
	targetMember.role = RoomRole.OWNER
	// Save sequentially to avoid a brief double-OWNER state (now prevented by a unique index).
	await currentOwner.save()
	await targetMember.save()

	const targetUser = targetMember.userId as unknown as { username: string }
	const io = getIo(req)

	logAction({
		roomId,
		actorId: req.auth.sub,
		actorRole,
		action: AuditAction.OWNERSHIP_TRANSFERRED,
		targetType: "USER",
		targetId: targetUserId,
		targetName: targetUser.username,
		metadata: { oldRole: RoomRole.ADMIN, newRole: RoomRole.OWNER, targetUserName: targetUser.username, oldOwnerId: currentOwner.userId },
	})

	emitUserRoleChanged(io, roomId, {
		userId: previousOwnerUserId,
		username: previousOwnerDoc?.username || "user",
		oldRole: RoomRole.OWNER,
		newRole: RoomRole.ADMIN,
		actorId: req.auth.sub,
		actorName: req.auth.username,
		actorRole,
	})
	emitUserRoleChanged(io, roomId, {
		userId: targetUserId,
		username: targetUser.username,
		oldRole: RoomRole.ADMIN,
		newRole: RoomRole.OWNER,
		actorId: req.auth.sub,
		actorName: req.auth.username,
		actorRole,
	})
	const room = await emitRoomUpdated(io, roomId)
	return res.json(room)
})

router.patch("/rooms/:roomId/members/:userId/permissions", requireJwtAuth, async (req: AuthedRequest, res: Response) => {
	const { roomId, userId } = req.params
	const body = (req.body as { chatPermission?: unknown; filePermission?: unknown; fileManagePermission?: unknown; drawingPermission?: unknown } | null) ?? null
	const chatPermission = body?.chatPermission
	const filePermission = body?.filePermission
	const fileManagePermission = body?.fileManagePermission
	const drawingPermission = body?.drawingPermission

	if (!req.auth) return res.status(401).json({ error: "unauthorized" })
	if (req.auth.roomId !== roomId) return res.status(403).json({ error: "wrong_room" })
	if (!userId) return res.status(400).json({ error: "target_required" })
	if (req.auth.sub === userId) return res.status(403).json({ error: "cannot_edit_self" })

	if (chatPermission !== undefined && !isManualPermission(chatPermission)) {
		return res.status(400).json({ error: "invalid_chat_permission" })
	}
	if (filePermission !== undefined && !isManualPermission(filePermission)) {
		return res.status(400).json({ error: "invalid_file_permission" })
	}
	if (fileManagePermission !== undefined && !isManualPermission(fileManagePermission)) {
		return res.status(400).json({ error: "invalid_file_manage_permission" })
	}
	if (drawingPermission !== undefined && !isManualPermission(drawingPermission)) {
		return res.status(400).json({ error: "invalid_drawing_permission" })
	}
	if (chatPermission === undefined && filePermission === undefined && fileManagePermission === undefined && drawingPermission === undefined) {
		return res.status(400).json({ error: "no_changes" })
	}

	const actorRole = await getUserRoomRole(roomId, req.auth.sub)
	if (!actorRole) return res.status(403).json({ error: "not_a_member" })

	const targetMember = await RoomMember.findOne({ roomId, userId }).populate("userId")
	if (!targetMember) return res.status(404).json({ error: "target_not_found" })
	const targetRole = (targetMember.role as RoomRole) ?? RoomRole.USER
	if (!canManageMemberPermissions(actorRole, targetRole)) return res.status(403).json({ error: "forbidden" })

	const targetUser = targetMember.userId as unknown as { username: string }

	if (chatPermission !== undefined) {
		targetMember.chatPermission = chatPermission as ManualPermission
		logAction({
			roomId,
			actorId: req.auth.sub,
			actorRole,
			action: AuditAction.CHAT_PERMISSION_CHANGED,
			targetType: "USER",
			targetId: userId,
			targetName: targetUser.username,
			metadata: { permission: "chat", value: chatPermission, username: targetUser.username },
		})
	}
	if (filePermission !== undefined) {
		targetMember.filePermission = filePermission as ManualPermission
		logAction({
			roomId,
			actorId: req.auth.sub,
			actorRole,
			action: AuditAction.FILE_PERMISSION_CHANGED,
			targetType: "USER",
			targetId: userId,
			targetName: targetUser.username,
			metadata: { permission: "file", value: filePermission, username: targetUser.username },
		})
	}
	if (fileManagePermission !== undefined) {
		; (targetMember as unknown as { fileManagePermission: ManualPermission }).fileManagePermission = fileManagePermission as ManualPermission
		logAction({
			roomId,
			actorId: req.auth.sub,
			actorRole,
			action: AuditAction.FILE_MANAGE_PERMISSION_CHANGED,
			targetType: "USER",
			targetId: userId,
			targetName: targetUser.username,
			metadata: { permission: "fileManage", value: fileManagePermission, username: targetUser.username },
		})
	}
	if (drawingPermission !== undefined) {
		targetMember.drawingPermission = drawingPermission as ManualPermission
		logAction({
			roomId,
			actorId: req.auth.sub,
			actorRole,
			action: AuditAction.DRAWING_PERMISSION_CHANGED,
			targetType: "USER",
			targetId: userId,
			targetName: targetUser.username,
			metadata: { permission: "drawing", value: drawingPermission, username: targetUser.username },
		})
	}
	await targetMember.save()

	const io = getIo(req)
	const room = await emitRoomUpdated(io, roomId)
	return res.json(room)
})

router.post(
	"/rooms/:roomId/members/:targetUserId/transfer-ownership",
	requireJwtAuth,
	async (req: AuthedRequest, res: Response) => {
		const { roomId, targetUserId } = req.params
		if (!req.auth) return res.status(401).json({ error: "unauthorized" })
		if (req.auth.roomId !== roomId) return res.status(403).json({ error: "wrong_room" })

		const actorRole = await getUserRoomRole(roomId, req.auth.sub)
		if (!actorRole) return res.status(403).json({ error: "not_a_member" })

		const targetMember = await RoomMember.findOne({ roomId, userId: targetUserId }).populate("userId")
		if (!targetMember) return res.status(404).json({ error: "target_not_found" })

		// Back-compat endpoint; keep same semantics as PATCH /transfer-ownership
		if ((targetMember.role as RoomRole) !== RoomRole.ADMIN) {
			return res.status(400).json({ error: "target_must_be_admin" })
		}
		if (!canTransferOwnership(actorRole, targetMember.role as RoomRole)) {
			return res.status(403).json({ error: "forbidden" })
		}

		// Ensure single owner: current owner becomes ADMIN, target becomes OWNER
		const currentOwner = await RoomMember.findOne({ roomId, role: RoomRole.OWNER })
		if (!currentOwner) return res.status(409).json({ error: "owner_missing" })
		if (currentOwner.userId.toString() !== req.auth.sub) {
			// Enforce: ADMIN cannot modify OWNER (and only OWNER can transfer ownership)
			return res.status(403).json({ error: "forbidden" })
		}
		if (targetMember.userId.toString() === currentOwner.userId.toString()) {
			return res.status(400).json({ error: "already_owner" })
		}

		currentOwner.role = RoomRole.ADMIN
		targetMember.role = RoomRole.OWNER
		// Save sequentially to avoid a brief double-OWNER state (now prevented by a unique index).
		await currentOwner.save()
		await targetMember.save()

		const targetUser = targetMember.userId as unknown as { username: string }

		logAction({
			roomId,
			actorId: req.auth.sub,
			actorRole,
			action: AuditAction.OWNERSHIP_TRANSFERRED,
			targetType: "USER",
			targetId: targetUserId,
			targetName: targetUser.username,
			metadata: { oldRole: RoomRole.ADMIN, newRole: RoomRole.OWNER, targetUserName: targetUser.username, oldOwnerId: currentOwner.userId },
		})

		const io = getIo(req)
		const room = await emitRoomUpdated(io, roomId)
		return res.json(room)
	},
)

router.delete("/rooms/:roomId", requireJwtAuth, async (req: AuthedRequest, res: Response) => {
	const { roomId } = req.params
	if (!req.auth) return res.status(401).json({ error: "unauthorized" })
	if (req.auth.roomId !== roomId) return res.status(403).json({ error: "wrong_room" })

	const actorRole = await getUserRoomRole(roomId, req.auth.sub)
	if (!actorRole) return res.status(403).json({ error: "not_a_member" })
	if (!canDeleteRoom(actorRole)) return res.status(403).json({ error: "forbidden" })

	const io = getIo(req)

	// Delete persisted data
	await Promise.all([
		Room.deleteOne({ roomId }),
		RoomMember.deleteMany({ roomId }),
		Chat.deleteMany({ roomId }),
	])

	// Even for deletes, emit final authoritative state (will be empty)
	await emitRoomUpdated(io, roomId)
	io.to(roomId).emit(SocketEvent.ROOM_DELETED, { roomId })

	// Best-effort: disconnect sockets currently in that room
	try {
		const sockets = await io.in(roomId).fetchSockets()
		sockets.forEach((s) => s.disconnect(true))
	} catch {
		// ignore
	}

	return res.json({ ok: true, roomId })
})

router.get("/rooms/:roomId/audit-logs", requireJwtAuth, async (req: AuthedRequest, res: Response) => {
	const { roomId } = req.params
	const limit = parseInt(req.query.limit as string) || 50
	const skip = parseInt(req.query.skip as string) || 0

	if (!req.auth) return res.status(401).json({ error: "unauthorized" })
	if (req.auth.roomId !== roomId) return res.status(403).json({ error: "wrong_room" })

	const actorRole = await getUserRoomRole(roomId, req.auth.sub)
	if (!actorRole) return res.status(403).json({ error: "not_a_member" })

	// Only OWNER and ADMIN can view audit logs
	if (actorRole !== RoomRole.OWNER && actorRole !== RoomRole.ADMIN) {
		return res.status(403).json({ error: "forbidden" })
	}

	try {
		const logs = await AuditLog.find({ roomId })
			.populate("actorId", "username")
			.sort({ createdAt: -1 })
			.skip(skip)
			.limit(limit)
			.lean()

		const total = await AuditLog.countDocuments({ roomId })

		const formattedLogs = logs.map((log: any) => {
			const targetName =
				log.targetName ??
				log.metadata?.fileName ??
				log.metadata?.directoryName ??
				log.metadata?.username

			return {
				...log,
				actorName: log.actorId?.username || "Unknown",
				targetName,
				actorId: log.actorId?._id || log.actorId, // Ensure actorId remains an ID string/object if needed by frontend, though frontend uses actorName
			}
		})

		return res.json({ logs: formattedLogs, total, limit, skip })
	} catch (err) {
		console.error("Failed to fetch audit logs", err)
		return res.status(500).json({ error: "internal_error" })
	}
})

router.get("/rooms/:roomId/audit-logs-export", requireJwtAuth, async (req: AuthedRequest, res: Response) => {
	const { roomId } = req.params

	if (!req.auth) return res.status(401).json({ error: "unauthorized" })
	if (req.auth.roomId !== roomId) return res.status(403).json({ error: "wrong_room" })

	const actorRole = await getUserRoomRole(roomId, req.auth.sub)
	if (!actorRole) return res.status(403).json({ error: "not_a_member" })

	// Only OWNER can export audit logs as PDF.
	if (actorRole !== RoomRole.OWNER) {
		return res.status(403).json({ error: "forbidden" })
	}

	try {
		const logs = await AuditLog.find({ roomId })
			.populate("actorId", "username")
			.sort({ createdAt: -1 })
			.lean()

		const formattedLogs = logs.map((log: any) => {
			const targetName =
				log.targetName ??
				log.metadata?.fileName ??
				log.metadata?.directoryName ??
				log.metadata?.username

			return {
				...log,
				actorName: log.actorId?.username || "Unknown",
				targetName,
				actorId: log.actorId?._id || log.actorId,
			}
		})

		return res.json({ logs: formattedLogs })
	} catch (err) {
		console.error("Failed to export audit logs", err)
		return res.status(500).json({ error: "internal_error" })
	}
})

export default router
