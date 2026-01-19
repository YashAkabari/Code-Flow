import type { NextFunction, Request, Response } from "express"

type RateLimitOptions = {
	windowMs: number
	max: number
}

type Entry = {
	count: number
	resetAt: number
}

const store = new Map<string, Entry>()

const getIp = (req: Request): string => {
	const xff = req.headers["x-forwarded-for"]
	if (typeof xff === "string" && xff.length > 0) return xff.split(",")[0]!.trim()
	if (Array.isArray(xff) && xff.length > 0) return String(xff[0])
	return req.ip || req.socket.remoteAddress || "unknown"
}

export const rateLimitPerIp = (options: RateLimitOptions) => {
	const { windowMs, max } = options

	return (req: Request, res: Response, next: NextFunction) => {
		const ip = getIp(req)
		const now = Date.now()

		const entry = store.get(ip)
		if (!entry || now >= entry.resetAt) {
			store.set(ip, { count: 1, resetAt: now + windowMs })
			return next()
		}

		entry.count += 1
		store.set(ip, entry)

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
}
