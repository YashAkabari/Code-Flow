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
}
