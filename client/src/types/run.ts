interface Language {
    language: string
    version: string
    aliases: string[]
}

interface RunContext {
    input: string
    setInput: (input: string) => void
    output: string
    isRunning: boolean
    supportedLanguages: Language[]
    selectedLanguage: Language
    setSelectedLanguage: (language: Language) => void
    runCode: (roomId?: string) => void
}

export { Language, RunContext }
