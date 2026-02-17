export interface OfferPayload {
  to: string;
  offer: RTCSessionDescriptionInit;
}

export interface AnswerPayload {
  to: string;
  answer: RTCSessionDescriptionInit;
}

export interface IcePayload {
  to: string;
  candidate: RTCIceCandidateInit;
}

export interface CallContextType {
  // Owner-only: start ringing + joins the call
  startCall: () => Promise<void>;
  // Non-owner: joins only when callActive
  joinCall: () => Promise<void>;
  leaveCall: () => void;
  // Owner-only: ends for everyone
  endCallForAll: () => Promise<void>;
  inCall: boolean;
  callActive: boolean;

  // Epoch ms when the call became active in this room (best-effort client-side)
  callStartedAt: number | null;

  // Local microphone mute state (client-side only)
  isMuted: boolean;
  toggleMute: () => void;

  // Authoritative participants list (socketIds) pushed by server
  participants: string[];

  // Server-broadcast participant mute state (socketId -> muted)
  mutedBySocketId: Record<string, boolean>;

  // Socket id of the call owner (the socket that started the call)
  callOwnerSocketId: string | null;
}
