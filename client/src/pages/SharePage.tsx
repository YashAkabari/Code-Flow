import EditorComponent from "@/components/editor/EditorComponent"
import RunView from "@/components/sidebar/sidebar-views/RunView"
import { getShare } from "@/api/shareApi"
import { useFileSystem } from "@/context/FileContext"
import { useRunCode } from "@/context/RunCodeContext"
import useResponsive from "@/hooks/useResponsive"
import { FileSystemItem } from "@/types/file"
import { useEffect, useMemo, useState } from "react"
import { useNavigate, useParams } from "react-router-dom"
import toast from "react-hot-toast"
import { v4 as uuidv4 } from "uuid"
import { FiArrowLeft } from "react-icons/fi"
import { LuCopy } from "react-icons/lu"
import { PiGitForkBold } from "react-icons/pi"

type ShareState = {
	shareId: string
	language: string
	code: string
	stdin: string
}

const buildSharedFileName = (language: string) => {
	const cleanLang = (language || "code").toLowerCase().trim()
	const slug = cleanLang.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "code"

	// Prefer a real extension for a professional feel.
	// Note: language values come from Piston runtime names (e.g. "javascript", "python").
	const extMap: Record<string, string> = {
		javascript: "js",
		typescript: "ts",
		python: "py",
		java: "java",
		go: "go",
		rust: "rs",
		ruby: "rb",
		php: "php",
		c: "c",
		cpp: "cpp",
		"c++": "cpp",
		csharp: "cs",
		"c#": "cs",
		kotlin: "kt",
		swift: "swift",
		bash: "sh",
		shell: "sh",
		powershell: "ps1",
		lua: "lua",
		perl: "pl",
	}

	const ext = extMap[cleanLang] || "code"
	return `shared-${slug}.${ext}`
}

function SharePage() {
	const { viewHeight } = useResponsive()
	const { shareId } = useParams()
	const navigate = useNavigate()

	const { fileStructure, openFiles, setActiveFile, createFile, updateFileContent, renameFile, closeFile } = useFileSystem()
	const { setInput, supportedLanguages, setSelectedLanguage } = useRunCode()

	const [data, setData] = useState<ShareState | null>(null)
	const [loading, setLoading] = useState<boolean>(true)

	const sharedFileId = useMemo(() => {
		// stable in-session id for the shared file
		return `share:${shareId || ""}`
	}, [shareId])

	useEffect(() => {
		;(async () => {
			try {
				if (!shareId) {
					setLoading(false)
					toast.error("Invalid share link")
					return
				}
				setLoading(true)
				const res = await getShare(shareId)
				setData({ shareId: res.shareId, language: res.language, code: res.code, stdin: res.stdin })
			} catch (err: any) {
				console.error(err)
				toast.error(err?.message || "Share not found")
				setData(null)
			} finally {
				setLoading(false)
			}
		})()
	}, [shareId])

	// Hydrate editor + stdin when share loads
	useEffect(() => {
		if (!data) return

		// Pre-fill stdin used by RunView / execution
		setInput(data.stdin || "")

		// Ensure a file exists for this share
		const existing = openFiles.find((f) => f.id === sharedFileId)
		if (existing) {
			// Keep the filename professional (older sessions might have .txt)
			const desiredName = buildSharedFileName(data.language)
			const nextFile = existing.name === desiredName ? existing : { ...existing, name: desiredName }
			if (existing.name !== desiredName) renameFile(existing.id, desiredName, false)
			updateFileContent(existing.id, data.code)
			setActiveFile(nextFile)
			return
		}

		// Create a synthetic file under root
		const fileName = buildSharedFileName(data.language)
		const newFile: FileSystemItem = { id: sharedFileId, name: fileName, type: "file", content: data.code }
		createFile(fileStructure.id, newFile, false)
	}, [createFile, data, fileStructure.id, openFiles, renameFile, setActiveFile, setInput, sharedFileId, updateFileContent])

	// Keep the share view focused: close any other open tabs (e.g. default starter file).
	useEffect(() => {
		if (!data) return
		const otherTabs = openFiles.filter((f) => f.id !== sharedFileId)
		if (otherTabs.length === 0) return

		for (const f of otherTabs) {
			try {
				closeFile(f.id)
			} catch {
				// ignore
			}
		}
	}, [closeFile, data, openFiles, sharedFileId])

	// Align run language to stored language (best-effort)
	useEffect(() => {
		if (!data) return
		if (!supportedLanguages?.length) return

		const match = supportedLanguages.find((l) => l.language?.toLowerCase() === data.language?.toLowerCase())
		if (match) setSelectedLanguage(match)
	}, [data, setSelectedLanguage, supportedLanguages])

	const copyLink = async () => {
		if (!data) return
		const url = `${window.location.origin}/share/${data.shareId}`
		await navigator.clipboard.writeText(url)
		toast.success("Link copied")
	}

	const forkToNewRoom = () => {
		if (!data) return
		const roomId = uuidv4()

		// Pre-populate the room's file system so when the user joins, the code is already there.
		const rootId = uuidv4()
		const fileId = uuidv4()
		const fileName = buildSharedFileName(data.language)
		const structure: FileSystemItem = {
			id: rootId,
			name: "root",
			type: "directory",
			children: [{ id: fileId, name: fileName, type: "file", content: data.code }],
		}
		localStorage.setItem(`files:${roomId}`, JSON.stringify({ fileStructure: structure, openFiles: structure.children, activeFile: structure.children?.[0] }))

		// Also carry stdin for convenience
		localStorage.setItem(`shareFork:${roomId}`, JSON.stringify({ stdin: data.stdin, language: data.language }))

		toast.success("Fork prepared. Pick a username to join.")
		navigate("/", { state: { roomId } })
	}

	return (
		<div className="flex flex-col bg-dark" style={{ height: viewHeight }}>
			<div className="flex items-center justify-between border-b border-darkHover px-3 py-2">
				<div className="flex items-center gap-3 text-white">
					<button
						type="button"
						onClick={() => navigate("/")}
						className="rounded-md p-2 text-white hover:bg-darkHover"
						title="Back"
						aria-label="Back"
					>
						<FiArrowLeft size={18} />
					</button>
					<div className="min-w-0">
						<div className="flex items-center gap-2">
							<div className="text-sm font-semibold">Shared code</div>
							<span className="rounded-full bg-darkHover px-2 py-0.5 text-[11px] text-gray-200">Read-only</span>
						</div>
						<div className="text-xs text-gray-400 truncate">
							{loading ? "Loading…" : data ? `ID: ${data.shareId} • ${data.language}` : "Not found"}
						</div>
					</div>
				</div>
				<div className="flex items-center gap-2">
					<button
						type="button"
						onClick={copyLink}
						disabled={!data}
						className="inline-flex items-center gap-2 rounded-md bg-darkHover px-3 py-2 text-sm text-white disabled:opacity-50"
					>
						<LuCopy size={16} />
						Copy link
					</button>
					<button
						type="button"
						onClick={forkToNewRoom}
						disabled={!data}
						className="inline-flex items-center gap-2 rounded-md bg-primary px-3 py-2 text-sm font-semibold text-black disabled:opacity-50"
					>
						<PiGitForkBold size={16} />
						Fork
					</button>
				</div>
			</div>

			<div className="flex flex-1 flex-col md:flex-row min-h-0">
				<div className="flex-1 min-h-0">
					<EditorComponent readOnly />
				</div>
				<div className="w-full md:w-[360px] border-l border-darkHover md:shrink-0">
					<RunView />
				</div>
			</div>
		</div>
	)
}

export default SharePage
