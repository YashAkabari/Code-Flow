import { useAppContext } from "@/context/AppContext"
import { useFileSystem } from "@/context/FileContext"
import { useSettings } from "@/context/SettingContext"
import { useSocket } from "@/context/SocketContext"
import usePageEvents from "@/hooks/usePageEvents"
import { editorThemes } from "@/resources/Themes"
import { FileSystemItem } from "@/types/file"
import { SocketEvent } from "@/types/socket"
import { color } from "@uiw/codemirror-extensions-color"
import { hyperLink } from "@uiw/codemirror-extensions-hyper-link"
import { LanguageName, loadLanguage } from "@uiw/codemirror-extensions-langs"
import CodeMirror, {
    Extension,
    ViewUpdate,
    scrollPastEnd,
} from "@uiw/react-codemirror"
import { EditorView } from "@codemirror/view"
import { useEffect, useMemo, useState, useRef, useCallback } from "react"
import toast from "react-hot-toast"
import { collaborativeHighlighting, updateRemoteUsers } from "./collaborativeHighlighting"
import { canUserWriteFilesEffective } from "@/utils/manualPermissions"
import { loadRoomAuth } from "@/utils/roomAuth"

function Editor({ readOnly }: { readOnly?: boolean }) {
    const { users, currentUser, room } = useAppContext()
    const { activeFile, setActiveFile } = useFileSystem()
    const { theme, language, fontSize } = useSettings()
    const { socket } = useSocket()
    const [timeOut, setTimeOut] = useState(setTimeout(() => {}, 0))
    const filteredUsers = useMemo(() => {
        const others = users.filter((u) => u.username !== currentUser.username)

        // Only show remote cursors/selections for users in the same active file.
        const sameFile = activeFile?.id
            ? others.filter((u) => (u as any).currentFile === activeFile.id)
            : []

        if (!room?.fileMode) return sameFile

        const membersById = new Map((room?.members || []).map((m) => [m.id, m]))
        return sameFile.filter((u) => {
            const member = membersById.get((u as any).userId)
            const role = ((member?.role || (u as any).role || "USER") as any)
            return canUserWriteFilesEffective(room as any, member as any, role)
        })
    }, [users, currentUser.username, room?.fileMode, room?.members, activeFile?.id])
    const [extensions, setExtensions] = useState<Extension[]>([])
    const editorRef = useRef<any>(null)
    const [lastCursorPosition, setLastCursorPosition] = useState<number>(0)
    const [lastSelection, setLastSelection] = useState<{start?: number, end?: number}>({})
    const cursorMoveTimeoutRef = useRef<NodeJS.Timeout | null>(null)

    const canEdit = useMemo(() => {
        if (readOnly) return false
        if (!room?.fileMode) return true
        const selfId = currentUser.userId || (currentUser.roomId ? loadRoomAuth(currentUser.roomId)?.userId : undefined)
        const selfMember = room?.members.find((m) => m.id === selfId)
        const myRole = (selfMember?.role || currentUser.role || "USER") as any
        return canUserWriteFilesEffective(room as any, selfMember as any, myRole)
    }, [currentUser.role, currentUser.roomId, currentUser.userId, room?.fileMode, room?.members, readOnly])

    const onCodeChange = (code: string, view: ViewUpdate) => {
        if (!activeFile) return
		if (!canEdit) return

        const file: FileSystemItem = { ...activeFile, content: code }
        setActiveFile(file)

        // Get cursor position and selection range
        const selection = view.state?.selection?.main
        const cursorPosition = selection?.head || 0
        const selectionStart = selection?.from
        const selectionEnd = selection?.to

        // Emit cursor and selection data
        socket.emit(SocketEvent.TYPING_START, {
            cursorPosition,
            selectionStart,
            selectionEnd,
            fileId: activeFile.id,
        })
        socket.emit(SocketEvent.FILE_UPDATED, {
            fileId: activeFile.id,
            newContent: code,
        })
        clearTimeout(timeOut)

        const newTimeOut = setTimeout(
            () => socket.emit(SocketEvent.TYPING_PAUSE),
            1000,
        )
        setTimeOut(newTimeOut)
    }

    // Handle cursor/selection changes without typing
    const handleSelectionChange = useCallback((view: ViewUpdate) => {
        if (!canEdit) return
        if (!view.selectionSet) return

        const selection = view.state?.selection?.main
        const cursorPosition = selection?.head || 0
        const selectionStart = selection?.from
        const selectionEnd = selection?.to

        // Check if cursor or selection actually changed
        const cursorChanged = cursorPosition !== lastCursorPosition
        const selectionChanged = selectionStart !== lastSelection.start || selectionEnd !== lastSelection.end

        if (cursorChanged || selectionChanged) {
            setLastCursorPosition(cursorPosition)
            setLastSelection({ start: selectionStart, end: selectionEnd })

            // Clear existing timeout
            if (cursorMoveTimeoutRef.current) {
                clearTimeout(cursorMoveTimeoutRef.current)
            }

            // Debounce cursor move events
            cursorMoveTimeoutRef.current = setTimeout(() => {
                socket.emit(SocketEvent.CURSOR_MOVE, {
                    cursorPosition,
                    selectionStart,
                    selectionEnd,
                    fileId: activeFile?.id ?? null,
                })
            }, 100) // 100ms debounce
        }
    }, [canEdit, lastCursorPosition, lastSelection, socket, activeFile?.id])

    // Listen wheel event to zoom in/out and prevent page reload
    usePageEvents()

    useEffect(() => {
        const extensions = [
            color,
            hyperLink,
            collaborativeHighlighting(),
            EditorView.updateListener.of(handleSelectionChange),
            EditorView.editable.of(canEdit),
            scrollPastEnd(),
        ]
        const langExt = loadLanguage(language.toLowerCase() as LanguageName)
        if (langExt) {
            extensions.push(langExt)
        } else {
            toast.error(
                "Syntax highlighting is unavailable for this language. Please adjust the editor settings; it may be listed under a different name.",
                {
                    duration: 5000,
                },
            )
        }

        setExtensions(extensions)
    }, [language, handleSelectionChange, canEdit])

    // Update remote users when filteredUsers changes
    useEffect(() => {
        if (editorRef.current?.view) {
            editorRef.current.view.dispatch({
                effects: updateRemoteUsers.of(filteredUsers)
            })
        }
    }, [filteredUsers])

    return (
        <CodeMirror
            ref={editorRef}
            theme={editorThemes[theme]}
            onChange={onCodeChange}
            value={activeFile?.content}
            extensions={extensions}
            minHeight="100%"
            maxWidth="100vw"
            style={{
                fontSize: fontSize + "px",
                height: "100%",
            }}
        />
    )
}

export default Editor
