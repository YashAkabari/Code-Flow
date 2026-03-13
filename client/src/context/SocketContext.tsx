import { DrawingData } from "@/types/app"
import {
    SocketContext as SocketContextType,
    SocketEvent,
    SocketId,
} from "@/types/socket"
import { RemoteUser, USER_STATUS, User } from "@/types/user"
import {
    ReactNode,
    createContext,
    useCallback,
    useContext,
    useEffect,
    useMemo,
    useRef,
} from "react"
import { toast } from "react-hot-toast"
import { Socket, io } from "socket.io-client"
import { useAppContext } from "./AppContext"
import { clearRoomAuth, loadRoomAuth, saveRoomAuth } from "@/utils/roomAuth"
import type { ChatMode, RoomState } from "@/types/room"

const SocketContext = createContext<SocketContextType | null>(null)

export const useSocket = (): SocketContextType => {
    const context = useContext(SocketContext)
    if (!context) {
        throw new Error("useSocket must be used within a SocketProvider")
    }
    return context
}

const BACKEND_URL = import.meta.env.VITE_BACKEND_URL || "http://localhost:3000"
const SYNCING_TOAST_ID = "syncing-data"

const SocketProvider = ({ children }: { children: ReactNode }) => {
    const {
        users,
        setUsers,
        setStatus,
        setCurrentUser,
        currentUser,
		setRoom,
        drawingData,
        setDrawingData,
    } = useAppContext()

	const lastRoomStateRef = useRef<{ roomId: string | null; chatMode: ChatMode | null }>({
		roomId: null,
		chatMode: null,
	})
    const socket: Socket = useMemo(
        () =>
            io(BACKEND_URL, {
                reconnectionAttempts: 2,
            }),
        [],
    )

    const handleError = useCallback(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (err: any) => {
            console.log("socket error", err)
            setStatus(USER_STATUS.CONNECTION_FAILED)
            toast.dismiss()
            toast.error("Failed to connect to the server")
        },
        [setStatus],
    )

    const handleUsernameExist = useCallback(() => {
        toast.dismiss()
        setStatus(USER_STATUS.INITIAL)
        toast.error(
            "The username you chose already exists in the room. Please choose a different username.",
        )
    }, [setStatus])

    const handleJoiningAccept = useCallback(
        (payload: {
            user: User
            users: RemoteUser[]
            token?: string
        }) => {
            const { user, users, token } = payload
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

            if (users.length > 1) {
                toast.loading("Syncing data, please wait...", { id: SYNCING_TOAST_ID })
            }
        },
        [setCurrentUser, setStatus, setUsers],
    )

    const handleRoomUpdated = useCallback(
        (room: RoomState) => {
            // Any server-authoritative room state arriving means we're synced enough to proceed
            toast.dismiss(SYNCING_TOAST_ID)

            // Notify everyone when chat permissions change (but don't fire on first hydration)
            const prev = lastRoomStateRef.current
            if (prev.roomId === room.roomId && prev.chatMode && room.chatMode && prev.chatMode !== room.chatMode) {
                const label = room.chatMode === "HOST_ONLY" ? "Host & admins" : "Everyone"
                toast.success(`Chat permissions changed: ${label}`)
            }
            lastRoomStateRef.current = { roomId: room.roomId, chatMode: room.chatMode ?? null }
            setRoom(room)

            // Sync roles into the existing presence users list
            const roleMap = new Map(room.members.map((m) => [m.id, m.role]))
            setUsers((prev) => prev.map((u) => (u.userId && roleMap.has(u.userId) ? { ...u, role: roleMap.get(u.userId) } : u)))

            // Keep current user role + localStorage token claims in sync
            const existing = loadRoomAuth(room.roomId)
            const selfId = currentUser?.userId || existing?.userId
            if (!selfId) return
            const selfRole = roleMap.get(selfId)
            if (!selfRole) return

            // Notify the affected user if their role changed (promoted/demoted) without requiring a refresh
            const previousRole = (existing?.role || currentUser?.role) as string | undefined
            if (previousRole && previousRole !== selfRole) {
                const msg =
                    selfRole === "OWNER"
                        ? "You are now the room owner"
                        : selfRole === "ADMIN"
                            ? "You were promoted to admin"
                            : "You were demoted to user"
                toast.dismiss(SYNCING_TOAST_ID)
                toast(msg)
            }

            setCurrentUser((prevUser) => ({
                ...prevUser,
                roomId: room.roomId,
                userId: selfId,
                role: selfRole,
            }))
            if (existing?.token) {
                saveRoomAuth({
                    ...existing,
                    roomId: room.roomId,
                    userId: selfId,
                    role: selfRole,
                })
            }
        },
        [currentUser?.role, currentUser?.userId, setCurrentUser, setRoom, setUsers],
    )

    const handleUserRemoved = useCallback(
        (payload: { roomId: string; userId: string }) => {
            const { roomId, userId } = payload
            const removedUsername = users.find((u) => u.userId === userId)?.username

            // update roster
            setUsers((prev) => prev.filter((u) => u.userId !== userId))

            // if it's me: clear auth, disconnect, and hard redirect to join
			const existing = loadRoomAuth(roomId)
			const isSelf =
				(currentUser?.roomId === roomId && currentUser?.userId === userId) ||
				(existing?.roomId === roomId && existing?.userId === userId)

			if (isSelf) {
                clearRoomAuth(roomId)
                setRoom(null)
                try {
                    socket.disconnect()
                } catch {
                    // ignore
                }
                toast.dismiss()
                toast.error("You were removed from the room")
                window.location.replace("/")
				return
            }

			if (removedUsername) {
				toast.success(`${removedUsername} was removed from the room`)
			}
        },
		[currentUser?.roomId, currentUser?.userId, setRoom, setUsers, socket, users],
    )

    const handleRoomDeleted = useCallback(
        (payload: { roomId: string }) => {
            const roomId = payload?.roomId
            if (!roomId) return
            const existing = loadRoomAuth(roomId)
            if (existing) clearRoomAuth(roomId)
            setRoom(null)
            toast.dismiss()
            toast.error("Room was deleted")
            window.location.replace("/")
        },
        [setRoom],
    )

    const handleUserLeft = useCallback(
        ({ user }: { user: User }) => {
            toast.success(`${user.username} left the room`)
            setUsers((prev) => {
                const targetSocketId = (user as unknown as RemoteUser).socketId
                const targetUserId = user.userId

                return prev.filter((u) => {
                    // Prefer exact identifiers when available
                    if (targetSocketId && (u as unknown as RemoteUser).socketId) {
                        return (u as unknown as RemoteUser).socketId !== targetSocketId
                    }
                    if (targetUserId && u.userId) {
                        return u.userId !== targetUserId
                    }
                    // Fallback: username (should be unique per room)
                    return u.username !== user.username
                })
            })
        },
        [setUsers],
    )

    // Keep the presence list up to date when new users join after us.
    // JOIN_ACCEPTED hydrates the initial list, but USER_JOINED is needed for subsequent joins.
    const handleUserJoined = useCallback(
        ({ user }: { user: User }) => {
            const incoming = user as unknown as RemoteUser

            setUsers((prev) => {
                const next = [...prev]

                const exists = next.some((u) => {
                    if (incoming.userId && u.userId) return u.userId === incoming.userId
                    const a = (u as unknown as RemoteUser).socketId
                    const b = incoming.socketId
                    if (a && b) return a === b
                    return u.username === incoming.username
                })

                // Prevent duplicate + prevent self-toast
                if (exists || incoming.userId === currentUser?.userId) {
                    return next
                }

                //  SHOW NOTIFICATION
                toast.success(`${incoming.username} joined the room`)

                next.push(incoming)
                return next
            })
        },
        [setUsers, currentUser?.userId],
    )

    const handleTypingStart = useCallback(
        ({ user }: { user: RemoteUser }) => {
            setUsers((prev) =>
                prev.map((u) =>
                    u.username === user.username
                        ? {
                              ...u,
                              typing: true,
                              cursorPosition: user.cursorPosition,
                              selectionStart: user.selectionStart,
                              selectionEnd: user.selectionEnd,
                              currentFile: user.currentFile,
                          }
                        : u,
                ),
            )
        },
        [setUsers],
    )

    const handleTypingPause = useCallback(
        ({ user }: { user: RemoteUser }) => {
            setUsers((prev) =>
                prev.map((u) =>
                    u.username === user.username
                        ? { ...u, typing: false }
                        : u,
                ),
            )
        },
        [setUsers],
    )

    const handleCursorMove = useCallback(
        ({ user }: { user: RemoteUser }) => {
            setUsers((prev) =>
                prev.map((u) =>
                    u.username === user.username
                        ? {
                              ...u,
                              cursorPosition: user.cursorPosition,
                              selectionStart: user.selectionStart,
                              selectionEnd: user.selectionEnd,
                              currentFile: user.currentFile,
                          }
                        : u,
                ),
            )
        },
        [setUsers],
    )

    const handleActiveFileChanged = useCallback(
        ({ user }: { user: RemoteUser }) => {
            setUsers((prev) =>
                prev.map((u) =>
                    u.username === user.username
                        ? { ...u, currentFile: user.currentFile }
                        : u,
                ),
            )
        },
        [setUsers],
    )

        const handleRequestDrawing = useCallback(
            ({ socketId }: { socketId: SocketId }) => {
                socket.emit(SocketEvent.SYNC_DRAWING, { socketId, drawingData })
            },
            [drawingData, socket],
        )

        const handleDrawingSync = useCallback(
            ({ drawingData }: { drawingData: DrawingData }) => {
                toast.dismiss(SYNCING_TOAST_ID)
                setDrawingData(drawingData)
            },
            [setDrawingData],
        )

    useEffect(() => {
        socket.on("connect_error", handleError)
        socket.on("connect_failed", handleError)
        socket.on(SocketEvent.USERNAME_EXISTS, handleUsernameExist)
        socket.on(SocketEvent.JOIN_ACCEPTED, handleJoiningAccept)
        socket.on(SocketEvent.USER_JOINED, handleUserJoined)
        socket.on(SocketEvent.USER_DISCONNECTED, handleUserLeft)
        socket.on(SocketEvent.ROOM_UPDATED, handleRoomUpdated)
        socket.on(SocketEvent.USER_REMOVED, handleUserRemoved)
		socket.on(SocketEvent.ROOM_DELETED, handleRoomDeleted)
        socket.on(SocketEvent.TYPING_START, handleTypingStart)
        socket.on(SocketEvent.TYPING_PAUSE, handleTypingPause)
        socket.on(SocketEvent.CURSOR_MOVE, handleCursorMove)
        socket.on(SocketEvent.ACTIVE_FILE_CHANGED, handleActiveFileChanged)
        socket.on(SocketEvent.REQUEST_DRAWING, handleRequestDrawing)
        socket.on(SocketEvent.SYNC_DRAWING, handleDrawingSync)

        return () => {
            socket.off("connect_error", handleError)
            socket.off("connect_failed", handleError)
            socket.off(SocketEvent.USERNAME_EXISTS, handleUsernameExist)
            socket.off(SocketEvent.JOIN_ACCEPTED, handleJoiningAccept)
            socket.off(SocketEvent.USER_JOINED, handleUserJoined)
            socket.off(SocketEvent.USER_DISCONNECTED, handleUserLeft)
            socket.off(SocketEvent.ROOM_UPDATED, handleRoomUpdated)
            socket.off(SocketEvent.USER_REMOVED, handleUserRemoved)
			socket.off(SocketEvent.ROOM_DELETED, handleRoomDeleted)
            socket.off(SocketEvent.TYPING_START, handleTypingStart)
            socket.off(SocketEvent.TYPING_PAUSE, handleTypingPause)
            socket.off(SocketEvent.CURSOR_MOVE, handleCursorMove)
            socket.off(SocketEvent.ACTIVE_FILE_CHANGED, handleActiveFileChanged)
            socket.off(SocketEvent.REQUEST_DRAWING, handleRequestDrawing)
            socket.off(SocketEvent.SYNC_DRAWING, handleDrawingSync)
        }
    }, [
        handleDrawingSync,
        handleError,
        handleJoiningAccept,
        handleUserJoined,
        handleRoomDeleted,
        handleRoomUpdated,
        handleUserRemoved,
        handleTypingStart,
        handleTypingPause,
        handleCursorMove,
        handleActiveFileChanged,
        handleRequestDrawing,
        handleUserLeft,
        handleUsernameExist,
        setUsers,
        socket,
    ])

    return (
        <SocketContext.Provider
            value={{
                socket,
            }}
        >
            {children}
        </SocketContext.Provider>
    )
}

export { SocketProvider }
export default SocketContext
