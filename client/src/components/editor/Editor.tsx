import { useAppContext } from "@/context/AppContext"
import { useFileSystem } from "@/context/FileContext"
import { useSettings } from "@/context/SettingContext"
import { useSocket } from "@/context/SocketContext"
import usePageEvents from "@/hooks/usePageEvents"
import { useCollaborativeFileSession } from "@/hooks/useCollaborativeFileSession"
import { editorThemes } from "@/resources/Themes"
import { FileSystemItem } from "@/types/file"
import { SocketEvent } from "@/types/socket"
import { canUserWriteFilesEffective } from "@/utils/manualPermissions"
import { loadRoomAuth } from "@/utils/roomAuth"
import { color } from "@uiw/codemirror-extensions-color"
import { hyperLink } from "@uiw/codemirror-extensions-hyper-link"
import { LanguageName, loadLanguage } from "@uiw/codemirror-extensions-langs"
import { basicSetup } from "codemirror"
import { Extension, EditorState } from "@codemirror/state"
import { EditorView, ViewUpdate, scrollPastEnd } from "@codemirror/view"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import toast from "react-hot-toast"
// y-codemirror.next is used via the collaboration hook; no direct annotation import here
import { collaborativeHighlighting, updateRemoteUsers } from "./collaborativeHighlighting"
import { USER_CONNECTION_STATUS } from "@/types/user"
import * as Y from "yjs"

