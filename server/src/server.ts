import express, { Response, Request } from "express"
import dotenv from "dotenv"
import http from "http"
import cors from "cors"
import { SocketEvent, SocketId } from "./types/socket"
import { USER_CONNECTION_STATUS, User } from "./types/user"
import { Server } from "socket.io"
import path from "path"
import * as userModel from "./models/userModel"
import routes from "./routes"
import { notFoundHandler, errorHandler } from "./middleware/errorHandler"
import connectDB from "./config/db"
import Chat from "./models/Chat"
import Room from "./models/Room"
import RoomMember from "./models/RoomMember"
import DbUser from "./models/User"
import { logAction, auditEmitter } from "./services/auditService"
import { RoomRole } from "./types/rbac"
import { AuditAction } from "./types/audit"
import { signRoomToken, verifyRoomToken } from "./auth/jwt"
import { buildRoomState } from "./services/roomState"
import { canSendMessage } from "./rbac/chatPermissions"
import { getUserRoomRole } from "./rbac/resolveRole"
import { canDeleteMessage } from "./rbac/messagePermissions"
import { canWriteFile } from "./rbac/fileWritePermissions"
import { getRoomFileMode } from "./services/roomFilePolicyCache"
import { canSendMessageEffective, canWriteFileEffective, canUseDrawingEffective } from "./rbac/manualPermissions"
import { getRoomDrawingMode } from "./services/roomDrawingPolicyCache"
import { activeCallsByRoom, type ActiveCallState, buildCallPresencePayload } from "./services/callState"

dotenv.config()

process.on("unhandledRejection", (reason) => {
	console.error("Unhandled promise rejection", reason)
})

process.on("uncaughtException", (err) => {
	console.error("Uncaught exception", err)
})

// activeCallsByRoom is defined in ./services/callState so routes can coordinate.

// connect to MongoDB (if configured)
connectDB()

const app = express()

// Render/other hosts run behind a proxy; this makes req.ip and secure headers correct.
app.set("trust proxy", 1)

app.use(express.json())

// CORS: allow configuring origins via env for production.
// - unset => allow all (back-compat)
// - set to comma-separated list => restrict to those origins
const corsEnv = (process.env.CORS_ORIGIN || "").trim()
const allowedOrigins = corsEnv
	? corsEnv.split(",").map((s) => s.trim()).filter(Boolean)
	: "*"

app.use(
	cors({
		origin: allowedOrigins as any,
		credentials: false,
	}),
)

app.use(express.static(path.join(__dirname, "public"))) // Serve static files

// Register API routes and middleware
app.use(routes)

app.use(notFoundHandler)
app.use(errorHandler)

const server = http.createServer(app)
const io = new Server(server, {
	cors: {
		origin: allowedOrigins as any,
	},
	maxHttpBufferSize: 1e8,
	pingTimeout: 60000,
})

// make io accessible to REST routes
app.set("io", io)

// In-memory user store handled by model: ./models/userModel.ts

// Wire up audit log events to socket broadcast
auditEmitter.on("log", (log) => {
	if (log.roomId) {
		io.to(log.roomId).emit(SocketEvent.AUDIT_LOG_CREATED, log)
	}
})

