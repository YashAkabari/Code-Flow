import { useRunCode } from "@/context/RunCodeContext"
import { useParams } from "react-router-dom"
import useResponsive from "@/hooks/useResponsive"
import { ChangeEvent } from "react"
import toast from "react-hot-toast"
import { LuCopy } from "react-icons/lu"
import { PiCaretDownBold } from "react-icons/pi"

const prettyLanguageName = (language: string) => {
    const lower = language.toLowerCase()
    if (lower === "cpp") return "C++"
    if (lower === "csharp") return "C#"
    if (lower === "fsharp") return "F#"
    if (lower === "javascript") return "JavaScript"
    if (lower === "typescript") return "TypeScript"
    if (lower === "objective-c") return "Objective-C"
    if (lower === "text") return "Plain Text"
    return language.charAt(0).toUpperCase() + language.slice(1)
}

function RunView({ embedded = false }: { embedded?: boolean }) {
    const { viewHeight } = useResponsive()
    const {
        input,
        setInput,
        output,
        isRunning,
        supportedLanguages,
        selectedLanguage,
        setSelectedLanguage,
        runCode,
    } = useRunCode()
    const { roomId } = useParams()

    const handleLanguageChange = (e: ChangeEvent<HTMLSelectElement>) => {
        const lang = JSON.parse(e.target.value)
        setSelectedLanguage(lang)
    }

    const copyOutput = () => {
        navigator.clipboard.writeText(output)
        toast.success("Output copied to clipboard")
    }

    const toLabel = (language: string, version?: string) => {
        const label = prettyLanguageName(language)
        if (!version || version.toLowerCase() === "judge0") return label
        return `${label} (${version})`
    }

    const sortedLanguages = [...supportedLanguages].sort((a, b) =>
        a.language.localeCompare(b.language),
    )

    return (
        <div
            className="flex min-h-0 flex-col items-center gap-2 p-4"
            style={embedded ? undefined : { height: viewHeight }}
        >
            <h1 className="view-title">Run Code</h1>
            <div className="flex w-full flex-1 min-h-0 flex-col items-end gap-2">
                <div className="relative w-full">
                    <select
                        className="w-full appearance-none rounded-md border-none bg-darkHover px-4 py-2 pr-10 text-white outline-none"
                        value={JSON.stringify(selectedLanguage)}
                        onChange={handleLanguageChange}
                    >
                        {sortedLanguages.map((lang, i) => {
                                return (
                                    <option
                                        key={i}
                                        value={JSON.stringify(lang)}
                                    >
                                        {toLabel(lang.language, lang.version)}
                                    </option>
                                )
                            })}
                    </select>
                    <PiCaretDownBold
                        size={16}
                        className="pointer-events-none absolute bottom-3 right-4 z-10 text-white"
                    />
                </div>
                <textarea
                    className="min-h-[120px] w-full resize-none rounded-md border-none bg-darkHover p-2 text-white outline-none"
                    placeholder="Write you input here..."
                    onChange={(e) => setInput(e.target.value)}
                    value={input}
                />
                <button
                    className="flex w-full justify-center rounded-md bg-primary p-2 font-bold text-black outline-none disabled:cursor-not-allowed disabled:opacity-50"
                    onClick={() => runCode(roomId)}
                    disabled={isRunning}
                >
                    Run
                </button>
                <label className="flex w-full justify-between">
                    Output :
                    <button onClick={copyOutput} title="Copy Output">
                        <LuCopy
                            size={18}
                            className="cursor-pointer text-white"
                        />
                    </button>
                </label>
                <div className="w-full flex-grow resize-none overflow-y-auto rounded-md border-none bg-darkHover p-2 text-white outline-none">
                    <code>
                        <pre className="text-wrap">{output}</pre>
                    </code>
                </div>
            </div>
        </div>
    )
}

export default RunView
