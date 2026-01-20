import type { Request, Response } from "express"
import crypto from "crypto"
import mongoose from "mongoose"
import ShareFile from "../models/ShareFile"

type CreateShareBody = {
	code?: unknown
	language?: unknown
	stdin?: unknown
}

const normalizeString = (value: unknown): string => (typeof value === "string" ? value : "")

const isDbReady = (): boolean => mongoose.connection.readyState === 1

const generateShareId = (): string => {
	// 6 random bytes => 8 chars base64url (URL-safe, short, low collision)
	return crypto.randomBytes(6).toString("base64url")
}

export async function createShare(req: Request, res: Response) {
	try {
		if (!isDbReady()) {
			return res.status(503).json({ error: "db_unavailable", message: "Database is not configured" })
		}

		const body = (req.body ?? {}) as CreateShareBody
		const code = normalizeString(body.code)
		const language = normalizeString(body.language)
		const stdin = normalizeString(body.stdin)

		if (!code.trim()) {
			return res.status(400).json({ error: "invalid_code", message: "code must not be empty" })
		}

		const cleanLanguage = language.trim() || "plaintext"

		// Rare collision handling: retry a few times, then fail.
		for (let attempt = 0; attempt < 5; attempt++) {
			const shareId = generateShareId()
			try {
				await ShareFile.create({ shareId, language: cleanLanguage, code, stdin })
				return res.status(201).json({ shareId })
			} catch (err: any) {
				// Duplicate key => collision; retry.
				if (err?.code === 11000) continue
				throw err
			}
		}

		return res.status(500).json({ error: "share_id_generation_failed", message: "Failed to generate share link" })
	} catch (err) {
		console.error(err)
		return res.status(500).json({ error: "internal_error", message: "Internal Server Error" })
	}
}

export async function getShare(req: Request, res: Response) {
	try {
		if (!isDbReady()) {
			return res.status(503).json({ error: "db_unavailable", message: "Database is not configured" })
		}

		const shareId = normalizeString(req.params.shareId).trim()
		if (!shareId) {
			return res.status(400).json({ error: "invalid_share_id", message: "shareId is required" })
		}

		const doc = await ShareFile.findOne({ shareId }).lean()
		if (!doc) {
			return res.status(404).json({ error: "not_found", message: "Share not found" })
		}

		return res.json({
			shareId: doc.shareId,
			language: doc.language,
			code: doc.code,
			stdin: doc.stdin ?? "",
			createdAt: doc.createdAt,
		})
	} catch (err) {
		console.error(err)
		return res.status(500).json({ error: "internal_error", message: "Internal Server Error" })
	}
}
