import { useAppContext } from "@/context/AppContext"
import { useSocket } from "@/context/SocketContext"
import { SocketEvent } from "@/types/socket"
import { USER_STATUS } from "@/types/user"
import { ChangeEvent, FormEvent, useEffect, useRef } from "react"
import { toast } from "react-hot-toast"
import { useLocation, useNavigate } from "react-router-dom"
import { v4 as uuidv4 } from "uuid"
import logoMark from "@/assets/logo-mark.svg"
import { FiPlus } from "react-icons/fi"
import { loadRoomAuth } from "@/utils/roomAuth"

const ProfessionalFormComponent = () => {
    const location = useLocation()
    const { currentUser, setCurrentUser, status, setStatus } = useAppContext()
    const { socket } = useSocket()

    const usernameRef = useRef<HTMLInputElement | null>(null)
    const navigate = useNavigate()

    const createNewRoomId = () => {
        setCurrentUser({ ...currentUser, roomId: uuidv4() })
        toast.success("Created a new Room Id")
        usernameRef.current?.focus()
    }

    const handleInputChanges = (e: ChangeEvent<HTMLInputElement>) => {
        const name = e.target.name
        const value = e.target.value
        setCurrentUser({ ...currentUser, [name]: value })
    }

    const validateForm = () => {
        const roomId = currentUser.roomId.trim()
        if (currentUser.username.trim().length === 0) {
            toast.error("Enter your username")
            return false
        } else if (roomId.length === 0) {
            toast.error("Enter a room id")
            return false
        } else if (roomId.length < 5) {
            toast.error("ROOM Id must be at least 5 characters long")
            return false
        } else if (!/^[a-zA-Z0-9_-]{5,64}$/.test(roomId)) {
            toast.error("Room ID can only contain letters, numbers, underscores, or hyphens")
            return false
        } else if (currentUser.username.trim().length < 3) {
            toast.error("Username must be at least 3 characters long")
            return false
        }
        return true
    }

    const joinRoom = (e: FormEvent<HTMLFormElement>) => {
        e.preventDefault()
        if (status === USER_STATUS.ATTEMPTING_JOIN) return
        if (!validateForm()) return
        toast.loading("Joining room...")
        setStatus(USER_STATUS.ATTEMPTING_JOIN)

        // If we have a persisted token for this room, prefer token-based join.
        const persisted = loadRoomAuth(currentUser.roomId)
        if (persisted?.token) {
            socket.emit(SocketEvent.JOIN_REQUEST, {
                roomId: currentUser.roomId,
                token: persisted.token,
                username: currentUser.username,
            })
            return
        }

        socket.emit(SocketEvent.JOIN_REQUEST, currentUser)
    }

    useEffect(() => {
        if (currentUser.roomId.length > 0) return
        if (location.state?.roomId) {
            setCurrentUser({ ...currentUser, roomId: location.state.roomId })
            if (currentUser.username.length === 0) {
                toast.success("Enter your username")
            }
        }
    }, [currentUser, location.state?.roomId, setCurrentUser])

    useEffect(() => {
        if (status === USER_STATUS.DISCONNECTED && !socket.connected) {
            socket.connect()
            return
        }

        const isRedirect = sessionStorage.getItem("redirect") || false

        if (status === USER_STATUS.JOINED && !isRedirect) {
            const username = currentUser.username
            sessionStorage.setItem("redirect", "true")
            navigate(`/editor/${currentUser.roomId}`, {
                state: {
                    username,
                },
            })
        } else if (status === USER_STATUS.JOINED && isRedirect) {
            sessionStorage.removeItem("redirect")
            setStatus(USER_STATUS.DISCONNECTED)
            socket.disconnect()
            socket.connect()
        }
    }, [currentUser, location.state?.redirect, navigate, setStatus, socket, status])

    return (
        <div className="w-full max-w-[460px] p-4 sm:p-8">
            <div className="w-full bg-[#212429] border border-[rgba(255,255,255,0.04)] p-8 rounded-3xl shadow-[0_8px_30px_rgba(2,6,23,0.6)] backdrop-blur-md">
                <div className="flex flex-col items-center text-center mb-6">
                    <div className="flex items-center gap-3 mb-2">
                        <img src={logoMark} alt="Code Flow mark" className="w-10 h-10 sm:w-12 sm:h-12 object-contain" />
                        <h1 className="text-2xl sm:text-3xl font-bold text-white">Code Flow</h1>
                    </div>
                    <p className="text-sm text-gray-400 mt-1">Code, Chat and Collaborate. It's all in Flow.</p>
                </div>

                <form onSubmit={joinRoom} className="space-y-5">
                    <div>
                        <label className="text-sm text-gray-300 mb-2 block">Room Id</label>
                        <input
                            type="text"
                            name="roomId"
                            placeholder="Room Id"
                            className="w-full bg-[rgba(255,255,255,0.02)] border border-[rgba(74,222,128,0.08)] text-white px-4 py-3 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#4ade80] focus:shadow-[0_0_30px_rgba(74,222,128,0.12)] transition-all placeholder:text-gray-500"
                            onChange={handleInputChanges}
                            value={currentUser.roomId}
                        />
                    </div>

                    <div>
                        <label className="text-sm text-gray-300 mb-2 block">Username</label>
                        <input
                            type="text"
                            name="username"
                            placeholder="Username"
                            className="w-full bg-[rgba(255,255,255,0.02)] border border-[rgba(255,255,255,0.03)] text-white px-4 py-3 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#4ade80] focus:shadow-[0_0_20px_rgba(74,222,128,0.08)] transition-all placeholder:text-gray-500"
                            onChange={handleInputChanges}
                            value={currentUser.username}
                            ref={usernameRef}
                        />
                    </div>

                    <div>
                        <button
                            type="submit"
                            className="w-full bg-[#4ade80] hover:bg-[#3bc76e] text-black font-semibold py-3 rounded-full text-lg shadow-[0_10px_30px_rgba(74,222,128,0.2)] transition-colors"
                        >
                            Join
                        </button>
                    </div>
                </form>

                <div className="mt-6 text-center">
                    <button
                        onClick={createNewRoomId}
                        className="inline-flex items-center gap-2 text-sm text-[#4ade80] hover:underline"
                    >
                        <FiPlus className="text-[#4ade80]" />
                        <span>Generate Unique Room Id</span>
                    </button>
                </div>
            </div>
        </div>
    )
}

export default ProfessionalFormComponent
