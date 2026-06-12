import express, { Response, Request } from "express"
import dotenv from "dotenv"
import http from "http"
import cors from "cors"
import { SocketEvent, SocketId } from "./types/socket"
import { USER_CONNECTION_STATUS, User } from "./types/user"
import { Server } from "socket.io"
import * as Y from "yjs"
import { encodeAwarenessUpdate, applyAwarenessUpdate } from "y-protocols/awareness"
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
import {
	applyCollaborationAwarenessUpdate,
	applyCollaborationSnapshot,
	applyCollaborationUpdate,
	clearCollaborationSession,
	getCollaborationSyncState,
} from "./services/collaborationService"
import {
	buildCallPresencePayload,
	clearPendingDisconnectUntil,
	deleteActiveCallState,
	getActiveCallState,
	setActiveCallState,
	setPendingDisconnectUntil,
	type ActiveCallState,
} from "./services/callState"
import { closeRedisAdapter, configureSocketIoRedisAdapter } from "./config/redis"

dotenv.config()

process.on("unhandledRejection", (reason) => {
	console.error("Unhandled promise rejection", reason)
})

process.on("uncaughtException", (err) => {
	console.error("Uncaught exception", err)
})

const pendingDisconnectTimers = new Map<string, NodeJS.Timeout>()

const activeUserKey = (roomId: string, userId: string) => `${roomId}:${userId}`

// connect to MongoDB (if configured)
connectDB()

const app = express()

// Render/other hosts run behind a proxy; this makes req.ip and secure headers correct.
app.set("trust proxy", 1)

app.use(express.json())

app.use((req, _res, next) => {
	console.log("SERVER INSTANCE:", process.env.HOSTNAME || process.pid, "PID:", process.pid, req.method, req.originalUrl)
	next()
})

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

app.set("io", io)

void configureSocketIoRedisAdapter(io)

const DISCONNECT_GRACE_MS = parseInt(process.env.DISCONNECT_GRACE_MS || "5000", 10)
const disconnectTimers = new Map<string, NodeJS.Timeout>()

