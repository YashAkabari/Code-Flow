import { Socket } from "socket.io-client"

type SocketId = string

enum SocketEvent {
    JOIN_REQUEST = "join-request",
    JOIN_ACCEPTED = "join-accepted",
    USER_JOINED = "user-joined",
    USER_DISCONNECTED = "user-disconnected",
    ROLE_UPDATED = "role-updated",
    USER_REMOVED = "user-removed",
    ROOM_UPDATED = "ROOM_UPDATED",
    USER_ROLE_CHANGED = "USER_ROLE_CHANGED",
    ROOM_DELETED = "ROOM_DELETED",
    SYNC_FILE_STRUCTURE = "sync-file-structure",
    DIRECTORY_CREATED = "directory-created",
    DIRECTORY_UPDATED = "directory-updated",
    DIRECTORY_RENAMED = "directory-renamed",
    DIRECTORY_DELETED = "directory-deleted",
    FILE_CREATED = "file-created",
    FILE_UPDATED = "file-updated",
    FILE_RENAMED = "file-renamed",
    FILE_DELETED = "file-deleted",
    USER_OFFLINE = "offline",
    USER_ONLINE = "online",
    SEND_MESSAGE = "send-message",
    RECEIVE_MESSAGE = "receive-message",
    EDIT_MESSAGE = "edit-message",
    MESSAGE_EDITED = "message-edited",
    DELETE_MESSAGE = "delete-message",
    MESSAGE_DELETED = "message-deleted",
    TYPING_START = "typing-start",
    TYPING_PAUSE = "typing-pause",
    CURSOR_MOVE = "cursor-move",
    ACTIVE_FILE_CHANGED = "active-file-changed",
    USERNAME_EXISTS = "username-exists",
    REQUEST_DRAWING = "request-drawing",
    SYNC_DRAWING = "sync-drawing",
    DRAWING_UPDATE = "drawing-update",
    AUDIT_LOG_CREATED = "audit-log-created",
}

interface SocketContext {
    socket: Socket | null
    joinRoom: (payload: any) => void
}

export { SocketEvent, SocketContext, SocketId }
