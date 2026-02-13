import { useAppContext } from "@/context/AppContext"
import { useCall } from "@/context/CallProvider"
import { useSocket } from "@/context/SocketContext"
import useResponsive from "@/hooks/useResponsive"

function GroupCallView() {
    const { viewHeight } = useResponsive()
    const { currentUser, users } = useAppContext()
    const { socket } = useSocket()
    const {
        startCall,
        joinCall,
        leaveCall,
        endCallForAll,
        inCall,
        callActive,
        participants,
        callOwnerSocketId,
    } = useCall()

    const isOwner = currentUser?.role === "OWNER"

    const selfSocketId = socket?.id
    const participantInfos = (participants || [])
        .map((socketId) => {
            const matched = users.find((u) => u.socketId === socketId)
            const username = matched?.username || "Unknown"
            return {
                socketId,
                username,
                isSelf: !!selfSocketId && socketId === selfSocketId,
                isCallOwner: !!callOwnerSocketId && socketId === callOwnerSocketId,
            }
        })
        .sort((a, b) => {
            if (a.isCallOwner !== b.isCallOwner) return a.isCallOwner ? -1 : 1
            return a.username.localeCompare(b.username)
        })

    return (
        <div className="flex flex-col gap-4 p-4" style={{ height: viewHeight }}>
            <h1 className="view-title">Group Call</h1>

            <div className="rounded-md bg-darkHover p-4 text-white">
                <div className="flex items-center justify-between gap-4">
                    <div className="flex flex-col">
                        <span className="text-sm text-gray-300">Status</span>
                        <span className="text-base font-semibold">
                            {callActive ? "Call is active" : "No active call"}
                        </span>
                    </div>
                    <div className="text-sm text-gray-300">
                        {inCall ? "You are connected" : "Not connected"}
                    </div>
                </div>

                <div className="mt-4 flex w-full gap-3">
                    {isOwner ? (
                        callActive ? (
                            <button
                                className="flex w-full items-center justify-center rounded-md bg-primary px-4 py-2 font-semibold text-black disabled:opacity-60"
                                onClick={endCallForAll}
                                disabled={!callActive}
                                title="End call for everyone"
                            >
                                End call for all
                            </button>
                        ) : (
                            <button
                                className="flex w-full items-center justify-center rounded-md bg-white px-4 py-2 font-semibold text-black"
                                onClick={startCall}
                                title="Start group call"
                            >
                                Start call
                            </button>
                        )
                    ) : callActive ? (
                        inCall ? (
                            <button
                                className="flex w-full items-center justify-center rounded-md bg-primary px-4 py-2 font-semibold text-black"
                                onClick={leaveCall}
                                title="Leave call"
                            >
                                Leave call
                            </button>
                        ) : (
                            <button
                                className="flex w-full items-center justify-center rounded-md bg-white px-4 py-2 font-semibold text-black"
                                onClick={joinCall}
                                title="Join call"
                            >
                                Join now
                            </button>
                        )
                    ) : (
                        <button
                            className="flex w-full cursor-not-allowed items-center justify-center rounded-md bg-dark px-4 py-2 font-semibold text-white opacity-60"
                            disabled
                            title="No active call"
                        >
                            Waiting for owner…
                        </button>
                    )}
                </div>

                {!isOwner && !callActive && (
                    <p className="mt-3 text-xs text-gray-300">
                        Only the room owner can start a group call.
                    </p>
                )}

                {callActive && (
                    <div className="mt-4">
                        <div className="flex items-center justify-between">
                            <span className="text-sm text-gray-300">
                                In call now
                            </span>
                            <span className="text-sm font-semibold">
                                {participantInfos.length}
                            </span>
                        </div>

                        <div className="mt-2 flex flex-col gap-2">
                            {participantInfos.length === 0 ? (
                                <p className="text-xs text-gray-300">
                                    No one has joined yet.
                                </p>
                            ) : (
                                participantInfos.map((p) => {
                                    const initial =
                                        p.username?.trim()?.[0]?.toUpperCase() ||
                                        "?"
                                    return (
                                        <div
                                            key={p.socketId}
                                            className="flex items-center gap-3 rounded-md bg-dark p-2"
                                        >
                                            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-primary text-sm font-bold text-black">
                                                {initial}
                                            </div>
                                            <div className="flex min-w-0 flex-1 flex-col">
                                                <span className="truncate text-sm font-semibold">
                                                    {p.username}
                                                    {p.isSelf ? " (You)" : ""}
                                                </span>
                                                <span className="text-xs text-gray-300">
                                                    {p.isCallOwner
                                                        ? "Call owner"
                                                        : "Participant"}
                                                </span>
                                            </div>
                                        </div>
                                    )
                                })
                            )}
                        </div>
                    </div>
                )}
            </div>
        </div>
    )
}

export default GroupCallView
