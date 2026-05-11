export type WebRTCManagerOptions = {
    iceServers?: RTCIceServer[]
}

export class WebRTCManager {
    private peers: Map<string, RTCPeerConnection> = new Map()
    private localStream: MediaStream | null = null
    private readonly rtcConfig: RTCConfiguration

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
            const stream = event.streams[0] ?? new MediaStream([event.track])
            this.onTrack?.(peerId, event.track, stream)
        }

        this.peers.set(peerId, peer)
        return peer
    }

    closePeer(peerId: string): void {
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
    }
}
