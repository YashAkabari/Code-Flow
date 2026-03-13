export type PistonRuntime = {
	id?: number
	language: string
	version: string
	aliases: string[]
	runtime?: string
}

export type PistonExecuteRequest = {
	language: string
	version?: string
	files: Array<{ name: string; content: string }>
	stdin?: string
	args?: string[]
	compile_timeout?: number
	run_timeout?: number
	compile_memory_limit?: number
	run_memory_limit?: number
}

export type PistonExecuteResponse = {
	language: string
	version: string
	run: {
		stdout: string
		stderr: string
		output: string
		code: number
		signal: string | null
	}
	compile?: {
		stdout: string
		stderr: string
		output: string
		code: number
		signal: string | null
	}
} 
