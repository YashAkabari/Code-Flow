import { Dispatch, SetStateAction } from "react"

interface ChatMessage {
    id: string
    message: string
    username: string
    timestamp: string
    editedAt?: string
    deleted?: boolean
}

interface ChatContext {
    messages: ChatMessage[]
    setMessages: (
        messages: ChatMessage[] | ((messages: ChatMessage[]) => ChatMessage[]),
    ) => void
    isNewMessage: boolean
    setIsNewMessage: (isNewMessage: boolean) => void
    lastScrollHeight: number
    setLastScrollHeight: (lastScrollHeight: number) => void
    showEmojiPicker: boolean
    setShowEmojiPicker: Dispatch<SetStateAction<boolean>>
    editingMessage: ChatMessage | null
    setEditingMessage: Dispatch<SetStateAction<ChatMessage | null>>
}

export { ChatContext, ChatMessage }
