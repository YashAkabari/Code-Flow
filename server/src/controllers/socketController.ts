import { Server } from "socket.io"
import { SocketEvent } from "../types/socket"
import { USER_CONNECTION_STATUS, User } from "../types/user"
import * as userModel from "../models/userModel"

export function initSocket(io: Server) {
    io.on("connection", (socket) => {
        // Handle user actions

        socket.on("disconnect", async () => {
            const user = await userModel.getUserBySocketId(socket.id)
            if (!user) return

            const roomId = user.roomId
            const socketId = socket.id

            console.log("DISCONNECT DETECTED", socketId)

            await userModel.removeUserBySocketId(socketId)

            socket.broadcast.to(roomId).emit(
                SocketEvent.USER_DISCONNECTED,
                { user }
            )
        })

        // File and directory events
        socket.on(SocketEvent.SYNC_FILE_STRUCTURE, ({ fileStructure, openFiles, activeFile, socketId }) => {
            io.to(socketId).emit(SocketEvent.SYNC_FILE_STRUCTURE, { fileStructure, openFiles, activeFile })
        })

        socket.on(SocketEvent.DIRECTORY_CREATED, async ({ parentDirId, newDirectory }) => {
            const roomId = await userModel.getRoomId(socket.id)
            if (!roomId) return
            socket.broadcast.to(roomId).emit(SocketEvent.DIRECTORY_CREATED, { parentDirId, newDirectory })
        })

        socket.on(SocketEvent.DIRECTORY_UPDATED, async ({ dirId, children }) => {
            const roomId = await userModel.getRoomId(socket.id)
            if (!roomId) return
            socket.broadcast.to(roomId).emit(SocketEvent.DIRECTORY_UPDATED, { dirId, children })
        })

        socket.on(SocketEvent.DIRECTORY_RENAMED, async ({ dirId, newName }) => {
            const roomId = await userModel.getRoomId(socket.id)
            if (!roomId) return
            socket.broadcast.to(roomId).emit(SocketEvent.DIRECTORY_RENAMED, { dirId, newName })
        })

        socket.on(SocketEvent.DIRECTORY_DELETED, async ({ dirId }) => {
            const roomId = await userModel.getRoomId(socket.id)
            if (!roomId) return
            socket.broadcast.to(roomId).emit(SocketEvent.DIRECTORY_DELETED, { dirId })
        })

        socket.on(SocketEvent.FILE_CREATED, async ({ parentDirId, newFile }) => {
            const roomId = await userModel.getRoomId(socket.id)
            if (!roomId) return
            socket.broadcast.to(roomId).emit(SocketEvent.FILE_CREATED, { parentDirId, newFile })
        })

        socket.on(SocketEvent.FILE_UPDATED, async ({ fileId, newContent }) => {
            const roomId = await userModel.getRoomId(socket.id)
            if (!roomId) return
            socket.broadcast.to(roomId).emit(SocketEvent.FILE_UPDATED, { fileId, newContent })
        })

        socket.on(SocketEvent.FILE_RENAMED, async ({ fileId, newName }) => {
            const roomId = await userModel.getRoomId(socket.id)
            if (!roomId) return
            socket.broadcast.to(roomId).emit(SocketEvent.FILE_RENAMED, { fileId, newName })
        })

        socket.on(SocketEvent.FILE_DELETED, async ({ fileId, fileName }) => {
            const roomId = await userModel.getRoomId(socket.id)
            if (!roomId) return
            socket.broadcast.to(roomId).emit(SocketEvent.FILE_DELETED, { fileId, fileName })
        })

        // User presence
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

        // Chat
        socket.on(SocketEvent.SEND_MESSAGE, async ({ message }) => {
            const roomId = await userModel.getRoomId(socket.id)
            if (!roomId) return
            socket.broadcast.to(roomId).emit(SocketEvent.RECEIVE_MESSAGE, { message })
        })

        // Cursor / typing
        socket.on(SocketEvent.TYPING_START, async ({ cursorPosition, selectionStart, selectionEnd, fileId }) => {
            await userModel.updateUser(socket.id, {
                typing: true,
                cursorPosition,
                selectionStart,
                selectionEnd,
                currentFile: typeof fileId === "string" ? fileId : null,
            })
            const user = await userModel.getUserBySocketId(socket.id)
            if (!user) return
            const roomId = user.roomId
            socket.broadcast.to(roomId).emit(SocketEvent.TYPING_START, { user })
        })

        socket.on(SocketEvent.TYPING_PAUSE, async () => {
            await userModel.updateUser(socket.id, { typing: false })
            const user = await userModel.getUserBySocketId(socket.id)
            if (!user) return
            const roomId = user.roomId
            socket.broadcast.to(roomId).emit(SocketEvent.TYPING_PAUSE, { user })
        })

        socket.on(SocketEvent.CURSOR_MOVE, async ({ cursorPosition, selectionStart, selectionEnd, fileId }) => {
            await userModel.updateUser(socket.id, {
                cursorPosition,
                selectionStart,
                selectionEnd,
                currentFile: typeof fileId === "string" ? fileId : null,
            })
            const user = await userModel.getUserBySocketId(socket.id)
            if (!user) return
            const roomId = user.roomId
            socket.broadcast.to(roomId).emit(SocketEvent.CURSOR_MOVE, { user })
        })

        socket.on(SocketEvent.ACTIVE_FILE_CHANGED, async ({ fileId }) => {
            await userModel.updateUser(socket.id, { currentFile: typeof fileId === "string" ? fileId : null })
            const user = await userModel.getUserBySocketId(socket.id)
            if (!user) return
            const roomId = user.roomId
            socket.broadcast.to(roomId).emit(SocketEvent.ACTIVE_FILE_CHANGED, { user })
        })

        // Drawing sync
        socket.on(SocketEvent.REQUEST_DRAWING, async () => {
            const roomId = await userModel.getRoomId(socket.id)
            if (!roomId) return
            socket.broadcast.to(roomId).emit(SocketEvent.REQUEST_DRAWING, { socketId: socket.id })
        })

        socket.on(SocketEvent.SYNC_DRAWING, ({ drawingData, socketId }) => {
            socket.broadcast.to(socketId).emit(SocketEvent.SYNC_DRAWING, { drawingData })
        })

        socket.on(SocketEvent.DRAWING_UPDATE, async ({ snapshot }) => {
            const roomId = await userModel.getRoomId(socket.id)
            if (!roomId) return
            socket.broadcast.to(roomId).emit(SocketEvent.DRAWING_UPDATE, { snapshot })
        })
    })
}

export default initSocket
