import { Server } from "socket.io"
import { SocketEvent } from "../types/socket"
import { USER_CONNECTION_STATUS, User } from "../types/user"
import * as userModel from "../models/userModel"

export function initSocket(io: Server) {
    io.on("connection", (socket) => {
        // Handle user actions
        socket.on(SocketEvent.JOIN_REQUEST, ({ roomId, username }) => {
            const isUsernameExist = userModel
                .getUsersInRoom(roomId)
                .filter((u) => u.username === username)

            if (isUsernameExist.length > 0) {
                io.to(socket.id).emit(SocketEvent.USERNAME_EXISTS)
                return
            }

            const user: User = {
                userId: socket.id,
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
            io.to(socket.id).emit(SocketEvent.JOIN_ACCEPTED, { user, users })
        })

        socket.on("disconnecting", () => {
            const user = userModel.getUserBySocketId(socket.id)
            if (!user) return
            const roomId = user.roomId
            socket.broadcast.to(roomId).emit(SocketEvent.USER_DISCONNECTED, { user })
            userModel.removeUserBySocketId(socket.id)
            socket.leave(roomId)
        })

        // File and directory events
        socket.on(SocketEvent.SYNC_FILE_STRUCTURE, ({ fileStructure, openFiles, activeFile, socketId }) => {
            io.to(socketId).emit(SocketEvent.SYNC_FILE_STRUCTURE, { fileStructure, openFiles, activeFile })
        })

        socket.on(SocketEvent.DIRECTORY_CREATED, ({ parentDirId, newDirectory }) => {
            const roomId = userModel.getRoomId(socket.id)
            if (!roomId) return
            socket.broadcast.to(roomId).emit(SocketEvent.DIRECTORY_CREATED, { parentDirId, newDirectory })
        })

        socket.on(SocketEvent.DIRECTORY_UPDATED, ({ dirId, children }) => {
            const roomId = userModel.getRoomId(socket.id)
            if (!roomId) return
            socket.broadcast.to(roomId).emit(SocketEvent.DIRECTORY_UPDATED, { dirId, children })
        })

        socket.on(SocketEvent.DIRECTORY_RENAMED, ({ dirId, newName }) => {
            const roomId = userModel.getRoomId(socket.id)
            if (!roomId) return
            socket.broadcast.to(roomId).emit(SocketEvent.DIRECTORY_RENAMED, { dirId, newName })
        })

        socket.on(SocketEvent.DIRECTORY_DELETED, ({ dirId }) => {
            const roomId = userModel.getRoomId(socket.id)
            if (!roomId) return
            socket.broadcast.to(roomId).emit(SocketEvent.DIRECTORY_DELETED, { dirId })
        })

        socket.on(SocketEvent.FILE_CREATED, ({ parentDirId, newFile }) => {
            const roomId = userModel.getRoomId(socket.id)
            if (!roomId) return
            socket.broadcast.to(roomId).emit(SocketEvent.FILE_CREATED, { parentDirId, newFile })
        })

        socket.on(SocketEvent.FILE_UPDATED, ({ fileId, newContent }) => {
            const roomId = userModel.getRoomId(socket.id)
            if (!roomId) return
            socket.broadcast.to(roomId).emit(SocketEvent.FILE_UPDATED, { fileId, newContent })
        })

        socket.on(SocketEvent.FILE_RENAMED, ({ fileId, newName }) => {
            const roomId = userModel.getRoomId(socket.id)
            if (!roomId) return
            socket.broadcast.to(roomId).emit(SocketEvent.FILE_RENAMED, { fileId, newName })
        })

        socket.on(SocketEvent.FILE_DELETED, ({ fileId, fileName }) => {
            const roomId = userModel.getRoomId(socket.id)
            if (!roomId) return
            socket.broadcast.to(roomId).emit(SocketEvent.FILE_DELETED, { fileId, fileName })
        })

        // User presence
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

        // Chat
        socket.on(SocketEvent.SEND_MESSAGE, ({ message }) => {
            const roomId = userModel.getRoomId(socket.id)
            if (!roomId) return
            socket.broadcast.to(roomId).emit(SocketEvent.RECEIVE_MESSAGE, { message })
        })

        // Cursor / typing
        socket.on(SocketEvent.TYPING_START, ({ cursorPosition, selectionStart, selectionEnd, fileId }) => {
            userModel.updateUser(socket.id, {
                typing: true,
                cursorPosition,
                selectionStart,
                selectionEnd,
                currentFile: typeof fileId === "string" ? fileId : null,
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

        socket.on(SocketEvent.CURSOR_MOVE, ({ cursorPosition, selectionStart, selectionEnd, fileId }) => {
            userModel.updateUser(socket.id, {
                cursorPosition,
                selectionStart,
                selectionEnd,
                currentFile: typeof fileId === "string" ? fileId : null,
            })
            const user = userModel.getUserBySocketId(socket.id)
            if (!user) return
            const roomId = user.roomId
            socket.broadcast.to(roomId).emit(SocketEvent.CURSOR_MOVE, { user })
        })

        socket.on(SocketEvent.ACTIVE_FILE_CHANGED, ({ fileId }) => {
            userModel.updateUser(socket.id, { currentFile: typeof fileId === "string" ? fileId : null })
            const user = userModel.getUserBySocketId(socket.id)
            if (!user) return
            const roomId = user.roomId
            socket.broadcast.to(roomId).emit(SocketEvent.ACTIVE_FILE_CHANGED, { user })
        })

        // Drawing sync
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
}

export default initSocket
