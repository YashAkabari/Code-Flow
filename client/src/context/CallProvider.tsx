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

type ExistingUsersPayload = string[] | { users?: string[] } | null | undefined

type OfferEventPayload = {
  from?: string
  offer: RTCSessionDescriptionInit
}

type AnswerEventPayload = {
  from?: string
  answer: RTCSessionDescriptionInit
}

type IceEventPayload = {
  from?: string
  candidate: RTCIceCandidateInit
}

type CallEndedPayload = {
  by?: string
  endedBy?: string
  endedByRole?: string
  reason?: string
}

type CallForceMutePayload = {
  roomId?: string
  isMuted?: boolean
}

type CallKickedPayload = {
  roomId?: string
  by?: string
}

type CallRingingPayload = {
  ownerSocketId?: string
  startedAt?: number
}

type CallPresencePayload = {
  ownerSocketId?: string
  startedAt?: number
  participants?: string[]
  mutedBySocketId?: Record<string, boolean>
}

type CallRestorePayload = {
  ownerSocketId?: string
  startedAt?: number
  existingUsers?: string[]
  isMuted?: boolean
}

type CallJoinedNotifyPayload = {
  roomId?: string
  userId?: string
  username?: string
}

const CallContext = createContext<CallContextType | null>(null)

export const useCall = (): CallContextType => {
  const context = useContext(CallContext)
  if (!context) {
    throw new Error("useCall must be used within a CallProvider")
  }
  return context
}

function normalizeExistingUsers(payload: ExistingUsersPayload): string[] {
  if (!payload) return []
  if (Array.isArray(payload)) return payload.filter((x): x is string => typeof x === "string")
  if (typeof payload === "object" && Array.isArray(payload.users)) {
    return payload.users.filter((x): x is string => typeof x === "string")
  }
  return []
}

function asSessionDescriptionInit(desc: RTCSessionDescriptionInit): RTCSessionDescriptionInit {
  // Some browsers are picky about prototype; this keeps it plain and typed.
  return {
    type: desc.type,
    sdp: desc.sdp,
  }
}

