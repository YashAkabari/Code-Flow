import { useAppContext } from "@/context/AppContext"
import { useCall } from "@/context/CallProvider"
import useResponsive from "@/hooks/useResponsive"

function GroupCallView() {
    const { viewHeight } = useResponsive()
    const { currentUser } = useAppContext()
    const { startCall, joinCall, leaveCall, endCallForAll, inCall, callActive } =
        useCall()

    const isOwner = currentUser?.role === "OWNER"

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
            </div>
        </div>
    )
}

export default GroupCallView
