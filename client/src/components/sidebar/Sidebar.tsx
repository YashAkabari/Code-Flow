import SidebarButton from "@/components/sidebar/sidebar-views/SidebarButton"
import { useAppContext } from "@/context/AppContext"
import { useSocket } from "@/context/SocketContext"
import { useViews } from "@/context/ViewContext"
import useResponsive from "@/hooks/useResponsive"
import useWindowDimensions from "@/hooks/useWindowDimensions"
import { ACTIVITY_STATE } from "@/types/app"
import { SocketEvent } from "@/types/socket"
import { VIEWS } from "@/types/view"
import { canUserDrawEffective } from "@/utils/manualPermissions"
import { IoCodeSlash, IoEye } from "react-icons/io5"
import { MdOutlineDraw } from "react-icons/md"
import cn from "classnames"
import { Tooltip } from 'react-tooltip'
import { useEffect, useState } from 'react'
import { tooltipStyles, buttonStyles } from "./tooltipStyles"
import ActivityLogs from "@/components/AuditLogs/ActivityLogs"

function Sidebar() {
    const {
        activeView,
        isSidebarOpen,
        viewComponents,
        viewIcons,
        setActiveView,
        setIsSidebarOpen,
    } = useViews()
    const { minHeightReached } = useResponsive()
    const { activityState, setActivityState, currentUser, room } = useAppContext()
    const { socket } = useSocket()
    const { isMobile } = useWindowDimensions()
    const [showTooltip, setShowTooltip] = useState(true)
    const [showActivityLogs, setShowActivityLogs] = useState(false)

    useEffect(() => {
        if (!isMobile || !isSidebarOpen) return

        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === "Escape") {
                setIsSidebarOpen(false)
            }
        }

        window.addEventListener("keydown", onKeyDown)
        return () => window.removeEventListener("keydown", onKeyDown)
    }, [isMobile, isSidebarOpen, setIsSidebarOpen])

    useEffect(() => {
        const canSeeAdmin = currentUser.role === "ADMIN" || currentUser.role === "OWNER"
        if (!canSeeAdmin && activeView === VIEWS.ADMIN) {
            setActiveView(VIEWS.FILES)
        }
    }, [activeView, currentUser.role, setActiveView])

    const selfMember = room?.members?.find((m) => !!currentUser.userId && m.id === currentUser.userId) ?? null
    const canDraw = canUserDrawEffective(room as any, selfMember as any, ((currentUser.role ?? "USER") as any))


    const changeState = () => {
        setShowTooltip(false)
        if (activityState === ACTIVITY_STATE.CODING) {
            setActivityState(ACTIVITY_STATE.DRAWING)
            socket.emit(SocketEvent.REQUEST_DRAWING)
        } else {
            setActivityState(ACTIVITY_STATE.CODING)
        }

        if (isMobile) {
            setIsSidebarOpen(false)
        }
    }

    const overlayBottomClass = minHeightReached ? "bottom-0" : "bottom-[50px]"

    return (
        <aside className="flex w-full md:h-full md:max-h-full md:min-h-full md:w-auto">
            <div
                className={cn(
                    "fixed bottom-0 left-0 z-50 flex h-[50px] w-full flex-nowrap gap-2 self-end overflow-x-auto overflow-y-hidden border-t border-darkHover bg-dark p-2 md:static md:h-full md:w-[50px] md:min-w-[50px] md:flex-col md:border-r md:border-t-0 md:gap-4 md:overflow-hidden md:p-2 md:pt-4",
                    {
                        hidden: minHeightReached,
                    },
                )}
            >
                <SidebarButton
                    viewName={VIEWS.FILES}
                    icon={viewIcons[VIEWS.FILES]}
                />
                <SidebarButton
                    viewName={VIEWS.CHATS}
                    icon={viewIcons[VIEWS.CHATS]}
                />
                <SidebarButton
                    viewName={VIEWS.CALL}
                    icon={viewIcons[VIEWS.CALL]}
                />
                <SidebarButton
                    viewName={VIEWS.COPILOT}
                    icon={viewIcons[VIEWS.COPILOT]}
                />
                <SidebarButton
                    viewName={VIEWS.RUN}
                    icon={viewIcons[VIEWS.RUN]}
                />
                <SidebarButton
                    viewName={VIEWS.CLIENTS}
                    icon={viewIcons[VIEWS.CLIENTS]}
                />

                {/* Admin tab should only show when server-provided role is ADMIN/OWNER */}
                {(currentUser.role === "ADMIN" || currentUser.role === "OWNER") && (
                    <SidebarButton
                        viewName={VIEWS.ADMIN}
                        icon={viewIcons[VIEWS.ADMIN]}
                    />
                )}
                <SidebarButton
                    viewName={VIEWS.SETTINGS}
                    icon={viewIcons[VIEWS.SETTINGS]}
                />

                {/* Activity Logs Button - Only for Owner/Admin */}
                {(currentUser.role === "ADMIN" || currentUser.role === "OWNER") && (
                    <div className="relative flex flex-col items-center">
                        <button
                            className={`${buttonStyles.base} ${buttonStyles.hover}`}
                            onClick={() => setShowActivityLogs(true)}
                            data-tooltip-id="activity-logs-tooltip"
                            data-tooltip-content="Activity Logs"
                        >
                            <div className="flex items-center justify-center">
                                <IoEye size={28} />
                            </div>
                        </button>
                        <Tooltip
                            id="activity-logs-tooltip"
                            place="right"
                            offset={25}
                            className="!z-50"
                            style={tooltipStyles}
                            noArrow={false}
                            positionStrategy="fixed"
                            float={true}
                        />
                    </div>
                )}

                {/* Button to change activity state coding or drawing */}
                <div className="flex h-fit items-center justify-center">
                    <button
                        className="justify-cente flex items-center rounded p-1.5 transition-colors duration-200 ease-in-out hover:bg-[#3D404A] disabled:cursor-not-allowed disabled:opacity-50"
                        onClick={changeState}
                        onMouseEnter={() => setShowTooltip(true)}
                        data-tooltip-id="activity-state-tooltip"
                        data-tooltip-content={
                            activityState === ACTIVITY_STATE.CODING
                                ? (canDraw ? "Switch to Drawing Mode" : "View drawing (read-only)")
                                : "Switch to Coding Mode"
                        }
                    >
                        {activityState === ACTIVITY_STATE.CODING ? (
                            <MdOutlineDraw size={30} />
                        ) : (
                            <IoCodeSlash size={30} />
                        )}
                    </button>
                    {showTooltip && (
                        <Tooltip
                            id="activity-state-tooltip"
                            place="right"
                            offset={15}
                            className="!z-50"
                            style={tooltipStyles}
                            noArrow={false}
                            positionStrategy="fixed"
                            float={true}
                        />
                    )}
                </div>
            </div>

            {/* Activity Logs Modal Overlay */}
            {showActivityLogs && room?.roomId && (
                <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
                    <div className="h-[80vh] w-full max-w-2xl overflow-hidden rounded-xl bg-gray-900 shadow-2xl">
                        <ActivityLogs roomId={room.roomId} onClose={() => setShowActivityLogs(false)} />
                    </div>
                </div>
            )}

            {/* Tablet/Desktop sidebar content (keeps existing behavior) */}
            <div
                className="absolute left-0 top-0 z-20 hidden h-full w-full flex-col overflow-y-auto bg-dark md:static md:flex md:min-w-[300px]"
                style={isSidebarOpen ? {} : { display: "none" }}
            >
                {viewComponents[activeView]}
            </div>

            {/* Mobile overlay drawer */}
            <div className="md:hidden">
                <div
                    className={cn(
                        `fixed left-0 right-0 top-0 ${overlayBottomClass} z-[55] bg-black/40 transition-opacity duration-200`,
                        {
                            "pointer-events-none opacity-0": !isSidebarOpen,
                            "pointer-events-auto opacity-100": isSidebarOpen,
                        },
                    )}
                    onClick={() => setIsSidebarOpen(false)}
                    aria-hidden="true"
                />

                <div
                    className={cn(
                        `fixed left-0 top-0 ${overlayBottomClass} z-[60] w-[85vw] max-w-[360px] overflow-y-auto border-r border-darkHover bg-dark transition-transform duration-200 ease-out`,
                        {
                            "-translate-x-full": !isSidebarOpen,
                            "translate-x-0": isSidebarOpen,
                        },
                    )}
                    role="dialog"
                    aria-modal="true"
                    aria-label="Sidebar"
                >
                    {viewComponents[activeView]}
                </div>
            </div>
        </aside>
    )
}

export default Sidebar
