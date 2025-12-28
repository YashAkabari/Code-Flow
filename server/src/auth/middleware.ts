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
