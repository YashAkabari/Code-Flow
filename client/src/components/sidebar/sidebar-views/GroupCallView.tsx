import { useAppContext } from "@/context/AppContext"
import { useCall } from "@/context/CallProvider"
import { useSocket } from "@/context/SocketContext"
import useResponsive from "@/hooks/useResponsive"
import { useEffect, useMemo, useState } from "react"
import { IoCall, IoClose, IoMic, IoMicOff, IoPlay } from "react-icons/io5"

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
        muteUser,
        kickUser,
        muteAll,
        inCall,
        callActive,
        callStartedAt,
        isMuted,
        toggleMute,
        participants,
        mutedBySocketId,
        callOwnerSocketId,
        userIdBySocketId,
        usernameByUserId,
    } = useCall()

    const selfRole = useMemo(() => {
        const selfId = currentUser?.userId
        if (!selfId) return currentUser?.role || null
        const fromRoster = users.find((u) => u.userId === selfId)?.role
        return fromRoster || currentUser?.role || null
    }, [currentUser?.role, currentUser?.userId, users])

    const isOwner = selfRole === "OWNER"
    const isAdmin = selfRole === "ADMIN"
    const canHost = isOwner || isAdmin

    const selfSocketId = socket?.id
    const participantInfos = useMemo(() => {
        return (participants || [])
            .map((socketId) => {
                const userId = userIdBySocketId?.[socketId] || null
                const matched = userId 
                    ? users.find((u) => u.userId === userId)
                    : users.find((u) => u.socketId === socketId)
                const cachedUsername = (userId && usernameByUserId?.[userId]) || null
                const username = matched?.username || cachedUsername || "Unknown"
                const resolvedUserId = matched?.userId || userId
                const role = matched?.role || null
                const isSelf = !!selfSocketId && socketId === selfSocketId
                return {
                    socketId,
                    username,
                    userId: resolvedUserId,
                    role,
                    isSelf,
                    isCallOwner:
                        !!callOwnerSocketId && socketId === callOwnerSocketId,
                    isMuted: isSelf ? isMuted : !!mutedBySocketId?.[socketId],
                }
            })
            .sort((a, b) => {
                if (a.isCallOwner !== b.isCallOwner)
                    return a.isCallOwner ? -1 : 1
                return a.username.localeCompare(b.username)
            })
    }, [callOwnerSocketId, isMuted, mutedBySocketId, participants, selfSocketId, users, userIdBySocketId, usernameByUserId])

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

    const surface = "rounded-xl border border-darkHover bg-dark"
    const softSurface = "rounded-xl border border-darkHover bg-darkHover"

    const focusRing =
        "focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-dark"

    const actionButtonBase =
        "inline-flex h-10 items-center justify-center gap-2 rounded-lg px-3 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-60 " +
        focusRing

    const iconButtonBase =
        "inline-flex h-10 w-10 items-center justify-center rounded-lg transition-colors disabled:cursor-not-allowed disabled:opacity-60 " +
        focusRing

    const miniIconButtonBase =
        "inline-flex h-9 w-9 items-center justify-center rounded-lg transition-colors disabled:cursor-not-allowed disabled:opacity-60 " +
        focusRing

    const statusPillBase =
        "inline-flex items-center gap-2 rounded-lg border border-darkHover bg-dark px-2 py-1 text-xs font-semibold text-gray-200"

    const stateTitle = !callActive
        ? "No active meeting"
        : inCall
          ? "You’re in"
          : "Meeting is live"

    const micStateText = inCall
        ? isMuted
            ? "Muted"
            : "Mic on"
        : "Not connected"

    const canModerateMute = isOwner || isAdmin

    const muteAllDisabled =
        !callActive ||
        (isAdmin
            ? !participantInfos.some((p) => !p.isSelf && p.role === "USER")
            : participantInfos.length <= 1)

    return (
        <div
            className="flex flex-col gap-4 p-4 text-white"
            style={{ height: viewHeight }}
        >
            <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                    <h1 className="truncate text-lg font-semibold">Meeting</h1>
                    <p className="mt-0.5 text-xs text-gray-300">Group audio call</p>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                    {callActive && callStartedAt && (
                        <span className={statusPillBase} title="Elapsed time">
                            {formatDuration(elapsedSeconds)}
                        </span>
                    )}
                    <span
                        className={
                            "inline-flex items-center gap-2 rounded-lg px-2 py-1 text-xs font-semibold " +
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

            <div className={softSurface + " flex min-h-0 flex-1 flex-col p-4"}>
                <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                        <div className="truncate text-base font-semibold">
                            {stateTitle}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-gray-300">
                            <span>Participants: {participantInfos.length}</span>
                            <span className="h-1 w-1 rounded-full bg-gray-500" aria-hidden="true" />
                            <span>{micStateText}</span>
                        </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                        <button
                            className={
                                iconButtonBase +
                                " " +
                                (inCall
                                    ? isMuted
                                        ? "bg-danger text-white hover:opacity-90"
                                        : "bg-primary text-black hover:opacity-90"
                                    : "bg-dark text-gray-300")
                            }
                            onClick={toggleMute}
                            disabled={!inCall}
                            aria-label={isMuted ? "Unmute" : "Mute"}
                            title={!inCall ? "Join to control mic" : isMuted ? "Unmute" : "Mute"}
                        >
                            {isMuted ? <IoMicOff size={18} /> : <IoMic size={18} />}
                        </button>

                        {canHost ? (
                            callActive ? (
                                <>
                                    {!inCall ? (
                                        <button
                                            className={
                                                actionButtonBase +
                                                " bg-primary text-black hover:opacity-90"
                                            }
                                            onClick={joinCall}
                                            title="Join meeting"
                                        >
                                            <IoPlay size={16} />
                                            Join
                                        </button>
                                    ) : (
                                        (isOwner || isAdmin) && (
                                            <button
                                                className={
                                                    actionButtonBase +
                                                    " bg-dark text-white hover:bg-darkHover"
                                                }
                                                onClick={() => muteAll(true)}
                                                disabled={muteAllDisabled}
                                                title={isAdmin ? "Mute all users" : "Mute all participants"}
                                            >
                                                <IoMicOff size={16} />
                                                Mute all
                                            </button>
                                        )
                                    )}
                                    <button
                                        className={
                                            actionButtonBase +
                                            " bg-danger text-white hover:opacity-90"
                                        }
                                        onClick={endCallForAll}
                                        disabled={!callActive}
                                        title="End meeting"
                                    >
                                        <IoCall size={16} />
                                        End
                                    </button>
                                </>
                            ) : (
                                <button
                                    className={
                                        actionButtonBase +
                                        " bg-primary text-black hover:opacity-90"
                                    }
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
                                    className={
                                        actionButtonBase +
                                        " bg-danger text-white hover:opacity-90"
                                    }
                                    onClick={() => leaveCall()}
                                    title="Leave meeting"
                                >
                                    <IoCall size={16} />
                                    Leave
                                </button>
                            ) : (
                                <button
                                    className={
                                        actionButtonBase +
                                        " bg-primary text-black hover:opacity-90"
                                    }
                                    onClick={joinCall}
                                    title="Join meeting"
                                >
                                    <IoPlay size={16} />
                                    Join
                                </button>
                            )
                        ) : (
                            <button
                                className={
                                    actionButtonBase +
                                    " bg-dark text-white opacity-60"
                                }
                                disabled
                                title="No active meeting"
                            >
                                <IoPlay size={16} />
                                Waiting
                            </button>
                        )}
                    </div>
                </div>

                {callActive && (
                    <div className={surface + " mt-4 flex min-h-0 flex-1 flex-col p-3"}>
                        <div className="flex items-center justify-between px-1 pb-2">
                            <span className="text-sm text-gray-300">In call now</span>
                            <span className="text-sm font-semibold">
                                {participantInfos.length}
                            </span>
                        </div>

                        <div className="min-h-0 flex-1 overflow-auto pr-1">
                            {participantInfos.length === 0 ? (
                                <p className="px-1 text-xs text-gray-300">
                                    No one has joined yet.
                                </p>
                            ) : (
                                <div className="flex flex-col gap-2">
                                    {participantInfos.map((p) => {
                                        const initial =
                                            p.username
                                                ?.trim()
                                                ?.[0]?.toUpperCase() || "?"

                                        const canMuteParticipant =
                                            canModerateMute &&
                                            !p.isSelf &&
                                            !!p.userId

                                        const canKickParticipant =
                                            !p.isSelf &&
                                            !!p.userId &&
                                            ((isOwner && p.role !== "OWNER") ||
                                                (isAdmin && p.role === "USER"))

                                        const muteParticipantDisabled =
                                            !canMuteParticipant ||
                                            p.isMuted ||
                                            p.role === "OWNER" ||
                                            (isAdmin && p.role !== "USER")

                                        const muteParticipantTitle = !canMuteParticipant
                                            ? p.isSelf
                                                ? p.isMuted
                                                    ? "Your mic is muted"
                                                    : "Your mic is on"
                                                : p.isMuted
                                                  ? "Mic muted"
                                                  : "Mic on"
                                            : p.role === "OWNER"
                                              ? "Cannot mute the room owner"
                                              : p.isMuted
                                                ? "Already muted"
                                                : "Mute participant"

                                                                                const kickParticipantTitle = !canKickParticipant
                                                                                        ? ""
                                                                                        : isAdmin
                                                                                            ? "Kick user from call"
                                                                                            : "Kick from call"

                                        return (
                                            <div
                                                key={p.socketId}
                                                className="flex items-center gap-3 rounded-lg border border-darkHover bg-darkHover p-2"
                                            >
                                                <div
                                                    className={
                                                        "flex h-9 w-9 items-center justify-center rounded-full text-sm font-bold " +
                                                        (p.isCallOwner
                                                            ? "bg-primary text-black"
                                                            : "bg-dark text-gray-200")
                                                    }
                                                    aria-hidden="true"
                                                >
                                                    {initial}
                                                </div>

                                                <div className="min-w-0 flex-1">
                                                    <div className="flex min-w-0 items-center gap-2">
                                                        <span className="truncate text-sm font-semibold">
                                                            {p.username}
                                                            {p.isSelf ? " (You)" : ""}
                                                        </span>
                                                        {p.isCallOwner && (
                                                            <span className="shrink-0 rounded-md bg-dark px-2 py-0.5 text-[10px] font-semibold text-gray-200">
                                                                Host
                                                            </span>
                                                        )}
																{p.role === "OWNER" && (
																	<span className="shrink-0 rounded-md bg-dark px-2 py-0.5 text-[10px] font-semibold text-gray-200">
																		Owner
																	</span>
																)}
                                                    </div>
                                                </div>

                                                <div className="flex items-center gap-2">
                                                    {canMuteParticipant ? (
                                                        <button
                                                            className={
                                                                miniIconButtonBase +
                                                                " " +
                                                                (p.isMuted
                                                                    ? "bg-danger text-white"
                                                                    : "bg-primary text-black hover:opacity-90")
                                                            }
                                                            onClick={() => muteUser(p.userId as string, true)}
                                                            disabled={muteParticipantDisabled}
                                                            aria-label="Mute participant"
                                                            title={muteParticipantTitle}
                                                        >
                                                            {p.isMuted ? (
                                                                <IoMicOff size={18} />
                                                            ) : (
                                                                <IoMic size={18} />
                                                            )}
                                                        </button>
                                                    ) : (
                                                        <div
                                                            className={
                                                                "flex h-9 w-9 items-center justify-center rounded-lg " +
                                                                (p.isMuted
                                                                    ? "bg-danger text-white"
                                                                    : "bg-primary text-black")
                                                            }
                                                            title={muteParticipantTitle}
                                                        >
                                                            {p.isMuted ? (
                                                                <IoMicOff size={18} />
                                                            ) : (
                                                                <IoMic size={18} />
                                                            )}
                                                        </div>
                                                    )}

                                                    {canKickParticipant && (
                                                        <button
                                                            className={
                                                                miniIconButtonBase +
                                                                " bg-danger text-white hover:opacity-90"
                                                            }
                                                            onClick={() => kickUser(p.userId as string)}
                                                            aria-label="Kick from call"
                                                            title={kickParticipantTitle}
                                                        >
                                                            <IoClose size={18} />
                                                        </button>
                                                    )}
                                                </div>
                                            </div>
                                        )
                                    })}
                                </div>
                            )}
                        </div>
                    </div>
                )}
            </div>
        </div>
    )
}

export default GroupCallView
