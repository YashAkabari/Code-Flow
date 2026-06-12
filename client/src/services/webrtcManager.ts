export type WebRTCManagerOptions = {
    iceServers?: RTCIceServer[]
}

export class WebRTCManager {
    private peers: Map<string, RTCPeerConnection> = new Map()
    private localStream: MediaStream | null = null
    private readonly rtcConfig: RTCConfiguration
    private pendingCandidates: Map<string, RTCIceCandidateInit[]> = new Map()
    private remoteAudios: Map<string, HTMLAudioElement> = new Map()

    public onSignal?: (peerId: string, signal: any) => void
    public onTrack?: (peerId: string, track: MediaStreamTrack, stream: MediaStream) => void

    constructor(options: WebRTCManagerOptions = {}) {
        this.rtcConfig = {
            iceServers:
                options.iceServers ??
                [
                    {
                        urls: [
                            "stun:stun.l.google.com:19302",
                            "stun:stun1.l.google.com:19302",
                            "stun:stun2.l.google.com:19302",
                            "stun:stun3.l.google.com:19302",
                            "stun:stun4.l.google.com:19302",
                        ],
                    },
                ],
        }
    }

    getPeers(): Map<string, RTCPeerConnection> {
        return this.peers
    }

    hasPeer(peerId: string): boolean {
        return this.peers.has(peerId)
    }

    getPeer(peerId: string): RTCPeerConnection | undefined {
        return this.peers.get(peerId)
    }

    getLocalStream(): MediaStream | null {
        return this.localStream
    }

    async initLocalStream(): Promise<MediaStream> {
        if (this.localStream) return this.localStream

        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
            throw new Error("MediaDevices API is not supported in this browser. Ensure you are using HTTPS or localhost.")
        }

        this.localStream = await navigator.mediaDevices.getUserMedia({
            audio: {
                echoCancellation: true,
                noiseSuppression: true,
                autoGainControl: true,
            },
            video: false,
        })

        return this.localStream
    }

    createPeer(peerId: string): RTCPeerConnection {
        const existing = this.peers.get(peerId)
        if (existing) return existing

        const peer = new RTCPeerConnection(this.rtcConfig)

        const stream = this.localStream
        if (stream) {
            for (const track of stream.getTracks()) {
                peer.addTrack(track, stream)
            }
        }

        peer.onicecandidate = (event) => {
            if (event.candidate) {
                this.onSignal?.(peerId, { type: "ice-candidate", candidate: event.candidate })
            }
        }

        peer.ontrack = (event) => {
            const remoteStream = event.streams[0] ?? new MediaStream([event.track])
            this.playRemoteStream(peerId, remoteStream)
            this.onTrack?.(peerId, event.track, remoteStream)
        }

        this.peers.set(peerId, peer)
        return peer
    }

    bufferCandidate(peerId: string, candidate: RTCIceCandidateInit): void {
        const list = this.pendingCandidates.get(peerId) ?? []
        list.push(candidate)
        this.pendingCandidates.set(peerId, list)
    }

    async processBufferedCandidates(peerId: string): Promise<void> {
        const peer = this.peers.get(peerId)
        if (!peer || !peer.remoteDescription) return

        const candidates = this.pendingCandidates.get(peerId) ?? []
        this.pendingCandidates.delete(peerId)

        for (const candidate of candidates) {
            try {
                await peer.addIceCandidate(new RTCIceCandidate(candidate))
            } catch (err) {
                console.error("[webrtc] failed to add buffered ICE candidate", err)
            }
        }
    }

    private playRemoteStream(peerId: string, stream: MediaStream): void {
        this.stopRemoteStream(peerId)

        const audio = new Audio()
        audio.srcObject = stream
        audio.autoplay = true
        audio.play().catch((err) => {
            console.error("[webrtc] error playing remote stream for peer", peerId, err)
        })
        this.remoteAudios.set(peerId, audio)
    }

    private stopRemoteStream(peerId: string): void {
        const audio = this.remoteAudios.get(peerId)
        if (audio) {
            try {
                audio.pause()
                audio.srcObject = null
            } catch {
                // ignore
            }
            this.remoteAudios.delete(peerId)
        }
    }

    closePeer(peerId: string): void {
        this.stopRemoteStream(peerId)
        this.pendingCandidates.delete(peerId)
        const peer = this.peers.get(peerId)
        if (!peer) return
        try {
            peer.onicecandidate = null
            peer.ontrack = null
            peer.onconnectionstatechange = null
            peer.oniceconnectionstatechange = null
            peer.onnegotiationneeded = null
            peer.close()
        } catch {
            // ignore
        }
        this.peers.delete(peerId)
    }

    closeAllPeers(): void {
        for (const peerId of this.peers.keys()) {
            this.closePeer(peerId)
        }
        this.peers.clear()
    }

    stopLocalStream(): void {
        if (!this.localStream) return
        for (const track of this.localStream.getTracks()) {
            try {
                track.stop()
            } catch {
                // ignore
            }
        }
        this.localStream = null
    }

    cleanup(): void {
        this.closeAllPeers()
        this.stopLocalStream()
        this.pendingCandidates.clear()
        for (const peerId of Array.from(this.remoteAudios.keys())) {
            this.stopRemoteStream(peerId)
        }
        this.remoteAudios.clear()
    }
}
