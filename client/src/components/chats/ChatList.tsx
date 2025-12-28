import { useAppContext } from "@/context/AppContext"
import { useChatRoom } from "@/context/ChatContext"
import { SyntheticEvent, useEffect, useRef } from "react"
import { formatTimeOnly, formatSeparatorDate } from "@/utils/formateDate"
import { LuPencil, LuTrash2 } from "react-icons/lu"
import { useSocket } from "@/context/SocketContext"
import { SocketEvent } from "@/types/socket"

function ChatList() {
    const {
        messages,
        isNewMessage,
        setIsNewMessage,
        lastScrollHeight,
        setLastScrollHeight,
        setEditingMessage,
        setShowEmojiPicker,
    } = useChatRoom()
    const { currentUser, room } = useAppContext()
    const { socket } = useSocket()
    const messagesContainerRef = useRef<HTMLDivElement | null>(null)

	const isOwner = currentUser.role === "OWNER"
	const isAdmin = currentUser.role === "ADMIN"
	const canModerate = isOwner || isAdmin

    const handleScroll = (e: SyntheticEvent) => {
        const container = e.target as HTMLDivElement
        setLastScrollHeight(container.scrollTop)
    }

    // Scroll to bottom when messages change
    useEffect(() => {
        if (!messagesContainerRef.current) return
        messagesContainerRef.current.scrollTop =
            messagesContainerRef.current.scrollHeight
    }, [messages])

    useEffect(() => {
        if (isNewMessage) {
            setIsNewMessage(false)
        }
        if (messagesContainerRef.current)
            messagesContainerRef.current.scrollTop = lastScrollHeight
    }, [isNewMessage, setIsNewMessage, lastScrollHeight])

    return (
        <div
            className="relative flex-grow overflow-auto rounded-md bg-darkHover p-2"
            ref={messagesContainerRef}
            onScroll={handleScroll}
        >
            {/* Chat messages */}
            {messages.reduce<JSX.Element[]>((acc, message, index) => {
                const prev = messages[index - 1]
                const prevLabel = prev ? formatSeparatorDate(prev.timestamp) : null
                const curLabel = formatSeparatorDate(message.timestamp)

                const now = Date.now()
                const msgTime = new Date(message.timestamp).getTime()
                const isVeryRecent = isNaN(msgTime) ? false : now - msgTime < 3000 // 3s
                // Always show separator for the first message; for others, suppress
                // if the message is very recent to avoid a quick flicker on optimistic send
                if (index === 0 || (!isVeryRecent && curLabel !== prevLabel)) {
                    acc.push(
                        <div key={`sep-${index}`} className="my-3 flex items-center justify-center">
                            <div className="px-3 py-1 rounded-full bg-gray-200 text-gray-700 text-xs">{curLabel}</div>
                        </div>,
                    )
                }

                acc.push(
                    <div
                        key={`msg-${index}`}
                        className={
                            "mb-2 w-[80%] break-words rounded-md bg-dark px-3 pt-2 pb-3 relative" +
                            (message.username === currentUser.username ? " ml-auto " : "")
                        }
                    >
                        <div className="flex items-center justify-between">
                            <span className="text-xs text-primary">{message.username}</span>
                            {(() => {
                                const isSelfMessage = message.username === currentUser.username
                                // Best-effort sender role detection from authoritative room state
                                const senderRole = room?.members?.find((m) => m.name === message.username)?.role
                                const canDelete =
                                    isOwner ||
                                    (isAdmin && senderRole !== "OWNER") ||
                                    (!canModerate && isSelfMessage)

                                // Show actions if user can edit (self) or can delete under current rules
                                if (!isSelfMessage && !canDelete) return null

                                return (
                                <div className="flex items-center gap-2">
                                    {message.username === currentUser.username && (
                                        <button
                                            title="Edit"
                                            className="p-1 text-gray-400 hover:text-primary"
                                            onClick={() => {
                                                setEditingMessage(message)
                                                setShowEmojiPicker(false)
                                        }}
                                        >
                                            <LuPencil size={14} />
                                        </button>
                                    )}
                                    {canDelete && (
                                        <button
                                            title="Delete"
                                            className="p-1 text-gray-400 hover:text-red-500"
                                            onClick={() => {
                                                if (!confirm("Delete this message for everyone?")) return
                                                socket.emit(SocketEvent.DELETE_MESSAGE, { messageId: message.id })
                                            }}
                                        >
                                            <LuTrash2 size={14} />
                                        </button>
                                    )}
                                </div>
                            )
                        })()}
                        </div>
                        <p className="py-1">{message.message}</p>
                        <span className="absolute right-2 bottom-1 text-[10px] text-gray-400">
                            {formatTimeOnly(message.timestamp)}
                        </span>
                    </div>,
                )

                return acc
            }, [])}
        </div>
    )
}

export default ChatList