function Editor({ readOnly }: { readOnly?: boolean }) {
    const { currentUser, room } = useAppContext()
    const { activeFile, setActiveFile, updateFileContent } = useFileSystem()
    const { theme, language, fontSize } = useSettings()
    const { socket } = useSocket()
    const editorContainerRef = useRef<HTMLDivElement | null>(null)
    const editorViewRef = useRef<EditorView | null>(null)
    const activeFileRef = useRef<FileSystemItem | null>(activeFile)
    const canEditRef = useRef(true)
    const typingPauseTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
    const cursorMoveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
    const lastCursorPositionRef = useRef<number>(0)
    const lastSelectionRef = useRef<{ start?: number; end?: number }>({})
    const [extensions, setExtensions] = useState<Extension[]>([])
    const collaboration = useCollaborativeFileSession({
        fileId: activeFile?.id,
        initialContent: activeFile?.content || "",
    })

    useEffect(() => {
        activeFileRef.current = activeFile
    }, [activeFile])

    const canEdit = useMemo(() => {
        if (readOnly) return false
        if (!room?.fileMode) return true
        const selfId = currentUser.userId || (currentUser.roomId ? loadRoomAuth(currentUser.roomId)?.userId : undefined)
        const selfMember = room?.members.find((m) => m.id === selfId)
        const myRole = (selfMember?.role || currentUser.role || "USER") as any
        return canUserWriteFilesEffective(room as any, selfMember as any, myRole)
    }, [currentUser.role, currentUser.roomId, currentUser.userId, room?.fileMode, room?.members, readOnly])

    useEffect(() => {
        canEditRef.current = canEdit
    }, [canEdit])

    const handleEditorUpdate = useCallback((update: ViewUpdate) => {
        const currentFile = activeFileRef.current
        if (!currentFile) return

        if (update.docChanged) {
            const code = update.state.doc.toString()
            setActiveFile({
                ...currentFile,
                content: code,
            })
            updateFileContent(currentFile.id, code)

            if (canEditRef.current) {
                const selection = update.state.selection.main
                const cursorPosition = selection.head || 0
                const selectionStart = selection.from
                const selectionEnd = selection.to

                socket.emit(SocketEvent.TYPING_START, {
                    cursorPosition,
                    selectionStart,
                    selectionEnd,
                    fileId: currentFile.id,
                })

                if (typingPauseTimeoutRef.current) {
                    clearTimeout(typingPauseTimeoutRef.current)
                }

                typingPauseTimeoutRef.current = setTimeout(() => {
                    socket.emit(SocketEvent.TYPING_PAUSE)
                }, 1000)
            }
        }

        if (!canEditRef.current || !update.selectionSet) {
            return
        }

        const selection = update.state.selection.main
        const cursorPosition = selection.head || 0
        const selectionStart = selection.from
        const selectionEnd = selection.to

        const cursorChanged = cursorPosition !== lastCursorPositionRef.current
        const selectionChanged = selectionStart !== lastSelectionRef.current.start || selectionEnd !== lastSelectionRef.current.end

        if (!cursorChanged && !selectionChanged) {
            return
        }

        lastCursorPositionRef.current = cursorPosition
        lastSelectionRef.current = { start: selectionStart, end: selectionEnd }

        if (cursorMoveTimeoutRef.current) {
            clearTimeout(cursorMoveTimeoutRef.current)
        }

        cursorMoveTimeoutRef.current = setTimeout(() => {
            socket.emit(SocketEvent.CURSOR_MOVE, {
                cursorPosition,
                selectionStart,
                selectionEnd,
                fileId: currentFile.id,
            })
        }, 100)
    }, [setActiveFile, socket])

    // Listen wheel event to zoom in/out and prevent page reload
    usePageEvents()

    useEffect(() => {
        const nextExtensions: Extension[] = [
            basicSetup,
        ]

        // Ensure Yjs binding runs early so it controls the document state
        if (collaboration.yjsExtension) {
            nextExtensions.push(collaboration.yjsExtension)
        }

        // Add remote user highlighting (reads from state effect)
        nextExtensions.push(...collaborativeHighlighting())

        nextExtensions.push(
            color,
            hyperLink,
            EditorView.lineWrapping,
            EditorView.updateListener.of(handleEditorUpdate),
            EditorView.editable.of(canEdit),
            scrollPastEnd(),
        )

        const langExt = loadLanguage(language.toLowerCase() as LanguageName)
        if (langExt) {
            nextExtensions.push(langExt)
        } else {
            toast.error(
                "Syntax highlighting is unavailable for this language. Please adjust the editor settings; it may be listed under a different name.",
                {
                    duration: 5000,
                },
            )
        }

        nextExtensions.push(editorThemes[theme])
        setExtensions(nextExtensions)
    }, [language, theme, canEdit, handleEditorUpdate, collaboration.yjsExtension])

    useEffect(() => {
        const parent = editorContainerRef.current
        if (!parent) return

        if (!activeFile) {
            editorViewRef.current?.destroy()
            editorViewRef.current = null
            return
        }

        if (extensions.length === 0) return

        const initialDoc = collaboration.yText ? collaboration.yText.toString() : (activeFile.content || "")
        const state = EditorState.create({
            doc: initialDoc,
            extensions,
        })

        const view = new EditorView({
            state,
            parent,
        })

        editorViewRef.current = view

        // Wire awareness -> Editor decorations
        const awareness = collaboration.awareness
        if (awareness) {
            const onAwarenessChange = () => {
                try {
                    const states = awareness.getStates()
                    const uniqueUsers = new Map<string, any>()
                    for (const [clientId, st] of states) {
                        if (clientId === awareness.doc.clientID) continue
                        if (!st || !st.user) continue
                        const u = st.user

                        const uUserId = u.userId || null
                        const uUsername = u.name || u.username || ""

                        // Skip showing the current user's own cursor/caret (including old connections on reload)
                        const selfUserId = currentUser.userId || null
                        const selfUsername = currentUser.username || ""

                        if (selfUserId && uUserId === selfUserId) continue
                        if (uUsername.toLowerCase() === selfUsername.toLowerCase()) continue

                        const userKey = uUserId || uUsername.toLowerCase()

                        // attempt to extract cursor/selection info from common fields
                        let cursorPosition = -1
                        let selectionStart: number | undefined = undefined
                        let selectionEnd: number | undefined = undefined

                        if (st.cursor && st.cursor.anchor && st.cursor.head) {
                            try {
                                const ydoc = awareness.doc
                                const ytext = ydoc.getText("content")
                                const anchor = Y.createAbsolutePositionFromRelativePosition(st.cursor.anchor, ydoc)
                                const head = Y.createAbsolutePositionFromRelativePosition(st.cursor.head, ydoc)
                                if (anchor && head && anchor.type === ytext && head.type === ytext) {
                                    cursorPosition = head.index
                                    selectionStart = Math.min(anchor.index, head.index)
                                    selectionEnd = Math.max(anchor.index, head.index)
                                }
                            } catch (e) {
                                console.debug("failed to extract Yjs relative positions", e)
                            }
                        } else if (typeof st.cursor === "number") {
                            cursorPosition = st.cursor
                        } else if (st.selection && typeof st.selection.anchor === "number") {
                            const a = st.selection.anchor
                            const h = st.selection.head ?? a
                            selectionStart = Math.min(a, h)
                            selectionEnd = Math.max(a, h)
                            cursorPosition = h
                        } else if (st.selection && typeof st.selection.from === "number") {
                            selectionStart = st.selection.from
                            selectionEnd = st.selection.to
                            cursorPosition = st.selection.to
                        }

                        const userData = {
                            username: uUsername || "Anonymous",
                            roomId: currentUser.roomId || "",
                            userId: uUserId || undefined,
                            role: u.role || undefined,
                            status: USER_CONNECTION_STATUS.ONLINE,
                            cursorPosition: cursorPosition >= 0 ? cursorPosition : 0,
                            typing: !!st.typing,
                            currentFile: activeFile?.id ?? null,
                            socketId: String(clientId),
                            selectionStart,
                            selectionEnd,
                        }

                        const existing = uniqueUsers.get(userKey)
                        if (!existing || userData.cursorPosition > 0 || String(clientId) > existing.socketId) {
                            uniqueUsers.set(userKey, userData)
                        }
                    }

                    view.dispatch({ effects: updateRemoteUsers.of(Array.from(uniqueUsers.values())) })
                } catch (e) {
                    console.debug("awareness mapping failed", e)
                }
            }

            awareness.on("change", onAwarenessChange)
            // trigger initial mapping
            onAwarenessChange()

            // cleanup when view is destroyed
            const origDestroy = view.destroy
            view.destroy = function () {
                try {
                    awareness.off("change", onAwarenessChange)
                } catch (e) {
                    /* ignore */
                }
                // call original
                origDestroy.call(view)
            }
        }

        return () => {
            view.destroy()
            if (editorViewRef.current === view) {
                editorViewRef.current = null
            }
        }
    }, [activeFile?.id, extensions])

    useEffect(() => {
        return () => {
            if (typingPauseTimeoutRef.current) {
                clearTimeout(typingPauseTimeoutRef.current)
            }
            if (cursorMoveTimeoutRef.current) {
                clearTimeout(cursorMoveTimeoutRef.current)
            }
            editorViewRef.current?.destroy()
        }
    }, [])

    return (
        <div
            ref={editorContainerRef}
            className="h-full w-full"
            style={{
                fontSize: fontSize + "px",
            }}
        />
    )
}

export default Editor
