import { Router, type Request, type Response } from "express"
import { performance } from "perf_hooks"
import type { PistonExecuteRequest } from "../types/piston"
import { executeOnPiston, getPistonRuntimes, resolveRuntime, toClientError } from "../services/piston"
import { rateLimitPerIp, rateLimitPerUser } from "../middleware/rateLimit"
import { requireJwtAuth, optionalJwtAuth, type AuthedRequest } from "../auth/middleware"
import { logAction } from "../services/auditService"
import { AuditAction } from "../types/audit"

const router = Router()

const MAX_CODE_CHARS = 50_000
const MAX_INPUT_CHARS = 20_000
const MAX_OUTPUT_CHARS = 100_000

// Sandbox time limits (sent to Piston so the nsjail sandbox enforces them)
const COMPILE_TIMEOUT_MS = 10_000 // 10 s — covers languages that compile before running
const RUN_TIMEOUT_MS = 10_000    // 10 s — wall-clock limit for the user program
// HTTP timeout must be longer than both limits combined so Piston can respond
const HTTP_TIMEOUT_MS = COMPILE_TIMEOUT_MS + RUN_TIMEOUT_MS + 3_000

// Sandbox memory limits passed to Piston (nsjail enforces these per-job)
const MEMORY_LIMIT_BYTES = 128 * 1024 * 1024 // 128 MB per execution

const normalizeString = (value: unknown): string => (typeof value === "string" ? value : "")

// Outer defense: per-IP limit (covers unauthenticated probing too)
router.use(rateLimitPerIp({ windowMs: 60_000, max: 30 }))

router.get("/runtimes", async (_req: Request, res: Response) => {
	try {
		const runtimes = await getPistonRuntimes({ timeoutMs: 8000 })
		return res.json(runtimes)
	} catch (err) {
		const e = toClientError(err)
		return res.status(e.status).json(e)
	}
})

// Authenticated users: per-user limit (10/min) on top of the IP limit
// Anonymous users (e.g. share page): IP limit only — rateLimitPerUser skips when req.auth is absent
router.post("/execute", optionalJwtAuth, rateLimitPerUser({ windowMs: 60_000, max: 10 }), async (req: AuthedRequest, res: Response) => {
	try {
		const body = (req.body ?? {}) as any

		const language = normalizeString(body.language)
		const version = normalizeString(body.version)

		// Support both the new { code, input } shape and the legacy Piston-like shape { files, stdin }
		const code = normalizeString(body.code) || normalizeString(body.files?.[0]?.content)
		const fileName = normalizeString(body.fileName) || normalizeString(body.files?.[0]?.name) || "main"
		const input = normalizeString(body.input) || normalizeString(body.stdin)

		if (!language) return res.status(400).json({ error: "invalid_language", message: "language is required" })
		if (!code) return res.status(400).json({ error: "invalid_code", message: "code is required" })
		if (code.length > MAX_CODE_CHARS) {
			return res
				.status(413)
				.json({ error: "code_too_large", message: `code must be <= ${MAX_CODE_CHARS} characters` })
		}
		if (input.length > MAX_INPUT_CHARS) {
			return res
				.status(413)
				.json({ error: "input_too_large", message: `input must be <= ${MAX_INPUT_CHARS} characters` })
		}

		const runtimes = await getPistonRuntimes({ timeoutMs: 8000 })
		const runtime = resolveRuntime(runtimes, language)
		if (!runtime) {
			return res.status(400).json({
				error: "unsupported_language",
				message: "language is not supported",
			})
		}

		const payload: PistonExecuteRequest = {
			language: runtime.language,
			version: version || runtime.version,
			files: [{ name: fileName, content: code }],
			stdin: input,
			compile_timeout: COMPILE_TIMEOUT_MS,
			run_timeout: RUN_TIMEOUT_MS,
			compile_memory_limit: MEMORY_LIMIT_BYTES,
			run_memory_limit: MEMORY_LIMIT_BYTES,
		}

		const start = performance.now()
		const pistonRes = await executeOnPiston(payload, { timeoutMs: HTTP_TIMEOUT_MS })
		const executionTime = Math.round(performance.now() - start)

		const truncate = (s: string) =>
			s.length > MAX_OUTPUT_CHARS ? s.slice(0, MAX_OUTPUT_CHARS) + "\n[output truncated]" : s

		const stdout = truncate(pistonRes.run.stdout)
		const stderr = truncate(pistonRes.run.stderr)

		const response = {
			stdout,
			stderr,
			exitCode: pistonRes.run.code,
			executionTime,

			// Back-compat: keep Piston-like shape so existing frontend logic keeps working.
			run: { ...pistonRes.run, stdout, stderr },
			compile: pistonRes.compile,
			language: pistonRes.language,
			version: pistonRes.version,
		}

		// Log execution if context available and execution was successful
		const verifiedUserId = req.auth?.sub
		const verifiedRole = req.auth?.role ?? "USER"
		if (body.roomId && verifiedUserId && pistonRes.run.code === 0) {
			logAction({
				roomId: body.roomId,
				actorId: verifiedUserId,
				actorRole: verifiedRole,
				action: AuditAction.CODE_EXECUTED,
				targetType: "EXECUTION",
				targetName: fileName,
				metadata: { language, executionTime, fileName },
			})
		}

		return res.json(response)
	} catch (err) {
		const e = toClientError(err)
		return res.status(e.status).json(e)
	}
})

export default router
