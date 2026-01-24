import { Router, type Request, type Response } from "express"
import { performance } from "perf_hooks"
import type { PistonExecuteRequest } from "../types/piston"
import { executeOnPiston, getPistonRuntimes, resolveRuntime, toClientError } from "../services/piston"
import { rateLimitPerIp } from "../middleware/rateLimit"
import { logAction } from "../services/auditService"
import { AuditAction } from "../types/audit"

const router = Router()

const MAX_CODE_CHARS = 50_000
const MAX_INPUT_CHARS = 20_000

const normalizeString = (value: unknown): string => (typeof value === "string" ? value : "")

// Basic per-IP rate limit for execution endpoints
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

router.post("/execute", async (req: Request, res: Response) => {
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
		}

		const start = performance.now()
		const pistonRes = await executeOnPiston(payload, { timeoutMs: 12000 })
		const executionTime = Math.round(performance.now() - start)

		const response = {
			stdout: pistonRes.run.stdout,
			stderr: pistonRes.run.stderr,
			exitCode: pistonRes.run.code,
			executionTime,

			// Back-compat: keep Piston-like shape so existing frontend logic keeps working.
			run: pistonRes.run,
			compile: pistonRes.compile,
			language: pistonRes.language,
			version: pistonRes.version,
		}

		// Log execution if context available
		// Log execution if context available and execution was successful
		if (body.roomId && body.userId && pistonRes.run.code === 0) {
			logAction({
				roomId: body.roomId,
				actorId: body.userId,
				actorRole: "USER", // approximate, we don't verify role here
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
