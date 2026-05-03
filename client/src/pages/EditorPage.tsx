import SplitterComponent from "@/components/SplitterComponent"
import ConnectionStatusPage from "@/components/connection/ConnectionStatusPage"
import Sidebar from "@/components/sidebar/Sidebar"
import WorkSpace from "@/components/workspace"
import { useAppContext } from "@/context/AppContext"
import { useSocket } from "@/context/SocketContext"
import useFullScreen from "@/hooks/useFullScreen"
import useUserActivity from "@/hooks/useUserActivity"
import { USER_STATUS, User } from "@/types/user"
import { useEffect, useRef } from "react"
import { useLocation, useNavigate, useParams } from "react-router-dom"
import { clearRoomAuth, loadRoomAuth } from "@/utils/roomAuth"
import { useRunCode } from "@/context/RunCodeContext"

function EditorPage() {
    useUserActivity()
    useFullScreen()

    const navigate = useNavigate()
    const { roomId } = useParams()
    const { status, setCurrentUser, currentUser } = useAppContext()

    const { socket, joinRoom } = useSocket()

    const location = useLocation()
    const { setInput } = useRunCode()

    // 🔥 SINGLE SOURCE OF TRUTH
    const hasJoinedOnce = useRef(false)

    const isReloadNavigation = () => {
        try {
            const entry = performance.getEntriesByType("navigation")?.[0] as PerformanceNavigationTiming | undefined
            if (entry?.type) return entry.type === "reload"
            return (performance as any)?.navigation?.type === 1
        } catch {
            return false
        }
    }

    // ✅ ONLY JOIN LOGIC (ONE PLACE ONLY)
    useEffect(() => {
        if (!socket || !roomId) return

        // 🔥 BLOCK DUPLICATE JOIN
        if (hasJoinedOnce.current) return

        const didReload = isReloadNavigation()

        try {
            const raw = localStorage.getItem(`shareFork:${roomId}`)
            if (raw) {
                const parsed = JSON.parse(raw)
                if (typeof parsed?.stdin === "string") setInput(parsed.stdin)
                localStorage.removeItem(`shareFork:${roomId}`)
            }
        } catch {}

        const persisted = loadRoomAuth(roomId)
        const usernameFromNav = location.state?.username

        const tokenLooksValid =
            !!persisted?.token && /^\S+\.\S+\.\S+$/.test(persisted.token)

        // 🔥 REFRESH CASE (STAY IN ROOM)
        if (didReload && tokenLooksValid) {
            const user: User = {
                username:
                    persisted.username ||
                    usernameFromNav ||
                    currentUser.username ||
                    "",
                roomId,
                userId: persisted.userId,
                role: persisted.role,
            }

            setCurrentUser(user)

            joinRoom({
                roomId,
                token: persisted.token,
                username: user.username,
            })

            hasJoinedOnce.current = true
            return
        }

        // cleanup bad token
        if (!didReload && persisted && !tokenLooksValid) {
            clearRoomAuth(roomId)
        }

        // already in room
        if (
            currentUser.username.length > 0 &&
            currentUser.roomId === roomId
        )
            return

        // first time join
        if (usernameFromNav === undefined) {
            navigate("/", { state: { roomId } })
        } else {
            const user: User = { username: usernameFromNav, roomId }
            setCurrentUser(user)

            joinRoom(user)
            hasJoinedOnce.current = true
        }
    }, [
        currentUser.username,
        location.state?.username,
        navigate,
        roomId,
        setCurrentUser,
        socket,
    ])

    // ❌ REMOVED RECONNECT JOIN (IMPORTANT FIX)

    useEffect(() => {
        if (!roomId || !socket) return

        const didReload = isReloadNavigation()
        if (!didReload) return

        const onError = (payload: unknown) => {
            const message =
                typeof payload === "string"
                    ? payload
                    : (payload as any)?.message

            if (
                message === "join_failed" ||
                message === "invalid_username"
            ) {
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
            <WorkSpace />
        </SplitterComponent>
    )
}

export default EditorPage