io.on("connection", (socket) => {
	const CALL_RECONNECT_GRACE_MS = 15000

	const resolveRoomOwnerUserId = async (roomId: string): Promise<string | null> => {
		const owner = await RoomMember.findOne({ roomId, role: RoomRole.OWNER }).lean()
		if (!owner) return null
		return (owner.userId as unknown as { toString(): string }).toString()
	}

	const transferCallHostToRoomOwner = async (roomId: string, state: ActiveCallState) => {
		const roomOwnerUserId = await resolveRoomOwnerUserId(roomId)
		if (!roomOwnerUserId) return
		state.ownerUserId = roomOwnerUserId
		state.ownerSocketId = state.participantsByUserId.get(roomOwnerUserId) || ""
	}

	const emitCallPresenceToSocket = (targetSocketId: string, roomId: string) => {
		const state = activeCallsByRoom.get(roomId)
		if (!state) return

		io.to(targetSocketId).emit("call:presence", buildCallPresencePayload(state))
	}

	const broadcastCallPresence = (roomId: string) => {
		const state = activeCallsByRoom.get(roomId)
		if (!state) return

		io.to(roomId).emit("call:presence", buildCallPresencePayload(state))
	}

	const clearPendingDisconnect = (state: ActiveCallState, userId: string) => {
		const existing = state.pendingDisconnectByUserId.get(userId)
		if (existing) {
			clearTimeout(existing)
			state.pendingDisconnectByUserId.delete(userId)
		}
	}

	// Handle user actions
	socket.on(SocketEvent.JOIN_REQUEST, ({ roomId, username, token }) => {
		; (async () => {
			try {
				if (typeof roomId !== "string") {
					io.to(socket.id).emit("error", {
						message: "invalid_room_id",
						details: "Room ID must be a string",
					})
					return
				}

				roomId = roomId.trim()
				const isValidRoomId = /^[a-zA-Z0-9_-]{5,64}$/.test(roomId)
				if (!isValidRoomId) {
					io.to(socket.id).emit("error", {
						message: "invalid_room_id",
						details: "Room ID must be 5-64 characters and only use letters, numbers, underscores, or hyphens",
					})
					return
				}

				// token-based rejoin (refresh-safe)
				let dbUserId: string | null = null
				let resolvedUsername: string | null = null
				if (typeof token === "string" && token.length > 0) {
					try {
						const claims = verifyRoomToken(token)
						if (claims.roomId === roomId) {
							dbUserId = claims.sub
							resolvedUsername = claims.username
						}
					} catch {
						// ignore invalid token; fall back to username join
					}
				}

				// Create/find room
				const roomResult = await Room.updateOne({ roomId }, { $setOnInsert: { roomId } }, { upsert: true })



				let dbUser = null as null | { _id: unknown; username: string }
				if (dbUserId) {
					dbUser = await DbUser.findById(dbUserId).lean()
					if (!dbUser) {
						dbUserId = null
					}
				}

				if (!dbUserId) {
					// new join by username
					if (typeof username !== "string" || username.trim().length < 3) {
						io.to(socket.id).emit("error", { message: "invalid_username" })
						return
					}
					const cleanUsername = username.trim()
						.replace(/[^a-zA-Z0-9_-]/g, '') // Remove special chars
						.slice(0, 20) // Max 20 characters

					if (cleanUsername.length < 3) {
						io.to(socket.id).emit("error", {
							message: "invalid_username",
							details: "Username must be 3-20 alphanumeric characters"
						})
						return
					}
					// enforce username uniqueness per room at DB level
					const existing = await RoomMember.find({ roomId }).populate("userId").lean()
					const exists = existing.some((m) => {
						const u = m.userId as unknown as { username?: string }
						return (u.username || "").toLowerCase() === cleanUsername.toLowerCase()
					})
					if (exists) {
						io.to(socket.id).emit(SocketEvent.USERNAME_EXISTS)
						return
					}

					dbUser = await DbUser.create({ username: cleanUsername })
					dbUserId = (dbUser as unknown as { _id: { toString(): string } })._id.toString()
					resolvedUsername = cleanUsername
				}

				if (!dbUserId || !resolvedUsername) {
					io.to(socket.id).emit("error", { message: "join_failed" })
					return
				}

				// Create/find membership, first member becomes OWNER
				let member = await RoomMember.findOne({ roomId, userId: dbUserId })
				if (!member) {
					// Concurrency-safe OWNER assignment:
					// - Prefer OWNER only if no owner exists.
					// - DB has a partial unique index ensuring one OWNER per room.
					const ownerExists = await RoomMember.exists({ roomId, role: RoomRole.OWNER })
					const desiredRole = ownerExists ? RoomRole.USER : RoomRole.OWNER

					try {
						member = await RoomMember.create({ roomId, userId: dbUserId, role: desiredRole })
					} catch (err: any) {
						// Duplicate key can be either:
						// - (roomId,userId) unique => another concurrent join for same user
						// - (roomId,role=OWNER) partial unique => another user became OWNER first
						if (err?.code === 11000) {
							member = await RoomMember.findOne({ roomId, userId: dbUserId })
							if (!member) {
								member = await RoomMember.create({ roomId, userId: dbUserId, role: RoomRole.USER })
							}
						} else {
							throw err
						}
					}
				}

				const role = member.role as RoomRole

				// Audit log for room creation (if this request created it)
				if (roomResult.upsertedCount > 0) {
					logAction({
						roomId,
						actorId: dbUserId!, // dbUserId is guaranteed not null here due to earlier checks
						actorRole: role,
						action: AuditAction.ROOM_CREATED,
						targetType: "ROOM",
						targetId: roomId,
					})
				}

				// Check is username exist in the room (in-memory) for active connections
				const isUsernameExist = userModel
					.getUsersInRoom(roomId)
					.filter((u) => u.username === resolvedUsername)
				if (isUsernameExist.length > 0 && isUsernameExist[0]?.userId !== dbUserId) {
					io.to(socket.id).emit(SocketEvent.USERNAME_EXISTS)
					return
				}

				// Detect if this is a reconnect (user already in room)
				const existingSession = userModel.getUsersInRoom(roomId).find((u) => u.userId === dbUserId)
				const isReconnect = !!existingSession

				const user: User = {
					userId: dbUserId,
					username: resolvedUsername,
					roomId,
					role,
					status: USER_CONNECTION_STATUS.ONLINE,
					cursorPosition: 0,
					typing: false,
					socketId: socket.id,
					currentFile: null,
				}
				userModel.addUser(user)
				socket.join(roomId)
				// Broadcast join only if not a silent reconnect/refresh (optional, user asked for AuditLog dedup primarily)
				// But standard behavior is usually to broadcast join to update UI lists, but maybe not log it.
				// User said: "Ensure USER_JOINED_ROOM is logged ONLY when: A user joins the room for the FIRST time in a session"

				socket.broadcast.to(roomId).emit(SocketEvent.USER_JOINED, { user })

				if (!isReconnect) {
					logAction({
						roomId,
						actorId: dbUserId!,
						actorRole: role,
						action: AuditAction.USER_JOINED_ROOM,
						targetType: "USER",
						targetId: dbUserId!,
					})
				}

				// attach role for connected users list by looking up DB roles
				const users = userModel.getUsersInRoom(roomId)
				const ids = users.map((u) => u.userId)
				const roles = await RoomMember.find({ roomId, userId: { $in: ids } }).lean()
				const roleMap = new Map(roles.map((m) => [m.userId.toString(), m.role as RoomRole]))
				const usersWithRoles = users.map((u) => ({ ...u, role: roleMap.get(u.userId) || RoomRole.USER }))

				const jwt = signRoomToken({ sub: dbUserId, roomId, username: resolvedUsername, role })

				// fetch persisted messages for this room (if DB available)
				try {
					const messages = await Chat.find({ roomId, deleted: false }).sort({ createdAt: 1 }).lean()
					io.to(socket.id).emit(SocketEvent.JOIN_ACCEPTED, { user: { ...user, role }, users: usersWithRoles, messages, token: jwt })
				} catch (err) {
					console.warn("failed to load messages for join", err)
					io.to(socket.id).emit(SocketEvent.JOIN_ACCEPTED, { user: { ...user, role }, users: usersWithRoles, messages: [], token: jwt })
				}

				// If a call is active in this room, let the new socket know it can join
				try {
					const callState = activeCallsByRoom.get(roomId)
					if (callState) {
						// If this user was already in the call (e.g., page refresh), restore automatically.
						if (dbUserId && callState.participantsByUserId.has(dbUserId)) {
							// Cancel any pending removal and update to the new socket id.
							const existingTimer = callState.pendingDisconnectByUserId.get(dbUserId)
							if (existingTimer) {
								clearTimeout(existingTimer)
								callState.pendingDisconnectByUserId.delete(dbUserId)
							}
							callState.participantsByUserId.set(dbUserId, socket.id)
							if (callState.ownerUserId === dbUserId) {
								callState.ownerSocketId = socket.id
							}
							const existingUsers = Array.from(callState.participantsByUserId.values()).filter(
								(id) => id !== socket.id,
							)
							io.to(socket.id).emit("call:restore", {
								ownerSocketId: callState.ownerSocketId,
								startedAt: callState.startedAt,
								existingUsers,
								isMuted: !!callState.selfMutedByUserId.get(dbUserId),
							})
							broadcastCallPresence(roomId)
							emitCallPresenceToSocket(socket.id, roomId)
						} else {
							io.to(socket.id).emit("call:ringing", {
								ownerSocketId: callState.ownerSocketId,
								startedAt: callState.startedAt,
							})
							emitCallPresenceToSocket(socket.id, roomId)
						}
					}
				} catch {
					// ignore
				}

				// Broadcast authoritative room state (roles + chatMode + online) via the single ROOM_UPDATED event
				try {
					const roomState = await buildRoomState(roomId)
					io.to(roomId).emit(SocketEvent.ROOM_UPDATED, roomState)
				} catch (err) {
					console.warn("failed to build room state", err)
				}
			} catch (err) {
				console.error("join-request failed", err)
				io.to(socket.id).emit("error", { message: "join_failed" })
			}
		})()
	})

		// ==========================
		// WebRTC audio call signaling
		// - Server is signaling only (mesh on clients)
		// ==========================
		const isSameRoom = (targetSocketId: string, roomId: string): boolean => {
			const target = userModel.getUserBySocketId(targetSocketId)
			return !!target && target.roomId === roomId
		}

		// Only forward WebRTC signaling between sockets that are currently in the active call.
		// This prevents kicked/left users from being re-invited by stale peers without re-joining.
		const isInSameActiveCall = (fromSocketId: string, toSocketId: string, roomId: string): boolean => {
			const state = activeCallsByRoom.get(roomId)
			if (!state) return false
			const fromUser = userModel.getUserBySocketId(fromSocketId)
			const toUser = userModel.getUserBySocketId(toSocketId)
			if (!fromUser || !toUser) return false
			if (fromUser.roomId !== roomId || toUser.roomId !== roomId) return false
			return (
				state.participantsByUserId.get(fromUser.userId) === fromSocketId &&
				state.participantsByUserId.get(toUser.userId) === toSocketId
			)
		}

		// Owner/Admin starts a call (ringing). No one is auto-joined except the starter.
		socket.on("call:start", ({ roomId }: { roomId: string }) => {
			void (async () => {
				const user = userModel.getUserBySocketId(socket.id)
				if (!user) return
				if (!roomId || user.roomId !== roomId) return
				const role = (await getUserRoomRole(roomId, user.userId)) ?? (user.role as RoomRole) ?? RoomRole.USER
				if (role !== RoomRole.OWNER && role !== RoomRole.ADMIN) return

			const existing = activeCallsByRoom.get(roomId)
			if (existing) {
				// Already active; just re-announce
				io.to(roomId).emit("call:ringing", {
					ownerSocketId: existing.ownerSocketId,
					startedAt: existing.startedAt,
				})
				broadcastCallPresence(roomId)
				return
			}

			activeCallsByRoom.set(roomId, {
				ownerSocketId: socket.id,
				ownerUserId: user.userId,
				startedAt: Date.now(),
				participantsByUserId: new Map([[user.userId, socket.id]]),
				selfMutedByUserId: new Map([[user.userId, false]]),
				pendingDisconnectByUserId: new Map(),
			})
			logAction({
				roomId,
				actorId: user.userId,
				actorRole: role,
				action: AuditAction.CALL_STARTED,
				targetType: "ROOM",
				targetId: roomId,
				targetName: "Voice Call",
				metadata: {
					startedAt: new Date(),
					startedBy: user.username,
				},
			})
			io.to(roomId).emit("call:ringing", {
				ownerSocketId: socket.id,
				startedAt: activeCallsByRoom.get(roomId)?.startedAt ?? Date.now(),
			})
			broadcastCallPresence(roomId)
		})()
		})

		// Users join an active call explicitly. Returns current participants to connect to.
		socket.on(
			"call:join",
			({ roomId }: { roomId: string }, cb?: (socketIds: string[]) => void) => {
				const user = userModel.getUserBySocketId(socket.id)
				if (!user) return
				if (!roomId || user.roomId !== roomId) return

				const state = activeCallsByRoom.get(roomId)
				if (!state) {
					try {
						if (typeof cb === "function") cb([])
					} catch {
						// ignore
					}
					return
				}

				const wasAlreadyParticipant = state.participantsByUserId.has(user.userId)
				clearPendingDisconnect(state, user.userId)
				state.participantsByUserId.set(user.userId, socket.id)
				if (!state.selfMutedByUserId.has(user.userId)) {
					state.selfMutedByUserId.set(user.userId, false)
				}
				if (state.ownerUserId === user.userId) {
					state.ownerSocketId = socket.id
				}

				if (!wasAlreadyParticipant) {
					logAction({
						roomId,
						actorId: user.userId,
						actorRole: user.role ?? RoomRole.USER,
						action: AuditAction.CALL_JOINED,
						targetType: "ROOM",
						targetId: roomId,
						targetName: "Voice Call",
						metadata: {
							joinedAt: new Date(),
							joinedBy: user.username,
						},
					})

					// Notify room OWNER/ADMIN (toast-only UX) that someone joined the call.
					void (async () => {
						try {
							const connected = userModel.getUsersInRoom(roomId)
							for (const u of connected) {
								if (!u?.socketId) continue
								if (u.userId === user.userId) continue
								const role = (await getUserRoomRole(roomId, u.userId)) ?? (u.role as RoomRole) ?? RoomRole.USER
								if (role !== RoomRole.OWNER && role !== RoomRole.ADMIN) continue
								io.to(u.socketId).emit("call:joined-notify", {
									roomId,
									userId: user.userId,
									username: user.username,
								})
							}
						} catch {
							// ignore
						}
					})()
				}

				const socketIds = Array.from(state.participantsByUserId.values()).filter((id) => id !== socket.id)
				try {
					if (typeof cb === "function") cb(socketIds)
				} catch {
					// ignore
				}
				io.to(socket.id).emit("call:existing-users", socketIds)
				broadcastCallPresence(roomId)
			},
		)

		// Broadcast a participant's microphone mute state to everyone in the room.
		socket.on("call:mute", ({ roomId, isMuted }: { roomId: string; isMuted: boolean }) => {
			const user = userModel.getUserBySocketId(socket.id)
			if (!user) return
			if (!roomId || user.roomId !== roomId) return

			const state = activeCallsByRoom.get(roomId)
			if (!state) return
			if (!state.participantsByUserId.has(user.userId)) return

			clearPendingDisconnect(state, user.userId)
			state.selfMutedByUserId.set(user.userId, !!isMuted)
			broadcastCallPresence(roomId)
		})

		// Owner/Admin can force-mute a specific participant.
		socket.on(
			"call:mute-user",
			({ roomId, targetUserId, isMuted }: { roomId: string; targetUserId: string; isMuted: boolean }) => {
				void (async () => {
					const actor = userModel.getUserBySocketId(socket.id)
					if (!actor) return
					if (!roomId || actor.roomId !== roomId) return
					if (!targetUserId) return

					const state = activeCallsByRoom.get(roomId)
					if (!state) return
					if (!state.participantsByUserId.has(targetUserId)) return

					const actorRole = (await getUserRoomRole(roomId, actor.userId)) ?? (actor.role as RoomRole) ?? RoomRole.USER
					if (actorRole !== RoomRole.OWNER && actorRole !== RoomRole.ADMIN) return

					const targetRole = (await getUserRoomRole(roomId, targetUserId)) ?? RoomRole.USER
					// Admins can only mute regular users; owners can mute anyone.
					if (actorRole === RoomRole.ADMIN && targetRole !== RoomRole.USER) return
					// Nobody can mute the room owner via this action.
					if (targetRole === RoomRole.OWNER) return

					clearPendingDisconnect(state, targetUserId)
					state.selfMutedByUserId.set(targetUserId, !!isMuted)
					const targetSocketId = state.participantsByUserId.get(targetUserId)
					if (targetSocketId) {
						io.to(targetSocketId).emit("call:force-mute", { roomId, isMuted: !!isMuted })
					}
					broadcastCallPresence(roomId)
				})()
			},
		)

		// Call owner (the starter) and room Owner/Admin can kick a participant from the call.
		socket.on(
			"call:kick-user",
			({ roomId, targetUserId }: { roomId: string; targetUserId: string }) => {
				void (async () => {
					const actor = userModel.getUserBySocketId(socket.id)
					if (!actor) return
					if (!roomId || actor.roomId !== roomId) return
					if (!targetUserId) return
					if (targetUserId === actor.userId) return

					const state = activeCallsByRoom.get(roomId)
					if (!state) return
					if (!state.participantsByUserId.has(targetUserId)) return

					const actorRole =
						(await getUserRoomRole(roomId, actor.userId)) ?? (actor.role as RoomRole) ?? RoomRole.USER
					if (actorRole !== RoomRole.OWNER && actorRole !== RoomRole.ADMIN) return

					const targetRole = (await getUserRoomRole(roomId, targetUserId)) ?? RoomRole.USER
					// Never allow kicking the room owner.
					if (targetRole === RoomRole.OWNER) return
					// Admins can only kick regular users.
					if (actorRole === RoomRole.ADMIN && targetRole !== RoomRole.USER) return
					// Only the room OWNER can kick the call host (starter).
					if (targetUserId === state.ownerUserId && actorRole !== RoomRole.OWNER) return

					const targetUser = userModel.getUsersInRoom(roomId).find((u) => u.userId === targetUserId)

					void logAction({
						roomId,
						actorId: actor.userId,
						actorRole,
						action: AuditAction.CALL_KICKED,
						targetType: "USER",
						targetId: targetUserId,
						targetName: targetUser?.username || "User",
						metadata: {
							targetUserId,
							targetUserName: targetUser?.username,
							kickedAt: new Date(),
							kickedBy: actor.username,
							kickedByUserId: actor.userId,
							callOwnerUserId: state.ownerUserId,
						},
					})

					clearPendingDisconnect(state, targetUserId)
					const targetSocketId = state.participantsByUserId.get(targetUserId)
					state.participantsByUserId.delete(targetUserId)
					state.selfMutedByUserId.delete(targetUserId)

					if (targetSocketId) {
						io.to(targetSocketId).emit("call:kicked", { roomId, by: socket.id })
						io.to(roomId).emit("call:peer-left", { peerId: targetSocketId })
					}

					if (state.participantsByUserId.size === 0) {
						activeCallsByRoom.delete(roomId)
						io.to(roomId).emit("call:ended", { by: socket.id })
						return
					}

					// If the call host was kicked, transfer host to the room OWNER.
					if (targetUserId === state.ownerUserId) {
						await transferCallHostToRoomOwner(roomId, state)
					}

					broadcastCallPresence(roomId)
				})()
			},
		)

		// Owner/Admin can force-mute participants.
		socket.on(
			"call:mute-all",
			({ roomId, isMuted }: { roomId: string; isMuted: boolean }) => {
				void (async () => {
					const actor = userModel.getUserBySocketId(socket.id)
					if (!actor) return
					if (!roomId || actor.roomId !== roomId) return

					const state = activeCallsByRoom.get(roomId)
					if (!state) return

					const actorRole = (await getUserRoomRole(roomId, actor.userId)) ?? (actor.role as RoomRole) ?? RoomRole.USER
					if (actorRole !== RoomRole.OWNER && actorRole !== RoomRole.ADMIN) return

					for (const userId of state.participantsByUserId.keys()) {
						if (!userId || userId === actor.userId) continue
						if (actorRole === RoomRole.ADMIN) {
							const targetRole = (await getUserRoomRole(roomId, userId)) ?? RoomRole.USER
							// Admins can only mute regular users.
							if (targetRole !== RoomRole.USER) continue
						}
						clearPendingDisconnect(state, userId)
						state.selfMutedByUserId.set(userId, !!isMuted)
						const targetSocketId = state.participantsByUserId.get(userId)
						if (targetSocketId) {
							io.to(targetSocketId).emit("call:force-mute", { roomId, isMuted: !!isMuted })
						}
					}
					broadcastCallPresence(roomId)
				})()
			},
		)

		socket.on("call:offer", ({ to, offer }: { to: string; offer: RTCSessionDescriptionInit }) => {
			const user = userModel.getUserBySocketId(socket.id)
			if (!user) return
			const roomId = user.roomId
			if (!to || !offer) return
			if (!isSameRoom(to, roomId)) return
			if (!isInSameActiveCall(socket.id, to, roomId)) return
			io.to(to).emit("call:offer", { from: socket.id, offer })
		})

		socket.on("call:answer", ({ to, answer }: { to: string; answer: RTCSessionDescriptionInit }) => {
			const user = userModel.getUserBySocketId(socket.id)
			if (!user) return
			const roomId = user.roomId
			if (!to || !answer) return
			if (!isSameRoom(to, roomId)) return
			if (!isInSameActiveCall(socket.id, to, roomId)) return
			io.to(to).emit("call:answer", { from: socket.id, answer })
		})

		socket.on("call:ice", ({ to, candidate }: { to: string; candidate: RTCIceCandidateInit }) => {
			const user = userModel.getUserBySocketId(socket.id)
			if (!user) return
			const roomId = user.roomId
			if (!to || !candidate) return
			if (!isSameRoom(to, roomId)) return
			if (!isInSameActiveCall(socket.id, to, roomId)) return
			io.to(to).emit("call:ice", { from: socket.id, candidate })
		})

		socket.on("call:leave", ({ roomId }: { roomId: string }) => {
			void (async () => {
				const user = userModel.getUserBySocketId(socket.id)
				if (!user) return
				if (!roomId || user.roomId !== roomId) return
				const state = activeCallsByRoom.get(roomId)
				if (state) {
					clearPendingDisconnect(state, user.userId)
					const wasParticipant = state.participantsByUserId.has(user.userId)
					state.participantsByUserId.delete(user.userId)
					state.selfMutedByUserId.delete(user.userId)
					if (wasParticipant) {
						logAction({
							roomId,
							actorId: user.userId,
							actorRole: user.role ?? RoomRole.USER,
							action: AuditAction.CALL_LEFT,
							targetType: "ROOM",
							targetId: roomId,
							targetName: "Voice Call",
							metadata: {
								leftAt: new Date(),
								leftBy: user.username,
								reason: "left",
							},
						})
					}
					if (state.participantsByUserId.size === 0) {
						logAction({
							roomId,
							actorId: user.userId,
							actorRole: user.role ?? RoomRole.USER,
							action: AuditAction.CALL_ENDED,
							targetType: "ROOM",
							targetId: roomId,
							targetName: "Voice Call",
							metadata: {
								endedAt: new Date(),
								endedBy: user.username,
								reason: "last_participant_left",
							},
						})
						activeCallsByRoom.delete(roomId)
						io.to(roomId).emit("call:ended", { by: socket.id })
						return
					}
					if (state.ownerUserId === user.userId) {
						await transferCallHostToRoomOwner(roomId, state)
					}
				}
				socket.broadcast.to(roomId).emit("call:peer-left", { peerId: socket.id })
				broadcastCallPresence(roomId)
			})()
		})

		// Owner can end the call for everyone in the room
		socket.on("call:end", ({ roomId }: { roomId: string }) => {
			void (async () => {
				const user = userModel.getUserBySocketId(socket.id)
				if (!user) return
				if (!roomId || user.roomId !== roomId) return
				const role = (await getUserRoomRole(roomId, user.userId)) ?? (user.role as RoomRole) ?? RoomRole.USER
				if (role !== RoomRole.OWNER && role !== RoomRole.ADMIN) return
				activeCallsByRoom.delete(roomId)

			logAction({
				roomId,
				actorId: user.userId,
				actorRole: role,
				action: AuditAction.CALL_ENDED,
				targetType: "ROOM",
				targetId: roomId,
				targetName: "Voice Call",
				metadata: {
					endedAt: new Date(),
					endedBy: user.username,
					reason: role === RoomRole.OWNER ? "owner_ended" : "admin_ended",
				},
			})

			io.to(roomId).emit("call:ended", { 
				by: socket.id, 
				endedBy: user.username, 
				endedByRole: role,
				reason: role === RoomRole.OWNER ? "owner_ended" : "admin_ended"
			})
		})()
		})

	socket.on("disconnecting", () => {
		const user = userModel.getUserBySocketId(socket.id)
		if (!user) return
		const roomId = user.roomId
		const state = activeCallsByRoom.get(roomId)
		if (state && state.participantsByUserId.has(user.userId)) {
			// Give the client a grace period to refresh/reconnect without being removed from the call.
			clearPendingDisconnect(state, user.userId)
			const leavingSocketId = socket.id
			const timer = setTimeout(() => {
				void (async () => {
					const cur = activeCallsByRoom.get(roomId)
					if (!cur) return
					const mappedSocket = cur.participantsByUserId.get(user.userId)
					// If they already reconnected, don't remove.
					if (mappedSocket && mappedSocket !== leavingSocketId) return
					cur.pendingDisconnectByUserId.delete(user.userId)
					const wasParticipant = cur.participantsByUserId.has(user.userId)
					cur.participantsByUserId.delete(user.userId)
					cur.selfMutedByUserId.delete(user.userId)
					if (wasParticipant) {
						logAction({
							roomId,
							actorId: user.userId,
							actorRole: user.role ?? RoomRole.USER,
							action: AuditAction.CALL_LEFT,
							targetType: "ROOM",
							targetId: roomId,
							targetName: "Voice Call",
							metadata: {
								leftAt: new Date(),
								leftBy: user.username,
								reason: "disconnect_timeout",
							},
						})
					}
					if (cur.participantsByUserId.size === 0) {
						logAction({
							roomId,
							actorId: user.userId,
							actorRole: user.role ?? RoomRole.USER,
							action: AuditAction.CALL_ENDED,
							targetType: "ROOM",
							targetId: roomId,
							targetName: "Voice Call",
							metadata: {
								endedAt: new Date(),
								endedBy: user.username,
								reason: "disconnect_timeout_last_participant",
							},
						})
						activeCallsByRoom.delete(roomId)
						io.to(roomId).emit("call:ended", { by: leavingSocketId })
						return
					}
					if (cur.ownerUserId === user.userId) {
						await transferCallHostToRoomOwner(roomId, cur)
					}
					// Now that grace expired, let peers clean up.
					socket.broadcast.to(roomId).emit("call:peer-left", { peerId: leavingSocketId })
					broadcastCallPresence(roomId)
				})()
			}, CALL_RECONNECT_GRACE_MS)
			state.pendingDisconnectByUserId.set(user.userId, timer)
		} else {
			// Not in a call; keep existing behavior.
			socket.broadcast.to(roomId).emit("call:peer-left", { peerId: socket.id })
		}
		socket.broadcast.to(roomId).emit(SocketEvent.USER_DISCONNECTED, { user })
		userModel.removeUserBySocketId(socket.id)
		socket.leave(roomId)

		// Keep room state and audit logs in sync for all clients
		; (async () => {
			try {
				const member = await RoomMember.findOne({ roomId, userId: user.userId }).lean()
				const role = (member?.role as RoomRole) ?? user.role ?? RoomRole.USER
				await logAction({
					roomId,
					actorId: user.userId,
					actorRole: role,
					action: AuditAction.USER_LEFT_ROOM,
					targetType: "USER",
					targetId: user.userId,
					targetName: user.username,
					metadata: { username: user.username },
				})
			} catch (err) {
				console.warn("failed to log user leave", err)
			}

			try {
				const roomState = await buildRoomState(roomId)
				io.to(roomId).emit(SocketEvent.ROOM_UPDATED, roomState)
			} catch (err) {
				console.warn("failed to build room state", err)
			}
		})()
	})

	// Handle file actions
	const canWriteFilesForUser = async (roomId: string, userId: string, fallbackRole: RoomRole, fileMode: "ALL" | "HOST_ONLY") => {
		const member = await RoomMember.findOne({ roomId, userId }).lean()
		const role = ((member?.role as RoomRole) ?? fallbackRole) as RoomRole
		const manual = (member as unknown as { filePermission?: "ALLOW" | "DENY" | "INHERIT" } | null)?.filePermission
		return canWriteFileEffective(role, fileMode, manual)
	}

	const canManageFilesForUser = async (roomId: string, userId: string, fallbackRole: RoomRole) => {
		const member = await RoomMember.findOne({ roomId, userId }).lean()
		const role = (((member?.role as RoomRole) ?? fallbackRole) ?? RoomRole.USER) as RoomRole
		const manual =
			(member as unknown as { fileManagePermission?: "ALLOW" | "DENY" | "INHERIT" } | null)?.fileManagePermission ?? "INHERIT"

		if (role === RoomRole.OWNER) return true
		if (role === RoomRole.ADMIN) return manual !== "DENY" // default ON for admins; owner can set DENY
		return manual === "ALLOW" // default OFF for users; admin/owner can set ALLOW
	}

	// Handle drawing actions
	const canUseDrawingForUser = async (roomId: string, userId: string, fallbackRole: RoomRole, drawingMode: "ALL" | "HOST_ONLY") => {
		const member = await RoomMember.findOne({ roomId, userId }).lean()
		const role = ((member?.role as RoomRole) ?? fallbackRole) as RoomRole
		const manual = (member as unknown as { drawingPermission?: "ALLOW" | "DENY" | "INHERIT" } | null)?.drawingPermission
		return canUseDrawingEffective(role, drawingMode, manual)
	}

	socket.on(
		SocketEvent.SYNC_FILE_STRUCTURE,
		({ fileStructure, openFiles, activeFile, socketId }) => {
			io.to(socketId).emit(SocketEvent.SYNC_FILE_STRUCTURE, {
				fileStructure,
				openFiles,
				activeFile,
			})
		}
	)

	socket.on(
		SocketEvent.DIRECTORY_CREATED,
		({ parentDirId, newDirectory, parentDirName }) => {
			; (async () => {
				const user = userModel.getUserBySocketId(socket.id)
				if (!user) return
				const roomId = user.roomId
				const fileMode = await getRoomFileMode(roomId)
				const role = user.role ?? RoomRole.USER
				if (!(await canWriteFilesForUser(roomId, user.userId, role, fileMode))) return
				socket.broadcast.to(roomId).emit(SocketEvent.DIRECTORY_CREATED, {
					parentDirId,
					newDirectory,
				})

				const fullPath = parentDirName ? `${parentDirName}/${newDirectory?.name}` : newDirectory?.name
				logAction({
					roomId,
					actorId: user.userId,
					actorRole: role,
					action: AuditAction.DIRECTORY_CREATED,
					targetType: "DIRECTORY",
					targetId: newDirectory?.id,
					targetName: fullPath,
					metadata: {
						parentDirId,
						parentDirName,
						directoryName: newDirectory?.name,
						fullPath,
					},
				})
			})()
		}
	)

	socket.on(SocketEvent.DIRECTORY_UPDATED, ({ dirId, children }) => {
		; (async () => {
			const user = userModel.getUserBySocketId(socket.id)
			if (!user) return
			const roomId = user.roomId
			const fileMode = await getRoomFileMode(roomId)
			const role = user.role ?? RoomRole.USER
			if (!(await canWriteFilesForUser(roomId, user.userId, role, fileMode))) return
			socket.broadcast.to(roomId).emit(SocketEvent.DIRECTORY_UPDATED, {
				dirId,
				children,
			})
		})()
	})

	socket.on(SocketEvent.DIRECTORY_RENAMED, ({ dirId, newName, newDirName, oldName }) => {
		; (async () => {
			const user = userModel.getUserBySocketId(socket.id)
			if (!user) return
			const roomId = user.roomId
			const fileMode = await getRoomFileMode(roomId)
			const role = user.role ?? RoomRole.USER
			if (!(await canWriteFilesForUser(roomId, user.userId, role, fileMode))) return
			const nextName = newName ?? newDirName
				const metadata: Record<string, string> = {}
				if (oldName) metadata.oldName = oldName
				if (nextName) metadata.newName = nextName

			socket.broadcast.to(roomId).emit(SocketEvent.DIRECTORY_RENAMED, {
				dirId,
				newName: nextName,
			})

			// oldName from client is already full path, compute newFullPath by replacing last segment
			const oldFullPath = oldName
			const newFullPath = oldFullPath ? oldFullPath.substring(0, oldFullPath.lastIndexOf("/") + 1) + nextName : nextName
				metadata.oldFullPath = oldFullPath
				metadata.newFullPath = newFullPath

			logAction({
				roomId,
				actorId: user.userId,
				actorRole: role,
				action: AuditAction.DIRECTORY_RENAMED,
				targetType: "DIRECTORY",
				targetId: dirId,
				targetName: `${oldFullPath} → ${newFullPath}`,
					metadata: Object.keys(metadata).length ? metadata : undefined,
			})
		})()
	})

	socket.on(SocketEvent.DIRECTORY_DELETED, ({ dirId, dirName }) => {
		; (async () => {
			const user = userModel.getUserBySocketId(socket.id)
			if (!user) return
			const roomId = user.roomId
			const fileMode = await getRoomFileMode(roomId)
			const role = user.role ?? RoomRole.USER
			if (!(await canWriteFilesForUser(roomId, user.userId, role, fileMode))) return

			socket.broadcast.to(roomId).emit(SocketEvent.DIRECTORY_DELETED, { dirId })

			logAction({
				roomId,
				actorId: user.userId,
				actorRole: role,
				action: AuditAction.DIRECTORY_DELETED,
				targetType: "DIRECTORY",
				targetId: dirId,
				targetName: dirName,
				metadata: dirName ? { directoryName: dirName } : undefined,
			})
		})()
	})

	socket.on(SocketEvent.FILE_CREATED, ({ parentDirId, newFile, parentDirName }) => {
		; (async () => {
			const user = userModel.getUserBySocketId(socket.id)
			if (!user) return
			const roomId = user.roomId
			const fileMode = await getRoomFileMode(roomId)
			const role = user.role ?? RoomRole.USER
			if (!(await canWriteFilesForUser(roomId, user.userId, role, fileMode))) return
			socket.broadcast.to(roomId).emit(SocketEvent.FILE_CREATED, { parentDirId, newFile })

			const fileFullPath = parentDirName ? `${parentDirName}/${newFile.name}` : newFile.name
			logAction({
				roomId,
				actorId: user.userId,
				actorRole: role,
				action: AuditAction.FILE_CREATED,
				targetType: "FILE",
				targetId: newFile.id,
				targetName: fileFullPath,
				metadata: { fileName: newFile.name, parentDirId, parentDirName, fullPath: fileFullPath },
			})
		})()
	})

	socket.on(SocketEvent.FILE_UPDATED, ({ fileId, newContent }) => {
		; (async () => {
			const user = userModel.getUserBySocketId(socket.id)
			if (!user) return
			const roomId = user.roomId
			const fileMode = await getRoomFileMode(roomId)
			const role = user.role ?? RoomRole.USER
			if (!(await canWriteFilesForUser(roomId, user.userId, role, fileMode))) return
			socket.broadcast.to(roomId).emit(SocketEvent.FILE_UPDATED, {
				fileId,
				newContent,
			})

			// Optional: We might not want to log every single keystroke/update if it's too frequent.
			// Reduced spam by removing log here.
		})()
	})

	socket.on(SocketEvent.FILE_RENAMED, ({ fileId, oldName, newName }) => {
		; (async () => {
			const user = userModel.getUserBySocketId(socket.id)
			if (!user) return
			const roomId = user.roomId
			const role = user.role ?? RoomRole.USER
			if (!(await canManageFilesForUser(roomId, user.userId, role))) return
			socket.broadcast.to(roomId).emit(SocketEvent.FILE_RENAMED, {
				fileId,
				newName,
			})

			// oldName from client is already full path, compute newFullPath by replacing last segment
			const oldFullPath = oldName
			const newFullPath = oldFullPath.substring(0, oldFullPath.lastIndexOf("/") + 1) + newName
			logAction({
				roomId,
				actorId: user.userId,
				actorRole: role,
				action: AuditAction.FILE_RENAMED,
				targetType: "FILE",
				targetId: fileId,
				targetName: `${oldFullPath} → ${newFullPath}`,
				metadata: { oldName: oldFullPath, newName, fileName: newName, oldFullPath, newFullPath }
			})
		})()
	})

	socket.on(SocketEvent.FILE_DELETED, ({ fileId , fileName, parentDirName }) => {
		; (async () => {
			const user = userModel.getUserBySocketId(socket.id)
			if (!user) return
			const roomId = user.roomId
			const role = user.role ?? RoomRole.USER
			if (!(await canManageFilesForUser(roomId, user.userId, role))) return
			socket.broadcast.to(roomId).emit(SocketEvent.FILE_DELETED, { fileId, fileName })

			// fileName from client is already full path
			const fileFullPath = fileName
			logAction({
				roomId,
				actorId: user.userId,
				actorRole: role,
				action: AuditAction.FILE_DELETED,
				targetType: "FILE",
				targetId: fileId,
				targetName: fileFullPath,
				metadata: { fileName: fileFullPath, parentDirName, fullPath: fileFullPath },
			})
		})()
	})

	// Handle user status
	socket.on(SocketEvent.USER_OFFLINE, ({ socketId }) => {
		userModel.updateUser(socketId, { status: USER_CONNECTION_STATUS.OFFLINE })
		const roomId = userModel.getRoomId(socketId)
		if (!roomId) return
		socket.broadcast.to(roomId).emit(SocketEvent.USER_OFFLINE, { socketId })
	})

	socket.on(SocketEvent.USER_ONLINE, ({ socketId }) => {
		userModel.updateUser(socketId, { status: USER_CONNECTION_STATUS.ONLINE })
		const roomId = userModel.getRoomId(socketId)
		if (!roomId) return
		socket.broadcast.to(roomId).emit(SocketEvent.USER_ONLINE, { socketId })
	})

	// Handle chat actions - persist and broadcast
	socket.on(SocketEvent.SEND_MESSAGE, async ({ message, clientId }) => {
		const user = userModel.getUserBySocketId(socket.id)
		if (!user) return
		const roomId = user.roomId
		if (!roomId) return
		try {
			const member = await RoomMember.findOne({ roomId, userId: user.userId }).lean()
			const actorRole = ((member?.role as RoomRole) ?? (await getUserRoomRole(roomId, user.userId))) as RoomRole | null
			if (!actorRole) {
				io.to(socket.id).emit("error", { message: "not_a_member" })
				return
			}
			const roomDoc = await Room.findOne({ roomId }).lean()
			const chatMode = ((roomDoc as unknown as { chatMode?: "ALL" | "HOST_ONLY" } | null)?.chatMode ?? "ALL")
			const manual = (member as unknown as { chatPermission?: "ALLOW" | "DENY" | "INHERIT" } | null)?.chatPermission
			if (!canSendMessageEffective(actorRole, chatMode, manual)) {
				io.to(socket.id).emit("error", { message: "chat_readonly" })
				return
			}

			const rawMessage = (message.message ?? message.text ?? "").slice(0, 2000) // Limit to 2000 chars
			if (!rawMessage.trim()) {
				io.to(socket.id).emit("error", { 
					message: "empty_message"
				})
				return
			}

			const saved = await Chat.create({
				roomId,
				senderId: user.username,
				senderName: user.username,
				message: rawMessage,
			})
			const payload = { message: { id: saved._id, message: saved.message, username: saved.senderName, timestamp: saved.createdAt }, clientId }
			io.to(roomId).emit(SocketEvent.RECEIVE_MESSAGE, payload)
		} catch (err) {
			console.error("failed to save message", err)
			io.to(socket.id).emit("error", { message: "failed to save message" })
		}
	})

	// Edit message
	socket.on(SocketEvent.EDIT_MESSAGE, async ({ messageId, newText }) => {
		const user = userModel.getUserBySocketId(socket.id)
		if (!user) return
		const roomId = user.roomId
		if (!roomId) return
		try {
			const updated = await Chat.findByIdAndUpdate(
				messageId,
				{ message: newText, editedAt: new Date() },
				{ new: true },
			)
			if (!updated) return
			io.to(roomId).emit(SocketEvent.MESSAGE_EDITED, {
				message: {
					id: updated._id,
					message: updated.message,
					username: updated.senderName,
					timestamp: updated.createdAt,
					editedAt: updated.editedAt,
				},
			})
		} catch (err) {
			console.error("failed to edit message", err)
		}
	})

	// Delete message (soft-delete)
	socket.on(SocketEvent.DELETE_MESSAGE, async ({ messageId }) => {
		const user = userModel.getUserBySocketId(socket.id)
		if (!user) return
		const roomId = user.roomId
		if (!roomId) return
		try {
			const msg = await Chat.findById(messageId).lean()
			if (!msg) return
			// Ensure the message belongs to the requester's room
			if ((msg as unknown as { roomId?: string | null }).roomId !== roomId) return

			// race-safe no-op: if already deleted, re-emit deletion to keep clients consistent
			if ((msg as unknown as { deleted?: boolean | null }).deleted) {
				io.to(roomId).emit(SocketEvent.MESSAGE_DELETED, { messageId })
				return
			}

			const actorRole = await getUserRoomRole(roomId, user.userId)
			if (!actorRole) {
				io.to(socket.id).emit("error", { message: "not_a_member" })
				return
			}

			// REQUIRED FIX: ADMIN cannot delete OWNER messages
			const senderUsername = ((msg as unknown as { senderId?: string | null }).senderId || (msg as unknown as { senderName?: string | null }).senderName || "")
			let senderRole: RoomRole | null = null
			if (senderUsername) {
				const candidates = await DbUser.find({ username: senderUsername }).select("_id").lean()
				if (candidates.length > 0) {
					const candidateIds = candidates.map((u) => (u as unknown as { _id: unknown })._id) as unknown as any[]
					const senderMember = await RoomMember.findOne({ roomId, userId: { $in: candidateIds } } as any).lean()
					senderRole = (senderMember?.role as RoomRole) ?? null
				}
			}
			if (actorRole === RoomRole.ADMIN && senderRole === RoomRole.OWNER) {
				io.to(socket.id).emit("error", { message: "not_allowed" })
				return
			}

			// In this app, messages are authored with senderId/senderName as username
			const actorId = user.username
			if (!canDeleteMessage(actorRole, actorId, msg as unknown as { senderId?: string; senderName?: string })) {
				io.to(socket.id).emit("error", { message: "not_allowed" })
				return
			}

			await Chat.findByIdAndUpdate(messageId, { deleted: true }, { new: true })
			io.to(roomId).emit(SocketEvent.MESSAGE_DELETED, { messageId })
		} catch (err) {
			console.error("failed to delete message", err)
		}
	})

	// Handle cursor position and selection
	socket.on(SocketEvent.TYPING_START, ({ cursorPosition, selectionStart, selectionEnd, fileId }) => {
		; (async () => {
			const existing = userModel.getUserBySocketId(socket.id)
			if (!existing?.roomId) return
			const roomId = existing.roomId
			const fileMode = await getRoomFileMode(roomId)
			const role = (existing.role ?? RoomRole.USER) as RoomRole
			if (!canWriteFile(role, fileMode)) return

			userModel.updateUser(socket.id, {
				typing: true,
				cursorPosition,
				selectionStart,
				selectionEnd,
				currentFile: typeof fileId === "string" ? fileId : null,
			})
			const user = userModel.getUserBySocketId(socket.id)
			if (!user) return
			socket.broadcast.to(roomId).emit(SocketEvent.TYPING_START, { user })
		})()
	})

	socket.on(SocketEvent.TYPING_PAUSE, () => {
		; (async () => {
			const existing = userModel.getUserBySocketId(socket.id)
			if (!existing?.roomId) return
			const roomId = existing.roomId
			const fileMode = await getRoomFileMode(roomId)
			const role = (existing.role ?? RoomRole.USER) as RoomRole
			if (!canWriteFile(role, fileMode)) return

			userModel.updateUser(socket.id, { typing: false })
			const user = userModel.getUserBySocketId(socket.id)
			if (!user) return
			socket.broadcast.to(roomId).emit(SocketEvent.TYPING_PAUSE, { user })
		})()
	})

	// Handle cursor movement without typing
	socket.on(SocketEvent.CURSOR_MOVE, ({ cursorPosition, selectionStart, selectionEnd, fileId }) => {
		; (async () => {
			const existing = userModel.getUserBySocketId(socket.id)
			if (!existing?.roomId) return
			const roomId = existing.roomId
			const fileMode = await getRoomFileMode(roomId)
			const role = (existing.role ?? RoomRole.USER) as RoomRole
			if (!canWriteFile(role, fileMode)) return

			userModel.updateUser(socket.id, {
				cursorPosition,
				selectionStart,
				selectionEnd,
				currentFile: typeof fileId === "string" ? fileId : null,
			})
			const user = userModel.getUserBySocketId(socket.id)
			if (!user) return
			socket.broadcast.to(roomId).emit(SocketEvent.CURSOR_MOVE, { user })
		})()
	})

	// Track which file a user is currently viewing, even if they don't move the cursor.
	socket.on(SocketEvent.ACTIVE_FILE_CHANGED, ({ fileId }) => {
		; (async () => {
			const existing = userModel.getUserBySocketId(socket.id)
			if (!existing?.roomId) return
			const roomId = existing.roomId
			const fileMode = await getRoomFileMode(roomId)
			const role = (existing.role ?? RoomRole.USER) as RoomRole
			if (!canWriteFile(role, fileMode)) return

			userModel.updateUser(socket.id, {
				currentFile: typeof fileId === "string" ? fileId : null,
			})
			const user = userModel.getUserBySocketId(socket.id)
			if (!user) return
			socket.broadcast.to(roomId).emit(SocketEvent.ACTIVE_FILE_CHANGED, { user })
		})()
	})

	socket.on(SocketEvent.REQUEST_DRAWING, () => {
		; (async () => {
			const existing = userModel.getUserBySocketId(socket.id)
			if (!existing?.roomId) return
			const roomId = existing.roomId
			// View-only is allowed for all members. Edit permission is enforced on DRAWING_UPDATE.
			socket.broadcast.to(roomId).emit(SocketEvent.REQUEST_DRAWING, { socketId: socket.id })
		})()
	})

	socket.on(SocketEvent.SYNC_DRAWING, ({ drawingData, socketId }) => {
		; (async () => {
			const existing = userModel.getUserBySocketId(socket.id)
			if (!existing?.roomId) return
			const roomId = existing.roomId

			const receiver = typeof socketId === "string" ? userModel.getUserBySocketId(socketId) : null
			if (!receiver?.roomId || receiver.roomId !== roomId) return
			// View-only is allowed for all members. We still restrict who can publish updates via DRAWING_UPDATE.
			socket.broadcast.to(socketId).emit(SocketEvent.SYNC_DRAWING, { drawingData })
		})()
	})

	socket.on(SocketEvent.DRAWING_UPDATE, ({ snapshot }) => {
		; (async () => {
			const existing = userModel.getUserBySocketId(socket.id)
			if (!existing?.roomId) return
			const roomId = existing.roomId
			const drawingMode = await getRoomDrawingMode(roomId)
			const role = (existing.role ?? RoomRole.USER) as RoomRole
			if (!(await canUseDrawingForUser(roomId, existing.userId, role, drawingMode))) return

			socket.broadcast.to(roomId).emit(SocketEvent.DRAWING_UPDATE, { snapshot })
		})()
	})
})

const PORT = process.env.PORT || 3000

app.get("/", (req: Request, res: Response) => {
	// Send the index.html file (server status or production client if copied)
	res.sendFile(path.join(__dirname, "..", "public", "index.html"))
})

server.listen(PORT, () => {
	console.log(`Listening on port ${PORT}`)
})
