const BACKEND_URL = import.meta.env.VITE_BACKEND_URL || "http://localhost:3000"

export type CreateShareRequest = {
	code: string
	language: string
	stdin: string
}

export type CreateShareResponse = {
	shareId: string
}

export type ShareFileDto = {
	shareId: string
	language: string
	code: string
	stdin: string
	createdAt?: string
}

type ApiError = {
	error?: string
	message?: string
}

const readError = async (res: Response): Promise<string> => {
	try {
		const data = (await res.json()) as ApiError
		return data?.message || data?.error || res.statusText
	} catch {
		return res.statusText
	}
}

export const createShare = async (payload: CreateShareRequest): Promise<CreateShareResponse> => {
	const res = await fetch(`${BACKEND_URL}/api/share`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(payload),
	})

	if (!res.ok) throw new Error(await readError(res))
	return (await res.json()) as CreateShareResponse
}

export const getShare = async (shareId: string): Promise<ShareFileDto> => {
	const res = await fetch(`${BACKEND_URL}/api/share/${encodeURIComponent(shareId)}`, {
		method: "GET",
	})
	if (!res.ok) throw new Error(await readError(res))
	return (await res.json()) as ShareFileDto
}
