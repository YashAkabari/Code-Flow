import { useAppContext } from "@/context/AppContext"
import { useCall } from "@/context/CallProvider"
import { useSocket } from "@/context/SocketContext"
import useResponsive from "@/hooks/useResponsive"
import { useEffect, useMemo, useState } from "react"
import { IoCall, IoMic, IoMicOff, IoPlay } from "react-icons/io5"

function formatDuration(totalSeconds: number): string {
    const s = Math.max(0, Math.floor(totalSeconds))
    const minutes = Math.floor(s / 60)
    const seconds = s % 60
    return `${minutes}:${seconds.toString().padStart(2, "0")}`
}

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
        callStartedAt,
        isMuted,
        toggleMute,
        participants,
        callOwnerSocketId,
    } = useCall()

    const isOwner = currentUser?.role === "OWNER"

    const selfSocketId = socket?.id
    const participantInfos = useMemo(() => {
        return (participants || [])
            .map((socketId) => {
                const matched = users.find((u) => u.socketId === socketId)
                const username = matched?.username || "Unknown"
                return {
                    socketId,
                    username,
                    isSelf: !!selfSocketId && socketId === selfSocketId,
                    isCallOwner:
                        !!callOwnerSocketId && socketId === callOwnerSocketId,
                }
            })
            .sort((a, b) => {
                if (a.isCallOwner !== b.isCallOwner)
                    return a.isCallOwner ? -1 : 1
                return a.username.localeCompare(b.username)
            })
    }, [callOwnerSocketId, participants, selfSocketId, users])

    const [elapsedSeconds, setElapsedSeconds] = useState<number>(0)
    useEffect(() => {
        if (!callActive || !callStartedAt) {
            setElapsedSeconds(0)
            return
        }

        const tick = () => {
            setElapsedSeconds(Math.floor((Date.now() - callStartedAt) / 1000))
        }

        tick()
        const id = window.setInterval(tick, 1000)
        return () => window.clearInterval(id)
    }, [callActive, callStartedAt])

    const pillBase =
        "inline-flex items-center gap-2 rounded-md border border-darkHover bg-dark px-2 py-1 text-xs font-semibold text-gray-200"

    const buttonBase =
        "inline-flex h-10 items-center justify-center gap-2 rounded-md px-3 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-dark"

    const iconButtonBase =
        "inline-flex h-10 w-10 items-center justify-center rounded-md bg-dark text-white transition-colors disabled:cursor-not-allowed disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-dark"

    return (
        <div className="flex flex-col gap-4 p-4" style={{ height: viewHeight }}>
            <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 flex-col">
                    <h1 className="view-title font-semibold">Meeting</h1>
                    <span className="text-xs text-gray-300">Group audio call</span>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                    {callActive && callStartedAt && (
                        <span className={pillBase} title="Elapsed time">
                            {formatDuration(elapsedSeconds)}
                        </span>
                    )}
                    <span
                        className={
                            "inline-flex items-center gap-2 rounded-md px-2 py-1 text-xs font-semibold " +
                            (callActive
                                ? "bg-primary text-black"
                                : "bg-dark text-gray-300")
                        }
                        title={callActive ? "Active meeting" : "No meeting"}
                    >
                        <span
                            className={
                                "h-2 w-2 rounded-full " +
                                (callActive ? "bg-black" : "bg-gray-500")
                            }
                            aria-hidden="true"
                        />
                        {callActive ? "LIVE" : "OFF"}
                    </span>
                </div>
            </div>

            <div className="rounded-lg border border-darkHover bg-darkHover p-4 text-white">
                <div className="flex items-start justify-between gap-4">
                    <div className="flex min-w-0 flex-col">
                        <span className="truncate text-base font-semibold">
                            {callActive
                                ? inCall
                                    ? "You’re in the meeting"
                                    : "Meeting is live — join when ready"
                                : "No active meeting"}
                        </span>
                        <span className="mt-1 text-xs text-gray-300">Participants: {participantInfos.length}</span>
                    </div>

                    <div className="flex flex-col items-end">
                        <span className="text-sm font-semibold">
                            {inCall
                                ? isMuted
                                    ? "Muted"
                                    : "Mic on"
                                : "Not connected"}
                        </span>
                    </div>
                </div>

                {/* Controls (compact, professional) */}
                <div className="mt-5 flex items-center gap-3">
                    <button
                        className={iconButtonBase + " hover:bg-darkHover"}
                        onClick={toggleMute}
                        disabled={!inCall}
                        aria-label={isMuted ? "Unmute" : "Mute"}
                        title={
                            !inCall
                                ? "Join to control mic"
                                : isMuted
                                  ? "Unmute"
                                  : "Mute"
                        }
                    >
                        {isMuted ? <IoMicOff size={18} /> : <IoMic size={18} />}
                    </button>

                    {isOwner ? (
                        callActive ? (
                            <button
                                className={buttonBase + " bg-danger text-white hover:opacity-90"}
                                onClick={endCallForAll}
                                disabled={!callActive}
                                title="End meeting"
                            >
                                <IoCall size={16} />
                                End
                            </button>
                        ) : (
                            <button
                                className={buttonBase + " bg-primary text-black hover:opacity-90"}
                                onClick={startCall}
                                title="Start meeting"
                            >
                                <IoPlay size={16} />
                                Start
                            </button>
                        )
                    ) : callActive ? (
                        inCall ? (
                            <button
                                className={buttonBase + " bg-danger text-white hover:opacity-90"}
                                onClick={leaveCall}
                                title="Leave meeting"
                            >
                                <IoCall size={16} />
                                Leave
                            </button>
                        ) : (
                            <button
                                className={buttonBase + " bg-primary text-black hover:opacity-90"}
                                onClick={joinCall}
                                title="Join meeting"
                            >
                                <IoPlay size={16} />
                                Join
                            </button>
                        )
                    ) : (
                        <button
                            className={buttonBase + " bg-dark text-white opacity-60"}
                            disabled
                            title="No active meeting"
                        >
                            <IoPlay size={16} />
                            Waiting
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
                                            <div className="flex h-9 w-9 items-center justify-center rounded-full bg-primary text-sm font-bold text-black">
                                                {initial}
                                            </div>
                                            <div className="flex min-w-0 flex-1 flex-col">
                                                <div className="flex min-w-0 items-center gap-2">
                                                    <span className="truncate text-sm font-semibold">
                                                        {p.username}
                                                        {p.isSelf ? " (You)" : ""}
                                                    </span>
                                                    {p.isCallOwner && (
                                                        <span className="shrink-0 rounded bg-darkHover px-2 py-0.5 text-[10px] font-semibold text-gray-200">
                                                            Host
                                                        </span>
                                                    )}
                                                </div>
                                                <span className="text-xs text-gray-300">
                                                    {p.isCallOwner ? "Host" : "Participant"}
                                                </span>
                                            </div>

                                            {p.isSelf && inCall && (
                                                <div
                                                    className="flex h-9 w-9 items-center justify-center rounded-md bg-darkHover"
                                                    title={isMuted ? "Your mic is muted" : "Your mic is on"}
                                                >
                                                    {isMuted ? (
                                                        <IoMicOff size={18} />
                                                    ) : (
                                                        <IoMic size={18} />
                                                    )}
                                                </div>
                                            )}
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
