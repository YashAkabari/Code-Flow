import {
    ACTIVITY_STATE,
    AppContext as AppContextType,
    DrawingData,
} from "@/types/app"
import { RemoteUser, USER_STATUS, User } from "@/types/user"
import type { RoomState } from "@/types/room"
import { ReactNode, createContext, useContext, useEffect, useState } from "react"

const AppContext = createContext<AppContextType | null>(null)

export const useAppContext = (): AppContextType => {
    const context = useContext(AppContext)
    if (context === null) {
        throw new Error(
            "useAppContext must be used within a AppContextProvider",
        )
    }
    return context
}

function AppContextProvider({ children }: { children: ReactNode }) {
    const [users, setUsers] = useState<RemoteUser[]>([])
    const [status, setStatus] = useState<USER_STATUS>(USER_STATUS.INITIAL)
    const [currentUser, setCurrentUser] = useState<User>({
        username: "",
        roomId: "",
    })
	const [room, setRoom] = useState<RoomState | null>(null)
    const [activityState, setActivityState] = useState<ACTIVITY_STATE>(
        ACTIVITY_STATE.CODING,
    )
    const [drawingData, setDrawingData] = useState<DrawingData>(null)
    const [drawingDirty, setDrawingDirty] = useState<boolean>(false)
    const [fileDirty, setFileDirty] = useState<boolean>(false)

    // persist drawing per room in localStorage
    const setAndPersistDrawingData = (data: DrawingData) => {
        setDrawingData(data)
        try {
            const rid = currentUser?.roomId || "_global"
            const key = `drawing:${rid}`
            if (data === null) {
                localStorage.removeItem(key)
            } else {
                localStorage.setItem(key, JSON.stringify(data))
            }
            // persisted -> clear dirty flag
            setDrawingDirty(false)
        } catch (err) {
            console.warn("failed to persist drawing data", err)
        }
    }

    // load persisted drawing when room changes
    useEffect(() => {
        try {
            const rid = currentUser?.roomId || "_global"
            const key = `drawing:${rid}`
            const raw = localStorage.getItem(key)
            if (raw) {
                const parsed = JSON.parse(raw)
                setDrawingData(parsed)
                setDrawingDirty(false)
            } else {
                setDrawingData(null)
                setDrawingDirty(false)
            }
        } catch (err) {
            console.warn("failed to load persisted drawing data", err)
        }
    }, [currentUser?.roomId])

    return (
        <AppContext.Provider
            value={{
                users,
                setUsers,
                currentUser,
                setCurrentUser,
				room,
				setRoom,
                status,
                setStatus,
                activityState,
                setActivityState,
                drawingData,
                setDrawingData: setAndPersistDrawingData,
                drawingDirty,
                setDrawingDirty,
                fileDirty,
                setFileDirty,
            }}
        >
            {children}
        </AppContext.Provider>
    )
}

export { AppContextProvider }
export default AppContext
