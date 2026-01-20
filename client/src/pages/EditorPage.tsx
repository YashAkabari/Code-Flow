import SplitterComponent from "@/components/SplitterComponent"
import ConnectionStatusPage from "@/components/connection/ConnectionStatusPage"
import Sidebar from "@/components/sidebar/Sidebar"
import WorkSpace from "@/components/workspace"
import { useAppContext } from "@/context/AppContext"
import { useSocket } from "@/context/SocketContext"
import useFullScreen from "@/hooks/useFullScreen"
import useUserActivity from "@/hooks/useUserActivity"
import { SocketEvent } from "@/types/socket"
import { USER_STATUS, User } from "@/types/user"
import { useEffect } from "react"
import { useLocation, useNavigate, useParams } from "react-router-dom"
import { clearRoomAuth, loadRoomAuth } from "@/utils/roomAuth"
import { useRunCode } from "@/context/RunCodeContext"

function EditorPage() {
    // Listen user online/offline status
    useUserActivity()
    // Enable fullscreen mode
    useFullScreen()
    const navigate = useNavigate()
    const { roomId } = useParams()
    const { status, setCurrentUser, currentUser } = useAppContext()
    const { socket } = useSocket()
    const location = useLocation()
    const { setInput } = useRunCode()

    const isReloadNavigation = () => {
        try {
            const entry = performance.getEntriesByType?.("navigation")?.[0] as
                | PerformanceNavigationTiming
                | undefined
            if (entry?.type) return entry.type === "reload"
            // legacy fallback
            return (performance as any)?.navigation?.type === 1
        } catch {
            return false
        }
    }

    useEffect(() => {
        if (!roomId) return
		const didReload = isReloadNavigation()

        // If this room was created from a share fork, preload stdin once.
        try {
            const raw = localStorage.getItem(`shareFork:${roomId}`)
            if (raw) {
                const parsed = JSON.parse(raw) as { stdin?: string }
                if (typeof parsed?.stdin === "string") setInput(parsed.stdin)
                localStorage.removeItem(`shareFork:${roomId}`)
            }
        } catch {
            // ignore
        }

        // Refresh-safe join: prefer persisted token for this room.
        const persisted = loadRoomAuth(roomId)
        const usernameFromNav = location.state?.username

        const tokenLooksValid = !!persisted?.token && /^\S+\.\S+\.\S+$/.test(persisted.token)

        if (didReload && tokenLooksValid) {
            const user: User = {
                username: persisted.username || usernameFromNav || currentUser.username || "",
                roomId,
                userId: persisted.userId,
                role: persisted.role,
            }
            setCurrentUser(user)
            socket.emit(SocketEvent.JOIN_REQUEST, { roomId, token: persisted.token, username: user.username })
            return
        }

		// If localStorage is stale/partial, ignore it on cold start so Join UI can render.
		if (!didReload && persisted && !tokenLooksValid) {
			clearRoomAuth(roomId)
		}

        // Fallback: legacy flow (requires navigation state)
        // If we're navigating to a different room, don't short-circuit just because we already have a username.
        if (currentUser.username.length > 0 && currentUser.roomId === roomId) return
        if (usernameFromNav === undefined) {
            navigate("/", {
                state: { roomId },
            })
        } else {
            const user: User = { username: usernameFromNav, roomId }
            setCurrentUser(user)
            socket.emit(SocketEvent.JOIN_REQUEST, user)
        }
    }, [
        currentUser.username,
        location.state?.username,
        navigate,
        roomId,
        setCurrentUser,
        socket,
    ])

    // Re-send token on socket reconnect (single join per socket id)
    useEffect(() => {
        if (!roomId) return
		const didReload = isReloadNavigation()
        const canAutoRejoin = () => {
            // Auto-rejoin is allowed only after a reload (refresh) or after an explicit join in this tab.
            // We infer explicit join by the presence of a valid persisted token AND an active editor route.
            // (Token is written only after JOIN_ACCEPTED.)
            const persisted = loadRoomAuth(roomId)
            const tokenLooksValid = !!persisted?.token && /^\S+\.\S+\.\S+$/.test(persisted.token)
            return (didReload && tokenLooksValid) || tokenLooksValid
        }

        let lastJoinedSocketId: string | null = null

        const joinWithToken = () => {
            const persisted = loadRoomAuth(roomId)
			const tokenLooksValid = !!persisted?.token && /^\S+\.\S+\.\S+$/.test(persisted.token)
			if (!tokenLooksValid) return
			if (!canAutoRejoin()) return
            if (!socket.id) return
            if (lastJoinedSocketId === socket.id) return
            lastJoinedSocketId = socket.id
            socket.emit(SocketEvent.JOIN_REQUEST, { roomId, token: persisted.token, username: persisted.username || currentUser.username })
        }

        // join immediately if already connected
        if (socket.connected) joinWithToken()
        socket.on("connect", joinWithToken)

        return () => {
            socket.off("connect", joinWithToken)
        }
    }, [currentUser.username, roomId, socket])

    // If the server rejects an auto-rejoin token, fall back to Join UI.
    useEffect(() => {
        if (!roomId) return
        const didReload = isReloadNavigation()
        if (!didReload) return

        const onError = (payload: unknown) => {
            const message =
                typeof payload === "string"
                    ? payload
                    : (payload as { message?: string } | null)?.message
            if (message === "join_failed" || message === "invalid_username") {
                clearRoomAuth(roomId)
                navigate("/", { state: { roomId } })
            }
        }

        socket.on("error", onError)
        return () => {
            socket.off("error", onError)
        }
    }, [navigate, roomId, socket])

    if (status === USER_STATUS.CONNECTION_FAILED) {
        return <ConnectionStatusPage />
    }

    return (
        <SplitterComponent>
            <Sidebar />
            <WorkSpace/>
        </SplitterComponent>
    )
}

export default EditorPage
