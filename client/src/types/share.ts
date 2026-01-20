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
