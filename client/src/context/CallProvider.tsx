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
  const [userIdBySocketId, setUserIdBySocketId] = useState<Record<string, string>>({})
  const [usernameByUserId, setUsernameByUserId] = useState<Record<string, string>>({})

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

  const leaveCall = useCallback((emitEvent = true) => {
    if (roomId && emitEvent) {
      safeEmit("call:leave", { roomId })
    }

    managerRef.current?.cleanup()
    setInCall(false)
    if (roomId) localStorage.removeItem(`inCall:${roomId}`)
    setIsMuted(false)
  }, [roomId, safeEmit])

  const startCall = useCallback(async () => {
    if (!roomId || !socket) return

    const manager = managerRef.current
    if (!manager) return

    try {
      await manager.initLocalStream()
    } catch (err: any) {
      console.error("[webrtc] failed to get local audio stream:", err)
      const msg = err?.message || ""
      if (msg.includes("not supported") || msg.includes("HTTPS")) {
        toast.error("Voice calls require a secure context (HTTPS or localhost).")
      } else {
        toast.error("Microphone access is required to start the voice call.")
      }
      return
    }

    setInCall(true)
    if (roomId) localStorage.setItem(`inCall:${roomId}`, "true")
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

    try {
      await manager.initLocalStream()
    } catch (err: any) {
      console.error("[webrtc] failed to get local audio stream:", err)
      const msg = err?.message || ""
      if (msg.includes("not supported") || msg.includes("HTTPS")) {
        toast.error("Voice calls require a secure context (HTTPS or localhost).")
      } else {
        toast.error("Microphone access is required to join the voice call.")
      }
      return
    }

    setInCall(true)
    if (roomId) localStorage.setItem(`inCall:${roomId}`, "true")
    setIsMuted(false)

    safeEmit("call:mute", { roomId, isMuted: false })

    safeEmit("call:join", { roomId }, (resp: any) => {
      if (resp && resp.error === "no_active_call") {
        console.log("[webrtc] cannot join: no active call on server")
        leaveCall()
      } else {
        console.log("existing users", resp)
      }
    })
  }, [roomId, safeEmit, socket, leaveCall])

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

    leaveCall(false)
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

  const initiateNegotiation = useCallback(async (peerId: string) => {
    const manager = managerRef.current
    if (!manager || !socket) return

    console.log("[webrtc] initiating offer to", peerId)
    try {
      const peer = manager.createPeer(peerId)
      const offer = await peer.createOffer()
      await peer.setLocalDescription(offer)
      safeEmit("call:offer", { to: peerId, offer })
    } catch (err) {
      console.error("[webrtc] failed to initiate offer to", peerId, err)
    }
  }, [safeEmit, socket])

  // 1. Bind local ICE candidate generator
  useEffect(() => {
    const manager = managerRef.current
    if (!manager) return
    manager.onSignal = (peerId, signal) => {
      if (signal.type === "ice-candidate") {
        safeEmit("call:ice", { to: peerId, candidate: signal.candidate })
      }
    }
  }, [safeEmit])

  // 2. Restore call if user was in call before refresh (using connection listener)
  useEffect(() => {
    if (!socket || !roomId) return

    const handleConnect = () => {
      const wasInCall = localStorage.getItem(`inCall:${roomId}`) === "true"
      if (wasInCall && !inCallRef.current) {
        console.log("[webrtc] restoring active call after connect/refresh...")
        void joinCall()
      }
    }

    if (socket.connected) {
      handleConnect()
    }

    socket.on("connect", handleConnect)
    return () => {
      socket.off("connect", handleConnect)
    }
  }, [roomId, socket, joinCall])

  // 3. Synchronize peer connections based on call participants
  useEffect(() => {
    if (!inCall || !socket || !socket.id) return

    const manager = managerRef.current
    if (!manager) return

    const selfSocketId = socket.id

    // Close connections for peers that left the call
    const currentPeers = manager.getPeers()
    for (const peerId of currentPeers.keys()) {
      if (!participants.includes(peerId)) {
        console.log("[webrtc] closing stale peer connection:", peerId)
        manager.closePeer(peerId)
      }
    }

    // Connect to new participants
    participants.forEach((p) => {
      if (p === selfSocketId) return
      if (!manager.hasPeer(p)) {
        // Deterministic lexicographical check to prevent glare
        if (selfSocketId < p) {
          void initiateNegotiation(p)
        } else {
          console.log("[webrtc] waiting for offer from lexicographically smaller peer:", p)
        }
      }
    })
  }, [inCall, participants, socket, initiateNegotiation])

  // =========================
  // 🔥 SOCKET LISTENERS FIXED
  // =========================

  const joinCallRef = useRef(joinCall)
  useEffect(() => {
    joinCallRef.current = joinCall
  }, [joinCall])

  useEffect(() => {
    if (!socket) return

    const onRinging = ({ ownerSocketId, startedAt }: any) => {
      setCallActive(true)
      setCallOwnerSocketId(ownerSocketId)
      setCallStartedAt(startedAt)

      if (!inCallRef.current && socket.id !== ownerSocketId) {
        toast((t) => (
          <div className="flex flex-col gap-2 p-1">
            <p className="text-sm font-medium text-white">
              A group audio call has started in this room!
            </p>
            <div className="flex gap-2 justify-end">
              <button
                onClick={() => {
                  toast.dismiss(t.id)
                  void joinCallRef.current()
                }}
                className="rounded bg-primary px-3 py-1 text-xs font-semibold text-black hover:opacity-90 focus:outline-none"
              >
                Join Call
              </button>
              <button
                onClick={() => toast.dismiss(t.id)}
                className="rounded bg-darkHover border border-darkHover px-2 py-1 text-xs font-medium text-gray-300 hover:text-white focus:outline-none"
              >
                Dismiss
              </button>
            </div>
          </div>
        ), {
          duration: 10000,
          style: {
            background: "#1e1e2e",
            color: "#fff",
            border: "1px solid #313244",
          },
        })
      }
    }

    const onPresence = (state: any) => {
      if (!state) return
      setCallActive(state.isActive !== undefined ? state.isActive : true)
      if (state.startedAt) setCallStartedAt(state.startedAt)
      if (state.ownerSocketId) setCallOwnerSocketId(state.ownerSocketId)
      
      const newParticipants = (state.participants || []).map((p: any) => 
        typeof p === "string" ? p : p?.socketId
      ).filter(Boolean)
      setParticipants(newParticipants)
      
      const newMuted: Record<string, boolean> = {}
      const newUserIds: Record<string, string> = {}
      const newUsernames: Record<string, string> = {}
      ;(state.participants || []).forEach((p: any) => {
        if (typeof p === "string") {
          newMuted[p] = !!(state.mutedBySocketId?.[p])
        } else if (p && p.socketId) {
          newMuted[p.socketId] = !!p.isMuted
          if (p.userId) {
            newUserIds[p.socketId] = p.userId
            if (p.username) {
              newUsernames[p.userId] = p.username
            }
          }
        }
      })
      setMutedBySocketId(newMuted)
      setUserIdBySocketId(newUserIds)
      setUsernameByUserId((prev) => ({ ...prev, ...newUsernames }))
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
      if (roomId) localStorage.setItem(`inCall:${roomId}`, "true")
    }

    const onJoinedNotify = ({ username }: any) => {
      toast.success(`${username} joined the voice call`)
    }

    const onPeerLeft = ({ peerId }: any) => {
      console.log("peer left", peerId)
      managerRef.current?.closePeer(peerId)
    }

    const onEnded = () => {
      leaveCall(false)
      setCallActive(false)
      setCallStartedAt(null)
      setCallOwnerSocketId(null)
      setParticipants([])
      setMutedBySocketId({})
    }

    const onOffer = async ({ from, offer }: any) => {
      console.log("[webrtc] onOffer from", from)
      const manager = managerRef.current
      if (!manager) return

      try {
        const peer = manager.createPeer(from)
        await peer.setRemoteDescription(new RTCSessionDescription(offer))
        
        const answer = await peer.createAnswer()
        await peer.setLocalDescription(answer)
        
        safeEmit("call:answer", { to: from, answer })
        await manager.processBufferedCandidates(from)
      } catch (err) {
        console.error("[webrtc] error in onOffer handler", err)
      }
    }

    const onAnswer = async ({ from, answer }: any) => {
      console.log("[webrtc] onAnswer from", from)
      const manager = managerRef.current
      if (!manager) return

      try {
        const peer = manager.getPeer(from)
        if (peer) {
          await peer.setRemoteDescription(new RTCSessionDescription(answer))
          await manager.processBufferedCandidates(from)
        }
      } catch (err) {
        console.error("[webrtc] error in onAnswer handler", err)
      }
    }

    const onIce = async ({ from, candidate }: any) => {
      console.debug("[webrtc] onIce from", from)
      const manager = managerRef.current
      if (!manager) return

      try {
        const peer = manager.getPeer(from)
        if (peer && peer.remoteDescription) {
          await peer.addIceCandidate(new RTCIceCandidate(candidate))
        } else {
          manager.bufferCandidate(from, candidate)
        }
      } catch (err) {
        console.error("[webrtc] error in onIce handler", err)
      }
    }

    socket.on("call:ringing", onRinging)
    socket.on("call:presence", onPresence)
    socket.on("call:kicked", onKicked)
    socket.on("call:force-mute", onForceMute)
    socket.on("call:restore", onRestore)
    socket.on("call:joined-notify", onJoinedNotify)
    socket.on("call:peer-left", onPeerLeft)
    socket.on("call:ended", onEnded)
    socket.on("call:offer", onOffer)
    socket.on("call:answer", onAnswer)
    socket.on("call:ice", onIce)

    return () => {
      socket.off("call:ringing", onRinging)
      socket.off("call:presence", onPresence)
      socket.off("call:kicked", onKicked)
      socket.off("call:force-mute", onForceMute)
      socket.off("call:restore", onRestore)
      socket.off("call:joined-notify", onJoinedNotify)
      socket.off("call:peer-left", onPeerLeft)
      socket.off("call:ended", onEnded)
      socket.off("call:offer", onOffer)
      socket.off("call:answer", onAnswer)
      socket.off("call:ice", onIce)
    }
  }, [socket, leaveCall, safeEmit, roomId])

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
      userIdBySocketId,
      usernameByUserId,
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
      userIdBySocketId,
      usernameByUserId,
    ]
  )

  return <CallContext.Provider value={value}>{children}</CallContext.Provider>
}