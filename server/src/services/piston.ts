import axios, { AxiosError } from "axios"
import type { PistonExecuteRequest, PistonExecuteResponse, PistonRuntime } from "../types/piston"

const DEFAULT_JUDGE0_URL = "https://ce.judge0.com"

const normalizeBaseUrl = (rawUrl: string): string => {
	const trimmed = rawUrl.trim().replace(/\/+$/, "")
	return trimmed
}

const JUDGE0_BASE_URL = normalizeBaseUrl(process.env.JUDGE0_URL || DEFAULT_JUDGE0_URL)
const JUDGE0_AUTH_TOKEN = (process.env.JUDGE0_AUTH_TOKEN || "").trim()
const JUDGE0_AUTH_USER = (process.env.JUDGE0_AUTH_USER || "").trim()
const JUDGE0_RAPIDAPI_KEY = (process.env.JUDGE0_RAPIDAPI_KEY || "").trim()
const JUDGE0_RAPIDAPI_HOST = (process.env.JUDGE0_RAPIDAPI_HOST || "").trim()

class PistonConfigurationError extends Error {
	public readonly status = 503
	public readonly error = "judge0_not_configured"

	constructor() {
		super("Code execution is unavailable: set JUDGE0_URL to a reachable Judge0 endpoint.")
		this.name = "PistonConfigurationError"
	}
}

class ExecutionProviderError extends Error {
	public readonly status: number
	public readonly error: string

	constructor(status: number, error: string, message: string) {
		super(message)
		this.name = "ExecutionProviderError"
		this.status = status
		this.error = error
	}
}

const piston = axios.create({
	baseURL: JUDGE0_BASE_URL,
	headers: {
		"Content-Type": "application/json",
	},
})

type RuntimeCache = {
	fetchedAt: number
	runtimes: PistonRuntime[]
}

type Judge0Language = {
	id: number
	name: string
}

type Judge0SubmissionCreateResponse = {
	token: string
}

type Judge0SubmissionStatus = {
	id: number
	description: string
}

type Judge0SubmissionResult = {
	token: string
	stdout: string | null
	stderr: string | null
	compile_output: string | null
	message: string | null
	status: Judge0SubmissionStatus
	exit_code?: number | null
	time?: string | null
}

let runtimeCache: RuntimeCache | null = null

const RUNTIME_CACHE_TTL_MS = 10 * 60 * 1000

const SUBMISSION_POLL_INTERVAL_MS = 350
const SUBMISSION_MAX_POLLS = 45

const JUDGE0_PROCESSING_STATUS_IDS = new Set([1, 2])

const judge0Headers = (): Record<string, string> => {
	const headers: Record<string, string> = {}
	if (JUDGE0_AUTH_TOKEN) headers["X-Auth-Token"] = JUDGE0_AUTH_TOKEN
	if (JUDGE0_AUTH_USER) headers["X-Auth-User"] = JUDGE0_AUTH_USER
	if (JUDGE0_RAPIDAPI_KEY) headers["X-RapidAPI-Key"] = JUDGE0_RAPIDAPI_KEY
	if (JUDGE0_RAPIDAPI_HOST) headers["X-RapidAPI-Host"] = JUDGE0_RAPIDAPI_HOST
	return headers
}

const sleep = async (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

const toBase64 = (value: string): string => Buffer.from(value, "utf8").toString("base64")

const fromBase64 = (value: string | null | undefined): string => {
	if (!value) return ""
	try {
		return Buffer.from(value, "base64").toString("utf8")
	} catch {
		return ""
	}
}

const canonicalLanguageName = (name: string): string => {
	const lower = name.toLowerCase().replace(/\(.*?\)/g, "").trim()
	if (lower.startsWith("c++")) return "cpp"
	if (lower.startsWith("c#")) return "csharp"
	if (lower.startsWith("f#")) return "fsharp"
	if (lower.startsWith("python")) return "python"
	if (lower.startsWith("javascript")) return "javascript"
	if (lower.startsWith("typescript")) return "typescript"
	if (lower.startsWith("objective-c")) return "objective-c"
	if (lower.startsWith("plain text")) return "text"
	return lower
}

const extractVersionFromJudge0Name = (name: string): string => {
	const m = name.match(/\(([^)]+)\)/)
	if (!m || !m[1]) return ""
	return m[1].trim()
}

