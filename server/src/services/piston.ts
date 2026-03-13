import axios, { AxiosError } from "axios"
import type { PistonExecuteRequest, PistonExecuteResponse, PistonRuntime } from "../types/piston"

const PISTON_BASE_URL = process.env.PISTON_URL
	? `${process.env.PISTON_URL}/api/v2`
	: "https://emkc.org/api/v2/piston"

const piston = axios.create({
	baseURL: PISTON_BASE_URL,
	headers: {
		"Content-Type": "application/json",
	},
})

type RuntimeCache = {
	fetchedAt: number
	runtimes: PistonRuntime[]
}

let runtimeCache: RuntimeCache | null = null

const RUNTIME_CACHE_TTL_MS = 10 * 60 * 1000

export const getPistonRuntimes = async (opts?: { forceRefresh?: boolean; timeoutMs?: number }): Promise<PistonRuntime[]> => {
	const forceRefresh = opts?.forceRefresh ?? false
	const timeoutMs = opts?.timeoutMs ?? 8000
	const now = Date.now()

	if (!forceRefresh && runtimeCache && now - runtimeCache.fetchedAt < RUNTIME_CACHE_TTL_MS) {
		return runtimeCache.runtimes
	}

	const res = await piston.get<PistonRuntime[]>("/runtimes", { timeout: timeoutMs })
	runtimeCache = { fetchedAt: now, runtimes: res.data }
	return res.data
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
	const timeoutMs = opts?.timeoutMs ?? 12000
	const res = await piston.post<PistonExecuteResponse>("/execute", payload, { timeout: timeoutMs })
	return res.data
}

export const toClientError = (err: unknown): { status: number; error: string; message: string } => {
	if (!axios.isAxiosError(err)) {
		return { status: 500, error: "piston_error", message: "Failed to execute code." }
	}

	const ax = err as AxiosError<any>
	if (ax.code === "ECONNABORTED") {
		return { status: 504, error: "execution_timeout", message: "Execution timed out." }
	}

	const status = ax.response?.status
	const data = ax.response?.data
	if (typeof status === "number" && status >= 400) {
		const msg = (data && (data.message || data.error)) || "Piston request failed."
		return { status: 502, error: "piston_bad_gateway", message: String(msg) }
	}

	return { status: 502, error: "piston_unavailable", message: "Piston is unavailable." }
}
