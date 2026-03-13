import type { NextFunction, Request, Response } from "express"
import { verifyRoomToken, type JwtRoomClaims } from "./jwt"

export type AuthedRequest = Request & {
	auth?: JwtRoomClaims
}

const getBearerToken = (req: Request): string | null => {
	const header = req.header("authorization") || req.header("Authorization")
	if (!header) return null
	const [scheme, token] = header.split(" ")
	if (scheme?.toLowerCase() !== "bearer" || !token) return null
	return token
}

export const requireJwtAuth = (req: AuthedRequest, res: Response, next: NextFunction) => {
	try {
		const token = getBearerToken(req)
		if (!token) return res.status(401).json({ error: "missing_token" })
		req.auth = verifyRoomToken(token)
		next()
	} catch {
		return res.status(401).json({ error: "invalid_token" })
	}
}

/**
 * Sets req.auth if a valid Bearer token is present, but never blocks the request.
 * Use this when a route should work for both authenticated and anonymous users.
 */
export const optionalJwtAuth = (req: AuthedRequest, _res: Response, next: NextFunction) => {
	try {
		const token = getBearerToken(req)
		if (token) req.auth = verifyRoomToken(token)
	} catch {
		// Invalid token — treat as anonymous; do not block
	}
	next()
}