const aliasesForLanguage = (canonical: string): string[] => {
	const byName: Record<string, string[]> = {
		cpp: ["cpp", "cc", "cxx"],
		csharp: ["cs", "csharp"],
		fsharp: ["fs", "fsharp"],
		javascript: ["js", "javascript", "node"],
		typescript: ["ts", "typescript"],
		python: ["py", "python"],
		"objective-c": ["m", "mm", "objective-c", "objc"],
		ruby: ["rb", "ruby"],
		go: ["go", "golang"],
		rust: ["rs", "rust"],
		java: ["java"],
		php: ["php"],
		swift: ["swift"],
		kotlin: ["kt", "kotlin"],
		scala: ["scala"],
		sql: ["sql"],
		bash: ["sh", "bash", "zsh"],
		c: ["c"],
		text: ["txt", "text"],
	}
	return byName[canonical] || [canonical]
}

const buildRuntimeFromJudge0Language = (lang: Judge0Language): PistonRuntime => {
	const canonical = canonicalLanguageName(lang.name)
	return {
		id: lang.id,
		language: canonical,
		version: extractVersionFromJudge0Name(lang.name),
		aliases: aliasesForLanguage(canonical),
		runtime: "judge0",
	}
}

const dedupeRuntimesByLanguage = (runtimes: PistonRuntime[]): PistonRuntime[] => {
	const byLanguage = new Map<string, PistonRuntime>()

	for (const rt of runtimes) {
		const key = rt.language.toLowerCase()
		const existing = byLanguage.get(key)
		if (!existing) {
			byLanguage.set(key, rt)
			continue
		}

		const existingId = existing.id || 0
		const currentId = rt.id || 0
		if (currentId > existingId) {
			byLanguage.set(key, rt)
		}
	}

	return Array.from(byLanguage.values())
}

const assertPistonConfigured = (): void => {
	if (!JUDGE0_BASE_URL) {
		throw new PistonConfigurationError()
	}
}

export const getPistonRuntimes = async (opts?: { forceRefresh?: boolean; timeoutMs?: number }): Promise<PistonRuntime[]> => {
	assertPistonConfigured()

	const forceRefresh = opts?.forceRefresh ?? false
	const timeoutMs = opts?.timeoutMs ?? 8000
	const now = Date.now()

	if (!forceRefresh && runtimeCache && now - runtimeCache.fetchedAt < RUNTIME_CACHE_TTL_MS) {
		return runtimeCache.runtimes
	}

	const res = await piston.get<Judge0Language[]>("/languages", {
		timeout: timeoutMs,
		headers: judge0Headers(),
	})

	const runtimes = res.data
		.filter((l) => typeof l.id === "number" && typeof l.name === "string")
		.map(buildRuntimeFromJudge0Language)
	const dedupedRuntimes = dedupeRuntimesByLanguage(runtimes)

	runtimeCache = { fetchedAt: now, runtimes: dedupedRuntimes }
	return dedupedRuntimes
}

export const resolveRuntime = (runtimes: PistonRuntime[], language: string): PistonRuntime | null => {
	const needle = language.trim().toLowerCase()
	if (!needle) return null

	return (
		runtimes.find((r) => r.language.toLowerCase() === needle) ||
		runtimes.find((r) => (r.aliases || []).some((a) => a.toLowerCase() === needle)) ||
		null
	)
}

