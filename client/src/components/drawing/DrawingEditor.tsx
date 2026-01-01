import { useAppContext } from "@/context/AppContext"
import { useSocket } from "@/context/SocketContext"
import useWindowDimensions from "@/hooks/useWindowDimensions"
import { SocketEvent } from "@/types/socket"
import { useCallback, useEffect } from "react"
import { HistoryEntry, RecordsDiff, TLRecord, Tldraw, useEditor } from "tldraw"
import { canUserDrawEffective } from "@/utils/manualPermissions"

function DrawingEditor() {
    const { isMobile } = useWindowDimensions()

    return (
        <Tldraw
            inferDarkMode
            forceMobile={isMobile}
            defaultName="Editor"
            className="z-0"
        >
            <ReachEditor />
        </Tldraw>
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
