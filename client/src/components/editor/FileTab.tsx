import { useFileSystem } from "@/context/FileContext"
import { useViews } from "@/context/ViewContext"
import { getIconClassName } from "@/utils/getIconClassName"
import { Icon } from "@iconify/react"
import { IoClose } from "react-icons/io5"
import cn from "classnames"
import { useEffect, useRef } from "react"
import customMapping from "@/utils/customMapping"
import { useSettings } from "@/context/SettingContext"
import langMap from "lang-map"
import { RiFullscreenExitLine, RiFullscreenLine } from "react-icons/ri"
import { HiOutlineMenuAlt2 } from "react-icons/hi"
import { LuShare2 } from "react-icons/lu"
import toast from "react-hot-toast"
import { useRunCode } from "@/context/RunCodeContext"
import { createShare } from "@/api/shareApi"

type FileTabProps = {
    onToggleFullscreen?: () => void
    isFullscreen?: boolean
    readOnly?: boolean
}

function FileTab({ onToggleFullscreen, isFullscreen, readOnly }: FileTabProps) {
    const { isSidebarOpen, setIsSidebarOpen } = useViews()
    const {
        openFiles,
        closeFile,
        activeFile,
        updateFileContent,
        setActiveFile,
    } = useFileSystem()
    const fileTabRef = useRef<HTMLDivElement>(null)
    const { setLanguage } = useSettings()
    const { input, selectedLanguage } = useRunCode()

    const onShare = async () => {
        try {
            if (!activeFile?.content?.trim()) {
                toast.error("Nothing to share (empty code)")
                return
            }

            toast.loading("Creating share link...")
            const res = await createShare({
                code: activeFile.content,
                language: selectedLanguage?.language || "plaintext",
                stdin: input || "",
            })

            const url = `${window.location.origin}/share/${res.shareId}`
            await navigator.clipboard.writeText(url)
            toast.dismiss()
            toast.success("Share link copied to clipboard")
        } catch (err: any) {
            console.error(err)
            toast.dismiss()
            toast.error(err?.message || "Failed to create share link")
        }
    }

    const changeActiveFile = (fileId: string) => {
        // If the file is already active, do nothing
        if (activeFile?.id === fileId) return

        updateFileContent(activeFile?.id || "", activeFile?.content || "")

        const file = openFiles.find((file) => file.id === fileId)
        if (file) {
            setActiveFile(file)
        }
    }

    useEffect(() => {
        const fileTabNode = fileTabRef.current
        if (!fileTabNode) return

        const handleWheel = (e: WheelEvent) => {
            if (e.deltaY > 0) {
                fileTabNode.scrollLeft += 100
            } else {
                fileTabNode.scrollLeft -= 100
            }
        }

        fileTabNode.addEventListener("wheel", handleWheel)

        return () => {
            fileTabNode.removeEventListener("wheel", handleWheel)
        }
    }, [])

    // Update the editor language when a file is opened
    useEffect(() => {
        if (activeFile?.name === undefined) return
        // Get file extension on file open and set language when file is opened
        const extension = activeFile.name.split(".").pop()
        if (!extension) return

        // Check if custom mapping exists
        if (customMapping[extension]) {
            setLanguage(customMapping[extension])
            return
        }

        const language = langMap.languages(extension)
        setLanguage(language[0])
    }, [activeFile?.name, setLanguage])

    return (
        <div className="flex h-[50px] w-full select-none items-center gap-2 p-2 pb-0">
            <button
                type="button"
                onClick={() => setIsSidebarOpen(!isSidebarOpen)}
                className="shrink-0 rounded-md p-2 text-white outline-none hover:bg-darkHover lg:hidden"
                aria-label={isSidebarOpen ? "Close sidebar" : "Open sidebar"}
                title={isSidebarOpen ? "Close sidebar" : "Open sidebar"}
            >
                <HiOutlineMenuAlt2 size={20} />
            </button>

            <div className="flex flex-1 gap-2 overflow-x-auto" ref={fileTabRef}>
                {openFiles.map((file) => (
                    <span
                        key={file.id}
                        className={cn(
                            "flex w-fit cursor-pointer items-center rounded-t-md px-2 py-1 text-white",
                            { "bg-darkHover": file.id === activeFile?.id },
                        )}
                        onClick={() => changeActiveFile(file.id)}
                    >
                        <Icon
                            icon={getIconClassName(file.name)}
                            fontSize={22}
                            className="mr-2 min-w-fit"
                        />
                        <p className="flex-grow cursor-pointer overflow-hidden truncate" title={file.name}>
                            {file.name}
                        </p>
                        {!readOnly && (
                            <IoClose
                                className="ml-3 inline rounded-md hover:bg-darkHover"
                                size={20}
                                onClick={(e) => {
                                    e.stopPropagation()
                                    closeFile(file.id)
                                }}
                            />
                        )}
                    </span>
                ))}
            </div>

            {onToggleFullscreen && (
                <button
                    type="button"
                    onClick={onToggleFullscreen}
                    className="shrink-0 rounded-md p-2 text-white outline-none hover:bg-darkHover"
                    aria-label={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
                    title={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
                >
                    {isFullscreen ? <RiFullscreenExitLine size={18} /> : <RiFullscreenLine size={18} />}
                </button>
            )}

            {!readOnly && (
                <button
                    type="button"
                    onClick={onShare}
                    className="shrink-0 rounded-md p-2 text-white outline-none hover:bg-darkHover"
                    aria-label="Share code"
                    title="Share"
                >
                    <LuShare2 size={18} />
                </button>
            )}
        </div>
    )
}

export default FileTab
