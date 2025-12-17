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

dotenv.config()

// connect to MongoDB (if configured)
connectDB()

const app = express()

app.use(express.json())

app.use(cors())

app.use(express.static(path.join(__dirname, "public"))) // Serve static files

// Register API routes and middleware
app.use(routes)

app.use(notFoundHandler)
app.use(errorHandler)

const server = http.createServer(app)
const io = new Server(server, {
	cors: {
		origin: "*",
	},
	maxHttpBufferSize: 1e8,
	pingTimeout: 60000,
})

// In-memory user store handled by model: ./models/userModel.ts

io.on("connection", (socket) => {
	// Handle user actions
	socket.on(SocketEvent.JOIN_REQUEST, ({ roomId, username }) => {
		// Check is username exist in the room
		const isUsernameExist = userModel.getUsersInRoom(roomId).filter((u) => u.username === username)
		if (isUsernameExist.length > 0) {
			io.to(socket.id).emit(SocketEvent.USERNAME_EXISTS)
			return
		}

		const user: User = {
			username,
			roomId,
			status: USER_CONNECTION_STATUS.ONLINE,
			cursorPosition: 0,
			typing: false,
			socketId: socket.id,
			currentFile: null,
		}
		userModel.addUser(user)
		socket.join(roomId)
		socket.broadcast.to(roomId).emit(SocketEvent.USER_JOINED, { user })
		const users = userModel.getUsersInRoom(roomId)
		// fetch persisted messages for this room (if DB available)
		;(async () => {
			try {
				// only load non-deleted messages for the room
				const messages = await Chat.find({ roomId, deleted: false }).sort({ createdAt: 1 }).lean()
				io.to(socket.id).emit(SocketEvent.JOIN_ACCEPTED, { user, users, messages })
			} catch (err) {
				console.warn("failed to load messages for join", err)
				io.to(socket.id).emit(SocketEvent.JOIN_ACCEPTED, { user, users, messages: [] })
			}
		})()
	})

	socket.on("disconnecting", () => {
		const user = userModel.getUserBySocketId(socket.id)
		if (!user) return
		const roomId = user.roomId
		socket.broadcast.to(roomId).emit(SocketEvent.USER_DISCONNECTED, { user })
		userModel.removeUserBySocketId(socket.id)
		socket.leave(roomId)
	})

	// Handle file actions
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
		({ parentDirId, newDirectory }) => {
			const roomId = userModel.getRoomId(socket.id)
			if (!roomId) return
			socket.broadcast.to(roomId).emit(SocketEvent.DIRECTORY_CREATED, {
				parentDirId,
				newDirectory,
			})
		}
	)

	socket.on(SocketEvent.DIRECTORY_UPDATED, ({ dirId, children }) => {
		const roomId = userModel.getRoomId(socket.id)
		if (!roomId) return
		socket.broadcast.to(roomId).emit(SocketEvent.DIRECTORY_UPDATED, {
			dirId,
			children,
		})
	})

	socket.on(SocketEvent.DIRECTORY_RENAMED, ({ dirId, newName }) => {
		const roomId = userModel.getRoomId(socket.id)
		if (!roomId) return
		socket.broadcast.to(roomId).emit(SocketEvent.DIRECTORY_RENAMED, {
			dirId,
			newName,
		})
	})

	socket.on(SocketEvent.DIRECTORY_DELETED, ({ dirId }) => {
		const roomId = userModel.getRoomId(socket.id)
		if (!roomId) return
		socket.broadcast
			.to(roomId)
			.emit(SocketEvent.DIRECTORY_DELETED, { dirId })
	})

	socket.on(SocketEvent.FILE_CREATED, ({ parentDirId, newFile }) => {
		const roomId = userModel.getRoomId(socket.id)
		if (!roomId) return
		socket.broadcast
			.to(roomId)
			.emit(SocketEvent.FILE_CREATED, { parentDirId, newFile })
	})

	socket.on(SocketEvent.FILE_UPDATED, ({ fileId, newContent }) => {
		const roomId = userModel.getRoomId(socket.id)
		if (!roomId) return
		socket.broadcast.to(roomId).emit(SocketEvent.FILE_UPDATED, {
			fileId,
			newContent,
		})
	})

	socket.on(SocketEvent.FILE_RENAMED, ({ fileId, newName }) => {
		const roomId = userModel.getRoomId(socket.id)
		if (!roomId) return
		socket.broadcast.to(roomId).emit(SocketEvent.FILE_RENAMED, {
			fileId,
			newName,
		})
	})

	socket.on(SocketEvent.FILE_DELETED, ({ fileId }) => {
		const roomId = userModel.getRoomId(socket.id)
		if (!roomId) return
		socket.broadcast.to(roomId).emit(SocketEvent.FILE_DELETED, { fileId })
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
			const saved = await Chat.create({
				roomId,
				senderId: user.username,
				senderName: user.username,
				message: message.message ?? message.text ?? "",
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
			const updated = await Chat.findByIdAndUpdate(
				messageId,
				{ deleted: true },
				{ new: true },
			)
			if (!updated) return
			io.to(roomId).emit(SocketEvent.MESSAGE_DELETED, { messageId })
		} catch (err) {
			console.error("failed to delete message", err)
		}
	})

	// Handle cursor position and selection
	socket.on(SocketEvent.TYPING_START, ({ cursorPosition, selectionStart, selectionEnd }) => {
		userModel.updateUser(socket.id, {
			typing: true,
			cursorPosition,
			selectionStart,
			selectionEnd,
		})
		const user = userModel.getUserBySocketId(socket.id)
		if (!user) return
		const roomId = user.roomId
		socket.broadcast.to(roomId).emit(SocketEvent.TYPING_START, { user })
	})

	socket.on(SocketEvent.TYPING_PAUSE, () => {
		userModel.updateUser(socket.id, { typing: false })
		const user = userModel.getUserBySocketId(socket.id)
		if (!user) return
		const roomId = user.roomId
		socket.broadcast.to(roomId).emit(SocketEvent.TYPING_PAUSE, { user })
	})

	// Handle cursor movement without typing
	socket.on(SocketEvent.CURSOR_MOVE, ({ cursorPosition, selectionStart, selectionEnd }) => {
		userModel.updateUser(socket.id, {
			cursorPosition,
			selectionStart,
			selectionEnd,
		})
		const user = userModel.getUserBySocketId(socket.id)
		if (!user) return
		const roomId = user.roomId
		socket.broadcast.to(roomId).emit(SocketEvent.CURSOR_MOVE, { user })
	})

	socket.on(SocketEvent.REQUEST_DRAWING, () => {
		const roomId = userModel.getRoomId(socket.id)
		if (!roomId) return
		socket.broadcast.to(roomId).emit(SocketEvent.REQUEST_DRAWING, { socketId: socket.id })
	})

	socket.on(SocketEvent.SYNC_DRAWING, ({ drawingData, socketId }) => {
		socket.broadcast.to(socketId).emit(SocketEvent.SYNC_DRAWING, { drawingData })
	})

	socket.on(SocketEvent.DRAWING_UPDATE, ({ snapshot }) => {
		const roomId = userModel.getRoomId(socket.id)
		if (!roomId) return
		socket.broadcast.to(roomId).emit(SocketEvent.DRAWING_UPDATE, { snapshot })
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
