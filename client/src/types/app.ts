import { StoreSnapshot, TLRecord } from "@tldraw/tldraw"
import { RemoteUser, User, USER_STATUS } from "./user"
import type { RoomState } from "./room"

type DrawingData = StoreSnapshot<TLRecord> | null

enum ACTIVITY_STATE {
    CODING = "coding",
    DRAWING = "drawing",
}

interface AppContext {
    users: RemoteUser[]
    setUsers: (
        users: RemoteUser[] | ((users: RemoteUser[]) => RemoteUser[]),
    ) => void
    currentUser: User
    setCurrentUser: (user: User | ((prev: User) => User)) => void
	room: RoomState | null
    setRoom: (room: RoomState | null | ((prev: RoomState | null) => RoomState | null)) => void
    status: USER_STATUS
    setStatus: (status: USER_STATUS) => void
    activityState: ACTIVITY_STATE
    setActivityState: (state: ACTIVITY_STATE) => void
    drawingData: DrawingData
    setDrawingData: (data: DrawingData) => void
    // dirty flags for conditional beforeunload
    drawingDirty: boolean
    setDrawingDirty: (v: boolean) => void
    fileDirty: boolean
    setFileDirty: (v: boolean) => void
}

export { ACTIVITY_STATE }
export { AppContext, DrawingData }
