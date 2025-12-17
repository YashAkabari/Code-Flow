import { useAppContext } from "@/context/AppContext"
import { useChatRoom } from "@/context/ChatContext"
import { useSocket } from "@/context/SocketContext"
import { ChatMessage } from "@/types/chat"
import { SocketEvent } from "@/types/socket"
import { FormEvent, useEffect, useRef, useState } from "react"
import { LuSendHorizontal, LuSmile } from "react-icons/lu"
import { v4 as uuidV4 } from "uuid"

import Picker from "@emoji-mart/react"
import data from "@emoji-mart/data"

function ChatInput() {
    const { currentUser } = useAppContext()
    const { socket } = useSocket()
    const { setMessages, showEmojiPicker, setShowEmojiPicker, editingMessage, setEditingMessage } = useChatRoom()
    const inputRef = useRef<HTMLInputElement | null>(null)
    const pickerRef = useRef<HTMLDivElement | null>(null)
    const emojiBtnRef = useRef<HTMLButtonElement | null>(null)
    const [inputValue, setInputValue] = useState("")

    const handleSendMessage = (e: FormEvent<HTMLFormElement>) => {
        e.preventDefault()

        const inputVal = inputValue.trim()
        if (!inputVal) return

        // if editing, emit edit event
        if (editingMessage) {
            const messageId = editingMessage.id
            socket.emit(SocketEvent.EDIT_MESSAGE, { messageId, newText: inputVal })
            // optimistic update
            setMessages((prev) => prev.map((m) => (m.id === messageId ? { ...m, message: inputVal, editedAt: new Date().toISOString() } : m)))
            setEditingMessage(null)
            setInputValue("")
            setShowEmojiPicker(false)
            return
        }

        const message: ChatMessage = {
            id: uuidV4(),
            message: inputVal,
            username: currentUser.username,
            timestamp: new Date().toISOString(),
        }

        socket.emit(SocketEvent.SEND_MESSAGE, { message, clientId: message.id })
        setMessages((prev) => [...prev, message])

        setInputValue("")

        setShowEmojiPicker(false)
    }

    const handleEmojiSelect = (emoji: any) => {
        if (!inputRef.current) return
        const start = inputRef.current.selectionStart ?? inputValue.length
        const end = inputRef.current.selectionEnd ?? start
        const next = inputValue.slice(0, start) + emoji.native + inputValue.slice(end)
        setInputValue(next)
        // restore caret after DOM update
        requestAnimationFrame(() => {
            const pos = start + emoji.native.length
            inputRef.current?.focus()
            inputRef.current?.setSelectionRange(pos, pos)
        })
    }

    useEffect(() => {
        if (editingMessage) {
            setInputValue(editingMessage.message)
            requestAnimationFrame(() => inputRef.current?.focus())
        }
    }, [editingMessage])

    // close emoji picker when clicking outside or pressing Escape
    useEffect(() => {
        function onDocMouseDown(e: MouseEvent) {
            if (!showEmojiPicker) return
            const target = e.target as Node
            if (pickerRef.current && pickerRef.current.contains(target)) return
            if (emojiBtnRef.current && emojiBtnRef.current.contains(target)) return
            if (inputRef.current && inputRef.current.contains(target)) return
            setShowEmojiPicker(false)
        }

        function onKeyDown(e: KeyboardEvent) {
            if (e.key === "Escape" && showEmojiPicker) setShowEmojiPicker(false)
        }

        document.addEventListener("mousedown", onDocMouseDown)
        document.addEventListener("keydown", onKeyDown)
        return () => {
            document.removeEventListener("mousedown", onDocMouseDown)
            document.removeEventListener("keydown", onKeyDown)
        }
    }, [showEmojiPicker, setShowEmojiPicker])

    return (
        <div className="relative">
            {showEmojiPicker && (
                <div className="absolute bottom-14 left-0 z-50" ref={pickerRef} onMouseDown={(e) => e.preventDefault()}>
                    <Picker data={data} onEmojiSelect={handleEmojiSelect} />
                </div>
            )}

            <form
                onSubmit={handleSendMessage}
                className="flex items-center gap-2 rounded-md border border-primary"
            >
                <button
                    type="button"
                    ref={emojiBtnRef}
                    className="p-2 text-gray-400 hover:text-primary"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setShowEmojiPicker((prev) => !prev)}
                >
                    <LuSmile size={22} />
                </button>

                <input
                    type="text"
                    ref={inputRef}
                    value={inputValue}
                    onChange={(e) => setInputValue(e.target.value)}
                    className="w-full flex-grow bg-dark p-2 outline-none"
                    placeholder="Enter a message..."
                />

                <button
                    className="flex items-center justify-center rounded-r-md bg-primary p-2 text-black"
                    type="submit"
                >
                    <LuSendHorizontal size={24} />
                </button>
            </form>
        </div>
    )
}

export default ChatInput
