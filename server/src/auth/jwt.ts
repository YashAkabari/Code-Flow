import jwt, { SignOptions } from "jsonwebtoken"
import type { StringValue } from "ms"
import { RoomRole } from "../types/rbac"

export type JwtRoomClaims = {
	sub: string
	roomId: string
	username: string
	role: RoomRole
}

const DEFAULT_EXPIRES_IN: StringValue = "7d"

const parseExpiresIn = (
	value: string | undefined,
): number | StringValue | undefined => {
	if (!value) return undefined
	const trimmed = value.trim()
	if (!trimmed) return undefined
	// If it's purely numeric, treat as seconds.
	if (/^\d+$/.test(trimmed)) return Number(trimmed)
	// Otherwise accept ms-style strings like 15m, 2h, 7d, 500ms.
	if (/^\d+(?:\.\d+)?(?:ms|s|m|h|d|w|y)$/.test(trimmed)) {
		return trimmed as StringValue
	}
	return undefined
}

const getJwtSecret = (): string => {
	const secret = process.env.JWT_SECRET
	if (!secret) {
		// fail-safe default for local dev only
		return "dev-insecure-secret-change-me"
	}
	return secret
}

export const signRoomToken = (claims: JwtRoomClaims): string => {
	const options: SignOptions = {
		expiresIn: parseExpiresIn(process.env.JWT_EXPIRES_IN) ?? DEFAULT_EXPIRES_IN,
	}
	return jwt.sign(claims, getJwtSecret(), options)
}

export const verifyRoomToken = (token: string): JwtRoomClaims => {
	return jwt.verify(token, getJwtSecret()) as JwtRoomClaims
}
