import { RoomRole } from "../api/roomsApi"

export enum AuditAction {
    ROOM_CREATED = "ROOM_CREATED",
    USER_JOINED_ROOM = "USER_JOINED_ROOM",
    USER_LEFT_ROOM = "USER_LEFT_ROOM",
    USER_REMOVED_FROM_ROOM = "USER_REMOVED_FROM_ROOM",
    DIRECTORY_CREATED = "DIRECTORY_CREATED",
    FILE_CREATED = "FILE_CREATED",
    FILE_UPDATED = "FILE_UPDATED",
    FILE_RENAMED = "FILE_RENAMED",
    FILE_DELETED = "FILE_DELETED",
    DIRECTORY_RENAMED = "DIRECTORY_RENAMED",
    DIRECTORY_DELETED = "DIRECTORY_DELETED",
    CODE_EXECUTED = "CODE_EXECUTED",
    ROLE_PROMOTED = "ROLE_PROMOTED",
    ROLE_DEMOTED = "ROLE_DEMOTED",
    OWNERSHIP_TRANSFERRED = "OWNERSHIP_TRANSFERRED",
    CHAT_MODE_CHANGED = "CHAT_MODE_CHANGED",
    FILE_MODE_CHANGED = "FILE_MODE_CHANGED",
    DRAWING_MODE_CHANGED = "DRAWING_MODE_CHANGED",
    CHAT_PERMISSION_CHANGED = "CHAT_PERMISSION_CHANGED",
    FILE_PERMISSION_CHANGED = "FILE_PERMISSION_CHANGED",
    FILE_MANAGE_PERMISSION_CHANGED = "FILE_MANAGE_PERMISSION_CHANGED",
    DRAWING_PERMISSION_CHANGED = "DRAWING_PERMISSION_CHANGED",
    ROLE_CHANGED = "ROLE_CHANGED",
    CALL_STARTED = "CALL_STARTED",
    CALL_JOINED = "CALL_JOINED",
    CALL_LEFT = "CALL_LEFT",
    CALL_ENDED = "CALL_ENDED",
    CALL_KICKED = "CALL_KICKED"
}


export interface AuditLog {
    _id: string
    roomId: string
    actorId: {
        _id: string
        username: string
    } // Populated
    actorName: string // Flattened helper
    actorRole: RoomRole
    action: string
    targetType: "ROOM" | "FILE" | "DIRECTORY" | "USER" | "EXECUTION "
    targetId?: string
    targetName?: string // Populated helper
    metadata?: Record<string, any>
    createdAt: string
}

export interface AuditLogResponse {
    logs: AuditLog[]
    total: number
    limit: number
    skip: number
}
