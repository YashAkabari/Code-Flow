import * as Y from "yjs"
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate } from "y-protocols/awareness"

type CollaborationSession = {
	doc: Y.Doc
	awareness: Awareness
	initialized: boolean
	lastUpdatedAt: number
}

const TEXT_NAME = "content"
const SERVER_ORIGIN = Symbol("server-collaboration-origin")
const sessions = new Map<string, CollaborationSession>()

const sessionKey = (roomId: string, fileId: string) => `${roomId}:${fileId}`

const createSession = (roomId: string, fileId: string): CollaborationSession => {
	const doc = new Y.Doc()
	const awareness = new Awareness(doc)
	const session: CollaborationSession = {
		doc,
		awareness,
		initialized: false,
		lastUpdatedAt: Date.now(),
	}
	sessions.set(sessionKey(roomId, fileId), session)
	return session
}

const getSession = (roomId: string, fileId: string): CollaborationSession => {
	const key = sessionKey(roomId, fileId)
	return sessions.get(key) ?? createSession(roomId, fileId)
}

const seedSession = (session: CollaborationSession, initialContent?: string) => {
	const text = session.doc.getText(TEXT_NAME)
	if (session.initialized) return
	if (text.length === 0 && typeof initialContent === "string" && initialContent.length > 0) {
		text.insert(0, initialContent)
		session.initialized = true
		return
	}
	if (text.length > 0) {
		session.initialized = true
	}
}

const getTextContent = (session: CollaborationSession) => {
	return session.doc.getText(TEXT_NAME).toString()
}

export const getCollaborationSyncState = (params: {
	roomId: string
	fileId: string
	initialContent?: string
}) => {
	const session = getSession(params.roomId, params.fileId)
	seedSession(session, params.initialContent)
	session.lastUpdatedAt = Date.now()
	return {
		update: Y.encodeStateAsUpdate(session.doc),
		awareness: encodeAwarenessUpdate(session.awareness, Array.from(session.awareness.getStates().keys())),
		content: getTextContent(session),
	}
}

const ensureUint8Array = (data: any): Uint8Array => {
	if (data instanceof Uint8Array) return data
	if (data instanceof ArrayBuffer) return new Uint8Array(data)
	if (Array.isArray(data)) return Uint8Array.from(data)
	if (data && typeof data === "object" && data.type === "Buffer" && Array.isArray(data.data)) {
		return Uint8Array.from(data.data)
	}
	return new Uint8Array(data)
}

export const applyCollaborationUpdate = (params: {
	roomId: string
	fileId: string
	update: any
	initialContent?: string
}) => {
	const session = getSession(params.roomId, params.fileId)
	seedSession(session, params.initialContent)
	const u8 = ensureUint8Array(params.update)
	Y.applyUpdate(session.doc, u8, SERVER_ORIGIN)
	session.lastUpdatedAt = Date.now()
	return {
		content: getTextContent(session),
		update: Y.encodeStateAsUpdate(session.doc),
	}
}

export const applyCollaborationSnapshot = (params: {
	roomId: string
	fileId: string
	content: string
	initialContent?: string
}) => {
	const session = getSession(params.roomId, params.fileId)
	seedSession(session, params.initialContent)
	const text = session.doc.getText(TEXT_NAME)
	session.doc.transact(() => {
		text.delete(0, text.length)
		if (params.content.length > 0) {
			text.insert(0, params.content)
		}
	}, SERVER_ORIGIN)
	session.lastUpdatedAt = Date.now()
	return {
		content: getTextContent(session),
		update: Y.encodeStateAsUpdate(session.doc),
	}
}

export const applyCollaborationAwarenessUpdate = (params: {
	roomId: string
	fileId: string
	update: any
}) => {
	const session = getSession(params.roomId, params.fileId)
	const u8 = ensureUint8Array(params.update)
	applyAwarenessUpdate(session.awareness, u8, SERVER_ORIGIN)
	return encodeAwarenessUpdate(session.awareness, Array.from(session.awareness.getStates().keys()))
}

export const clearCollaborationSession = (roomId: string, fileId: string) => {
	const key = sessionKey(roomId, fileId)
	const session = sessions.get(key)
	if (!session) return
	session.awareness.destroy()
	session.doc.destroy()
	sessions.delete(key)
}

export const clearRoomCollaborationSessions = (roomId: string) => {
	for (const key of Array.from(sessions.keys())) {
		if (!key.startsWith(`${roomId}:`)) continue
		const session = sessions.get(key)
		if (!session) continue
		session.awareness.destroy()
		session.doc.destroy()
		sessions.delete(key)
	}
}