export function CallProvider({ children }: { children: ReactNode }) {
  const { socket } = useSocket()
  const { currentUser, users } = useAppContext()
  const roomId = currentUser?.roomId

  const selfRole = useMemo(() => {
    const selfId = currentUser?.userId
    if (!selfId) return currentUser?.role || null
    const fromRoster = users.find((u) => u.userId === selfId)?.role
    return fromRoster || currentUser?.role || null
  }, [currentUser?.role, currentUser?.userId, users])

  const isOwner = selfRole === "OWNER"
  const isAdmin = selfRole === "ADMIN"
  const canHost = isOwner || isAdmin

  const [participants, setParticipants] = useState<string[]>([])
  const [callOwnerSocketId, setCallOwnerSocketId] = useState<string | null>(null)
  const [mutedBySocketId, setMutedBySocketId] = useState<Record<string, boolean>>({})

  const [callActive, setCallActive] = useState<boolean>(false)
  const callActiveRef = useRef<boolean>(false)
  useEffect(() => {
    callActiveRef.current = callActive
  }, [callActive])

  const [callStartedAt, setCallStartedAt] = useState<number | null>(null)

  const joinToastIdRef = useRef<string>("call-join-now")

  const [inCall, setInCall] = useState<boolean>(false)
  const inCallRef = useRef<boolean>(false)
  useEffect(() => {
    inCallRef.current = inCall
  }, [inCall])

  // If the user joins via any entrypoint (sidebar button, toast action, etc.),
  // ensure the "Join now" notification is dismissed immediately.
  useEffect(() => {
    if (!inCall) return
    toast.dismiss(joinToastIdRef.current)
  }, [inCall])

  const [isMuted, setIsMuted] = useState<boolean>(false)

  const managerRef = useRef<WebRTCManager | null>(null)
  if (!managerRef.current) {
    managerRef.current = new WebRTCManager()
  }

  const pendingIceRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map())
  const remoteAudioRef = useRef<Map<string, HTMLAudioElement>>(new Map())

  const getOrCreateRemoteAudio = useCallback((peerId: string): HTMLAudioElement => {
    const existing = remoteAudioRef.current.get(peerId)
    if (existing) return existing

    const audio = document.createElement("audio")
    audio.autoplay = true
    audio.setAttribute("playsinline", "true")
    audio.setAttribute("data-peer-id", peerId)
    audio.style.display = "none"
    document.body.appendChild(audio)

    remoteAudioRef.current.set(peerId, audio)
    return audio
  }, [])

  const removeRemoteAudio = useCallback((peerId: string) => {
    const audio = remoteAudioRef.current.get(peerId)
    if (!audio) return
    try {
      audio.pause()
      audio.srcObject = null
      audio.remove()
    } catch {
      // ignore
    }
    remoteAudioRef.current.delete(peerId)
  }, [])

  const queueIceCandidate = useCallback((peerId: string, candidate: RTCIceCandidateInit) => {
    const existing = pendingIceRef.current.get(peerId)
    if (existing) {
      existing.push(candidate)
      return
    }
    pendingIceRef.current.set(peerId, [candidate])
  }, [])

  const flushPendingIce = useCallback(async (peerId: string) => {
    const manager = managerRef.current
    if (!manager) return

    const peer = manager.getPeer(peerId)
    if (!peer) return
    if (!peer.remoteDescription) return

    const queued = pendingIceRef.current.get(peerId)
    if (!queued || queued.length === 0) return

    pendingIceRef.current.delete(peerId)

    for (const candidateInit of queued) {
      try {
        await peer.addIceCandidate(candidateInit)
      } catch {
        // ignore invalid/late candidates
      }
    }
  }, [])

  const attachPeerHandlers = useCallback(
    (peerId: string, peer: RTCPeerConnection) => {
      // Avoid re-attaching handlers if we reused an existing peer
      if (peer.onicecandidate || peer.ontrack) return

      peer.onicecandidate = (event) => {
        if (!event.candidate) return
        const candidate =
          typeof event.candidate.toJSON === "function"
            ? event.candidate.toJSON()
            : (event.candidate as unknown as RTCIceCandidateInit)

        socket.emit("call:ice", {
          to: peerId,
          candidate,
        })
      }

      peer.ontrack = (event) => {
        const [stream] = event.streams
        if (!stream) return

        const audio = getOrCreateRemoteAudio(peerId)
        if (audio.srcObject !== stream) {
          audio.srcObject = stream
        }
        // Best-effort: user gesture from startCall usually enables autoplay
        void audio.play().catch(() => {
          // ignore autoplay errors
        })
      }

      peer.onconnectionstatechange = () => {
        const state = peer.connectionState
        if (state === "failed" || state === "closed" || state === "disconnected") {
          managerRef.current?.closePeer(peerId)
          pendingIceRef.current.delete(peerId)
          removeRemoteAudio(peerId)
        }
      }
    },
    [getOrCreateRemoteAudio, removeRemoteAudio, socket],
  )

  const getOrCreatePeer = useCallback(
    async (peerId: string): Promise<RTCPeerConnection> => {
      const manager = managerRef.current
      if (!manager) {
        throw new Error("WebRTC manager not initialized")
      }

      // Ensure we have a local stream before creating peers
      await manager.initLocalStream()

      const peer = manager.createPeer(peerId)
      attachPeerHandlers(peerId, peer)
      return peer
    },
    [attachPeerHandlers],
  )

  const createOfferToPeer = useCallback(
    async (peerId: string) => {
      const manager = managerRef.current
      if (!manager) return
      if (manager.hasPeer(peerId)) {
        // Defensive: avoid duplicating peers/offers
        return
      }

      const peer = await getOrCreatePeer(peerId)
      const offer = await peer.createOffer({ offerToReceiveAudio: true })
      await peer.setLocalDescription(offer)

      socket.emit("call:offer", {
        to: peerId,
        offer: asSessionDescriptionInit(offer),
      })
    },
    [getOrCreatePeer, socket],
  )

  const handleExistingUsers = useCallback(
    async (payload: ExistingUsersPayload) => {
      const existing = normalizeExistingUsers(payload)
      const selfId = socket.id

      for (const peerId of existing) {
        if (!peerId || peerId === selfId) continue
        await createOfferToPeer(peerId)
      }
    },
    [createOfferToPeer, socket.id],
  )

  const startCall = useCallback(async () => {
    if (!roomId) return
    if (!canHost) return
    if (inCallRef.current) return

    const manager = managerRef.current
    if (!manager) return

    await manager.initLocalStream()
    setInCall(true)
    setIsMuted(false)

    toast.dismiss(joinToastIdRef.current)

    try {
      socket.emit("call:mute", { roomId, isMuted: false })
    } catch {
      // ignore
    }

    // Meeting timer starts when call becomes active (owner initiates)
    setCallStartedAt(Date.now())

    // Owner starts the call (ringing). Participants must explicitly join.
    socket.emit("call:start", { roomId })
    setCallActive(true)
  }, [canHost, roomId, socket])

  const joinCall = useCallback(async () => {
    if (!roomId) return
    if (!callActiveRef.current) return
    if (inCallRef.current) return

    const manager = managerRef.current
    if (!manager) return

    toast.dismiss(joinToastIdRef.current)

    await manager.initLocalStream()
    setInCall(true)
    setIsMuted(false)

    try {
      socket.emit("call:mute", { roomId, isMuted: false })
    } catch {
      // ignore
    }

    // Join an active call; server acks existing participants
    socket.emit("call:join", { roomId }, (resp: ExistingUsersPayload) => {
      void handleExistingUsers(resp)
    })
  }, [handleExistingUsers, roomId, socket])

  const leaveCallInternal = useCallback(
    (opts?: { emitServerLeave?: boolean }) => {
      const emitServerLeave = opts?.emitServerLeave ?? true

      if (roomId && emitServerLeave) {
        try {
          socket.emit("call:leave", { roomId })
        } catch {
          // ignore
        }
      }

      const manager = managerRef.current
      if (manager) {
        for (const peerId of manager.getPeers().keys()) {
          removeRemoteAudio(peerId)
        }
        manager.cleanup()
      }
      pendingIceRef.current.clear()
      for (const [peerId] of remoteAudioRef.current) {
        removeRemoteAudio(peerId)
      }
      setInCall(false)
      setIsMuted(false)
    },
    [removeRemoteAudio, roomId, socket],
  )

  const leaveCall = useCallback(() => {
    leaveCallInternal({ emitServerLeave: true })
  }, [leaveCallInternal])

  const toggleMute = useCallback(() => {
    const manager = managerRef.current
    const stream = manager?.getLocalStream()
    if (!stream) return

    setIsMuted((prev) => {
      const nextMuted = !prev
      for (const track of stream.getAudioTracks()) {
        track.enabled = !nextMuted
      }

      try {
        if (roomId) {
          socket.emit("call:mute", { roomId, isMuted: nextMuted })
        }
      } catch {
        // ignore
      }
      return nextMuted
    })
  }, [roomId, socket])

  const endCallForAll = useCallback(async () => {
    if (!roomId) return
    if (!canHost) return
    try {
      socket.emit("call:end", { roomId })
    } catch {
      // ignore
    }
    leaveCall()
    setCallActive(false)
    setCallStartedAt(null)
    setParticipants([])
    setCallOwnerSocketId(null)
    setMutedBySocketId({})
    setIsMuted(false)
    toast.dismiss(joinToastIdRef.current)
  }, [canHost, leaveCall, roomId, socket])

  const muteUser = useCallback(
    (targetUserId: string, isMuted: boolean) => {
      if (!roomId) return
      if (!targetUserId) return
      try {
        socket.emit("call:mute-user", { roomId, targetUserId, isMuted: !!isMuted })
      } catch {
        // ignore
      }
    },
    [roomId, socket],
  )

  const muteAll = useCallback(
    (isMuted: boolean) => {
      if (!roomId) return
      try {
        socket.emit("call:mute-all", { roomId, isMuted: !!isMuted })
      } catch {
        // ignore
      }
    },
    [roomId, socket],
  )

    const kickUser = useCallback(
      (targetUserId: string) => {
        if (!roomId) return
        if (!targetUserId) return
        try {
          socket.emit("call:kick-user", { roomId, targetUserId })
        } catch {
          // ignore
        }
      },
      [roomId, socket],
    )

  // Socket listeners (register once per socket instance)
  useEffect(() => {
    const onExistingUsers = (payload: ExistingUsersPayload) => {
      void handleExistingUsers(payload)
    }

    const onRinging = (payload: CallRingingPayload) => {
      // Call is active in this room (started by owner)
      setCallActive(true)

      if (typeof payload?.startedAt === "number" && payload.startedAt > 0) {
        setCallStartedAt(payload.startedAt)
      } else {
        setCallStartedAt((prev) => prev ?? Date.now())
      }

      // Track owner socket id if present
      setCallOwnerSocketId(payload?.ownerSocketId ?? null)

      // Notify non-owners with a Join Now action
      if (!isOwner && !inCallRef.current) {
        const id = joinToastIdRef.current
        toast.dismiss(id)
        toast(
          (t) => (
            <div className="flex items-center gap-3">
              <div className="flex flex-col">
                <span className="text-sm font-semibold">Group call started</span>
                <span className="text-xs text-gray-300">Click to join now</span>
              </div>
              <button
                className="rounded-md bg-white px-3 py-1 text-sm font-semibold text-black"
                onClick={() => {
                  toast.dismiss(t.id)
                  void joinCall()
                }}
              >
                Join now
              </button>
            </div>
          ),
          { id, duration: 10000 },
        )
      }

      // If payload has ownerSocketId, we could store it later if needed
      void payload
    }

    const onPresence = (payload: CallPresencePayload) => {
      const nextParticipants = Array.isArray(payload?.participants)
        ? payload.participants.filter(Boolean)
        : []

      const nextMuted: Record<string, boolean> = {}
      if (payload?.mutedBySocketId && typeof payload.mutedBySocketId === "object") {
        for (const [socketId, muted] of Object.entries(payload.mutedBySocketId)) {
          if (!socketId) continue
          nextMuted[socketId] = !!muted
        }
      }

      // Presence implies call is active
      setCallActive(true)

      if (typeof payload?.startedAt === "number" && payload.startedAt > 0) {
        setCallStartedAt(payload.startedAt)
      } else {
        setCallStartedAt((prev) => prev ?? Date.now())
      }
      setCallOwnerSocketId(payload?.ownerSocketId ?? null)
      setParticipants(nextParticipants)
      setMutedBySocketId(nextMuted)
    }

    const onRestore = async (payload: CallRestorePayload) => {
      const manager = managerRef.current
      if (!manager) return

      // Refresh/reconnect: restore call membership + reconnect peers automatically.
      toast.dismiss(joinToastIdRef.current)

      await manager.initLocalStream()
      setInCall(true)

      const nextMuted = !!payload?.isMuted
      const stream = manager.getLocalStream()
      if (stream) {
        for (const track of stream.getAudioTracks()) {
          track.enabled = !nextMuted
        }
      }
      setIsMuted(nextMuted)

      // Ensure we show call as active and track owner socket if provided.
      setCallActive(true)

      if (typeof payload?.startedAt === "number" && payload.startedAt > 0) {
        setCallStartedAt(payload.startedAt)
      } else {
        setCallStartedAt((prev) => prev ?? Date.now())
      }
      setCallOwnerSocketId(payload?.ownerSocketId ?? null)

      const existingUsers = Array.isArray(payload?.existingUsers)
        ? payload.existingUsers.filter(Boolean)
        : []
      if (existingUsers.length > 0) {
        void handleExistingUsers(existingUsers)
      }
    }

    const onOffer = async (payload: OfferEventPayload) => {
      const from = payload?.from
      const offer = payload?.offer
      if (!from || !offer) return

      const manager = managerRef.current
      if (!manager) return

      if (!inCallRef.current) {
        // Receiver is being invited into a call
        await manager.initLocalStream()
        setInCall(true)
      }

      const peer = await getOrCreatePeer(from)

      // Set remote desc then flush any queued ICE
      await peer.setRemoteDescription(asSessionDescriptionInit(offer))
      await flushPendingIce(from)

      const answer = await peer.createAnswer()
      await peer.setLocalDescription(answer)

      socket.emit("call:answer", {
        to: from,
        answer: asSessionDescriptionInit(answer),
      })
    }

    const onAnswer = async (payload: AnswerEventPayload) => {
      const from = payload?.from
      const answer = payload?.answer
      if (!from || !answer) return

      const manager = managerRef.current
      if (!manager) return

      const peer = manager.getPeer(from)
      if (!peer) return

      await peer.setRemoteDescription(asSessionDescriptionInit(answer))
      await flushPendingIce(from)
    }

    const onIce = async (payload: IceEventPayload) => {
      const from = payload?.from
      const candidate = payload?.candidate
      if (!from || !candidate) return

      const manager = managerRef.current
      if (!manager) return

      const peer = manager.getPeer(from)
      if (!peer) {
        // ICE can arrive before peer exists
        queueIceCandidate(from, candidate)
        return
      }

      if (!peer.remoteDescription) {
        // ICE can arrive before remoteDescription
        queueIceCandidate(from, candidate)
        return
      }

      try {
        await peer.addIceCandidate(candidate)
      } catch {
        // ignore
      }
    }

    const onDisconnect = () => {
      leaveCall()
      setCallActive(false)
      setCallStartedAt(null)
      setParticipants([])
      setCallOwnerSocketId(null)
      setMutedBySocketId({})
      setIsMuted(false)
      toast.dismiss(joinToastIdRef.current)
    }

    const onCallEnded = (payload: CallEndedPayload) => {
      if (payload?.endedBy && payload?.endedByRole) {
        const roleDisplay = payload.endedByRole === "OWNER" ? "Owner" : "Admin"
        toast.error(`${roleDisplay} ${payload.endedBy} ended the call`)
      }
      leaveCall()
      setCallActive(false)
      setCallStartedAt(null)
      setParticipants([])
      setCallOwnerSocketId(null)
      setMutedBySocketId({})
      setIsMuted(false)
      toast.dismiss(joinToastIdRef.current)
    }

    const onPeerLeft = ({ peerId }: { peerId?: string }) => {
      if (!peerId) return
      managerRef.current?.closePeer(peerId)
      pendingIceRef.current.delete(peerId)
      removeRemoteAudio(peerId)
    }

    const onForceMute = (payload: CallForceMutePayload) => {
      // Server-enforced mute (moderation). Apply to local stream.
      if (payload?.roomId && roomId && payload.roomId !== roomId) return

      const nextMuted = !!payload?.isMuted
      const manager = managerRef.current
      const stream = manager?.getLocalStream()
      if (stream) {
        for (const track of stream.getAudioTracks()) {
          track.enabled = !nextMuted
        }
      }
      setIsMuted(nextMuted)
    }

    const onKicked = (payload: CallKickedPayload) => {
      if (payload?.roomId && roomId && payload.roomId !== roomId) return
      toast.error("You were removed from the call")
      // Local-only cleanup. Server already removed us from call state.
      leaveCallInternal({ emitServerLeave: false })
    }

    const onJoinedNotify = (payload: CallJoinedNotifyPayload) => {
      if (payload?.roomId && roomId && payload.roomId !== roomId) return
      if (!payload?.username) return
      if (!isOwner && !isAdmin) return
      toast(`${payload.username} joined the call`)
    }

    socket.on("call:existing-users", onExistingUsers)
    socket.on("call:ringing", onRinging)
    socket.on("call:presence", onPresence)
    socket.on("call:restore", onRestore)
    socket.on("call:offer", onOffer)
    socket.on("call:answer", onAnswer)
    socket.on("call:ice", onIce)
    socket.on("call:peer-left", onPeerLeft)
    socket.on("call:ended", onCallEnded)
    socket.on("call:force-mute", onForceMute)
    socket.on("call:kicked", onKicked)
    socket.on("call:joined-notify", onJoinedNotify)
    socket.on("disconnect", onDisconnect)

    return () => {
      socket.off("call:existing-users", onExistingUsers)
      socket.off("call:ringing", onRinging)
      socket.off("call:presence", onPresence)
      socket.off("call:restore", onRestore)
      socket.off("call:offer", onOffer)
      socket.off("call:answer", onAnswer)
      socket.off("call:ice", onIce)
      socket.off("call:peer-left", onPeerLeft)
      socket.off("call:ended", onCallEnded)
      socket.off("call:force-mute", onForceMute)
      socket.off("call:kicked", onKicked)
      socket.off("call:joined-notify", onJoinedNotify)
      socket.off("disconnect", onDisconnect)
    }
  }, [flushPendingIce, getOrCreatePeer, handleExistingUsers, isAdmin, isOwner, joinCall, leaveCall, leaveCallInternal, queueIceCandidate, removeRemoteAudio, roomId, socket])

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      leaveCall()
    }
  }, [leaveCall])

  const value = useMemo<CallContextType>(
    () => ({
      startCall,
      joinCall,
      leaveCall,
      endCallForAll,
      muteUser,
      kickUser,
      muteAll,
      inCall,
      callActive,
      callStartedAt,
      isMuted,
      toggleMute,
      participants,
      mutedBySocketId,
      callOwnerSocketId,
    }),
    [callActive, callOwnerSocketId, callStartedAt, endCallForAll, inCall, isMuted, joinCall, leaveCall, kickUser, muteAll, muteUser, mutedBySocketId, participants, startCall, toggleMute],
  )

  return <CallContext.Provider value={value}>{children}</CallContext.Provider>
}
