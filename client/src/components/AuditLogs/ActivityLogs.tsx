import React, { useEffect, useState, useCallback, useRef } from "react"
import { AuditLog, AuditAction } from "../../types/audit"
import { getAuditLogs } from "../../api/roomsApi"
import { useSocket } from "../../context/SocketContext"
import { loadRoomAuth } from "../../utils/roomAuth"
import { toast } from "react-hot-toast"
import { SocketEvent } from "../../types/socket"

interface ActivityLogsProps {
    roomId: string
    onClose: () => void
}

const formatTimeAgo = (dateString: string) => {
    const date = new Date(dateString)
    const now = new Date()
    const diffInSeconds = Math.floor((now.getTime() - date.getTime()) / 1000)

    if (diffInSeconds < 60) return "just now"
    if (diffInSeconds < 3600) return `${Math.floor(diffInSeconds / 60)}m ago`
    if (diffInSeconds < 86400) return `${Math.floor(diffInSeconds / 3600)}h ago`
    return `${Math.floor(diffInSeconds / 86400)}d ago`
}

const ActivityLogs: React.FC<ActivityLogsProps> = ({ roomId, onClose }) => {
    const { socket } = useSocket()
    const [logs, setLogs] = useState<AuditLog[]>([])
    const [loading, setLoading] = useState(true)
    const [page, setPage] = useState(1)
    const [hasMore, setHasMore] = useState(true)
    const LIMIT = 20
    const scrollRef = useRef<HTMLDivElement>(null)

    // Get token from local storage or wherever it is stored
    const auth = loadRoomAuth(roomId)
    const token = auth?.token

    const fetchLogs = useCallback(async (pageNum: number, reset = false) => {
        if (!token) return
        setLoading(true)
        try {
            const data = await getAuditLogs(roomId, pageNum, LIMIT, token)
            setLogs(prev => reset ? data.logs : [...prev, ...data.logs])
            setHasMore(data.logs.length === LIMIT)
        } catch (err: any) {
            console.error(err)
            toast.error("Failed to load activity logs")
        } finally {
            setLoading(false)
        }
    }, [roomId, token])

    useEffect(() => {
        fetchLogs(1, true)
    }, [fetchLogs])

    useEffect(() => {
        const handleNewLog = (log: AuditLog) => {
            if (log.roomId === roomId) {
                setLogs(prev => [log, ...prev])
            }
        }

        socket.on(SocketEvent.AUDIT_LOG_CREATED, handleNewLog)
        return () => {
            socket.off(SocketEvent.AUDIT_LOG_CREATED, handleNewLog)
        }
    }, [roomId, socket])

    const loadMore = () => {
        const nextPage = page + 1
        setPage(nextPage)
        fetchLogs(nextPage)
    }

    const getIcon = (action: string) => {
        switch (action) {
            case AuditAction.ROOM_CREATED: return "🎉"
            case AuditAction.USER_JOINED_ROOM: return "👋"
            case AuditAction.USER_LEFT_ROOM: return "🚪"
            case AuditAction.CALL_STARTED: return "📞"
            case AuditAction.CALL_JOINED: return "🔊"
            case AuditAction.CALL_LEFT: return "🔇"
            case AuditAction.CALL_ENDED: return "📴"
            case AuditAction.CALL_KICKED: return "🦶"
            case AuditAction.DIRECTORY_CREATED: return "📁"
            case AuditAction.FILE_CREATED: return "📄"
            case AuditAction.FILE_DELETED: return "🗑️"
            case AuditAction.DIRECTORY_RENAMED: return "📁"
            case AuditAction.DIRECTORY_DELETED: return "🗑️"
            case AuditAction.ROLE_CHANGED: return "👮‍♂️"
            case AuditAction.ROLE_PROMOTED: return "⬆️"
            case AuditAction.ROLE_DEMOTED: return "⬇️"
            case AuditAction.OWNERSHIP_TRANSFERRED: return "👑"
            case AuditAction.CODE_EXECUTED: return "🚀"
            case AuditAction.USER_REMOVED_FROM_ROOM: return "🚫"
            case AuditAction.CHAT_MODE_CHANGED: return "💬"
            case AuditAction.FILE_MODE_CHANGED: return "📂"
            case AuditAction.DRAWING_MODE_CHANGED: return "🎨"
            case AuditAction.CHAT_PERMISSION_CHANGED: return "💬"
            case AuditAction.FILE_PERMISSION_CHANGED: return "📄"
            case AuditAction.FILE_MANAGE_PERMISSION_CHANGED: return "📂"
            case AuditAction.DRAWING_PERMISSION_CHANGED: return "🎨"
            default: return "📝"
        }
    }

    const formatAction = (log: AuditLog) => {
        const actor = log.actorName || "Unknown"
        const target = log.targetName || log.metadata?.fileName || log.metadata?.directoryName || log.metadata?.username || "something"

        switch (log.action) {
            case AuditAction.ROOM_CREATED: return `${actor} created the room`
            case AuditAction.USER_JOINED_ROOM: return `${actor} joined the room`
            case AuditAction.USER_LEFT_ROOM: return `${actor} left the room`
            case AuditAction.CALL_STARTED: return `${actor} started a voice call`
            case AuditAction.CALL_JOINED: return `${actor} joined the voice call`
            case AuditAction.CALL_LEFT: return `${actor} left the voice call`
            case AuditAction.CALL_ENDED: return `${actor} ended the voice call`
            case AuditAction.CALL_KICKED: {
                const kicked = log.metadata?.targetUserName || log.targetName || "user"
                return `${kicked} is kicked by ${actor}`
            }
            case AuditAction.DIRECTORY_CREATED: {
                // targetName already contains fullPath like "parent/folderName"
                const dirPath = log.targetName || log.metadata?.fullPath || log.metadata?.directoryName || "folder"
                return `${actor} created folder ${dirPath}`
            }
            case AuditAction.FILE_CREATED: {
                // targetName already contains fullPath like "parent/fileName"
                const filePath = log.targetName || log.metadata?.fullPath || target
                return `${actor} created ${filePath}`
            }
            case AuditAction.FILE_UPDATED: return `${actor} updated ${target}`
            case AuditAction.FILE_RENAMED: {
                // targetName already contains "oldPath → newPath" format
                return `${actor} renamed ${target}`
            }
            case AuditAction.FILE_DELETED: {
                // targetName already contains fullPath like "parent/fileName"
                const filePath = log.targetName || log.metadata?.fullPath || target
                return `${actor} deleted ${filePath}`
            }
            case AuditAction.DIRECTORY_RENAMED: {
                // targetName already contains "oldPath → newPath" format
                return `${actor} renamed ${target}`
            }
            case AuditAction.DIRECTORY_DELETED: {
                // targetName already contains fullPath like "parent/dirName"
                const dirPath = log.targetName || log.metadata?.fullPath || log.metadata?.directoryName || "folder"
                return `${actor} deleted folder ${dirPath}`
            }
            case AuditAction.ROLE_CHANGED: return `${actor} updated roles`
            case AuditAction.ROLE_PROMOTED:
                return `${actor} promoted ${log.metadata?.targetUserName || "user"} to ${log.metadata?.newRole}`
            case AuditAction.ROLE_DEMOTED:
                return `${actor} demoted ${log.metadata?.targetUserName || "user"} to ${log.metadata?.newRole}`
            case AuditAction.OWNERSHIP_TRANSFERRED:
                return `${actor} transferred ownership to ${log.metadata?.targetUserName || "user"}`
            case AuditAction.CODE_EXECUTED:
                return `${actor} executed ${log.metadata?.language || "code"} in ${log.metadata?.fileName || "file"}`
            case AuditAction.USER_REMOVED_FROM_ROOM:
                return `${actor} removed ${log.metadata?.targetUserName || "user"} from the room`
            case AuditAction.CHAT_MODE_CHANGED:
                return `${actor} set chat permission to ${log.metadata?.mode}`
            case AuditAction.FILE_MODE_CHANGED:
                return `${actor} set file permission to ${log.metadata?.mode}`
            case AuditAction.DRAWING_MODE_CHANGED:
                return `${actor} set drawing permission to ${log.metadata?.mode}`
            case AuditAction.CHAT_PERMISSION_CHANGED: {
                const value = log.metadata?.value
                const permMsg = value === "ALLOW" ? "allowed" : value === "DENY" ? "denied" : "inherited"
                return `${actor} ${permMsg} chat permission for ${log.metadata?.username || "user"}`
            }
            case AuditAction.FILE_PERMISSION_CHANGED: {
                const value = log.metadata?.value
                const permMsg = value === "ALLOW" ? "allowed" : value === "DENY" ? "denied" : "inherited"
                return `${actor} ${permMsg} file permission for ${log.metadata?.username || "user"}`
            }
            case AuditAction.FILE_MANAGE_PERMISSION_CHANGED: {
                const value = log.metadata?.value
                const permMsg = value === "ALLOW" ? "granted" : value === "DENY" ? "revoked" : "reset"
                return `${actor} ${permMsg} file management permission for ${log.metadata?.username || "user"}`
            }
            case AuditAction.DRAWING_PERMISSION_CHANGED: {
                const value = log.metadata?.value
                const permMsg = value === "ALLOW" ? "allowed" : value === "DENY" ? "denied" : "inherited"
                return `${actor} ${permMsg} drawing permission for ${log.metadata?.username || "user"}`
            }
            default: return `${actor} performed ${log.action}`
        }
    }

    return (
        <div className="flex flex-col h-full bg-gray-900 text-white p-4 overflow-hidden relative">
            <div className="flex justify-between items-center mb-4 shrink-0">
                <h2 className="text-xl font-bold">Activity Logs</h2>
                <button onClick={onClose} className="text-gray-400 hover:text-white text-2xl leading-none">&times;</button>
            </div>

            <div className="space-y-4 overflow-y-auto flex-1 pr-2" ref={scrollRef}>
                {logs.length === 0 && !loading && (
                    <div className="text-center text-gray-500 py-8">No activity yet.</div>
                )}

                {logs.map((log) => (
                    <div key={log._id} className="flex items-start gap-3 p-3 bg-gray-800 rounded-lg hover:bg-gray-750 transition border border-gray-700">
                        <span className="text-2xl select-none">{getIcon(log.action)}</span>
                        <div className="flex-1 min-w-0">
                            <p className="text-sm font-medium text-gray-200">
                                {formatAction(log)}
                            </p>
                            <div className="flex items-center gap-2 mt-1 text-xs text-gray-400">
                                <span className="bg-gray-700 px-1.5 py-0.5 rounded text-gray-300 font-mono text-[10px] uppercase">{log.actorRole}</span>
                                <span>&bull;</span>
                                <time title={new Date(log.createdAt).toLocaleString()}>{formatTimeAgo(log.createdAt)}</time>
                            </div>
                        </div>
                    </div>
                ))}

                {loading && <div className="text-center py-4 text-gray-500 animate-pulse">Loading activity...</div>}

                {!loading && hasMore && logs.length > 0 && (
                    <button
                        onClick={loadMore}
                        className="w-full py-2 bg-gray-800 hover:bg-gray-700 text-sm rounded text-gray-300 transition my-2"
                    >
                        Load More
                    </button>
                )}
            </div>
        </div>
    )
}

export default ActivityLogs
