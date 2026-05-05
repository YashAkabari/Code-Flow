import { WebRTCManager } from "@/services/webrtcManager"
import { CallContextType } from "@/types/call"
import { useAppContext } from "@/context/AppContext"
import { useSocket } from "@/context/SocketContext"
import toast from "react-hot-toast"
import {
  ReactNode,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react"

const CallContext = createContext<CallContextType | null>(null)

export const useCall = (): CallContextType => {
  const context = useContext(CallContext)
  if (!context) {
    throw new Error("useCall must be used within a CallProvider")
  }
  return context
}

export function CallProvider({ children }: { children: ReactNode }) {
  const { socket } = useSocket()
  const { currentUser } = useAppContext()
  const roomId = currentUser?.roomId

  // ✅ SAFE EMIT (CORE FIX)
  const safeEmit = useCallback((event: string, payload?: any, cb?: any) => {
    if (!socket) return
    socket.emit(event, payload, cb)
  }, [socket])

  const [participants, setParticipants] = useState<string[]>([])
  const [callOwnerSocketId, setCallOwnerSocketId] = useState<string | null>(null)
  const [mutedBySocketId, setMutedBySocketId] = useState<Record<string, boolean>>({})

  const [callActive, setCallActive] = useState(false)
  const [callStartedAt, setCallStartedAt] = useState<number | null>(null)

  const [inCall, setInCall] = useState(false)
  const inCallRef = useRef(false)

  useEffect(() => {
    inCallRef.current = inCall
  }, [inCall])

  const [isMuted, setIsMuted] = useState(false)

  const managerRef = useRef<WebRTCManager | null>(new WebRTCManager())

  // =========================
  // 🎯 CORE ACTIONS
  // =========================

  const startCall = useCallback(async () => {
    if (!roomId || !socket) return

    const manager = managerRef.current
    if (!manager) return

    await manager.initLocalStream()
    setInCall(true)
    setIsMuted(false)

    safeEmit("call:mute", { roomId, isMuted: false })

    setCallStartedAt(Date.now())
    safeEmit("call:start", { roomId })
    setCallActive(true)
  }, [roomId, safeEmit, socket])

  const joinCall = useCallback(async () => {
    if (!roomId || !socket) return

    const manager = managerRef.current
    if (!manager) return

    await manager.initLocalStream()
    setInCall(true)
    setIsMuted(false)

    safeEmit("call:mute", { roomId, isMuted: false })

    safeEmit("call:join", { roomId }, (resp: any) => {
      console.log("existing users", resp)
    })
  }, [roomId, safeEmit, socket])

  const leaveCall = useCallback(() => {
    if (roomId) {
      safeEmit("call:leave", { roomId })
    }

    managerRef.current?.cleanup()
    setInCall(false)
    setIsMuted(false)
  }, [roomId, safeEmit])

  const toggleMute = useCallback(() => {
    const manager = managerRef.current
    const stream = manager?.getLocalStream()
    if (!stream || !socket) return

    setIsMuted((prev) => {
      const next = !prev
      stream.getAudioTracks().forEach((t) => (t.enabled = !next))
      safeEmit("call:mute", { roomId, isMuted: next })
      return next
    })
  }, [roomId, safeEmit, socket])

  const endCallForAll = useCallback(async () => {
    if (!roomId || !socket) return

    safeEmit("call:end", { roomId })

    leaveCall()
    setCallActive(false)
    setCallStartedAt(null)
    setParticipants([])
    setMutedBySocketId({})
    setCallOwnerSocketId(null)
  }, [roomId, safeEmit, leaveCall, socket])

  const muteUser = useCallback((userId: string, isMuted: boolean) => {
    if (!roomId || !socket) return
    safeEmit("call:mute-user", { roomId, targetUserId: userId, isMuted })
  }, [roomId, safeEmit, socket])

  const muteAll = useCallback((isMuted: boolean) => {
    if (!roomId || !socket) return
    safeEmit("call:mute-all", { roomId, isMuted })
  }, [roomId, safeEmit, socket])

  const kickUser = useCallback((userId: string) => {
    if (!roomId || !socket) return
    safeEmit("call:kick-user", { roomId, targetUserId: userId })
  }, [roomId, safeEmit, socket])

  // =========================
  // 🔥 SOCKET LISTENERS FIXED
  // =========================

  useEffect(() => {
    if (!socket) return

    const onRinging = ({ ownerSocketId, startedAt }: any) => {
      setCallActive(true)
      setCallOwnerSocketId(ownerSocketId)
      setCallStartedAt(startedAt)
    }

    const onPresence = (state: any) => {
      if (!state) return
      setCallActive(state.isActive)
      if (state.startedAt) setCallStartedAt(state.startedAt)
      if (state.ownerSocketId) setCallOwnerSocketId(state.ownerSocketId)
      
      const newParticipants = (state.participants || []).map((p: any) => p.socketId)
      setParticipants(newParticipants)
      
      const newMuted: Record<string, boolean> = {}
      ;(state.participants || []).forEach((p: any) => {
        newMuted[p.socketId] = p.isMuted
      })
      setMutedBySocketId(newMuted)
    }

    const onKicked = () => {
      leaveCall()
      setCallActive(false)
      toast.error("You were removed from the call.")
    }

    const onForceMute = ({ isMuted: forcedMuted }: any) => {
      setIsMuted(forcedMuted)
      const manager = managerRef.current
      const stream = manager?.getLocalStream()
      if (stream) {
        stream.getAudioTracks().forEach((t) => (t.enabled = !forcedMuted))
      }
    }

    const onRestore = ({ ownerSocketId, startedAt, isMuted: restoredMuted }: any) => {
      setCallActive(true)
      setCallOwnerSocketId(ownerSocketId)
      setCallStartedAt(startedAt)
      setInCall(true)
      setIsMuted(restoredMuted)
    }

    const onJoinedNotify = ({ username }: any) => {
      toast.success(`${username} joined the voice call`)
    }

    const onPeerLeft = ({ peerId }: any) => {
      console.log("peer left", peerId)
    }

    const onEnded = () => {
      leaveCall()
      setCallActive(false)
      setCallStartedAt(null)
      setCallOwnerSocketId(null)
      setParticipants([])
      setMutedBySocketId({})
    }

    socket.on("call:ringing", onRinging)
    socket.on("call:presence", onPresence)
    socket.on("call:kicked", onKicked)
    socket.on("call:force-mute", onForceMute)
    socket.on("call:restore", onRestore)
    socket.on("call:joined-notify", onJoinedNotify)
    socket.on("call:peer-left", onPeerLeft)
    socket.on("call:ended", onEnded)

    return () => {
      socket.off("call:ringing", onRinging)
      socket.off("call:presence", onPresence)
      socket.off("call:kicked", onKicked)
      socket.off("call:force-mute", onForceMute)
      socket.off("call:restore", onRestore)
      socket.off("call:joined-notify", onJoinedNotify)
      socket.off("call:peer-left", onPeerLeft)
      socket.off("call:ended", onEnded)
    }
  }, [socket, leaveCall])

  // =========================

  const value = useMemo(
    () => ({
      startCall,
      joinCall,
      leaveCall,
      endCallForAll,
      muteUser,
      muteAll,
      kickUser,
      toggleMute,
      inCall,
      callActive,
      callStartedAt,
      isMuted,
      participants,
      mutedBySocketId,
      callOwnerSocketId,
    }),
    [
      startCall,
      joinCall,
      leaveCall,
      endCallForAll,
      muteUser,
      muteAll,
      kickUser,
      toggleMute,
      inCall,
      callActive,
      callStartedAt,
      isMuted,
      participants,
      mutedBySocketId,
      callOwnerSocketId,
    ]
  )

  return <CallContext.Provider value={value}>{children}</CallContext.Provider>
}