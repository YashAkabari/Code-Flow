import type { NextFunction, Request, Response } from "express"
import type { AuthedRequest } from "../auth/middleware"

type RateLimitOptions = {
	windowMs: number
	max: number
}

type Entry = {
	count: number
	resetAt: number
}

/** Apply a rate limit keyed on an arbitrary string. Each factory call gets its own store. */
const applyLimit = (
	store: Map<string, Entry>,
	key: string,
	options: RateLimitOptions,
	res: Response,
	next: NextFunction,
) => {
	const { windowMs, max } = options
	const now = Date.now()

	const entry = store.get(key)
	if (!entry || now >= entry.resetAt) {
		store.set(key, { count: 1, resetAt: now + windowMs })
		return next()
	}

	entry.count += 1

	if (entry.count > max) {
		const retryAfterSeconds = Math.max(1, Math.ceil((entry.resetAt - now) / 1000))
		res.setHeader("Retry-After", String(retryAfterSeconds))
		return res.status(429).json({
			error: "rate_limited",
			message: `Too many requests. Try again in ${retryAfterSeconds}s.`,
		})
	}

	return next()
}

/** Per-IP rate limit (each call creates an independent store). */
export const rateLimitPerIp = (options: RateLimitOptions) => {
	const store = new Map<string, Entry>()
	return (req: Request, res: Response, next: NextFunction) => {
		return applyLimit(store, req.ip || "unknown", options, res, next)
	}
}

/**
 * Per-user rate limit keyed on the verified JWT subject (req.auth.sub).
 * Must be placed after requireJwtAuth so req.auth is populated.
 */
export const rateLimitPerUser = (options: RateLimitOptions) => {
	const store = new Map<string, Entry>()
	return (req: AuthedRequest, res: Response, next: NextFunction) => {
		const userId = req.auth?.sub
		if (!userId) return next() // anonymous request — IP limit is the only guard
		return applyLimit(store, userId, options, res, next)
	}
}
