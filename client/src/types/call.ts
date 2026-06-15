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
  // Owner/Admin: start ringing + joins the call
  startCall: () => Promise<void>;
  // Non-owner: joins only when callActive
  joinCall: () => Promise<void>;
  leaveCall: (emitEvent?: boolean) => void;
  // Owner/Admin: ends for everyone
  endCallForAll: () => Promise<void>;

  // Owner/Admin moderation
  muteUser: (targetUserId: string, isMuted: boolean) => void;
  // Call owner (starter) / Owner/Admin: remove a participant from the call
  kickUser: (targetUserId: string) => void;
  // Owner-only: force mute everyone (except self)
  muteAll: (isMuted: boolean) => void;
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

  // Participant userId by socketId mapping
  userIdBySocketId: Record<string, string>;

  // Participant username by userId mapping
  usernameByUserId: Record<string, string>;
}
