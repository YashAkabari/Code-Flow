import { useAppContext } from "@/context/AppContext"
import { useSocket } from "@/context/SocketContext"
import { SocketEvent } from "@/types/socket"
import { useEffect, useMemo, useState } from "react"
import * as Y from "yjs"
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate } from "y-protocols/awareness"
import { yCollab } from "y-codemirror.next"
import { USER_STATUS } from "@/types/user"

const TEXT_NAME = "content"
const SERVER_ORIGIN = Symbol("server-collaboration-origin")

const userColors = [
	{ color: "#30bced", light: "#30bced33" },
	{ color: "#6eeb83", light: "#6eeb8333" },
	{ color: "#ffbc42", light: "#ffbc4233" },
	{ color: "#ecd444", light: "#ecd44433" },
	{ color: "#ee6352", light: "#ee635233" },
	{ color: "#9ac2c9", light: "#9ac2c933" },
	{ color: "#8acb88", light: "#8acb8833" },
	{ color: "#1be7ff", light: "#1be7ff33" },
]

const pickColor = (seed: string) => {
	let hash = 0
	for (let index = 0; index < seed.length; index += 1) {
		hash = (hash * 31 + seed.charCodeAt(index)) >>> 0
	}
	return userColors[hash % userColors.length]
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

type CollaborationSession = {
	ydoc: Y.Doc
	yText: Y.Text
	awareness: Awareness
	extension: ReturnType<typeof yCollab>
	fileId: string
}

type UseCollaborativeFileSessionArgs = {
	fileId?: string
	initialContent?: string
}

export function useCollaborativeFileSession({ fileId, initialContent = "" }: UseCollaborativeFileSessionArgs) {
	const { socket } = useSocket()
	const { currentUser, status } = useAppContext()
	const [synced, setSynced] = useState(false)

	useEffect(() => {
		setSynced(false)
	}, [fileId])

	const session = useMemo<CollaborationSession | null>(() => {
		if (!fileId) return null

		const ydoc = new Y.Doc()
		const yText = ydoc.getText(TEXT_NAME)
		// Removed eager local content seeding to avoid duplicates when merging with server sync state
		const awareness = new Awareness(ydoc)
		const extension = yCollab(yText, awareness, { undoManager: new Y.UndoManager(yText) })

		return {
			ydoc,
			yText,
			awareness,
			extension,
			fileId,
		}
	}, [fileId])

	useEffect(() => {
		if (status !== USER_STATUS.JOINED) return
		if (!session) return

		const localUserId = currentUser.userId || currentUser.roomId || currentUser.username
		const userColor = pickColor(localUserId)
		session.awareness.setLocalStateField("user", {
			name: currentUser.username || "Anonymous",
			color: userColor.color,
			colorLight: userColor.light,
			role: currentUser.role || "USER",
			userId: currentUser.userId || null,
		})
	}, [currentUser.role, currentUser.roomId, currentUser.userId, currentUser.username, session, status])

	useEffect(() => {
		if (status !== USER_STATUS.JOINED) return
		if (!session || !socket || !fileId) return

		const handleSync = ({ fileId: incomingFileId, update, awareness }: { fileId: string; update: any; awareness?: any }) => {
			if (incomingFileId !== fileId) return
			try {
				const u8Update = ensureUint8Array(update)
				Y.applyUpdate(session.ydoc, u8Update, SERVER_ORIGIN)
				if (awareness) {
					const u8Awareness = ensureUint8Array(awareness)
					if (u8Awareness.byteLength > 0) {
						applyAwarenessUpdate(session.awareness, u8Awareness, SERVER_ORIGIN)
					}
				}
				setSynced(true)
				console.debug("[yjs] handleSync applied update for", fileId)
			} catch (e) {
				console.error("[yjs] error in handleSync", e)
			}
		}

		const handleUpdate = ({ fileId: incomingFileId, update }: { fileId: string; update: any }) => {
			if (incomingFileId !== fileId) return
			try {
				const u8Update = ensureUint8Array(update)
				Y.applyUpdate(session.ydoc, u8Update, SERVER_ORIGIN)
				console.debug("[yjs] handleUpdate applied update for", fileId)
			} catch (e) {
				console.error("[yjs] error in handleUpdate", e)
			}
		}

		const handleAwareness = ({ fileId: incomingFileId, update }: { fileId: string; update: any }) => {
			if (incomingFileId !== fileId) return
			try {
				const u8Update = ensureUint8Array(update)
				applyAwarenessUpdate(session.awareness, u8Update, SERVER_ORIGIN)
				console.debug("[yjs] handleAwareness applied awareness for", fileId)
			} catch (e) {
				console.error("[yjs] error in handleAwareness", e)
			}
		}

		const handleLocalUpdate = (update: Uint8Array, origin: unknown) => {
			if (origin === SERVER_ORIGIN) return
			socket.emit(SocketEvent.YJS_FILE_UPDATE, {
				fileId,
				update,
			})
			console.debug("[yjs] emitted local update", fileId)
		}

		const handleAwarenessChange = (
			{ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] },
			origin: unknown,
		) => {
			if (origin === SERVER_ORIGIN) return
			const changedClients = Array.from(new Set([...added, ...updated, ...removed]))
			if (changedClients.length === 0) return
			const update = encodeAwarenessUpdate(session.awareness, changedClients)
			socket.emit(SocketEvent.YJS_AWARENESS_UPDATE, {
				fileId,
				update,
			})
			console.debug("[yjs] emitted awareness update", fileId, changedClients)
		}

		session.ydoc.on("update", handleLocalUpdate)
		session.awareness.on("change", handleAwarenessChange)
		socket.on(SocketEvent.YJS_FILE_SYNC, handleSync)
		socket.on(SocketEvent.YJS_FILE_UPDATE, handleUpdate)
		socket.on(SocketEvent.YJS_AWARENESS_UPDATE, handleAwareness)

		const currentAwarenessState = session.awareness.getLocalState()
		if (currentAwarenessState) {
			const awarenessUpdate = encodeAwarenessUpdate(session.awareness, [session.awareness.doc.clientID])
			socket.emit(SocketEvent.YJS_AWARENESS_UPDATE, {
				fileId,
				update: awarenessUpdate,
			})
		}

		socket.emit(SocketEvent.YJS_FILE_SYNC_REQUEST, {
			fileId,
			initialContent,
		})

		return () => {
			socket.off(SocketEvent.YJS_FILE_SYNC, handleSync)
			socket.off(SocketEvent.YJS_FILE_UPDATE, handleUpdate)
			socket.off(SocketEvent.YJS_AWARENESS_UPDATE, handleAwareness)
			session.ydoc.off("update", handleLocalUpdate)
			session.awareness.off("change", handleAwarenessChange)
			session.awareness.destroy()
			session.ydoc.destroy()
		}
	}, [fileId, session, socket, status])

	return {
		yjsExtension: synced ? (session?.extension ?? null) : null,
		awareness: synced ? (session?.awareness ?? null) : null,
		yText: synced ? (session?.yText ?? null) : null,
		synced,
	}
}
