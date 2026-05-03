import { ChatContext as ChatContextType, ChatMessage } from "@/types/chat"
import { SocketEvent } from "@/types/socket"
import { useAppContext } from "./AppContext"
import {
    ReactNode,
    createContext,
    useContext,
    useEffect,
    useState,
} from "react"
import { useSocket } from "./SocketContext"
import { apiUrl } from "@/config/backend"

const ChatContext = createContext<ChatContextType | null>(null)

export const useChatRoom = (): ChatContextType => {
    const context = useContext(ChatContext)
    if (!context) {
        throw new Error("useChatRoom must be used within a ChatContextProvider")
    }
    return context
}

function ChatContextProvider({ children }: { children: ReactNode }) {
    const { socket } = useSocket()
    const { currentUser } = useAppContext()
    const [messages, setMessages] = useState<ChatMessage[]>([])
    const [isNewMessage, setIsNewMessage] = useState<boolean>(false)
    const [lastScrollHeight, setLastScrollHeight] = useState<number>(0)
    // emoji picker state exposed to components
    const [showEmojiPicker, setShowEmojiPicker] = useState<boolean>(false)
    // currently editing message (populate input when set)
    const [editingMessage, setEditingMessage] = useState<ChatMessage | null>(null)

    // receive single incoming message (socket)
    useEffect(() => {
        const handler = (payload: any) => {
            // payload may be { message, clientId } or { message }
            const msg = payload?.message ?? payload
            const clientId = payload?.clientId
            if (!msg) return
            const chatMsg: ChatMessage = {
                id: msg.id?.toString() ?? msg._id?.toString() ?? Math.random().toString(36).slice(2),
                message: msg.message ?? msg.text ?? msg.message,
                username: msg.username ?? msg.senderName ?? msg.senderId ?? "",
                timestamp: msg.timestamp ?? msg.createdAt ?? new Date().toISOString(),
            }
            setMessages((prev) => {
                // if server returned clientId, remove optimistic message with same id
                if (clientId) {
                    const filtered = prev.filter((m) => m.id !== clientId)
                    return [...filtered, chatMsg]
                }
                return [...prev, chatMsg]
            })
            setIsNewMessage(true)
        }
        socket.on(SocketEvent.RECEIVE_MESSAGE, handler)
        // handle message edits
        const editHandler = (payload: any) => {
            const msg = payload?.message ?? payload
            if (!msg) return
            const id = msg.id?.toString() ?? msg._id?.toString()
            setMessages((prev) => prev.map((m) => (m.id === id ? { ...m, message: msg.message ?? m.message, editedAt: msg.editedAt ?? m.editedAt } : m)))
            // clear local editing state if this message was being edited
            setEditingMessage((prev) => (prev && prev.id === id ? null : prev))
        }

        const deleteHandler = (payload: any) => {
            const messageId = payload?.messageId
            if (!messageId) return
			// Spec: remove deleted messages from UI (no optimistic delete)
			setMessages((prev) => prev.filter((m) => m.id !== messageId.toString()))
        }

        socket.on(SocketEvent.MESSAGE_EDITED, editHandler)
        socket.on(SocketEvent.MESSAGE_DELETED, deleteHandler)
        // also hydrate on join-accepted if server sends messages
        socket.on(SocketEvent.JOIN_ACCEPTED, (data: any) => {
            const msgs = data?.messages
            if (Array.isArray(msgs)) {
                const mapped: ChatMessage[] = msgs.map((m: any) => ({
                    id: m._id?.toString() ?? m.id?.toString() ?? Math.random().toString(36).slice(2),
                    message: m.message ?? m.text ?? "",
                    username: m.senderName ?? m.senderId ?? m.username ?? "",
                    timestamp: m.createdAt ?? m.timestamp ?? new Date().toISOString(),
                    editedAt: m.editedAt ? new Date(m.editedAt).toISOString() : undefined,
                    deleted: !!m.deleted,
                }))
                setMessages(mapped)
            }
        })

        return () => {
            socket.off(SocketEvent.RECEIVE_MESSAGE, handler)
            socket.off(SocketEvent.MESSAGE_EDITED)
            socket.off(SocketEvent.MESSAGE_DELETED)
            socket.off(SocketEvent.JOIN_ACCEPTED)
        }
    }, [socket])

    // fetch persisted messages via REST when currentUser.roomId changes
    useEffect(() => {
        const rid = currentUser?.roomId
        if (!rid) return
        fetch(apiUrl(`/api/chats/${encodeURIComponent(rid)}`))
            .then((r) => {
                if (!r.ok) throw new Error(`Failed to fetch persisted messages: ${r.status}`)
                return r.json()
            })
            .then((data: any[]) => {
                const mapped: ChatMessage[] = data.map((m: any) => ({
                    id: m._id?.toString() ?? m.id?.toString() ?? Math.random().toString(36).slice(2),
                    message: m.message ?? m.text ?? "",
                    username: m.senderName ?? m.senderId ?? m.username ?? "",
                    timestamp: m.createdAt ?? m.timestamp ?? new Date().toISOString(),
                    editedAt: m.editedAt ? new Date(m.editedAt).toISOString() : undefined,
                    deleted: !!m.deleted,
                }))
                setMessages(mapped)
            })
            .catch((err) => {
                console.warn("failed to fetch persisted messages", err)
            })
    }, [currentUser?.roomId])

    return (
        <ChatContext.Provider
            value={{
                messages,
                setMessages,
                isNewMessage,
                setIsNewMessage,
                lastScrollHeight,
                setLastScrollHeight,
                showEmojiPicker,
                setShowEmojiPicker,
                editingMessage,
                setEditingMessage,
            }}
        >
            {children}
        </ChatContext.Provider>
    )
}

export { ChatContextProvider }
export default ChatContext