io.on("connection", (socket) => {

	// Yjs in-memory docs keyed by `${roomId}:${fileId}`
	// Stored on module-level to survive across socket reconnects in this Node process.
	// We keep a simple TTL-based cleanup below.
	const docs: Map<string, { doc: Y.Doc; awareness: any; lastSeen: number }> = (io as any)._yjs_docs ||= new Map()
	const DOC_TTL_MS = 1000 * 60 * 60 // 1 hour

	const getDocKey = (roomId: string, fileId: string) => `${roomId}:${fileId}`

	const getOrCreateDoc = (roomId: string, fileId: string) => {
		const key = getDocKey(roomId, fileId)
		let entry = docs.get(key)
		if (!entry) {
			const doc = new Y.Doc()
			// awareness is a lightweight object used to share cursors/presence
			const awareness = new (require("y-protocols/awareness").Awareness)(doc)
			entry = { doc, awareness, lastSeen: Date.now() }
			docs.set(key, entry)
		} else {
			entry.lastSeen = Date.now()
		}
		return entry
	}

	// Periodic cleanup of old docs
	if (!(io as any)._yjs_cleanup_interval) {
		(io as any)._yjs_cleanup_interval = setInterval(() => {
			const now = Date.now()
			for (const [k, v] of docs.entries()) {
				if (now - v.lastSeen > DOC_TTL_MS) {
					try {
						v.doc.destroy()
					} catch {}
					docs.delete(k)
				}
			}
		}, 1000 * 60)
	}



		const handleJoinRequest = async (payload: { roomId?: string; username?: string; token?: string }) => {
			try {
				if ((socket as any)._joined) return
				;(socket as any)._joined = true
				if (typeof payload?.roomId !== "string") {
					io.to(socket.id).emit("error", {
						message: "invalid_room_id",
						details: "Room ID must be a string",
					})
					return
				}

				let roomId = payload.roomId.trim()
				if (!/^[a-zA-Z0-9_-]{5,64}$/.test(roomId)) {
					io.to(socket.id).emit("error", {
						message: "invalid_room_id",
						details: "Room ID must be 5-64 characters and only use letters, numbers, underscores, or hyphens",
					})
					return
				}

				let dbUserId: string | null = null
				let resolvedUsername: string | null = null

				if (typeof payload.token === "string" && payload.token.length > 0) {
					try {
						const claims = verifyRoomToken(payload.token)
						if (claims.roomId === roomId) {
							dbUserId = claims.sub
							resolvedUsername = claims.username
						}
					} catch {
						// Ignore invalid tokens and fall back to the username-based join path.
					}
				}

				let dbUser = null as null | { _id: { toString(): string }; username: string }
				if (dbUserId) {
					dbUser = await DbUser.findById(dbUserId).lean()
					if (!dbUser) {
						dbUserId = null
						resolvedUsername = null
					}
				}

				if (!dbUserId) {
					if (typeof payload.username !== "string" || payload.username.trim().length < 3) {
						io.to(socket.id).emit("error", { message: "invalid_username" })
						return
					}

					const cleanUsername = payload.username.trim().replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 20)
					if (cleanUsername.length < 3) {
						io.to(socket.id).emit("error", {
							message: "invalid_username",
							details: "Username must be 3-20 alphanumeric characters",
						})
						return
					}

					const existing = await RoomMember.find({ roomId }).populate("userId").lean()
					const exists = existing.some((member) => {
						const user = member.userId as unknown as { username?: string }
						return (user.username || "").toLowerCase() === cleanUsername.toLowerCase()
					})
					if (exists) {
						io.to(socket.id).emit(SocketEvent.USERNAME_EXISTS)
						return
					}

					dbUser = (await DbUser.create({ username: cleanUsername })) as unknown as {
						_id: { toString(): string }
						username: string
					}
					dbUserId = dbUser._id.toString()
					resolvedUsername = cleanUsername
				} else {
					if (!dbUser) {
						io.to(socket.id).emit("error", { message: "join_failed" })
						return
					}
					resolvedUsername = resolvedUsername || dbUser.username
				}

				if (!dbUserId || !resolvedUsername) {
					io.to(socket.id).emit("error", { message: "join_failed" })
					return
				}

				const existingSocketId = await userModel.getSocketIdByUserId(roomId, dbUserId)
				let isReconnect = false
				
				if (existingSocketId && existingSocketId !== socket.id) {
					isReconnect = true
					console.log("RECONNECT", dbUserId)
					io.to(existingSocketId).disconnectSockets()
					await userModel.removeUserBySocketId(existingSocketId)
				}

				if (existingSocketId === socket.id) {
					return
				}
				
				const existingTimer = disconnectTimers.get(dbUserId)
				if (existingTimer) {
					clearTimeout(existingTimer)
					disconnectTimers.delete(dbUserId)
					console.log("RECONNECT - cancelled disconnect for", dbUserId)
				}
				

				await Room.updateOne({ roomId }, { $setOnInsert: { roomId } }, { upsert: true })

				let member = await RoomMember.findOne({ roomId, userId: dbUserId })
				if (!member) {
					const ownerExists = await RoomMember.exists({ roomId, role: RoomRole.OWNER })
					const desiredRole = ownerExists ? RoomRole.USER : RoomRole.OWNER

					try {
						member = await RoomMember.create({ roomId, userId: dbUserId, role: desiredRole })
					} catch (err: any) {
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

				const usersInRoom = await userModel.getUsersInRoom(roomId)
				const usersById = new Map(usersInRoom.map((u) => [u.userId, u]))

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

				await userModel.addUser(user)
				
				socket.join(roomId)
				console.log("JOIN", process.pid, socket.id, dbUserId)

				if (!isReconnect) {
					socket.broadcast.to(roomId).emit(SocketEvent.USER_JOINED, { user })
					logAction({
						roomId,
						actorId: dbUserId,
						actorRole: role,
						action: AuditAction.USER_JOINED_ROOM,
						targetType: "USER",
						targetId: dbUserId,
						metadata: { username: resolvedUsername },
					})
				}

				const users = (await userModel.getUsersInRoom(roomId)).map((u) => {
					const roomMember = usersById.get(u.userId)
					return roomMember ? { ...u, role: roomMember.role } : u
				})
				const token = signRoomToken({ sub: dbUserId, roomId, username: resolvedUsername, role })

				try {
					const messages = await Chat.find({ roomId, deleted: false }).sort({ createdAt: 1 }).lean()
					io.to(socket.id).emit(SocketEvent.JOIN_ACCEPTED, {
						user,
						users,
						messages,
						token,
					})
				} catch (err) {
					console.warn("failed to load messages for join", err)
					io.to(socket.id).emit(SocketEvent.JOIN_ACCEPTED, {
						user,
						users,
						messages: [],
						token,
					})
				}

				try {
					const roomState = await buildRoomState(roomId)
					io.to(roomId).emit(SocketEvent.ROOM_UPDATED, roomState)
				} catch (err) {
					console.warn("failed to build room state after join", err)
				}

				try {
					await emitCallPresenceToSocket(socket.id, roomId)
				} catch (err) {
					console.warn("failed to emit call presence after join", err)
				}
			} catch (err) {
				console.error("join-request failed", err)
				io.to(socket.id).emit("error", { message: "join_failed" })
			}
		}

		socket.on(SocketEvent.JOIN_REQUEST, (payload) => {
			void handleJoinRequest(payload).catch((err) => {
				console.error("join-request handler failed", err)
				io.to(socket.id).emit("error", { message: "join_failed" })
			})
		})

		// ==========================
		// WebRTC audio call signaling
		// - Server is signaling only (mesh on clients)
		// ==========================
		const CALL_RECONNECT_GRACE_MS = 15000

		const isSameRoom = async (targetSocketId: string, roomId: string): Promise<boolean> => {
			const target = await userModel.getUserBySocketId(targetSocketId)
			return !!target && target.roomId === roomId
		}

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

		const clearLocalPendingDisconnectTimer = (roomId: string, userId: string) => {
			const timerKey = `${roomId}:${userId}`
			const existing = pendingDisconnectTimers.get(timerKey)
			if (existing) {
				clearTimeout(existing)
				pendingDisconnectTimers.delete(timerKey)
			}
		}

		const clearPendingDisconnect = async (roomId: string, userId: string) => {
			clearLocalPendingDisconnectTimer(roomId, userId)
			await clearPendingDisconnectUntil(roomId, userId)
		}

		const emitCallPresenceToSocket = async (targetSocketId: string, roomId: string, state?: ActiveCallState) => {
			const currentState = state ?? (await getActiveCallState(roomId))
			if (!currentState) return
			io.to(targetSocketId).emit("call:presence", buildCallPresencePayload(currentState))
		}

		const broadcastCallPresence = async (roomId: string, state?: ActiveCallState) => {
			const currentState = state ?? (await getActiveCallState(roomId))
			if (!currentState) return
			io.to(roomId).emit("call:presence", buildCallPresencePayload(currentState))
		}

		const isInSameActiveCall = async (fromSocketId: string, toSocketId: string, roomId: string): Promise<boolean> => {
			const state = await getActiveCallState(roomId)
			if (!state) return false
			const fromUser = await userModel.getUserBySocketId(fromSocketId)
			const toUser = await userModel.getUserBySocketId(toSocketId)
			if (!fromUser || !toUser) return false
			if (fromUser.roomId !== roomId || toUser.roomId !== roomId) return false
			return state.participantsByUserId.get(fromUser.userId) === fromSocketId && state.participantsByUserId.get(toUser.userId) === toSocketId
		}

		const getPeerSocketIds = (state: ActiveCallState, excludeSocketId: string): string[] => {
			return Array.from(state.participantsByUserId.values()).filter((socketId) => socketId && socketId !== excludeSocketId)
		}

		const ensureCallStateForUser = async (roomId: string, user: User, socketId: string) => {
			let state = await getActiveCallState(roomId)
			if (!state) {
				state = {
					ownerSocketId: socketId,
					ownerUserId: user.userId,
					startedAt: Date.now(),
					participantsByUserId: new Map([[user.userId, socketId]]),
					selfMutedByUserId: new Map([[user.userId, false]]),
					pendingDisconnectUntilByUserId: new Map(),
				}
				await setActiveCallState(roomId, state)
				return state
			}

			state.participantsByUserId.set(user.userId, socketId)
			if (!state.selfMutedByUserId.has(user.userId)) {
				state.selfMutedByUserId.set(user.userId, false)
			}
			if (state.ownerUserId === user.userId) {
				state.ownerSocketId = socketId
			}
			await setActiveCallState(roomId, state)
			return state
		}

		const schedulePendingDisconnect = async (
			roomId: string,
			user: { userId: string; username: string; role?: string },
			socketId: string,
			graceMs: number,
		) => {
			const expiresAt = Date.now() + graceMs
			clearLocalPendingDisconnectTimer(roomId, user.userId)
			await setPendingDisconnectUntil(roomId, user.userId, expiresAt)
			const timerKey = `${roomId}:${user.userId}`
			const timer = setTimeout(() => {
				void (async () => {
					const state = await getActiveCallState(roomId)
					if (!state) return
					const trackedExpiresAt = state.pendingDisconnectUntilByUserId.get(user.userId)
					if (trackedExpiresAt !== expiresAt) return
					const mappedSocket = state.participantsByUserId.get(user.userId)
					if (mappedSocket && mappedSocket !== socketId) return

					state.pendingDisconnectUntilByUserId.delete(user.userId)
					const wasParticipant = state.participantsByUserId.has(user.userId)
					state.participantsByUserId.delete(user.userId)
					state.selfMutedByUserId.delete(user.userId)

					if (wasParticipant) {
						logAction({
							roomId,
							actorId: user.userId,
							actorRole: (user.role as RoomRole) ?? RoomRole.USER,
							action: AuditAction.CALL_LEFT,
							targetType: "ROOM",
							targetId: roomId,
							targetName: "Voice Call",
							metadata: { leftAt: new Date(), leftBy: user.username, reason: "disconnect_timeout" },
						})
					}

					if (state.participantsByUserId.size === 0) {
						logAction({
							roomId,
							actorId: user.userId,
							actorRole: (user.role as RoomRole) ?? RoomRole.USER,
							action: AuditAction.CALL_ENDED,
							targetType: "ROOM",
							targetId: roomId,
							targetName: "Voice Call",
							metadata: { endedAt: new Date(), endedBy: user.username, reason: "disconnect_timeout_last_participant" },
						})
						await deleteActiveCallState(roomId)
						io.to(roomId).emit("call:ended", { by: socketId })
						return
					}

					if (state.ownerUserId === user.userId) {
						await transferCallHostToRoomOwner(roomId, state)
					}

					await setActiveCallState(roomId, state)
					io.to(roomId).emit("call:peer-left", { peerId: socketId })
					await broadcastCallPresence(roomId, state)
				})()
			}, graceMs)
			pendingDisconnectTimers.set(timerKey, timer)
		}

		socket.on("call:start", ({ roomId }: { roomId: string }) => {
			void (async () => {
				const user = await userModel.getUserBySocketId(socket.id)
				if (!user) return
				if (!roomId || user.roomId !== roomId) return

				const role = (await getUserRoomRole(roomId, user.userId)) ?? (user.role as RoomRole) ?? RoomRole.USER
				if (role !== RoomRole.OWNER && role !== RoomRole.ADMIN) return

				const state = await ensureCallStateForUser(roomId, user, socket.id)
				await clearPendingDisconnect(roomId, user.userId)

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
					ownerSocketId: state.ownerSocketId,
					startedAt: state.startedAt,
				})
				await broadcastCallPresence(roomId, state)
			})()
		})

		socket.on("call:join", ({ roomId }: { roomId: string }, cb?: (resp: string[] | { error: string }) => void) => {
			void (async () => {
				const user = await userModel.getUserBySocketId(socket.id)
				if (!user) return
				if (!roomId || user.roomId !== roomId) return

				const state = await getActiveCallState(roomId)
				if (!state) {
					if (typeof cb === "function") cb({ error: "no_active_call" })
					return
				}

				const wasParticipant = state.participantsByUserId.has(user.userId)
				await clearPendingDisconnect(roomId, user.userId)
				state.participantsByUserId.set(user.userId, socket.id)
				if (!state.selfMutedByUserId.has(user.userId)) {
					state.selfMutedByUserId.set(user.userId, false)
				}
				if (state.ownerUserId === user.userId) {
					state.ownerSocketId = socket.id
				}
				await setActiveCallState(roomId, state)

				const existingUsers = getPeerSocketIds(state, socket.id)
				if (typeof cb === "function") cb(existingUsers)

				if (wasParticipant) {
					io.to(socket.id).emit("call:restore", {
						ownerSocketId: state.ownerSocketId,
						startedAt: state.startedAt,
						existingUsers,
						isMuted: !!state.selfMutedByUserId.get(user.userId),
					})
				} else {
					socket.broadcast.to(roomId).emit("call:joined-notify", {
						roomId,
						userId: user.userId,
						username: user.username,
					})
				}

				await broadcastCallPresence(roomId, state)
			})()
		})
			socket.on("call:leave", ({ roomId }: { roomId: string }) => {
				void (async () => {
					const user = await userModel.getUserBySocketId(socket.id)
					if (!user) return
					if (!roomId || user.roomId !== roomId) return

					const state = await getActiveCallState(roomId)
					if (!state) {
						socket.broadcast.to(roomId).emit("call:peer-left", { peerId: socket.id })
						return
					}

					await clearPendingDisconnect(roomId, user.userId)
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
							metadata: { leftAt: new Date(), leftBy: user.username, reason: "left" },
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
							metadata: { endedAt: new Date(), endedBy: user.username, reason: "last_participant_left" },
						})
						await deleteActiveCallState(roomId)
						io.to(roomId).emit("call:ended", { by: socket.id })
						return
					}

					if (state.ownerUserId === user.userId) {
						await transferCallHostToRoomOwner(roomId, state)
					}

					await setActiveCallState(roomId, state)
					socket.broadcast.to(roomId).emit("call:peer-left", { peerId: socket.id })
					await broadcastCallPresence(roomId, state)
				})()
			})

			socket.on("call:end", ({ roomId }: { roomId: string }) => {
				void (async () => {
					const user = await userModel.getUserBySocketId(socket.id)
					if (!user) return
					if (!roomId || user.roomId !== roomId) return
					const role = (await getUserRoomRole(roomId, user.userId)) ?? (user.role as RoomRole) ?? RoomRole.USER
					if (role !== RoomRole.OWNER && role !== RoomRole.ADMIN) return

					await deleteActiveCallState(roomId)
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
						reason: role === RoomRole.OWNER ? "owner_ended" : "admin_ended",
					})
				})()
			})

			socket.on("disconnecting", () => {
				void (async () => {
					const user = await userModel.getUserBySocketId(socket.id)
					if (!user) return
					const roomId = user.roomId
					const state = await getActiveCallState(roomId)
					if (state && state.participantsByUserId.has(user.userId)) {
						await schedulePendingDisconnect(roomId, user, socket.id, CALL_RECONNECT_GRACE_MS)
					} else {
						socket.broadcast.to(roomId).emit("call:peer-left", { peerId: socket.id })
					}

					socket.broadcast.to(roomId).emit(SocketEvent.USER_OFFLINE, { socketId: socket.id })
					
					const existingTimer = disconnectTimers.get(user.userId)
					if (existingTimer) {
						clearTimeout(existingTimer)
						disconnectTimers.delete(user.userId)
					}

					const timer = setTimeout(() => {
						void (async () => {
							const currentSocketId = await userModel.getSocketIdByUserId(roomId, user.userId)
							if (currentSocketId && currentSocketId !== socket.id) {
								return // User reconnected, do nothing
							}

							disconnectTimers.delete(user.userId)
							socket.broadcast.to(roomId).emit(SocketEvent.USER_DISCONNECTED, { user })
							await userModel.removeUserBySocketId(socket.id)

							// Keep room state and audit logs in sync for all clients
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
					}, DISCONNECT_GRACE_MS)

					disconnectTimers.set(user.userId, timer)
				})()
			})


		// Broadcast a participant's microphone mute state to everyone in the room.
		socket.on("call:mute", async ({ roomId, isMuted }: { roomId: string; isMuted: boolean }) => {
			const user = await userModel.getUserBySocketId(socket.id)
			if (!user) return
			if (!roomId || user.roomId !== roomId) return

			void (async () => {
			const state = await getActiveCallState(roomId)
			if (!state) return
			if (!state.participantsByUserId.has(user.userId)) return

			await clearPendingDisconnect(roomId, user.userId)
			state.selfMutedByUserId.set(user.userId, !!isMuted)
			await setActiveCallState(roomId, state)
			await broadcastCallPresence(roomId, state)
			})()
		})

		// Owner/Admin can force-mute a specific participant.
		socket.on(
			"call:mute-user",
			({ roomId, targetUserId, isMuted }: { roomId: string; targetUserId: string; isMuted: boolean }) => {
				void (async () => {
					const actor = await userModel.getUserBySocketId(socket.id)
					if (!actor) return
					if (!roomId || actor.roomId !== roomId) return
					if (!targetUserId) return

					const state = await getActiveCallState(roomId)
					if (!state) return
					if (!state.participantsByUserId.has(targetUserId)) return

					const actorRole = (await getUserRoomRole(roomId, actor.userId)) ?? (actor.role as RoomRole) ?? RoomRole.USER
					if (actorRole !== RoomRole.OWNER && actorRole !== RoomRole.ADMIN) return

					const targetRole = (await getUserRoomRole(roomId, targetUserId)) ?? RoomRole.USER
					// Admins can only mute regular users; owners can mute anyone.
					if (actorRole === RoomRole.ADMIN && targetRole !== RoomRole.USER) return
					// Nobody can mute the room owner via this action.
					if (targetRole === RoomRole.OWNER) return

					await clearPendingDisconnect(roomId, targetUserId)
					state.selfMutedByUserId.set(targetUserId, !!isMuted)
					const targetSocketId = state.participantsByUserId.get(targetUserId)
					if (targetSocketId) {
						io.to(targetSocketId).emit("call:force-mute", { roomId, isMuted: !!isMuted })
					}
					await setActiveCallState(roomId, state)
					await broadcastCallPresence(roomId, state)
				})()
			})

			socket.on(SocketEvent.YJS_FILE_SYNC_REQUEST, ({ fileId, initialContent }: { fileId: string; initialContent?: string }) => {
				void (async () => {
					const user = await userModel.getUserBySocketId(socket.id)
					if (!user) return
					const roomId = user.roomId
					if (!roomId || !fileId) return

					console.debug('[yjs][server] YJS_FILE_SYNC_REQUEST from', socket.id, 'room:', roomId, 'file:', fileId)

					const syncState = getCollaborationSyncState({
						roomId,
						fileId,
						initialContent,
					})

					io.to(socket.id).emit(SocketEvent.YJS_FILE_SYNC, {
						fileId,
						update: syncState.update,
						awareness: syncState.awareness,
						content: syncState.content,
					})
				})()
			})

			socket.on(SocketEvent.YJS_FILE_UPDATE, ({ fileId, update, initialContent }: { fileId: string; update: Uint8Array; initialContent?: string }) => {
				void (async () => {
					const user = await userModel.getUserBySocketId(socket.id)
					if (!user) return
					const roomId = user.roomId
					console.debug('[yjs][server] YJS_FILE_UPDATE received from', socket.id, 'room:', roomId, 'file:', fileId, 'bytes:', update?.byteLength)
					const fileMode = await getRoomFileMode(roomId)
					const role = user.role ?? RoomRole.USER
					if (!(await canWriteFilesForUser(roomId, user.userId, role, fileMode))) return

					const nextState = applyCollaborationUpdate({
						roomId,
						fileId,
						update,
						initialContent,
					})

					socket.broadcast.to(roomId).emit(SocketEvent.YJS_FILE_UPDATE, {
						fileId,
						update,
					})
					console.debug('[yjs][server] broadcast YJS_FILE_UPDATE for', roomId, fileId)

					socket.broadcast.to(roomId).emit(SocketEvent.FILE_UPDATED, {
						fileId,
						newContent: nextState.content,
					})
				})()
			})

			socket.on(SocketEvent.YJS_AWARENESS_UPDATE, ({ fileId, update }: { fileId: string; update: Uint8Array }) => {
				void (async () => {
					const user = await userModel.getUserBySocketId(socket.id)
					if (!user) return
					const roomId = user.roomId
					console.debug('[yjs][server] YJS_AWARENESS_UPDATE from', socket.id, 'room:', roomId, 'file:', fileId, 'bytes:', update?.byteLength)
					if (!roomId || !fileId) return

					const awarenessUpdate = applyCollaborationAwarenessUpdate({
						roomId,
						fileId,
						update,
					})

					socket.broadcast.to(roomId).emit(SocketEvent.YJS_AWARENESS_UPDATE, {
						fileId,
						update: awarenessUpdate,
					})
					console.debug('[yjs][server] broadcast YJS_AWARENESS_UPDATE for', roomId, fileId)
				})()
			})

		// Call owner (the starter) and room Owner/Admin can kick a participant from the call.
		socket.on(
			"call:kick-user",
			({ roomId, targetUserId }: { roomId: string; targetUserId: string }) => {
				void (async () => {
					const actor = await userModel.getUserBySocketId(socket.id)
					if (!actor) return
					if (!roomId || actor.roomId !== roomId) return
					if (!targetUserId) return
					if (targetUserId === actor.userId) return

					const state = await getActiveCallState(roomId)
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

					const targetUser = (await userModel.getUsersInRoom(roomId)).find((u) => u.userId === targetUserId)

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

					await clearPendingDisconnect(roomId, targetUserId)
					const targetSocketId = state.participantsByUserId.get(targetUserId)
					state.participantsByUserId.delete(targetUserId)
					state.selfMutedByUserId.delete(targetUserId)

					if (targetSocketId) {
						io.to(targetSocketId).emit("call:kicked", { roomId, by: socket.id })
						io.to(roomId).emit("call:peer-left", { peerId: targetSocketId })
					}

					if (state.participantsByUserId.size === 0) {
						await deleteActiveCallState(roomId)
						io.to(roomId).emit("call:ended", { by: socket.id })
						return
					}

					// If the call host was kicked, transfer host to the room OWNER.
					if (targetUserId === state.ownerUserId) {
						await transferCallHostToRoomOwner(roomId, state)
					}

					await setActiveCallState(roomId, state)
					await broadcastCallPresence(roomId, state)
				})()
			},
		)

		// Owner/Admin can force-mute participants.
		socket.on(
			"call:mute-all",
			({ roomId, isMuted }: { roomId: string; isMuted: boolean }) => {
				void (async () => {
					const actor = await userModel.getUserBySocketId(socket.id)
					if (!actor) return
					if (!roomId || actor.roomId !== roomId) return

					const state = await getActiveCallState(roomId)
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
						await clearPendingDisconnect(roomId, userId)
						state.selfMutedByUserId.set(userId, !!isMuted)
						const targetSocketId = state.participantsByUserId.get(userId)
						if (targetSocketId) {
							io.to(targetSocketId).emit("call:force-mute", { roomId, isMuted: !!isMuted })
						}
					}
					await setActiveCallState(roomId, state)
					await broadcastCallPresence(roomId, state)
				})()
			},
		)

		socket.on("call:offer", ({ to, offer }: { to: string; offer: RTCSessionDescriptionInit }) => {
				void (async () => {
					const user = await userModel.getUserBySocketId(socket.id)
					if (!user) return
					const roomId = user.roomId
					if (!to || !offer) return
					if (!(await isSameRoom(to, roomId))) return
					if (!(await isInSameActiveCall(socket.id, to, roomId))) return
					io.to(to).emit("call:offer", { from: socket.id, offer })
				})()
		})

		socket.on("call:answer", ({ to, answer }: { to: string; answer: RTCSessionDescriptionInit }) => {
				void (async () => {
					const user = await userModel.getUserBySocketId(socket.id)
					if (!user) return
					const roomId = user.roomId
					if (!to || !answer) return
					if (!(await isSameRoom(to, roomId))) return
					if (!(await isInSameActiveCall(socket.id, to, roomId))) return
					io.to(to).emit("call:answer", { from: socket.id, answer })
				})()
		})

		socket.on("call:ice", ({ to, candidate }: { to: string; candidate: RTCIceCandidateInit }) => {
				void (async () => {
					const user = await userModel.getUserBySocketId(socket.id)
					if (!user) return
					const roomId = user.roomId
					if (!to || !candidate) return
					if (!(await isSameRoom(to, roomId))) return
					if (!(await isInSameActiveCall(socket.id, to, roomId))) return
					io.to(to).emit("call:ice", { from: socket.id, candidate })
				})()
		})

		socket.on("call:leave", ({ roomId }: { roomId: string }) => {
			void (async () => {
				const user = await userModel.getUserBySocketId(socket.id)
				if (!user) return
				if (!roomId || user.roomId !== roomId) return
					const state = await getActiveCallState(roomId)
				if (state) {
						await clearPendingDisconnect(roomId, user.userId)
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
							await deleteActiveCallState(roomId)
						io.to(roomId).emit("call:ended", { by: socket.id })
						return
					}
					if (state.ownerUserId === user.userId) {
						await transferCallHostToRoomOwner(roomId, state)
					}
						await setActiveCallState(roomId, state)
				}
				socket.broadcast.to(roomId).emit("call:peer-left", { peerId: socket.id })
					await broadcastCallPresence(roomId, state ?? undefined)
			})()
		})

		// Owner can end the call for everyone in the room
		socket.on("call:end", ({ roomId }: { roomId: string }) => {
			void (async () => {
				const user = await userModel.getUserBySocketId(socket.id)
				if (!user) return
				if (!roomId || user.roomId !== roomId) return
				const role = (await getUserRoomRole(roomId, user.userId)) ?? (user.role as RoomRole) ?? RoomRole.USER
				if (role !== RoomRole.OWNER && role !== RoomRole.ADMIN) return

				await deleteActiveCallState(roomId)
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
					reason: role === RoomRole.OWNER ? "owner_ended" : "admin_ended",
				})
			})()
		})

		socket.on("disconnect", async () => {
				const user = await userModel.getUserBySocketId(socket.id)
				if (!user) return
				const roomId = user.roomId
				const state = await getActiveCallState(roomId)
				if (state && state.participantsByUserId.has(user.userId)) {
					await schedulePendingDisconnect(roomId, user, socket.id, CALL_RECONNECT_GRACE_MS)
				} else {
					socket.broadcast.to(roomId).emit("call:peer-left", { peerId: socket.id })
				}

				socket.broadcast.to(roomId).emit(SocketEvent.USER_DISCONNECTED, { user })
				
				await userModel.removeUserBySocketId(socket.id)
				socket.leave(roomId)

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
				const user = await userModel.getUserBySocketId(socket.id)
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
			const user = await userModel.getUserBySocketId(socket.id)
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
			const user = await userModel.getUserBySocketId(socket.id)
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
			const user = await userModel.getUserBySocketId(socket.id)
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
			const user = await userModel.getUserBySocketId(socket.id)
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
			const user = await userModel.getUserBySocketId(socket.id)
			if (!user) return
			const roomId = user.roomId
			const fileMode = await getRoomFileMode(roomId)
			const role = user.role ?? RoomRole.USER
			if (!(await canWriteFilesForUser(roomId, user.userId, role, fileMode))) return
			const nextState = applyCollaborationSnapshot({
				roomId,
				fileId,
				content: typeof newContent === "string" ? newContent : "",
			})
			socket.broadcast.to(roomId).emit(SocketEvent.YJS_FILE_UPDATE, {
				fileId,
				update: nextState.update,
			})
			socket.broadcast.to(roomId).emit(SocketEvent.FILE_UPDATED, {
				fileId,
				newContent: nextState.content,
			})

			// Optional: We might not want to log every single keystroke/update if it's too frequent.
			// Reduced spam by removing log here.
		})()
	})



	socket.on(SocketEvent.FILE_RENAMED, ({ fileId, oldName, newName }) => {
		; (async () => {
			const user = await userModel.getUserBySocketId(socket.id)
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
			const user = await userModel.getUserBySocketId(socket.id)
			if (!user) return
			const roomId = user.roomId
			const role = user.role ?? RoomRole.USER
			if (!(await canManageFilesForUser(roomId, user.userId, role))) return
			clearCollaborationSession(roomId, fileId)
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
	socket.on(SocketEvent.USER_OFFLINE, async ({ socketId }) => {
		await userModel.updateUser(socketId, { status: USER_CONNECTION_STATUS.OFFLINE })
		const roomId = await userModel.getRoomId(socketId)
		if (!roomId) return
		socket.broadcast.to(roomId).emit(SocketEvent.USER_OFFLINE, { socketId })
	})

	socket.on(SocketEvent.USER_ONLINE, async ({ socketId }) => {
		await userModel.updateUser(socketId, { status: USER_CONNECTION_STATUS.ONLINE })
		const roomId = await userModel.getRoomId(socketId)
		if (!roomId) return
		socket.broadcast.to(roomId).emit(SocketEvent.USER_ONLINE, { socketId })
	})

	socket.on("heartbeat", async () => {
		await userModel.extendUserTTL(socket.id)
	})

	// Handle chat actions - persist and broadcast
	socket.on(SocketEvent.SEND_MESSAGE, async ({ message, clientId }) => {
		const user = await userModel.getUserBySocketId(socket.id)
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
		const user = await userModel.getUserBySocketId(socket.id)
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
		const user = await userModel.getUserBySocketId(socket.id)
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
			const existing = await userModel.getUserBySocketId(socket.id)
			if (!existing?.roomId) return
			const roomId = existing.roomId
			const fileMode = await getRoomFileMode(roomId)
			const role = (existing.role ?? RoomRole.USER) as RoomRole
			if (!canWriteFile(role, fileMode)) return

			await userModel.updateUser(socket.id, {
				typing: true,
				cursorPosition,
				selectionStart,
				selectionEnd,
				currentFile: typeof fileId === "string" ? fileId : null,
			})
			const user = await userModel.getUserBySocketId(socket.id)
			if (!user) return
			socket.broadcast.to(roomId).emit(SocketEvent.TYPING_START, { user })
		})()
	})

	socket.on(SocketEvent.TYPING_PAUSE, () => {
		; (async () => {
			const existing = await userModel.getUserBySocketId(socket.id)
			if (!existing?.roomId) return
			const roomId = existing.roomId
			const fileMode = await getRoomFileMode(roomId)
			const role = (existing.role ?? RoomRole.USER) as RoomRole
			if (!canWriteFile(role, fileMode)) return

			await userModel.updateUser(socket.id, { typing: false })
			const user = await userModel.getUserBySocketId(socket.id)
			if (!user) return
			socket.broadcast.to(roomId).emit(SocketEvent.TYPING_PAUSE, { user })
		})()
	})

	// Handle cursor movement without typing
	socket.on(SocketEvent.CURSOR_MOVE, ({ cursorPosition, selectionStart, selectionEnd, fileId }) => {
		; (async () => {
			const existing = await userModel.getUserBySocketId(socket.id)
			if (!existing?.roomId) return
			const roomId = existing.roomId
			const fileMode = await getRoomFileMode(roomId)
			const role = (existing.role ?? RoomRole.USER) as RoomRole
			if (!canWriteFile(role, fileMode)) return

			await userModel.updateUser(socket.id, {
				cursorPosition,
				selectionStart,
				selectionEnd,
				currentFile: typeof fileId === "string" ? fileId : null,
			})
			const user = await userModel.getUserBySocketId(socket.id)
			if (!user) return
			socket.broadcast.to(roomId).emit(SocketEvent.CURSOR_MOVE, { user })
		})()
	})

	// Track which file a user is currently viewing, even if they don't move the cursor.
	socket.on(SocketEvent.ACTIVE_FILE_CHANGED, ({ fileId }) => {
		; (async () => {
			const existing = await userModel.getUserBySocketId(socket.id)
			if (!existing?.roomId) return
			const roomId = existing.roomId
			const fileMode = await getRoomFileMode(roomId)
			const role = (existing.role ?? RoomRole.USER) as RoomRole
			if (!canWriteFile(role, fileMode)) return

			await userModel.updateUser(socket.id, {
				currentFile: typeof fileId === "string" ? fileId : null,
			})
			const user = await userModel.getUserBySocketId(socket.id)
			if (!user) return
			socket.broadcast.to(roomId).emit(SocketEvent.ACTIVE_FILE_CHANGED, { user })
		})()
	})

	socket.on(SocketEvent.REQUEST_DRAWING, () => {
		; (async () => {
			const existing = await userModel.getUserBySocketId(socket.id)
			if (!existing?.roomId) return
			const roomId = existing.roomId
			// View-only is allowed for all members. Edit permission is enforced on DRAWING_UPDATE.
			socket.broadcast.to(roomId).emit(SocketEvent.REQUEST_DRAWING, { socketId: socket.id })
		})()
	})

	socket.on(SocketEvent.SYNC_DRAWING, ({ drawingData, socketId }) => {
		; (async () => {
			const existing = await userModel.getUserBySocketId(socket.id)
			if (!existing?.roomId) return
			const roomId = existing.roomId

			const receiver = typeof socketId === "string" ? await userModel.getUserBySocketId(socketId) : null
			if (!receiver?.roomId || receiver.roomId !== roomId) return
			// View-only is allowed for all members. We still restrict who can publish updates via DRAWING_UPDATE.
			socket.broadcast.to(socketId).emit(SocketEvent.SYNC_DRAWING, { drawingData })
		})()
	})

	socket.on(SocketEvent.DRAWING_UPDATE, ({ snapshot }) => {
		; (async () => {
			const existing = await userModel.getUserBySocketId(socket.id)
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

const shutdown = async () => {
	await Promise.allSettled([closeRedisAdapter(), new Promise<void>((resolve) => server.close(() => resolve()))])
	process.exit(0)
}

process.on("SIGINT", () => {
	void shutdown()
})

process.on("SIGTERM", () => {
	void shutdown()
})

app.get("/", (req: Request, res: Response) => {
	// Send the index.html file (server status or production client if copied)
	res.sendFile(path.join(__dirname, "..", "public", "index.html"))
})

server.listen(PORT, () => {
	console.log(`Listening on port ${PORT}`)
})
