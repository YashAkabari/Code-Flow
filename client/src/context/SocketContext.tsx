import { DrawingData } from "@/types/app"
import {
    SocketContext as SocketContextType,
    SocketEvent,
} from "@/types/socket"
import { RemoteUser, USER_STATUS, User } from "@/types/user"
import {
    ReactNode,
    createContext,
    useCallback,
    useContext,
    useEffect,
    useRef,
    useState,
} from "react"
import { toast } from "react-hot-toast"
import { Socket, io } from "socket.io-client"
import { useAppContext } from "./AppContext"
import { saveRoomAuth, loadRoomAuth } from "@/utils/roomAuth"
import { BACKEND_URL } from "@/config/backend"

const SocketContext = createContext<SocketContextType | null>(null)
let socketSingleton: Socket | null = null

export const useSocket = (): SocketContextType => {
    const context = useContext(SocketContext)
    if (!context || !context.socket) {
        throw new Error("useSocket must be used within a SocketProvider and the socket must be initialized")
    }
    return context
}


const SocketProvider = ({ children }: { children: ReactNode }) => {
    const socketRef = useRef<Socket | null>(null)
    const hasJoinedRef = useRef(false)
    const [socket, setSocket] = useState<Socket | null>(null)

    const {
        setUsers,
        setStatus,
        setCurrentUser,
        currentUser,
        drawingData,
        setDrawingData,
        setRoom,
    } = useAppContext()

    const currentUserRef = useRef(currentUser)
    useEffect(() => {
        currentUserRef.current = currentUser
    }, [currentUser])

    // ✅ SINGLETON SOCKET
    useEffect(() => {
        if (!socketRef.current) {
            socketSingleton ??= io(BACKEND_URL, {
                reconnectionAttempts: 2,
                transports: ["websocket"],
            })
            socketRef.current = socketSingleton
            setSocket(socketSingleton)
        }
    }, [])

    // =========================
    // 🔥 JOIN FIX (FINAL)
    // =========================
    const joinRoom = useCallback((payload: any) => {
        if (!socket) return

        // HARD GUARD
        if (hasJoinedRef.current === true) {
            console.log("BLOCKED DUPLICATE JOIN")
            return
        }

        // LOCK IMMEDIATELY
        hasJoinedRef.current = true

        console.log("JOIN EMIT ONCE")

        socket.emit(SocketEvent.JOIN_REQUEST, payload)
    }, [socket])

    // =========================
    // HANDLERS (UNCHANGED)
    // =========================

    const handleError = useCallback((err: any) => {
        console.log("socket error", err)
        setStatus(USER_STATUS.CONNECTION_FAILED)
        toast.dismiss()
        toast.error("Failed to connect to the server")
    }, [setStatus])

    const handleUsernameExist = useCallback(() => {
        toast.dismiss()
        setStatus(USER_STATUS.INITIAL)
        toast.error("Username already exists")
    }, [setStatus])

    const handleJoiningAccept = useCallback(({ user, users, token }: any) => {
        setCurrentUser(user)
        setUsers(users)

        if (token && user?.roomId) {
            saveRoomAuth({
                roomId: user.roomId,
                token,
                userId: user.userId,
                username: user.username,
                role: user.role,
            })
        }

        toast.dismiss()
        setStatus(USER_STATUS.JOINED)
    }, [setCurrentUser, setStatus, setUsers])

    const handleUserJoined = useCallback(({ user }: { user: User }) => {
        setUsers((prev) => {
            if (prev.some((u) => u.userId === user.userId)) return prev
            toast.success(`${user.username} joined`)
            return [...prev, user as RemoteUser]
        })
    }, [setUsers])

    const handleUserLeft = useCallback(({ user }: { user: User }) => {
        toast.success(`${user.username} left`)
        setUsers((prev) => prev.filter((u) => u.userId !== user.userId))
    }, [setUsers])

    const handleDrawingSync = useCallback(({ drawingData }: { drawingData: DrawingData }) => {
        setDrawingData(drawingData)
    }, [setDrawingData])

    const handleRequestDrawing = useCallback(({ socketId }: { socketId: string }) => {
        if (drawingData && Object.keys(drawingData).length > 0) {
            socket?.emit(SocketEvent.SYNC_DRAWING, { socketId, drawingData })
        }
    }, [drawingData, socket])

    const handleUserRemoved = useCallback(({ userId }: { userId: string }) => {
        if (currentUser.userId === userId) {
            toast.error("You have been removed from the room")
            socket?.disconnect()
            window.location.href = "/"
        }
    }, [currentUser.userId, socket])

    const handleRoomDeleted = useCallback(() => {
        toast.error("This room has been deleted by the owner")
        socket?.disconnect()
        window.location.href = "/"
    }, [socket])

    const handleUserRoleChanged = useCallback(({ userId, newRole, actorName }: any) => {
        const action = newRole === "ADMIN" ? "promoted to Admin" : "demoted to User"

        setUsers((prev) =>
            prev.map((u) => (u.userId === userId ? { ...u, role: newRole } : u))
        )

        const currUser = currentUserRef.current
        if (currUser && currUser.userId === userId) {
            toast.success(`You were ${action} by ${actorName}`)
            setCurrentUser((prev) => ({ ...prev, role: newRole }))
            
            const rId = currUser.roomId
            if (rId) {
                const auth = loadRoomAuth(rId)
                if (auth) {
                    auth.role = newRole
                    saveRoomAuth(auth)
                }
            }
        }
    }, [setUsers, setCurrentUser])

    // =========================
    // SOCKET LISTENERS
    // =========================

    useEffect(() => {
        if (!socket) return

        const handleConnect = () => {
            const currUser = currentUserRef.current
            console.log("socket connected, checking rejoin...", currUser)
            if (currUser && currUser.roomId) {
                const auth = loadRoomAuth(currUser.roomId)
                if (auth?.token) {
                    hasJoinedRef.current = false
                    socket.emit(SocketEvent.JOIN_REQUEST, {
                        roomId: currUser.roomId,
                        token: auth.token,
                        username: currUser.username,
                    })
                }
            }
        }

        socket.on("connect", handleConnect)
        socket.on("connect_error", handleError)
        socket.on(SocketEvent.USERNAME_EXISTS, handleUsernameExist)
        socket.on(SocketEvent.JOIN_ACCEPTED, handleJoiningAccept)
        socket.on(SocketEvent.USER_JOINED, handleUserJoined)
        socket.on(SocketEvent.USER_DISCONNECTED, handleUserLeft)
        socket.on(SocketEvent.SYNC_DRAWING, handleDrawingSync)
        socket.on(SocketEvent.REQUEST_DRAWING, handleRequestDrawing)
        socket.on(SocketEvent.ROOM_UPDATED, setRoom)
        socket.on(SocketEvent.USER_REMOVED, handleUserRemoved)
        socket.on(SocketEvent.ROOM_DELETED, handleRoomDeleted)
        socket.on(SocketEvent.USER_ROLE_CHANGED, handleUserRoleChanged)

        // 🔥 RESET JOIN FLAG
        socket.on("disconnect", () => {
            console.log("RESET JOIN FLAG")
            hasJoinedRef.current = false
        })

        // Heartbeat
        const heartbeatInterval = setInterval(() => {
            if (socket.connected) {
                socket.emit("heartbeat")
            }
        }, 30000)

        return () => {
            socket.off("connect", handleConnect)
            socket.off("connect_error", handleError)
            socket.off(SocketEvent.USERNAME_EXISTS, handleUsernameExist)
            socket.off(SocketEvent.JOIN_ACCEPTED, handleJoiningAccept)
            socket.off(SocketEvent.USER_JOINED, handleUserJoined)
            socket.off(SocketEvent.USER_DISCONNECTED, handleUserLeft)
            socket.off(SocketEvent.SYNC_DRAWING, handleDrawingSync)
            socket.off(SocketEvent.REQUEST_DRAWING, handleRequestDrawing)
            socket.off(SocketEvent.ROOM_UPDATED, setRoom)
            socket.off(SocketEvent.USER_REMOVED, handleUserRemoved)
            socket.off(SocketEvent.ROOM_DELETED, handleRoomDeleted)
            socket.off(SocketEvent.USER_ROLE_CHANGED, handleUserRoleChanged)
            socket.off("disconnect")
            clearInterval(heartbeatInterval)
        }
    }, [socket, handleError, handleUsernameExist, handleJoiningAccept, handleUserJoined, handleUserLeft, handleDrawingSync, handleRequestDrawing, handleUserRemoved, handleRoomDeleted, setRoom, handleUserRoleChanged])

    if (!socket) return null

    return (
        <SocketContext.Provider
            value={{
                socket: socket!,
                joinRoom,
            }}
        >
            {children}
        </SocketContext.Provider>
    )
}

export { SocketProvider }
export default SocketContext