export const executeOnPiston = async (
	payload: PistonExecuteRequest,
	opts?: { timeoutMs?: number },
): Promise<PistonExecuteResponse> => {
	assertPistonConfigured()

	const timeoutMs = opts?.timeoutMs ?? 12000
	const runtimes = await getPistonRuntimes({ timeoutMs: Math.min(timeoutMs, 8000) })
	const runtime = resolveRuntime(runtimes, payload.language)

	if (!runtime?.id) {
		throw new ExecutionProviderError(400, "unsupported_language", "language is not supported")
	}

	const sourceCode = payload.files?.[0]?.content || ""
	const wallTimeLimit = Math.max(1, Math.ceil((payload.run_timeout || 10_000) / 1000))
	const memoryLimitKb = payload.run_memory_limit
		? Math.max(32_768, Math.floor(payload.run_memory_limit / 1024))
		: undefined

	const createRes = await piston.post<Judge0SubmissionCreateResponse>(
		"/submissions?base64_encoded=true&wait=false",
		{
			source_code: toBase64(sourceCode),
			language_id: runtime.id,
			stdin: toBase64(payload.stdin || ""),
			wall_time_limit: wallTimeLimit,
			memory_limit: memoryLimitKb,
		},
		{ timeout: Math.min(timeoutMs, 8000), headers: judge0Headers() },
	)

	const token = createRes.data?.token
	if (!token) {
		throw new ExecutionProviderError(502, "judge0_bad_gateway", "Judge0 did not return a submission token.")
	}

	for (let i = 0; i < SUBMISSION_MAX_POLLS; i++) {
		const pollRes = await piston.get<Judge0SubmissionResult>(
			`/submissions/${token}?base64_encoded=true&fields=token,stdout,stderr,compile_output,message,status,exit_code,time`,
			{ timeout: Math.min(timeoutMs, 8000), headers: judge0Headers() },
		)

		const result = pollRes.data
		if (result?.status && !JUDGE0_PROCESSING_STATUS_IDS.has(result.status.id)) {
			const stdout = fromBase64(result.stdout)
			const stderr = fromBase64(result.stderr)
			const compileOutput = fromBase64(result.compile_output)
			const msg = fromBase64(result.message)
			const statusDescription = result.status.description || "Finished"
			const derivedCode = typeof result.exit_code === "number" ? result.exit_code : result.status.id === 3 ? 0 : 1

			return {
				language: runtime.language,
				version: payload.version || runtime.version || "judge0",
				run: {
					stdout,
					stderr: stderr || msg,
					output: stdout || stderr || compileOutput || msg || statusDescription,
					code: derivedCode,
					signal: null,
				},
				compile: compileOutput
					? {
						stdout: "",
						stderr: compileOutput,
						output: compileOutput,
						code: derivedCode,
						signal: null,
					}
					: undefined,
			}
		}

		await sleep(SUBMISSION_POLL_INTERVAL_MS)
	}

	throw new ExecutionProviderError(504, "execution_timeout", "Execution timed out.")
}

export const toClientError = (err: unknown): { status: number; error: string; message: string } => {
	if (err instanceof PistonConfigurationError) {
		return { status: err.status, error: err.error, message: err.message }
	}
	if (err instanceof ExecutionProviderError) {
		return { status: err.status, error: err.error, message: err.message }
	}

	if (!axios.isAxiosError(err)) {
		return { status: 500, error: "judge0_error", message: "Failed to execute code." }
	}

	const ax = err as AxiosError<any>
	if (ax.code === "ECONNABORTED") {
		return { status: 504, error: "execution_timeout", message: "Execution timed out." }
	}

	const status = ax.response?.status
	const data = ax.response?.data
	if (typeof status === "number" && status >= 400) {
		const msg = String((data && (data.message || data.error || data.detail)) || "Judge0 request failed.")
		if (status === 401 || status === 403) {
			return {
				status: 503,
				error: "judge0_unauthorized",
				message: "Judge0 authentication failed. Check JUDGE0 credentials and endpoint.",
			}
		}
		return { status: 502, error: "judge0_bad_gateway", message: String(msg) }
	}

	return { status: 502, error: "judge0_unavailable", message: "Judge0 is unavailable." }
}
