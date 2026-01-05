import { useAppContext } from "@/context/AppContext"
import { useSocket } from "@/context/SocketContext"
import { useViews } from "@/context/ViewContext"
import useWindowDimensions from "@/hooks/useWindowDimensions"
import { SocketEvent } from "@/types/socket"
import { useCallback, useEffect, useRef, useState } from "react"
import { HistoryEntry, RecordsDiff, TLRecord, Tldraw, useEditor } from "tldraw"
import { canUserDrawEffective } from "@/utils/manualPermissions"
import screenfull from "screenfull"
import toast from "react-hot-toast"
import { RiFullscreenExitLine, RiFullscreenLine } from "react-icons/ri"
import { HiOutlineMenuAlt2 } from "react-icons/hi"

function DrawingEditor() {
    const { isMobile } = useWindowDimensions()
    const { isSidebarOpen, setIsSidebarOpen } = useViews()
    const fullscreenRef = useRef<HTMLDivElement | null>(null)
    const [isFullscreen, setIsFullscreen] = useState(false)

    useEffect(() => {
        if (!screenfull.isEnabled) return
        const onChange = () => setIsFullscreen(screenfull.isFullscreen)
        screenfull.on("change", onChange)
        onChange()
        return () => {
            screenfull.off("change", onChange)
        }
    }, [])

    const toggleFullscreen = useCallback(() => {
        const el = fullscreenRef.current
        if (!el) return

        if (screenfull.isEnabled) {
            if (screenfull.isFullscreen) {
                void screenfull.exit().catch(() => toast.error("Failed to exit fullscreen"))
            } else {
                void screenfull.request(el).catch(() => toast.error("Fullscreen was blocked by the browser"))
            }
            return
        }

        const anyEl = el as any
        const anyDoc = document as any
        try {
            if (anyDoc.fullscreenElement) {
                if (typeof anyDoc.exitFullscreen === "function") {
                    void anyDoc.exitFullscreen()
                }
            } else if (typeof anyEl.requestFullscreen === "function") {
                void anyEl.requestFullscreen()
            } else {
                toast.error("Fullscreen is not supported in this browser")
            }
        } catch {
            toast.error("Fullscreen was blocked by the browser")
        }
    }, [])

    return (
        <div ref={fullscreenRef} className="relative h-full w-full min-h-0 overflow-hidden">
            <button
                type="button"
                onClick={() => setIsSidebarOpen(!isSidebarOpen)}
                className="absolute left-2 top-2 z-20 flex h-9 w-9 items-center justify-center rounded-md bg-transparent text-gray-200 outline-none hover:bg-darkHover hover:text-white lg:hidden"
                aria-label={isSidebarOpen ? "Close sidebar" : "Open sidebar"}
                title={isSidebarOpen ? "Close sidebar" : "Open sidebar"}
            >
                <HiOutlineMenuAlt2 size={18} />
            </button>

            <button
                type="button"
                onClick={toggleFullscreen}
                className="absolute bottom-0 right-11 z-20 flex h-10 w-10 items-center justify-center rounded-md bg-transparent text-gray-200 outline-none hover:bg-darkHover hover:text-white max-sm:bottom-auto max-sm:right-2 max-sm:top-2 max-sm:h-9 max-sm:w-9"
                aria-label={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
                title={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
            >
                {isFullscreen ? (
                    <RiFullscreenExitLine size={isMobile ? 16 : 18} />
                ) : (
                    <RiFullscreenLine size={isMobile ? 16 : 18} />
                )}
            </button>

            <Tldraw inferDarkMode forceMobile={isMobile} defaultName="Editor" className="z-0">
                <ReachEditor />
            </Tldraw>
        </div>
    )
}

function ReachEditor() {
    const editor = useEditor()
    const { drawingData, setDrawingData, setDrawingDirty, room, currentUser } = useAppContext()
    const { socket } = useSocket()

	const selfMember = room?.members?.find((m) => !!currentUser.userId && m.id === currentUser.userId) ?? null
	const canEdit = canUserDrawEffective(room as any, selfMember as any, ((currentUser.role ?? "USER") as any))

    const handleChangeEvent = useCallback(
        (change: HistoryEntry<TLRecord>) => {
            if (!canEdit) return
            const snapshot = change.changes
            // Update the drawing data in the context
            setDrawingData(editor.store.getSnapshot())
            try {
                // mark drawing as dirty until persisted
                setDrawingDirty(true)
            } catch (err) {}
            // Emit the snapshot to the server
            socket.emit(SocketEvent.DRAWING_UPDATE, { snapshot })
        },
        [canEdit, editor.store, setDrawingData, setDrawingDirty, socket],
    )

    // Handle drawing updates from other clients
    const handleRemoteDrawing = useCallback(
        ({ snapshot }: { snapshot: RecordsDiff<TLRecord> }) => {
            editor.store.mergeRemoteChanges(() => {
                const { added, updated, removed } = snapshot

                for (const record of Object.values(added)) {
                    editor.store.put([record])
                }
                for (const [, to] of Object.values(updated)) {
                    editor.store.put([to])
                }
                for (const record of Object.values(removed)) {
                    editor.store.remove([record.id])
                }
            })

            setDrawingData(editor.store.getSnapshot())
        },
        [editor.store, setDrawingData],
    )

    useEffect(() => {
        // Load the drawing data from the context
        if (drawingData && Object.keys(drawingData).length > 0) {
            editor.store.loadSnapshot(drawingData)
        }
    }, [])

	useEffect(() => {
		// Put the editor in read-only mode for viewers.
		try {
			;(editor as any).updateInstanceState?.({ isReadonly: !canEdit })
		} catch {
			// best-effort
		}
	}, [editor, canEdit])

    useEffect(() => {
        // Listen for drawing updates from other clients
        socket.on(SocketEvent.DRAWING_UPDATE, handleRemoteDrawing)

		let cleanupFunction: null | (() => void) = null
		if (canEdit) {
			cleanupFunction = editor.store.listen(handleChangeEvent, {
				source: "user",
				scope: "document",
			})
		}

        // Cleanup
        return () => {
            cleanupFunction?.()
            socket.off(SocketEvent.DRAWING_UPDATE)
        }
    }, [
        drawingData,
        canEdit,
        editor.store,
        handleChangeEvent,
        handleRemoteDrawing,
        socket,
    ])

    return null
}

export default DrawingEditor
